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
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import java.util.UUID
import kotlin.concurrent.thread

/** Por dónde suena la llamada. */
enum class Ruta { AURICULAR, ALTAVOZ, BLUETOOTH, CABLE }

/** Cómo va la llamada, para la pantalla (LlamadaActivity) y el aviso fijo: la fase, si el micrófono está silenciado, por
 *  dónde suena y si hay un auricular Bluetooth para elegir. */
data class EstadoLlamada(
    val fase: Fase,
    val texto: String,
    val silenciado: Boolean = false,
    val ruta: Ruta = Ruta.AURICULAR,
    val bluetooth: Boolean = false,
) {
    enum class Fase { CONECTANDO, ESCUCHANDO, PENSANDO, HABLANDO, TERMINADA, ERROR }
    val activa get() = fase != Fase.TERMINADA && fase != Fase.ERROR
}

/**
 * La llamada en vivo con la secretaría, nativa: sigue con la pantalla apagada o mientras usás otra app, con el aviso fijo
 * «En llamada» y su botón para colgar. Hay dos maneras de hablar con la voz, la que esté elegida en Ajustes › Voz: GPT-Live
 * por WebRTC (MotorLive.kt) o Gemini Live por WebSocket (MotorGemini.kt). Lo demás es de los dos y vive acá: la pantalla, el
 * aviso, por dónde suena, y lo que se le pasa a la oficina: lo que la voz delega va a POST /api/voz/llamada/pedido, que se lo
 * da a la secretaria y manda avances y resultado (GET /api/voz/llamada/esperar), y el motor se los devuelve a la voz. Es lo
 * mismo que hace la web (oficina/ui/conversacion.js, `iniciarLive` e `iniciarGemini`; backend/src/voz-llamada.ts).
 *
 * Todo lo que toca el estado corre en un solo hilo ([h]); la red, en hilos aparte que vuelven a él.
 */
class Llamada : Service() {
    private lateinit var hiloLlamada: HandlerThread
    private lateinit var h: Handler

    private var motor: MotorLlamada? = null
    private var api: Api? = null
    private var agente = ""
    private var nombre = "Secretaría"
    private val llamada = UUID.randomUUID().toString()
    @Volatile private var viva = false
    private var lista = false

    // los pedidos que la oficina está trabajando
    private var pendientes = 0
    private var esperandoOficina = false
    private var desdeOficina = 0L

    private var audio: AudioManager? = null
    private var silenciado = false
    /** cuándo empezó a hablarse (no mientras conecta): el reloj del aviso y de la pastilla de arriba */
    private var inicio = 0L
    private var ruta = Ruta.AURICULAR
    private var hayBluetooth = false
    private var fase = EstadoLlamada.Fase.CONECTANDO
    private var texto = ""
    private var proximidad: PowerManager.WakeLock? = null
    private var modoAntes = AudioManager.MODE_NORMAL
    private var tonos: ToneGenerator? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        hiloLlamada = HandlerThread("llamada").also { it.start() }
        h = Handler(hiloLlamada.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            COLGAR -> { h.post { terminar(null) }; return START_NOT_STICKY }
            SILENCIAR -> { h.post { if (viva) silenciar(!silenciado) else stopSelf() }; return START_NOT_STICKY }
            ALTAVOZ -> { h.post { if (viva) ponerRuta(if (ruta == Ruta.ALTAVOZ) rutaCerca() else Ruta.ALTAVOZ) else stopSelf() }; return START_NOT_STICKY }
            BLUETOOTH -> { h.post { if (viva) ponerRuta(if (ruta == Ruta.BLUETOOTH) rutaCerca(sinBluetooth = true) else Ruta.BLUETOOTH) else stopSelf() }; return START_NOT_STICKY }
        }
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

    /** Lo que el motor ve de la llamada. */
    private val llamante = object : Llamante {
        override val h get() = this@Llamada.h
        override val ctx get() = this@Llamada
        override val api get() = this@Llamada.api!!
        override val agente get() = this@Llamada.agente
        override fun lista() { if (viva && !lista) { lista = true; tono(); actualizar() } }
        override fun cambio() = actualizar()
        override fun trabajar(id: String, pedido: String) = this@Llamada.trabajar(id, pedido)
        override fun cortar(error: String) = terminar(error)
    }

    /** Qué llamada está elegida en Ajustes › Voz (GET /api/voz → vivo.efectiva), y con ella, el motor. */
    private fun conectar() {
        prepararAudio()
        val a = api ?: return
        thread(name = "llamada-motor") {
            val e = try {
                a.get("/api/voz").optJSONObject("vivo")?.optJSONObject("efectiva") ?: JSONObject()
            } catch (x: ErrorOficina) {
                h.post { terminar(x.message ?: "No llego a la oficina.") }
                return@thread
            }
            h.post {
                if (!viva) return@post
                val m = e.optString("motor")
                val falta = e.optString("falta")
                when {
                    m == "apagada" || m.isEmpty() -> terminar("La conversación en vivo está apagada (Ajustes › Voz).")
                    m != "live" && m != "gemini" -> terminar("Desde la app se llama con GPT-Live o con Gemini: elegí una en Ajustes › Voz.")
                    falta.isNotEmpty() -> terminar(falta)
                    else -> {
                        val mo = if (m == "gemini") MotorGemini(llamante) else MotorLive(llamante)
                        motor = mo
                        mo.silenciar(silenciado)
                        mo.conectar()
                    }
                }
            }
        }
    }

    // MARK: - Lo que pasa en la llamada

    private fun actualizar() {
        if (!viva || !lista) return
        val m = motor ?: return
        when {
            m.hablaElla -> poner(EstadoLlamada.Fase.HABLANDO, "$nombre te está hablando…")
            pendientes > 0 && !m.hablasVos -> poner(EstadoLlamada.Fase.PENSANDO, "$nombre lo está viendo…")
            else -> poner(EstadoLlamada.Fase.ESCUCHANDO, "Te escucho…")
        }
    }

    /** El pedido lo trabaja la oficina: acá se le pasa, y lo que va mandando se le da al motor. */
    private fun trabajar(id: String, pedido: String) {
        val a = api ?: return
        pendientes++; actualizar()
        thread(name = "llamada-pedido") {
            try {
                a.post("/api/voz/llamada/pedido", JSONObject().put("llamada", llamada).put("agente", agente).put("delegacion", id).put("pedido", pedido))
                h.post { escucharOficina() }
            } catch (e: ErrorOficina) {
                h.post {
                    if (!viva) return@post
                    pendientes = maxOf(0, pendientes - 1)
                    motor?.fallo(id, e.message ?: "no contestó")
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
                        seguir = pendientes > 0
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
        if (!viva || m.optString("delegacion").isEmpty()) return
        if (m.optBoolean("fin")) pendientes = maxOf(0, pendientes - 1)
        motor?.deLaOficina(m)
        actualizar()
    }

    // MARK: - Audio

    /**
     * Como una llamada: modo llamada (cancelación de eco del teléfono) y por el auricular del teléfono, salvo que haya
     * auriculares Bluetooth o con cable. Por el auricular, acercar el teléfono a la oreja apaga la pantalla. Si en plena
     * llamada se conecta o se saca un auricular, el sonido se pasa solo.
     */
    private fun prepararAudio() {
        val am = getSystemService(AUDIO_SERVICE) as AudioManager
        audio = am
        modoAntes = am.mode
        am.mode = AudioManager.MODE_IN_COMMUNICATION
        am.registerAudioDeviceCallback(cambiosDeAuriculares, h)
        ponerRuta(rutaCerca())
    }

    private val cambiosDeAuriculares = object : android.media.AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            if (!viva) return
            // se conectó un auricular: la llamada se pasa a él
            if (added.any { rutaDe(it.type) == Ruta.BLUETOOTH || rutaDe(it.type) == Ruta.CABLE }) ponerRuta(rutaCerca()) else publicar()
        }
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            if (!viva) return
            if (removed.any { rutaDe(it.type) == ruta }) ponerRuta(rutaCerca()) else publicar()
        }
    }

    private fun rutaDe(tipo: Int): Ruta? = when (tipo) {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> Ruta.AURICULAR
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> Ruta.ALTAVOZ
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> Ruta.BLUETOOTH
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> Ruta.CABLE
        else -> if (Build.VERSION.SDK_INT >= 31 && tipo == AudioDeviceInfo.TYPE_BLE_HEADSET) Ruta.BLUETOOTH else null
    }

    /** Los aparatos por donde puede sonar ahora la llamada. */
    private fun disponibles(): List<AudioDeviceInfo> {
        val am = audio ?: return emptyList()
        return if (Build.VERSION.SDK_INT >= 31) am.availableCommunicationDevices else am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
    }

    /** Lo que no es el altavoz: el Bluetooth, si hay; si no, los de cable; si no, el auricular del teléfono. */
    private fun rutaCerca(sinBluetooth: Boolean = false): Ruta {
        val hay = disponibles().mapNotNull { rutaDe(it.type) }.toSet()
        return when {
            !sinBluetooth && Ruta.BLUETOOTH in hay -> Ruta.BLUETOOTH
            Ruta.CABLE in hay -> Ruta.CABLE
            else -> Ruta.AURICULAR
        }
    }

    private fun ponerRuta(r: Ruta) {
        val am = audio ?: return
        val disp = disponibles()
        if (Build.VERSION.SDK_INT >= 31) {
            val d = disp.firstOrNull { rutaDe(it.type) == r } ?: disp.firstOrNull { rutaDe(it.type) == Ruta.AURICULAR }
            if (d != null) am.setCommunicationDevice(d)
            ruta = d?.let { rutaDe(it.type) } ?: r
        } else {
            rutaVieja(am, r)
            ruta = r
        }
        // por el auricular del teléfono, acercarlo a la oreja apaga la pantalla (como en una llamada)
        if (ruta == Ruta.AURICULAR) prenderProximidad() else soltarProximidad()
        publicar()
    }

    /** Android 11 o menos: altavoz y Bluetooth a la antigua. */
    @Suppress("DEPRECATION")
    private fun rutaVieja(am: AudioManager, r: Ruta) {
        am.isSpeakerphoneOn = r == Ruta.ALTAVOZ
        if (r == Ruta.BLUETOOTH) { am.startBluetoothSco(); am.isBluetoothScoOn = true }
        else if (am.isBluetoothScoOn) { am.isBluetoothScoOn = false; am.stopBluetoothSco() }
    }

    private fun prenderProximidad() {
        if (proximidad?.isHeld == true) return
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (!pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return
        proximidad = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "oficina:llamada").also { it.acquire(4 * 60 * 60_000L) }
    }

    private fun soltarProximidad() {
        try { proximidad?.takeIf { it.isHeld }?.release() } catch (_: Exception) {}
        proximidad = null
    }

    private fun silenciar(si: Boolean) {
        if (!viva) return
        silenciado = si
        motor?.silenciar(si)
        publicar()
        if (estado.value.activa) notificar(aviso(texto))
    }

    private fun soltarAudio() {
        soltarProximidad()
        val am = audio ?: return
        try { am.unregisterAudioDeviceCallback(cambiosDeAuriculares) } catch (_: Exception) {}
        if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice() else rutaVieja(am, Ruta.AURICULAR)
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
        // que la voz cierre la sesión (deja de cobrar) antes de soltar la conexión
        motor?.cerrar()
        motor = null
        api?.let { a -> thread(name = "llamada-colgar") { try { a.post("/api/voz/llamada/colgar", JSONObject().put("llamada", llamada)) } catch (_: ErrorOficina) {} } }
        h.postDelayed({
            try { tonos?.release() } catch (_: Exception) {}
            tonos = null
            soltarAudio()
        }, 500)
        poner(if (error == null) EstadoLlamada.Fase.TERMINADA else EstadoLlamada.Fase.ERROR, error ?: "Llamada terminada")
        cerrarServicio()
    }

    private fun cerrarServicio() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun poner(fase: EstadoLlamada.Fase, texto: String) {
        val cambia = fase != this.fase || texto != this.texto
        this.fase = fase; this.texto = texto
        if (inicio == 0L && fase in listOf(EstadoLlamada.Fase.ESCUCHANDO, EstadoLlamada.Fase.PENSANDO, EstadoLlamada.Fase.HABLANDO)) inicio = System.currentTimeMillis()
        // el motor avisa a cada rato (Gemini, con cada pedazo de audio): solo se publica si cambió algo
        if (cambia) publicar()
        if (cambia && estado.value.activa) notificar(aviso(texto))
    }

    private fun publicar() {
        hayBluetooth = disponibles().any { rutaDe(it.type) == Ruta.BLUETOOTH }
        estado.value = EstadoLlamada(fase, texto, silenciado, ruta, hayBluetooth)
    }

    // MARK: - Aviso fijo

    private fun aviso(texto: String): Notification {
        val colgar = PendingIntent.getService(this, 1, Intent(this, Llamada::class.java).setAction(COLGAR), PendingIntent.FLAG_IMMUTABLE)
        val abrir = PendingIntent.getActivity(this, 2, Intent(this, LlamadaActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val silenciar = PendingIntent.getService(this, 3, Intent(this, Llamada::class.java).setAction(SILENCIAR), PendingIntent.FLAG_IMMUTABLE)
        val persona = Person.Builder().setName(nombre).setImportant(true).build()
        val b = NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_aviso)
            .setContentTitle("En llamada con $nombre")
            .setContentText(texto)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(abrir)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(persona, colgar))
            .addAction(0, if (silenciado) "Activar micrófono" else "Silenciar", silenciar)
        // lo que va durando, en el aviso y en la pastilla verde de arriba (Android 16 la destaca como Live Update)
        if (inicio > 0) b.setWhen(inicio).setShowWhen(true).setUsesChronometer(true)
        // verde de llamada: es un servicio en primer plano, así que Android sí pinta el fondo
        return EnCurso.destacar(b, 0xFF3B7A4B.toInt()).build()
    }

    private fun notificar(n: Notification) {
        try { (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(ID_AVISO, n) } catch (_: SecurityException) {}
    }

    companion object {
        const val AGENTE = "agente"
        const val COLGAR = "app.oficina.android.COLGAR"
        private const val SILENCIAR = "app.oficina.android.SILENCIAR"
        private const val ALTAVOZ = "app.oficina.android.ALTAVOZ"
        private const val BLUETOOTH = "app.oficina.android.BLUETOOTH"
        private const val CANAL = "llamada"
        private const val ID_AVISO = 7301

        private val estado = MutableStateFlow(EstadoLlamada(EstadoLlamada.Fase.TERMINADA, ""))
        val estadoActual: StateFlow<EstadoLlamada> get() = estado

        fun empezar(ctx: Context) {
            estado.value = EstadoLlamada(EstadoLlamada.Fase.CONECTANDO, "Conectando…")
            ContextCompat.startForegroundService(ctx, Intent(ctx, Llamada::class.java))
        }

        fun colgar(ctx: Context) {
            ctx.startService(Intent(ctx, Llamada::class.java).setAction(COLGAR))
        }

        /** Los botones de la pantalla de la llamada (solo con la llamada en curso). */
        fun silenciar(ctx: Context) = ctx.startService(Intent(ctx, Llamada::class.java).setAction(SILENCIAR))
        fun altavoz(ctx: Context) = ctx.startService(Intent(ctx, Llamada::class.java).setAction(ALTAVOZ))
        fun bluetooth(ctx: Context) = ctx.startService(Intent(ctx, Llamada::class.java).setAction(BLUETOOTH))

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
