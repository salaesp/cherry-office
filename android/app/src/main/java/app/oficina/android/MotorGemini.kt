package app.oficina.android

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.util.Base64
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * La llamada con Gemini Live (Ajustes › Voz). No hay WebRTC: la oficina da un token efímero con la sesión fija adentro
 * (POST /api/voz/gemini; la clave no sale de la compu) y el teléfono abre el WebSocket directo a Google. El audio va a mano:
 * el micrófono en PCM de 16 bits a 16 kHz, de a 40 ms, y lo que habla Gemini (PCM a 24 kHz) a un AudioTrack que se vacía si
 * la interrumpís. Es lo mismo que hace la web (oficina/ui/conversacion.js, `iniciarGemini`; oficina/ui/gemini-vivo.js):
 *
 * - Cuando hace falta algo de la oficina, Gemini llama a `trabajar_en_la_oficina` sin quedarse callada; el pedido (lo que dijiste
 *   desde el último pedido) lo trabaja la oficina como con GPT-Live.
 * - Lo que la oficina va haciendo le llega en silencio (`clientContent` sin cerrar el turno: lo sabe por si le preguntás), un
 *   avance hablado si tarda, y al final el resultado como respuesta de la herramienta.
 * - La conexión dura ~10 minutos: con `goAway` (o un corte) se abre otra con el último `handle` y sigue la misma charla.
 */
class MotorGemini(private val l: Llamante) : MotorLlamada {
    private val h get() = l.h
    private val cliente = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    /** La conexión que vale (ya confirmada por Gemini); null mientras se abre o se reabre. */
    @Volatile private var conexion: Conexion? = null
    @Volatile private var vivo = true
    @Volatile private var silenciado = false
    private var handle = ""
    private var reconectando = false
    private var generando = false
    private var dicho = StringBuilder()
    /** id → nombre de las llamadas a la herramienta que esperan su resultado (las canceladas no están) */
    private val porCerrar = HashMap<String, String>()
    private val porContar = ArrayList<String>()
    private val porSaber = ArrayList<String>()
    private var mic: Microfono? = null
    private var parl: Parlante? = null

    override var hablasVos = false; private set
    override val hablaElla get() = parl?.hablando == true

    // MARK: - Conexión

    override fun conectar() {
        parl = Parlante { h.post { if (vivo) { l.cambio(); soltarContexto() } } }
        abrir({ c ->
            conexion = c
            val m = Microfono { pcm -> mandarAudio(pcm) }
            if (!m.abrir()) { l.cortar("No pude usar el micrófono."); return@abrir }
            mic = m
            l.lista()
            l.cambio()
        }, { error -> l.cortar(error) })
    }

    /** Pide el token a la oficina (con el `handle`, para seguir la misma charla) y abre el WebSocket. */
    private fun abrir(alListo: (Conexion) -> Unit, alFallar: (String) -> Unit) {
        val cuerpo = JSONObject().put("agente", l.agente)
        if (handle.isNotEmpty()) cuerpo.put("handle", handle)
        thread(name = "gemini-token") {
            val r = try {
                l.api.post("/api/voz/gemini", cuerpo, espera = 30_000)
            } catch (e: ErrorOficina) {
                h.post { if (vivo) alFallar(e.message ?: "No pude abrir la llamada.") }
                return@thread
            }
            h.post {
                if (!vivo) return@post
                val setup = r.optJSONObject("setup")
                val url = r.optString("url")
                if (setup == null || url.isEmpty() || r.optString("token").isEmpty()) return@post alFallar("La oficina no mandó la sesión de Gemini.")
                // al atender (no al reconectar: ahí no viene `saludo`), saluda a quien llama por su nombre, para que se note que conectó
                val saludo = r.optString("saludo")
                Conexion(url + "?access_token=" + URLEncoder.encode(r.optString("token"), "UTF-8"), setup, { c ->
                    alListo(c)
                    if (saludo.isNotEmpty() && vivo) {
                        val turno = JSONObject().put("role", "user").put("parts", JSONArray().put(JSONObject().put("text", saludo)))
                        c.enviar(JSONObject().put("clientContent", JSONObject().put("turns", JSONArray().put(turno)).put("turnComplete", true)).toString())
                    }
                }, alFallar)
            }
        }
    }

    /** Un WebSocket con Gemini: manda la sesión al abrir y avisa cuando Gemini la confirma (`setupComplete`). */
    private inner class Conexion(url: String, private val setup: JSONObject, private val alListo: (Conexion) -> Unit, private val alFallar: (String) -> Unit) {
        private var lista = false
        private var cerrada = false
        private val vence = Runnable { if (!lista) { cerrar(); alFallar("Gemini no contestó.") } }
        private val ws: WebSocket = cliente.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(JSONObject().put("setup", setup).toString()) }
            override fun onMessage(webSocket: WebSocket, text: String) = recibido(text)
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = recibido(bytes.utf8())
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); h.post { cortada(reason) } }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { h.post { cortada(reason) } }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { h.post { cortada(t.message ?: "") } }
        })

        init { h.postDelayed(vence, 15_000) }

        fun enviar(texto: String) { if (!cerrada) ws.send(texto) }

        fun cerrar() {
            if (cerrada) return
            cerrada = true
            h.removeCallbacks(vence)
            try { ws.close(1000, null) } catch (_: Exception) {}
        }

        /** Los mensajes de Gemini llegan como texto o como binario (JSON igual). Se leen fuera del hilo de la llamada. */
        private fun recibido(texto: String) {
            val m = try { JSONObject(texto) } catch (_: Exception) { return }
            h.post {
                if (!vivo || cerrada) return@post
                if (!lista) {
                    if (m.has("setupComplete")) { lista = true; h.removeCallbacks(vence); alListo(this) }
                    return@post
                }
                if (conexion === this) mensaje(m)
            }
        }

        private fun cortada(motivo: String) {
            if (cerrada) return
            cerrada = true
            h.removeCallbacks(vence)
            if (!vivo) return
            if (!lista) { alFallar("Gemini cortó la conexión" + (if (motivo.isNotBlank()) ": $motivo" else "") + "."); return }
            if (conexion === this && !reconectando) reconectar()
        }
    }

    /** Se cortó la conexión (cada ~10 minutos, o la red): se abre otra con el último handle y sigue la misma charla. */
    private fun reconectar() {
        if (!vivo || reconectando) return
        if (handle.isEmpty()) return l.cortar("Se cortó la llamada con Gemini.")
        reconectando = true
        val vieja = conexion
        conexion = null
        abrir({ c -> reconectando = false; conexion = c; vieja?.cerrar(); soltarContexto() },
            { _ -> reconectando = false; l.cortar("Se cortó la llamada con Gemini.") })
    }

    private fun enviar(o: JSONObject) { conexion?.enviar(o.toString()) }

    /** Del hilo del micrófono. Silenciado va silencio (y no nada): así Gemini nota que dejaste de hablar. */
    private fun mandarAudio(pcm: ByteArray) {
        val c = conexion ?: return
        if (silenciado) pcm.fill(0)
        val b64 = Base64.encodeToString(pcm, Base64.NO_WRAP)
        c.enviar("""{"realtimeInput":{"audio":{"data":"$b64","mimeType":"audio/pcm;rate=16000"}}}""")
    }

    // MARK: - Lo que pasa en la llamada

    private fun mensaje(m: JSONObject) {
        m.optJSONObject("serverContent")?.let { sc ->
            val interrumpida = sc.optBoolean("interrupted")
            if (interrumpida) parl?.vaciar()
            if (sc.has("modelTurn")) generando = true
            if (sc.optBoolean("turnComplete") || interrumpida || sc.optBoolean("generationComplete")) generando = false
            sc.optJSONObject("inputTranscription")?.optString("text")?.takeIf { it.isNotEmpty() }?.let {
                dicho.append(it)
                if (!hablasVos) { hablasVos = true; l.cambio() }
                h.removeCallbacks(callarVos); h.postDelayed(callarVos, 900)
            }
            val partes = sc.optJSONObject("modelTurn")?.optJSONArray("parts")
            for (i in 0 until (partes?.length() ?: 0)) {
                val d = partes!!.optJSONObject(i)?.optJSONObject("inlineData") ?: continue
                val mime = d.optString("mimeType", "audio/pcm")
                val datos = d.optString("data")
                if (datos.isEmpty() || !mime.startsWith("audio/")) continue
                val pcm = try { Base64.decode(datos, Base64.DEFAULT) } catch (_: IllegalArgumentException) { continue }
                parl?.tocar(pcm, frecuencia(mime))
            }
        }
        m.optJSONObject("toolCall")?.optJSONArray("functionCalls")?.let { fcs ->
            for (i in 0 until fcs.length()) llamadaAHerramienta(fcs.optJSONObject(i) ?: continue)
        }
        // la interrumpieron mientras pedía algo: el pedido sigue en la oficina, y el resultado llega como aviso
        m.optJSONObject("toolCallCancellation")?.optJSONArray("ids")?.let { ids -> for (i in 0 until ids.length()) porCerrar.remove(ids.optString(i)) }
        m.optJSONObject("sessionResumptionUpdate")?.let { u ->
            if (u.optBoolean("resumable") && u.optString("newHandle").isNotEmpty()) handle = u.optString("newHandle")
        }
        if (m.has("goAway")) reconectar()
        l.cambio()
    }
    private val callarVos = Runnable { hablasVos = false; l.cambio(); soltarContexto() }

    private fun llamadaAHerramienta(fc: JSONObject) {
        val id = fc.optString("id")
        val nombre = fc.optString("name")
        if (nombre != HERRAMIENTA) return responderA(id, nombre, JSONObject().put("error", "Esa herramienta no existe."))
        // lo que dijo la persona (lo que la voz arma al llamar a la herramienta lo reescribe); si no se oyó nada, lo de la voz
        val pedido = dicho.toString().replace(Regex("\\s+"), " ").trim().ifEmpty { fc.optJSONObject("args")?.optString("pedido")?.trim().orEmpty() }
        dicho = StringBuilder()
        if (pedido.isEmpty()) return responderA(id, nombre, JSONObject().put("error", "Faltó el pedido: preguntale qué necesita."))
        porCerrar[id] = nombre
        l.trabajar(id, pedido)
    }

    private fun responderA(id: String, nombre: String, respuesta: JSONObject) {
        val r = JSONObject().put("id", id).put("name", nombre).put("response", respuesta)
        enviar(JSONObject().put("toolResponse", JSONObject().put("functionResponses", JSONArray().put(r))))
    }

    /** El resultado como respuesta de la herramienta; si la llamada se canceló (la interrumpieron), como aviso que cuenta. */
    private fun responder(id: String, salida: JSONObject) {
        val nombre = porCerrar.remove(id)
        if (nombre != null) responderA(id, nombre, salida.put("scheduling", "WHEN_IDLE"))
        else contexto(salida.optString("lo_que_hiciste").ifEmpty { salida.optString("error") }, true)
    }

    override fun deLaOficina(m: JSONObject) {
        val del = m.optString("delegacion")
        val texto = m.optString("texto")
        when {
            m.optBoolean("fin") -> responder(del,
                if (texto.startsWith("Terminé.")) JSONObject().put("lo_que_hiciste", texto.replace(Regex("^Terminé\\.\\s*(Resultado:\\s*)?"), ""))
                else JSONObject().put("error", texto))
            m.optString("tipo") == "saber" -> contexto(texto, false)
            m.optBoolean("avance") -> { porContar.removeAll { it.startsWith("Sigo con eso") }; contexto(texto, true) }
            else -> contexto(texto, true)
        }
    }

    override fun fallo(id: String, error: String) = responder(id, JSONObject().put("error", "No pude pasarle esto a la oficina: $error"))

    /**
     * Algo de la oficina, en la conversación: `hablar` = que lo cuente (cierra el turno); si no, solo lo sabe. Un `clientContent`
     * corta lo que Gemini esté generando, así que espera a que nadie hable; lo que solo tiene que saber se junta en uno.
     */
    private fun contexto(texto: String, hablar: Boolean) {
        if (texto.isBlank()) return
        if (hablar) porContar.add(texto) else { porSaber.add(texto); while (porSaber.size > 4) porSaber.removeAt(0) }
        soltarContexto()
    }
    private val reintentarContexto = Runnable { soltarContexto() }
    private fun soltarContexto() {
        h.removeCallbacks(reintentarContexto)
        if (!vivo || (porContar.isEmpty() && porSaber.isEmpty())) return
        if (generando || hablaElla || hablasVos || conexion == null) { h.postDelayed(reintentarContexto, 400); return }
        val hablar = porContar.isNotEmpty()
        val texto = (porSaber + porContar).joinToString(" ")
        porSaber.clear(); porContar.clear()
        val turno = JSONObject().put("role", "user").put("parts", JSONArray().put(JSONObject().put("text", "$MARCA_OFICINA $texto" + if (hablar) " Contalo en una frase corta." else "")))
        enviar(JSONObject().put("clientContent", JSONObject().put("turns", JSONArray().put(turno)).put("turnComplete", hablar)))
    }

    override fun silenciar(si: Boolean) { silenciado = si }

    // MARK: - Fin

    override fun cerrar() {
        if (!vivo) return
        vivo = false
        conexion?.cerrar(); conexion = null
        mic?.cerrar(); mic = null
        parl?.cerrar(); parl = null
    }

    // MARK: - Audio

    /** El micrófono a PCM de 16 bits, mono, 16 kHz, de a 40 ms, con la cancelación de eco del teléfono (modo llamada). */
    private class Microfono(private val alAudio: (ByteArray) -> Unit) {
        @Volatile private var sigue = true
        private var rec: AudioRecord? = null
        private var eco: AcousticEchoCanceler? = null
        private var ruido: NoiseSuppressor? = null

        /** Si el teléfono no graba a 16 kHz, graba a 48 y se baja promediando de a 3. */
        @SuppressLint("MissingPermission")
        fun abrir(): Boolean {
            for (frec in intArrayOf(16_000, 48_000)) {
                val min = AudioRecord.getMinBufferSize(frec, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                if (min <= 0) continue
                val r = try {
                    AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, frec, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, frec / 5 * 2))
                } catch (_: Exception) { null } ?: continue
                if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); continue }
                rec = r
                if (AcousticEchoCanceler.isAvailable()) eco = try { AcousticEchoCanceler.create(r.audioSessionId)?.apply { enabled = true } } catch (_: Exception) { null }
                if (NoiseSuppressor.isAvailable()) ruido = try { NoiseSuppressor.create(r.audioSessionId)?.apply { enabled = true } } catch (_: Exception) { null }
                try { r.startRecording() } catch (_: Exception) { cerrar(); return false }
                val paso = frec / 16_000
                thread(name = "gemini-mic") { leer(r, paso) }
                return true
            }
            return false
        }

        private fun leer(r: AudioRecord, paso: Int) {
            val buf = ShortArray(MUESTRAS * paso)
            while (sigue) {
                var n = 0
                while (n < buf.size && sigue) {
                    val k = r.read(buf, n, buf.size - n)
                    if (k < 0) return
                    n += k
                }
                if (!sigue) return
                val out = ByteArray(MUESTRAS * 2)
                for (i in 0 until MUESTRAS) {
                    var s = 0
                    for (j in 0 until paso) s += buf[i * paso + j]
                    val v = s / paso
                    out[2 * i] = (v and 0xff).toByte()
                    out[2 * i + 1] = ((v shr 8) and 0xff).toByte()
                }
                alAudio(out)
            }
        }

        fun cerrar() {
            sigue = false
            try { rec?.stop() } catch (_: Exception) {}
            try { eco?.release(); ruido?.release() } catch (_: Exception) {}
            try { rec?.release() } catch (_: Exception) {}
            rec = null
        }

        private companion object { const val MUESTRAS = 640 } // 40 ms a 16 kHz
    }

    /**
     * Lo que habla Gemini (PCM de 16 bits, mono, 24 kHz) en un AudioTrack de llamada, sin huecos entre pedazos. Un hilo propio
     * escribe de a 40 ms: al vaciar (la interrumpiste) se tira lo encolado y lo que el AudioTrack tenía sin tocar.
     */
    private class Parlante(private val alCambiar: () -> Unit) {
        private class Pedazo(val pcm: ByteArray, val frec: Int, val tanda: Int)
        private val cola = LinkedBlockingQueue<Pedazo>()
        @Volatile private var sigue = true
        @Volatile private var tanda = 0
        @Volatile var hablando = false; private set

        init { thread(name = "gemini-parlante") { correr() } }

        fun tocar(pcm: ByteArray, frec: Int) {
            cola.add(Pedazo(pcm, frec, tanda))
            if (!hablando) { hablando = true; alCambiar() }
        }

        fun vaciar() {
            tanda++
            cola.clear()
        }

        fun cerrar() {
            sigue = false
            cola.clear()
        }

        private fun crear(frec: Int): AudioTrack? = try {
            val min = AudioTrack.getMinBufferSize(frec, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(frec).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(maxOf(min, frec / 5 * 2))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
                .also { it.play() }
        } catch (_: Exception) { null }

        private fun correr() {
            var t: AudioTrack? = null
            var frec = 0
            var escritos = 0L   // cuadros escritos en `t`, para saber si todavía suena
            var mia = tanda
            while (sigue) {
                val p = try { cola.poll(80, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { break }
                if (mia != tanda) {
                    mia = tanda
                    t?.let { try { it.pause(); it.flush(); it.play() } catch (_: Exception) {}; escritos = cabeza(it) }
                }
                if (p != null && p.tanda == mia) {
                    if (t == null || p.frec != frec) {
                        try { t?.release() } catch (_: Exception) {}
                        t = crear(p.frec); frec = p.frec; escritos = 0
                    }
                    val pista = t
                    if (pista != null) {
                        val trozo = frec / 25 * 2   // 40 ms
                        var off = 0
                        while (off < p.pcm.size && mia == tanda && sigue) {
                            val k = pista.write(p.pcm, off, minOf(trozo, p.pcm.size - off))
                            if (k < 0) break
                            off += k; escritos += k / 2
                        }
                    }
                }
                val suena = cola.isNotEmpty() || (t != null && escritos > cabeza(t))
                if (suena != hablando) { hablando = suena; alCambiar() }
            }
            try { t?.pause(); t?.flush(); t?.release() } catch (_: Exception) {}
        }

        private fun cabeza(t: AudioTrack): Long = t.playbackHeadPosition.toLong() and 0xffffffffL
    }

    private companion object {
        const val HERRAMIENTA = "trabajar_en_la_oficina"
        const val MARCA_OFICINA = "[Aviso de la oficina]"

        /** La frecuencia de un mime de PCM («audio/pcm;rate=24000»); 24 kHz si no la dice. */
        fun frecuencia(mime: String): Int = Regex("rate=(\\d+)").find(mime)?.groupValues?.get(1)?.toIntOrNull() ?: 24_000
    }
}
