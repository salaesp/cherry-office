package app.oficina.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import java.nio.ByteBuffer
import java.util.UUID
import kotlin.concurrent.thread

/** Cómo va la llamada, para la pantalla (LlamadaActivity) y el aviso fijo. */
data class EstadoLlamada(val fase: Fase, val texto: String) {
    enum class Fase { CONECTANDO, ESCUCHANDO, PENSANDO, HABLANDO, TERMINADA, ERROR }
    val activa get() = fase != Fase.TERMINADA && fase != Fase.ERROR
}

/**
 * La llamada en vivo con GPT-Live, nativa: sigue con la pantalla apagada o mientras usás otra app, con el aviso fijo
 * «En llamada» y su botón para colgar. El audio va directo entre el teléfono y OpenAI por WebRTC; la oficina solo cambia
 * la oferta por la respuesta de OpenAI (POST /api/voz/live, la clave no sale de la compu). Lo que GPT-Live delega
 * (`session.delegation.created`) se le pasa a la oficina (POST /api/voz/llamada/pedido), que se lo da a la secretaria y
 * manda avances y resultado (GET /api/voz/llamada/esperar); acá solo se reenvían por el canal de la llamada. Es lo mismo
 * que hace la web (oficina/ui/conversacion.js, `iniciarLive`; backend/src/voz-llamada.ts).
 *
 * Todo lo que toca el estado corre en un solo hilo ([h]); la red, en hilos aparte que vuelven a él.
 */
class Llamada : Service() {
    private lateinit var hiloLlamada: HandlerThread
    private lateinit var h: Handler

    private var factory: PeerConnectionFactory? = null
    private var adm: JavaAudioDeviceModule? = null
    private var pc: PeerConnection? = null
    private var dc: DataChannel? = null
    private var api: Api? = null
    private var agente = ""
    private var nombre = "Secretaría"
    private val llamada = UUID.randomUUID().toString()
    @Volatile private var viva = false
    private var lista = false
    private var conectada = false

    // lo que pasa en la llamada (igual que en la web)
    private var hablaElla = false
    private var hablasVos = false
    private var pendientes = 0
    private var dicho = StringBuilder()
    private var ultDelta = 0L
    private var nEv = 0
    private val enEspera = ArrayList<JSONObject>()
    private var esperandoOficina = false
    private var desdeOficina = 0L

    private var audio: AudioManager? = null
    private var modoAntes = AudioManager.MODE_NORMAL
    private var tonos: ToneGenerator? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        hiloLlamada = HandlerThread("llamada").also { it.start() }
        h = Handler(hiloLlamada.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == COLGAR) { h.post { terminar(null) }; return START_NOT_STICKY }
        if (viva) return START_NOT_STICKY
        val p = Prefs(this)
        val base = p.base
        agente = intent?.getStringExtra(AGENTE) ?: p.secretariaId ?: ""
        nombre = p.secretariaNombre ?: "Secretaría"
        crearCanal(this)
        val tipo = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
        try {
            ServiceCompat.startForeground(this, ID_AVISO, aviso("Conectando…"), tipo)
        } catch (e: Exception) {
            // Android no deja usar el micrófono desde segundo plano: la llamada se empieza desde la pantalla de la llamada
            poner(EstadoLlamada.Fase.ERROR, "Android no dejó empezar la llamada. Abrila desde el ícono de la app.")
            stopSelf()
            return START_NOT_STICKY
        }
        if (base == null || agente.isEmpty()) {
            poner(EstadoLlamada.Fase.ERROR, if (base == null) "Primero vinculá la oficina." else "La oficina no tiene secretaría.")
            cerrarServicio()
            return START_NOT_STICKY
        }
        viva = true
        api = Api(base, p.token)
        poner(EstadoLlamada.Fase.CONECTANDO, "Conectando…")
        h.post { conectar() }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (viva) h.post { terminar(null) }
        h.postDelayed({ hiloLlamada.quitSafely() }, 1500)
        super.onDestroy()
    }

    // MARK: - Conexión

    private fun conectar() {
        prepararAudio()
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(applicationContext).createInitializationOptions())
        val m = JavaAudioDeviceModule.builder(applicationContext)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule()
        adm = m
        val f = PeerConnectionFactory.builder().setAudioDeviceModule(m).createPeerConnectionFactory()
        factory = f
        val conf = PeerConnection.RTCConfiguration(emptyList()).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val p = f.createPeerConnection(conf, observador) ?: return terminar("No pude preparar la llamada.")
        pc = p
        val mic = f.createAudioTrack("mic", f.createAudioSource(MediaConstraints()))
        p.addTrack(mic, listOf("oficina"))
        val canal = p.createDataChannel("oai-events", DataChannel.Init())
        dc = canal
        canal.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}
            override fun onStateChange() {}
            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining()).also { buffer.data.get(it) }
                val ev = try { JSONObject(String(bytes, Charsets.UTF_8)) } catch (_: Exception) { return }
                h.post { evento(ev) }
            }
        })
        p.createOffer(object : SdpSimple() {
            override fun onCreateSuccess(sdp: SessionDescription) {
                h.post {
                    pc?.setLocalDescription(object : SdpSimple() {
                        override fun onSetSuccess() {
                            // la oferta va completa (con los candidatos): se espera a que termine de juntarlos, 4 s como mucho
                            h.postDelayed({ mandarOferta() }, 4000)
                        }
                        override fun onSetFailure(error: String?) { h.post { terminar("No pude preparar la llamada.") } }
                    }, sdp)
                }
            }
            override fun onCreateFailure(error: String?) { h.post { terminar("No pude preparar la llamada.") } }
        }, MediaConstraints())
    }

    private var ofertaMandada = false
    private fun mandarOferta() {
        if (!viva || ofertaMandada) return
        val oferta = pc?.localDescription?.description ?: return terminar("No pude preparar la llamada.")
        ofertaMandada = true
        val a = api ?: return
        thread(name = "llamada-oferta") {
            val r = try {
                a.post("/api/voz/live", JSONObject().put("agente", agente).put("sdp", oferta), espera = 40_000)
            } catch (e: ErrorOficina) {
                h.post { terminar(e.message ?: "No pude abrir la llamada.") }
                return@thread
            }
            h.post {
                if (!viva) return@post
                pc?.setRemoteDescription(object : SdpSimple() {
                    override fun onSetFailure(error: String?) { h.post { terminar("OpenAI no aceptó la llamada.") } }
                }, SessionDescription(SessionDescription.Type.ANSWER, r.optString("sdp")))
            }
        }
    }

    private val observador = object : PeerConnection.Observer {
        override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {
            if (state == PeerConnection.IceGatheringState.COMPLETE) h.post { mandarOferta() }
        }
        override fun onIceCandidate(candidate: IceCandidate?) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
        override fun onAddStream(stream: MediaStream?) {}
        override fun onRemoveStream(stream: MediaStream?) {}
        override fun onDataChannel(channel: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState?) {
            h.post {
                when (state) {
                    PeerConnection.PeerConnectionState.CONNECTED -> conectada = true
                    PeerConnection.PeerConnectionState.FAILED -> terminar("Se cortó la conexión con OpenAI.")
                    PeerConnection.PeerConnectionState.DISCONNECTED -> h.postDelayed({
                        // a veces vuelve sola (cambio de wifi a datos): se espera un poco antes de cortar
                        if (viva && pc?.connectionState() == PeerConnection.PeerConnectionState.DISCONNECTED) terminar("Se cortó la conexión con OpenAI.")
                    }, 5000)
                    else -> {}
                }
            }
        }
    }

    // MARK: - Lo que pasa en la llamada

    private fun evento(ev: JSONObject) {
        if (!viva) return
        when (ev.optString("type")) {
            "session.started", "session.resumed" -> {
                if (!lista) { lista = true; tono() }
                actualizar()
            }
            "session.input_transcript.delta" -> {
                dicho.append(ev.optString("delta")); ultDelta = SystemClock.elapsedRealtime()
                if (!hablasVos) { hablasVos = true; actualizar() }
                h.removeCallbacks(callarVos); h.postDelayed(callarVos, 900)
            }
            "session.output_transcript.delta" -> {
                if (!hablaElla) { hablaElla = true; actualizar() }
                h.removeCallbacks(callarElla); h.postDelayed(callarElla, 1200)
            }
            "session.delegation.created" -> ev.optJSONObject("delegation")?.optString("id")?.takeIf { it.isNotEmpty() }?.let { delegar(it) }
            "session.closed" -> {
                val razon = ev.optString("reason")
                if (razon.isNotEmpty() && razon != "close_requested") terminar(if (razon == "expired") "La llamada llegó a su límite de tiempo." else "OpenAI cortó la llamada.")
            }
        }
    }
    private val callarVos = Runnable { hablasVos = false; actualizar(); soltarAvances() }
    private val callarElla = Runnable { hablaElla = false; actualizar(); soltarAvances() }

    private fun actualizar() {
        if (!viva || !lista) return
        when {
            hablaElla -> poner(EstadoLlamada.Fase.HABLANDO, "$nombre te está hablando…")
            pendientes > 0 && !hablasVos -> poner(EstadoLlamada.Fase.PENSANDO, "$nombre lo está viendo…")
            else -> poner(EstadoLlamada.Fase.ESCUCHANDO, "Te escucho…")
        }
    }

    /** La delegación llega mientras todavía se transcribe lo último que dijiste: se espera a que no llegue texto por 0,7 s (3 s máx.). */
    private fun delegar(id: String) {
        val t0 = SystemClock.elapsedRealtime()
        pendientes++; actualizar()
        fun esperar() {
            if (!viva) return
            val ahora = SystemClock.elapsedRealtime()
            if (ahora - t0 < 3000 && (ahora - ultDelta < 700 || (dicho.isBlank() && ahora - t0 < 1500))) { h.postDelayed({ esperar() }, 100); return }
            val pedido = dicho.toString().replace(Regex("\\s+"), " ").trim()
            dicho = StringBuilder()
            if (pedido.isEmpty()) {
                pendientes = maxOf(0, pendientes - 1)
                decir(id, "No llegué a entender el pedido. Pedile que lo repita.")
                actualizar()
                return
            }
            trabajar(id, pedido)
        }
        esperar()
    }

    /** El pedido lo trabaja la oficina: acá se le pasa y se devuelve por el canal lo que va mandando. */
    private fun trabajar(id: String, pedido: String) {
        val a = api ?: return
        thread(name = "llamada-pedido") {
            try {
                a.post("/api/voz/llamada/pedido", JSONObject().put("llamada", llamada).put("agente", agente).put("delegacion", id).put("pedido", pedido))
                h.post { escucharOficina() }
            } catch (e: ErrorOficina) {
                h.post {
                    pendientes = maxOf(0, pendientes - 1)
                    decir(id, "No pude pasarle esto a la oficina: ${e.message}")
                    actualizar()
                }
            }
        }
    }

    private fun escucharOficina() {
        if (esperandoOficina || !viva) return
        esperandoOficina = true
        val a = api ?: return
        thread(name = "llamada-oficina") {
            var seguir = true
            while (seguir && viva) {
                try {
                    val r = a.get("/api/voz/llamada/esperar", mapOf("llamada" to llamada, "desde" to desdeOficina.toString(), "ms" to "45000"), espera = 75_000)
                    val ms = r.optJSONArray("mensajes")
                    val nuevos = (0 until (ms?.length() ?: 0)).map { ms!!.getJSONObject(it) }
                    val hecho = java.util.concurrent.CountDownLatch(1)
                    h.post {
                        desdeOficina = maxOf(desdeOficina, r.optLong("ultimo"))
                        nuevos.forEach { recibir(it) }
                        seguir = pendientes > 0 || enEspera.isNotEmpty()
                        if (!seguir) esperandoOficina = false
                        hecho.countDown()
                    }
                    hecho.await()
                } catch (e: ErrorOficina) {
                    if (e.status == 404) { h.post { esperandoOficina = false }; return@thread }
                    try { Thread.sleep(2000) } catch (_: InterruptedException) { break }
                }
            }
            h.post { esperandoOficina = false }
        }
    }

    private fun recibir(m: JSONObject) {
        val del = m.optString("delegacion")
        if (!viva || del.isEmpty()) return
        val texto = m.optString("texto")
        when {
            m.optString("tipo") == "saber" -> saber(del, texto)
            m.optBoolean("avance") -> { enEspera.removeAll { it.optString("delegacion") == del }; enEspera.add(m); soltarAvances() }
            else -> { enEspera.removeAll { it.optString("delegacion") == del }; decir(del, texto) }
        }
        if (m.optBoolean("fin")) pendientes = maxOf(0, pendientes - 1)
        actualizar()
    }

    /** Un «sigo con eso» no se dice encima de nadie: espera a que callen. */
    private fun soltarAvances() {
        if (!viva || enEspera.isEmpty() || hablaElla || hablasVos) return
        val m = enEspera.removeAt(0)
        decir(m.optString("delegacion"), m.optString("texto"))
    }

    private fun enviar(o: JSONObject) {
        val c = dc ?: return
        if (c.state() != DataChannel.State.OPEN) return
        o.put("event_id", "app_" + (++nEv))
        c.send(DataChannel.Buffer(ByteBuffer.wrap(o.toString().toByteArray(Charsets.UTF_8)), false))
    }
    private fun decir(id: String, texto: String) = enviar(JSONObject().put("type", "session.commentary.append").put("delegation_id", id).put("content", texto.take(MAX)))
    private fun saber(id: String, texto: String) = enviar(JSONObject().put("type", "session.thinking.append").put("delegation_id", id).put("content", texto.take(MAX)))

    // MARK: - Audio

    /** Modo llamada (cancelación de eco del teléfono) por los auriculares si hay, si no por el parlante. */
    private fun prepararAudio() {
        val am = getSystemService(AUDIO_SERVICE) as AudioManager
        audio = am
        modoAntes = am.mode
        am.mode = AudioManager.MODE_IN_COMMUNICATION
        if (Build.VERSION.SDK_INT >= 31) {
            val orden = listOf(
                AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
            )
            val disp = am.availableCommunicationDevices
            orden.firstNotNullOfOrNull { t -> disp.firstOrNull { it.type == t } }?.let { am.setCommunicationDevice(it) }
        } else {
            parlanteViejo(am, true)
        }
    }

    /** Android 11 o menos: el parlante, salvo que haya auriculares. */
    @Suppress("DEPRECATION")
    private fun parlanteViejo(am: AudioManager, prender: Boolean) {
        am.isSpeakerphoneOn = prender && !am.isWiredHeadsetOn && !am.isBluetoothScoOn
    }

    private fun soltarAudio() {
        val am = audio ?: return
        if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice() else parlanteViejo(am, false)
        am.mode = modoAntes
        audio = null
    }

    /** El tonito de «ya te escucho», como en la web. */
    private fun tono() {
        try {
            val t = tonos ?: ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60).also { tonos = it }
            t.startTone(ToneGenerator.TONE_PROP_BEEP2, 180)
        } catch (_: Exception) {}
    }

    // MARK: - Fin

    private fun terminar(error: String?) {
        if (!viva) { cerrarServicio(); return }
        viva = false
        h.removeCallbacksAndMessages(null)
        // que OpenAI cierre la sesión (deja de cobrar) antes de soltar la conexión
        try {
            dc?.takeIf { it.state() == DataChannel.State.OPEN }?.send(DataChannel.Buffer(ByteBuffer.wrap("""{"type":"session.close","event_id":"app_cerrar"}""".toByteArray()), false))
        } catch (_: Exception) {}
        api?.let { a -> thread(name = "llamada-colgar") { try { a.post("/api/voz/llamada/colgar", JSONObject().put("llamada", llamada)) } catch (_: ErrorOficina) {} } }
        h.postDelayed({
            try { dc?.unregisterObserver(); dc?.close(); dc?.dispose() } catch (_: Exception) {}
            try { pc?.close(); pc?.dispose() } catch (_: Exception) {}
            try { factory?.dispose() } catch (_: Exception) {}
            try { adm?.release() } catch (_: Exception) {}
            dc = null; pc = null; factory = null; adm = null
            try { tonos?.release() } catch (_: Exception) {}
            tonos = null
            soltarAudio()
        }, 400)
        poner(if (error == null) EstadoLlamada.Fase.TERMINADA else EstadoLlamada.Fase.ERROR, error ?: "Llamada terminada")
        cerrarServicio()
    }

    private fun cerrarServicio() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun poner(fase: EstadoLlamada.Fase, texto: String) {
        val nuevo = EstadoLlamada(fase, texto)
        if (estado.value == nuevo) return
        estado.value = nuevo
        if (nuevo.activa) notificar(aviso(texto))
    }

    // MARK: - Aviso fijo

    private fun aviso(texto: String): Notification {
        val colgar = PendingIntent.getService(this, 1, Intent(this, Llamada::class.java).setAction(COLGAR), PendingIntent.FLAG_IMMUTABLE)
        val abrir = PendingIntent.getActivity(this, 2, Intent(this, LlamadaActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val persona = Person.Builder().setName(nombre).setImportant(true).build()
        return NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_aviso)
            .setContentTitle("En llamada con $nombre")
            .setContentText(texto)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(abrir)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(persona, colgar))
            .build()
    }

    private fun notificar(n: Notification) {
        try { (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(ID_AVISO, n) } catch (_: SecurityException) {}
    }

    /** SdpObserver con todo vacío, para sobrescribir solo lo que hace falta. */
    private open class SdpSimple : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {}
        override fun onSetFailure(error: String?) {}
    }

    companion object {
        const val AGENTE = "agente"
        const val COLGAR = "app.oficina.android.COLGAR"
        private const val CANAL = "llamada"
        private const val ID_AVISO = 7301
        /** GPT-Live acepta hasta 500 tokens por mensaje: se corta con margen (como la web). */
        private const val MAX = 1200

        private val estado = MutableStateFlow(EstadoLlamada(EstadoLlamada.Fase.TERMINADA, ""))
        val estadoActual: StateFlow<EstadoLlamada> get() = estado

        fun empezar(ctx: Context) {
            estado.value = EstadoLlamada(EstadoLlamada.Fase.CONECTANDO, "Conectando…")
            ContextCompat.startForegroundService(ctx, Intent(ctx, Llamada::class.java))
        }

        fun colgar(ctx: Context) {
            ctx.startService(Intent(ctx, Llamada::class.java).setAction(COLGAR))
        }

        private fun crearCanal(ctx: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CANAL, "Llamada con la secretaría", NotificationManager.IMPORTANCE_LOW).apply {
                description = "El aviso fijo mientras estás en una llamada en vivo"
                setSound(null, null)
            })
        }
    }
}
