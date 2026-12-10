package app.oficina.android

import android.os.SystemClock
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
import kotlin.concurrent.thread

/**
 * La llamada con GPT-Live (Ajustes › Voz): el audio va directo entre el teléfono y OpenAI por WebRTC; la oficina solo cambia la
 * oferta por la respuesta de OpenAI (POST /api/voz/live, la clave no sale de la compu). Lo que GPT-Live delega
 * (`session.delegation.created`) va a la oficina, y lo que ella manda vuelve por el canal de la llamada. Es lo mismo que hace la
 * web (oficina/ui/conversacion.js, `iniciarLive`).
 */
class MotorLive(private val l: Llamante) : MotorLlamada {
    private val h get() = l.h

    private var factory: PeerConnectionFactory? = null
    private var adm: JavaAudioDeviceModule? = null
    private var pc: PeerConnection? = null
    private var dc: DataChannel? = null
    private var mic: org.webrtc.AudioTrack? = null
    private var vivo = true
    private var silenciado = false
    private var lista = false

    // lo que pasa en la llamada (igual que en la web)
    override var hablaElla = false; private set
    override var hablasVos = false; private set
    private var dicho = StringBuilder()
    private var ultDelta = 0L
    private var nEv = 0
    private val enEspera = ArrayList<JSONObject>()

    // MARK: - Conexión

    override fun conectar() {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(l.ctx.applicationContext).createInitializationOptions())
        val m = JavaAudioDeviceModule.builder(l.ctx.applicationContext)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule()
        adm = m
        val f = PeerConnectionFactory.builder().setAudioDeviceModule(m).createPeerConnectionFactory()
        factory = f
        val conf = PeerConnection.RTCConfiguration(emptyList()).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val p = f.createPeerConnection(conf, observador) ?: return l.cortar("No pude preparar la llamada.")
        pc = p
        val pista = f.createAudioTrack("mic", f.createAudioSource(MediaConstraints()))
        mic = pista
        pista.setEnabled(!silenciado)
        p.addTrack(pista, listOf("oficina"))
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
                        override fun onSetFailure(error: String?) { h.post { l.cortar("No pude preparar la llamada.") } }
                    }, sdp)
                }
            }
            override fun onCreateFailure(error: String?) { h.post { l.cortar("No pude preparar la llamada.") } }
        }, MediaConstraints())
    }

    private var ofertaMandada = false
    private fun mandarOferta() {
        if (!vivo || ofertaMandada) return
        val oferta = pc?.localDescription?.description ?: return l.cortar("No pude preparar la llamada.")
        ofertaMandada = true
        val a = l.api
        thread(name = "llamada-oferta") {
            val r = try {
                a.post("/api/voz/live", JSONObject().put("agente", l.agente).put("sdp", oferta), espera = 40_000)
            } catch (e: ErrorOficina) {
                h.post { l.cortar(e.message ?: "No pude abrir la llamada.") }
                return@thread
            }
            h.post {
                if (!vivo) return@post
                pc?.setRemoteDescription(object : SdpSimple() {
                    override fun onSetFailure(error: String?) { h.post { l.cortar("OpenAI no aceptó la llamada.") } }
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
                if (!vivo) return@post
                when (state) {
                    PeerConnection.PeerConnectionState.FAILED -> l.cortar("Se cortó la conexión con OpenAI.")
                    PeerConnection.PeerConnectionState.DISCONNECTED -> h.postDelayed({
                        // a veces vuelve sola (cambio de wifi a datos): se espera un poco antes de cortar
                        if (vivo && pc?.connectionState() == PeerConnection.PeerConnectionState.DISCONNECTED) l.cortar("Se cortó la conexión con OpenAI.")
                    }, 5000)
                    else -> {}
                }
            }
        }
    }

    // MARK: - Lo que pasa en la llamada

    private fun evento(ev: JSONObject) {
        if (!vivo) return
        when (ev.optString("type")) {
            "session.started", "session.resumed" -> {
                if (!lista) { lista = true; l.lista() }
                l.cambio()
            }
            "session.input_transcript.delta" -> {
                dicho.append(ev.optString("delta")); ultDelta = SystemClock.elapsedRealtime()
                if (!hablasVos) { hablasVos = true; l.cambio() }
                h.removeCallbacks(callarVos); h.postDelayed(callarVos, 900)
            }
            "session.output_transcript.delta" -> {
                if (!hablaElla) { hablaElla = true; l.cambio() }
                h.removeCallbacks(callarElla); h.postDelayed(callarElla, 1200)
            }
            "session.delegation.created" -> ev.optJSONObject("delegation")?.optString("id")?.takeIf { it.isNotEmpty() }?.let { delegar(it) }
            "session.closed" -> {
                val razon = ev.optString("reason")
                if (razon.isNotEmpty() && razon != "close_requested") l.cortar(if (razon == "expired") "La llamada llegó a su límite de tiempo." else "OpenAI cortó la llamada.")
            }
        }
    }
    private val callarVos = Runnable { hablasVos = false; l.cambio(); soltarAvances() }
    private val callarElla = Runnable { hablaElla = false; l.cambio(); soltarAvances() }

    /** La delegación llega mientras todavía se transcribe lo último que dijiste: se espera a que no llegue texto por 0,7 s (3 s máx.). */
    private fun delegar(id: String) {
        val t0 = SystemClock.elapsedRealtime()
        fun esperar() {
            if (!vivo) return
            val ahora = SystemClock.elapsedRealtime()
            if (ahora - t0 < 3000 && (ahora - ultDelta < 700 || (dicho.isBlank() && ahora - t0 < 1500))) { h.postDelayed({ esperar() }, 100); return }
            val pedido = dicho.toString().replace(Regex("\\s+"), " ").trim()
            dicho = StringBuilder()
            if (pedido.isEmpty()) { decir(id, "No llegué a entender el pedido. Pedile que lo repita."); return }
            l.trabajar(id, pedido)
        }
        esperar()
    }

    override fun deLaOficina(m: JSONObject) {
        val del = m.optString("delegacion")
        val texto = m.optString("texto")
        when {
            m.optString("tipo") == "saber" -> saber(del, texto)
            m.optBoolean("avance") -> { enEspera.removeAll { it.optString("delegacion") == del }; enEspera.add(m); soltarAvances() }
            else -> { enEspera.removeAll { it.optString("delegacion") == del }; decir(del, texto) }
        }
    }

    override fun fallo(id: String, error: String) = decir(id, "No pude pasarle esto a la oficina: $error")

    /** Un «sigo con eso» no se dice encima de nadie: espera a que callen. */
    private fun soltarAvances() {
        if (!vivo || enEspera.isEmpty() || hablaElla || hablasVos) return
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

    override fun silenciar(si: Boolean) {
        silenciado = si
        mic?.setEnabled(!si)
    }

    // MARK: - Fin

    override fun cerrar() {
        if (!vivo) return
        vivo = false
        // que OpenAI cierre la sesión (deja de cobrar) antes de soltar la conexión
        try {
            dc?.takeIf { it.state() == DataChannel.State.OPEN }?.send(DataChannel.Buffer(ByteBuffer.wrap("""{"type":"session.close","event_id":"app_cerrar"}""".toByteArray()), false))
        } catch (_: Exception) {}
        h.postDelayed({
            try { dc?.unregisterObserver(); dc?.close(); dc?.dispose() } catch (_: Exception) {}
            try { pc?.close(); pc?.dispose() } catch (_: Exception) {}
            try { factory?.dispose() } catch (_: Exception) {}
            try { adm?.release() } catch (_: Exception) {}
            dc = null; pc = null; factory = null; adm = null
        }, 400)
    }

    /** SdpObserver con todo vacío, para sobrescribir solo lo que hace falta. */
    private open class SdpSimple : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {}
        override fun onSetFailure(error: String?) {}
    }

    private companion object {
        /** GPT-Live acepta hasta 500 tokens por mensaje: se corta con margen (como la web). */
        const val MAX = 1200
    }
}
