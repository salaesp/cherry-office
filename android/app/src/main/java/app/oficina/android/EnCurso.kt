package app.oficina.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lo que está pasando ahora en la oficina, a la vista mientras dura: las Live Updates de Android 16 (una pastilla en la
 * barra de arriba, arriba de todo en la pantalla bloqueada y primero en la lista). Solo lo que tiene pasos o un final:
 * una delegación en sus segundos para «Deshacer» (con la cuenta para atrás), un encargo con su lista de pasos, un flujo,
 * la revisión que pediste, una reunión, un temporizador del charm, un trabajo de fondo largo y la medición.
 *
 * La oficina manda la foto entera (`vivos` en GET /api/push/nativo/esperar, backend/src/en-curso.ts) cada vez que cambia:
 * se muestra cada uno por su `tag` y se saca lo que ya no está. No suenan. Antes de Android 16 se ven como un aviso fijo
 * común. Los botones vuelven a la oficina como los de los avisos (AccionAviso).
 */
object EnCurso {
    const val CANAL = "en_curso"
    /** el id de todos los vivos: los distingue el `tag` */
    const val ID = 3

    /** Android 16 lo destaca solo si la app lo pide (Notification.EXTRA_REQUEST_PROMOTED_ONGOING) */
    private const val PEDIR_DESTACADO = "android.requestPromotedOngoing"

    fun crearCanal(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CANAL, "En curso", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Lo que está pasando ahora y tiene pasos o un final: un encargo, un flujo, una revisión, una reunión, un temporizador. No suena."
                setSound(null, null)
                enableVibration(false)
            })
    }

    /** La foto que mandó la oficina: muestra o cambia cada vivo y saca los que ya terminaron. */
    @Synchronized
    fun mostrar(ctx: Context, vivos: JSONArray) {
        crearCanal(ctx)
        val siguen = mutableSetOf<String>()
        for (i in 0 until vivos.length()) {
            val v = vivos.optJSONObject(i) ?: continue
            val tag = v.optString("tag")
            if (tag.isBlank()) continue
            siguen += tag
            AvisosNativos.notificar(ctx, tag, ID, armar(ctx, v))
        }
        val nm = NotificationManagerCompat.from(ctx)
        for (tag in mostrados(ctx) - siguen) nm.cancel(tag, ID)
    }

    /** Sin conexión con la oficina lo que se ve ya no es cierto: se saca todo (vuelve con la próxima foto). */
    @Synchronized
    fun limpiar(ctx: Context) {
        val nm = NotificationManagerCompat.from(ctx)
        for (tag in mostrados(ctx)) nm.cancel(tag, ID)
    }

    private fun mostrados(ctx: Context): Set<String> = try {
        ctx.getSystemService(NotificationManager::class.java).activeNotifications.filter { it.id == ID && it.tag != null }.map { it.tag }.toSet()
    } catch (_: Exception) { emptySet() }

    /** el azul de la oficina, para lo que no trae color de agente */
    const val COLOR = 0xFF2F6DB5.toInt()

    /**
     * Lo que Android 16 pide para destacar un aviso fijo (Notification.hasPromotableCharacteristics, con las Live Updates
     * prendidas): que la app lo pida, fijo, con título, un estilo que se puede destacar y que NO venga «coloreado»
     * (setColorized lo descarta; la 1.26.1 lo pedía y por eso no se destacaba nada, ni la llamada). El color es solo el tinte.
     */
    fun destacar(b: NotificationCompat.Builder, color: Int = COLOR): NotificationCompat.Builder =
        b.setColor(color).addExtras(Bundle().apply { putBoolean(PEDIR_DESTACADO, true) })

    private fun colorDe(v: JSONObject): Int =
        try { android.graphics.Color.parseColor(v.optJSONObject("agente")?.optString("color").orEmpty()) } catch (_: Exception) { COLOR }

    private fun armar(ctx: Context, v: JSONObject): Notification {
        val tag = v.optString("tag")
        val ruta = v.optString("url").substringAfter('#', "").let { if (it.startsWith("/")) "#$it" else "#/bandeja/hoy" }
        val b = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.drawable.ic_aviso)
            .setContentTitle(v.optString("titulo").ifBlank { "Oficina" })
            .setContentText(v.optString("texto"))
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(AvisosNativos.abrirApp(ctx, ruta, tag.hashCode()))
        // el reloj lo lleva el teléfono: para atrás hasta que arranca, o lo que lleva trabajando
        val hasta = v.optLong("hasta")
        val desde = v.optLong("desde")
        if (hasta > 0) b.setWhen(hasta).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        else if (desde > 0) b.setWhen(desde).setShowWhen(true).setUsesChronometer(true)
        // solo avance de verdad: el % de un trabajo o el tiempo de la medición, o cuántos pasos ya están hechos
        v.optJSONObject("progreso")?.let { p -> b.setProgress(p.optInt("max"), p.optInt("valor"), false) }
        v.optJSONObject("pasos")?.let { p -> if (p.optInt("total") > 0) b.setProgress(p.optInt("total"), p.optInt("hechos").coerceIn(0, p.optInt("total")), false) }
        v.optJSONObject("agente")?.let { a -> AvisosNativos.cara(a.optString("nombre"), a.optString("color"))?.let { b.setLargeIcon(it) } }
        val botones = v.optJSONArray("botones")
        for (i in 0 until minOf(botones?.length() ?: 0, 3)) {
            val bt = botones!!.getJSONObject(i)
            b.addAction(AccionAviso.boton(ctx, v, bt.optString("id"), bt.optString("titulo"), null))
        }
        destacar(b, colorDe(v))
        val n = b.build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) conLoDe16(ctx, n, v) else n
    }

    /** Lo que solo existe desde Android 16: el texto corto de la pastilla y la barra de avance propia de las Live Updates.
     *  No hay barra sin fin: lo que no sabe cuánto le falta no se muestra en curso (backend/src/en-curso.ts). */
    private fun conLoDe16(ctx: Context, n: Notification, v: JSONObject): Notification {
        val b = Notification.Builder.recoverBuilder(ctx, n)
        v.optString("chip").takeIf { it.isNotBlank() }?.let { b.setShortCriticalText(it) }
        // un tramo por paso (un flujo, el plan de un encargo, las fuentes de una revisión), llenos hasta los hechos
        v.optJSONObject("pasos")?.let { p ->
            val total = p.optInt("total")
            if (total > 0) b.setStyle(Notification.ProgressStyle()
                .setProgressSegments(List(total) { Notification.ProgressStyle.Segment(1) })
                .setProgress(p.optInt("hechos").coerceIn(0, total)))
        }
        // avance con fin (la medición, un trabajo de fondo): un solo tramo del largo total y cuánto lleva
        v.optJSONObject("progreso")?.let { p ->
            val max = p.optInt("max")
            if (max > 0) b.setStyle(Notification.ProgressStyle()
                .setProgressSegments(listOf(Notification.ProgressStyle.Segment(max)))
                .setProgress(p.optInt("valor").coerceIn(0, max)))
        }
        return b.build()
    }
}
