package app.oficina.android

import android.content.Context
import android.os.Handler
import org.json.JSONObject

/**
 * La llamada en vivo (Llamada.kt) es una sola: su pantalla, el aviso fijo, por dónde suena y lo que se le pasa a la oficina.
 * Lo que cambia según Ajustes › Voz es cómo se habla con la voz: con GPT-Live por WebRTC (MotorLive.kt) o con Gemini Live por
 * WebSocket (MotorGemini.kt). Esto es lo que se dicen la llamada y su motor. Todo corre en el hilo de la llamada ([Llamante.h]).
 */

/** Lo que la llamada le da al motor. */
interface Llamante {
    val h: Handler
    val ctx: Context
    val api: Api
    val agente: String
    /** La voz ya escucha: suena el tonito de «ya te escucho». */
    fun lista()
    /** Cambió quién habla: se repinta cómo va la llamada. */
    fun cambio()
    /** Un pedido para la oficina. `id`: el de la delegación (GPT-Live) o el de la llamada a la herramienta (Gemini). */
    fun trabajar(id: String, pedido: String)
    /** Se cortó y no vuelve: termina la llamada con este error. */
    fun cortar(error: String)
}

/** Lo que la llamada le pide al motor. */
interface MotorLlamada {
    val hablaElla: Boolean
    val hablasVos: Boolean
    fun conectar()
    fun silenciar(si: Boolean)
    /** Lo que manda la oficina sobre un pedido (GET /api/voz/llamada/esperar): un avance, algo que solo tiene que saber o el final. */
    fun deLaOficina(m: JSONObject)
    /** No se le pudo pasar el pedido `id` a la oficina. */
    fun fallo(id: String, error: String)
    /** Se cuelga: que la voz cierre la sesión (deja de cobrar) y se suelte todo. */
    fun cerrar()
}
