package app.oficina.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File

/** Lo que la app recuerda: la oficina vinculada y lo que el widget necesita para dibujarse sin red. */
class Prefs(private val ctx: Context) {
    private val sp = ctx.getSharedPreferences("oficina", Context.MODE_PRIVATE)

    var base: String?
        get() = sp.getString("base", null)
        set(v) = sp.edit().putString("base", v).apply()

    /** el token de este celular en la oficina (si está protegida): se canjea con el QR de Ajustes › Dispositivos */
    var token: String?
        get() = sp.getString("token", null)
        set(v) = sp.edit().putString("token", v).apply()

    /** cuándo Chrome recibió la cookie de sesión (ticket canjeado en /entrar): mientras siga fresca, la app abre la
     *  oficina directo, sin pedir otro ticket (ahorra dos idas y vueltas por Tailscale al abrir). 0 = pedir ticket. */
    var sesionDesde: Long
        get() = sp.getLong("sesion_desde", 0L)
        set(v) = sp.edit().putLong("sesion_desde", v).apply()

    var secretariaId: String?
        get() = sp.getString("sec_id", null)
        set(v) = sp.edit().putString("sec_id", v).apply()

    var secretariaNombre: String?
        get() = sp.getString("sec_nombre", null)
        set(v) = sp.edit().putString("sec_nombre", v).apply()

    /** color de la ropa de la secretaría (la tarjeta del widget se tiñe con él) */
    var color: Int
        get() = sp.getInt("sec_color", 0xFFC4473A.toInt())
        set(v) = sp.edit().putInt("sec_color", v).apply()

    /** firma del avatar ya dibujado, para no volver a dibujarlo si no cambió */
    var firmaRetrato: String?
        get() = sp.getString("sec_firma", null)
        set(v) = sp.edit().putString("sec_firma", v).apply()

    /** la oficina tiene elegida la llamada en vivo con GPT-Live o con Gemini (Ajustes › Voz) y lista: «Hablar» del widget llama */
    var llamadaLista: Boolean
        get() = sp.getBoolean("llamada_lista", false)
        set(v) = sp.edit().putBoolean("llamada_lista", v).apply()

    /** id de este teléfono para los avisos de la app (la oficina lo anota como `nativo:<id>`, backend/src/push.ts) */
    val dispositivo: String
        get() = sp.getString("dispositivo", null) ?: java.util.UUID.randomUUID().toString().also { sp.edit().putString("dispositivo", it).apply() }

    /** los avisos de la app están prendidos (AvisosNativos corre) */
    var avisosActivos: Boolean
        get() = sp.getBoolean("avisos_activos", false)
        set(v) = sp.edit().putBoolean("avisos_activos", v).apply()

    /** hasta dónde ya se trajeron avisos, y de qué arranque de la oficina */
    var avisosDesde: String
        get() = sp.getString("avisos_desde", "0") ?: "0"
        set(v) = sp.edit().putString("avisos_desde", v).apply()
    var avisosEpoca: String
        get() = sp.getString("avisos_epoca", "") ?: ""
        set(v) = sp.edit().putString("avisos_epoca", v).apply()

    /** el puente del charm está prendido (PuenteCharm corre) y la dirección Bluetooth del charm que usa */
    var puenteActivo: Boolean
        get() = sp.getBoolean("puente_activo", false)
        set(v) = sp.edit().putBoolean("puente_activo", v).apply()
    var puenteDireccion: String?
        get() = sp.getString("puente_direccion", null)
        set(v) = sp.edit().putString("puente_direccion", v).apply()

    private val archivoBusto get() = File(ctx.filesDir, "busto.png")

    fun guardarBusto(b: Bitmap) {
        archivoBusto.outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    fun busto(): Bitmap? = archivoBusto.takeIf { it.exists() }?.let { BitmapFactory.decodeFile(it.path) }

    fun olvidar() {
        sp.edit().clear().apply()
        archivoBusto.delete()
    }
}
