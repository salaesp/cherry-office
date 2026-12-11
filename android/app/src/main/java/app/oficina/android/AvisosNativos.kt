package app.oficina.android

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Avisos de la oficina como avisos de esta app, sin Chrome ni servicios de Google. Chrome no reconoce la app como dueña de
 * la dirección de Tailscale (no puede verificar assetlinks.json en un host privado), así que el Web Push salía como aviso
 * de Chrome. En su lugar, mientras los avisos estén prendidos, este servicio deja un pedido abierto con la oficina
 * (GET /api/push/nativo/esperar, backend/src/push.ts) que vuelve en cuanto hay algo para avisar o a los ~45 s, y vuelve a
 * preguntar. Android exige que un servicio así muestre un aviso fijo («Conectada a la oficina», en un canal silencioso).
 *
 * Se prende desde la oficina web (Más › Avisos en este teléfono → oficina-android://avisos-prender, AjustesAvisos.kt),
 * al abrir la app y al reiniciar el teléfono si estaba prendido. Se apaga solo cuando la oficina dice que este teléfono
 * ya no está anotado (404).
 */
class AvisosNativos : Service() {
    @Volatile private var corriendo = false
    /** lo que dice ahora el aviso fijo (si el servicio se vuelve a arrancar, no vuelve a «Conectando…») */
    @Volatile private var textoFijo = "Conectando con la oficina…"
    private var hilo: Thread? = null
    /** la versión de lo que está pasando ahora que ya se muestra (EnCurso): "" para pedirla entera */
    @Volatile private var vivosVersion = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!Prefs(this).avisosActivos) { stopSelf(); return START_NOT_STICKY }
        crearCanales(this)
        val tipo = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        try {
            ServiceCompat.startForeground(this, ID_FIJO, fijo(textoFijo), tipo)
        } catch (_: Exception) {
            // Android no deja arrancarlo ahora (p. ej. desde segundo plano): se vuelve a intentar al abrir la app
            stopSelf()
            return START_NOT_STICKY
        }
        if (hilo?.isAlive != true) {
            corriendo = true
            hilo = thread(name = "avisos-oficina") { bucle() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        corriendo = false
        hilo?.interrupt()
        super.onDestroy()
    }

    private fun bucle() {
        val prefs = Prefs(this)
        val inicio = SystemClock.elapsedRealtime()
        var pausa = 5_000L
        var estado: Boolean? = null
        while (corriendo) {
            val base = prefs.base ?: break
            try {
                // sin conexión confirmada, una consulta que vuelve enseguida; después, la que queda esperando avisos
                val r = Api(base, prefs.token).get(
                    "/api/push/nativo/esperar",
                    mapOf("id" to prefs.dispositivo, "desde" to prefs.avisosDesde, "epoca" to prefs.avisosEpoca,
                        "ms" to if (estado == true) "45000" else "0", "vivos" to vivosVersion),
                    espera = 75_000,
                )
                if (estado != true) { actualizarFijo("Conectada a la oficina"); estado = true }
                pausa = 5_000L
                prefs.avisosEpoca = r.optString("epoca")
                prefs.avisosDesde = r.optLong("ultimo").toString()
                val ms = r.optJSONArray("mensajes")
                for (i in 0 until (ms?.length() ?: 0)) mostrar(ms!!.getJSONObject(i))
                // lo que está pasando ahora (una oficina sin actualizar no lo manda)
                if (r.has("vivos")) {
                    EnCurso.mostrar(this, r.optJSONArray("vivos") ?: org.json.JSONArray())
                    vivosVersion = r.optString("vivosVersion")
                }
            } catch (e: ErrorOficina) {
                // la oficina ya no reconoce a este celular (lo revocaron o se desvinculó): no tiene sentido seguir llamando
                if (e.status == 401) { prefs.avisosActivos = false; break }
                if (e.status == 404) {
                    // recién prendido desde la web, la oficina puede no haberlo anotado todavía
                    if (SystemClock.elapsedRealtime() - inicio < GRACIA) { if (!dormir(3_000)) break; continue }
                    prefs.avisosActivos = false
                    break
                }
                if (estado != false) { actualizarFijo("Sin conexión con la oficina: vuelvo a probar sola"); estado = false; sinVivos() }
                if (!dormir(pausa)) break
                pausa = (pausa * 2).coerceAtMost(60_000L)
            } catch (e: Exception) {
                sinVivos()
                if (!dormir(pausa)) break
            }
        }
        sinVivos()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    /** Sin la oficina, lo que está pasando ya no se sabe: se saca y vuelve entero al reconectar. */
    private fun sinVivos() {
        vivosVersion = ""
        EnCurso.limpiar(this)
    }

    private fun dormir(ms: Long): Boolean = try { Thread.sleep(ms); corriendo } catch (_: InterruptedException) { false }

    /** El aviso fijo que Android exige: una sola línea, en el canal silencioso. */
    private fun fijo(texto: String) = NotificationCompat.Builder(this, CANAL_FIJO)
        .setSmallIcon(R.drawable.ic_aviso)
        .setContentTitle(texto)
        .setOngoing(true)
        .setSilent(true)
        .setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setContentIntent(abrirApp(this, "#/bandeja/hoy", 0))
        .build()

    private fun actualizarFijo(texto: String) {
        if (texto == textoFijo) return
        textoFijo = texto
        notificar(this, null, ID_FIJO, fijo(texto))
    }

    /**
     * Dibuja el aviso tal como lo armó la oficina (backend/src/push.ts), sin saber de qué se trata: título, texto, `detalle`
     * aparte, la cara del `agente`, la `lista` de varias cosas y hasta tres `botones`. Un botón con `escribir` abre un campo
     * para escribir. Cada toque vuelve a la oficina por AccionAviso (POST /api/push/accion).
     */
    private fun mostrar(m: JSONObject) = mostrarAviso(this, m)

    companion object {
        const val CANAL_FIJO = "conexion"
        /** el canal único de antes: se borra al crear los de ahora */
        private const val CANAL_VIEJO = "avisos"

        /**
         * Un canal por clase de aviso, con el mismo id que el `canal` que manda la oficina (backend/src/push.ts, `canales`), para
         * que cada uno se silencie o se apague desde los ajustes de avisos de la app. La importancia de acá es la de arranque:
         * después la decide la persona en Ajustes, y Android ya no deja que la app la cambie.
         */
        private data class Canal(val id: String, val nombre: String, val descripcion: String, val importancia: Int, val grupo: String? = null)
        /** Los de la secretaría van juntos en los ajustes del teléfono */
        private const val GRUPO_SECRETARIA = "secretaria"
        private val CANALES = listOf(
            Canal("necesitan", "Te necesitan", "Permisos, preguntas, reuniones y flujos que esperan tu respuesta", NotificationManager.IMPORTANCE_HIGH),
            Canal("entregas", "Entregas", "Trabajos que te dejaron para revisar", NotificationManager.IMPORTANCE_DEFAULT),
            Canal("respuestas", "Respuestas", "Cuando un agente te responde o no pudo responder", NotificationManager.IMPORTANCE_DEFAULT),
            Canal("avance", "Avance", "Tareas terminadas, skills y propuestas: sin sonido", NotificationManager.IMPORTANCE_LOW),
            // los propios de la secretaría (el `canalPropio` que manda la oficina): una oficina sin actualizar no los manda
            Canal("sec_urgente", "Urgente", "Lo que la secretaría cree que no puede esperar al reporte", NotificationManager.IMPORTANCE_HIGH, GRUPO_SECRETARIA),
            Canal("sec_reporte", "Reportes", "Los reportes de las horas que elegiste: sin sonido", NotificationManager.IMPORTANCE_LOW, GRUPO_SECRETARIA),
            Canal("sec_propuesta", "Propuestas para aprobar", "Lo que la secretaría propone hacer: sin sonido", NotificationManager.IMPORTANCE_LOW, GRUPO_SECRETARIA),
        )
        /** sin canal (una oficina sin actualizar) o con uno que esta app no conoce: como antes, en el más urgente */
        private const val CANAL_POR_DEFECTO = "necesitan"
        const val ID_FIJO = 1
        const val ID_AVISO = 2
        private const val GRACIA = 120_000L

        fun prender(ctx: Context) {
            Prefs(ctx).avisosActivos = true
            ContextCompat.startForegroundService(ctx, Intent(ctx, AvisosNativos::class.java))
        }

        /** Si los avisos estaban prendidos y hay oficina vinculada, que el servicio esté corriendo. */
        fun asegurar(ctx: Context) {
            val p = Prefs(ctx)
            if (p.avisosActivos && p.base != null) {
                try { ContextCompat.startForegroundService(ctx, Intent(ctx, AvisosNativos::class.java)) } catch (_: Exception) {}
            }
        }

        fun crearCanales(ctx: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.deleteNotificationChannel(CANAL_VIEJO)
            nm.createNotificationChannelGroup(android.app.NotificationChannelGroup(GRUPO_SECRETARIA, "Secretaría"))
            for (c in CANALES) nm.createNotificationChannel(NotificationChannel(c.id, c.nombre, c.importancia).apply { description = c.descripcion; c.grupo?.let { group = it } })
            EnCurso.crearCanal(ctx)
            nm.createNotificationChannel(NotificationChannel(CANAL_FIJO, "Conexión con la oficina", NotificationManager.IMPORTANCE_MIN)
                .apply { description = "El aviso fijo que Android pide mientras la app espera avisos. Se puede silenciar." })
        }

        fun mostrarAviso(ctx: Context, m: JSONObject, error: String? = null) {
            val tag = m.optString("tag").ifBlank { "oficina" }
            val ruta = m.optString("url").substringAfter('#', "").let { if (it.startsWith("/")) "#$it" else "#/bandeja/hoy" }
            val titulo = m.optString("titulo").ifBlank { "Oficina" }
            val detalle = m.optString("detalle")
            val texto = listOf(m.optString("texto"), detalle).filter { it.isNotBlank() }.joinToString("\n")
            // lo mismo que ya se avisó, cambiado: si sigue en pantalla se reemplaza sin sonar; si ya lo sacaste, no vuelve
            val actualiza = error == null && m.optBoolean("actualiza")
            if (actualiza && !visible(ctx, tag)) return
            // el canal propio (los de la secretaría) si esta app lo conoce; si no, el de siempre
            val canal = listOf(m.optString("canalPropio"), m.optString("canal")).firstOrNull { id -> CANALES.any { it.id == id } } ?: CANAL_POR_DEFECTO
            val b = NotificationCompat.Builder(ctx, canal)
                .setSmallIcon(R.drawable.ic_aviso)
                .setContentTitle(titulo)
                .setContentText(error ?: texto)
                .setAutoCancel(true)
                .setOnlyAlertOnce(error != null || actualiza)
                .setSilent(actualiza)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setContentIntent(abrirApp(ctx, ruta, tag.hashCode()))
            m.optJSONObject("agente")?.let { a -> cara(a.optString("nombre"), a.optString("color"))?.let { b.setLargeIcon(it) } }
            val lista = m.optJSONArray("lista")
            if (lista != null && lista.length() > 0 && error == null) {
                val estilo = NotificationCompat.InboxStyle()
                for (i in 0 until lista.length()) {
                    val x = lista.getJSONObject(i)
                    val quien = x.optString("quien")
                    val linea = android.text.SpannableStringBuilder()
                    if (quien.isNotBlank()) {
                        linea.append(quien, android.text.style.StyleSpan(android.graphics.Typeface.BOLD), 0)
                        linea.append(" ")
                    }
                    linea.append(x.optString("que"))
                    estilo.addLine(linea)
                }
                b.setStyle(estilo)
            } else {
                val largo = android.text.SpannableStringBuilder(error?.let { "$it\n\n" } ?: "").append(m.optString("texto"))
                if (detalle.isNotBlank()) {
                    if (largo.isNotEmpty()) largo.append("\n")
                    largo.append(detalle, android.text.style.TypefaceSpan("monospace"), 0)
                }
                b.setStyle(NotificationCompat.BigTextStyle().bigText(largo))
            }
            val botones = m.optJSONArray("botones")
            for (i in 0 until minOf(botones?.length() ?: 0, 3)) {
                val bt = botones!!.getJSONObject(i)
                b.addAction(AccionAviso.boton(ctx, m, bt.optString("id"), bt.optString("titulo"), bt.optString("escribir").ifBlank { null }))
            }
            notificar(ctx, tag, ID_AVISO, b.build())
        }

        private fun visible(ctx: Context, tag: String): Boolean = try {
            ctx.getSystemService(NotificationManager::class.java).activeNotifications.any { it.tag == tag && it.id == ID_AVISO }
        } catch (_: Exception) { false }

        /** Círculo con la inicial del agente, en su color (el de su ropa); si no viene color, el gris de la oficina. */
        fun cara(nombre: String, color: String): android.graphics.Bitmap? {
            if (nombre.isBlank()) return null
            val t = 128
            val bmp = android.graphics.Bitmap.createBitmap(t, t, android.graphics.Bitmap.Config.ARGB_8888)
            val c = android.graphics.Canvas(bmp)
            val fondo = try { android.graphics.Color.parseColor(color) } catch (_: Exception) { 0xFF6D6962.toInt() }
            c.drawCircle(t / 2f, t / 2f, t / 2f, android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { this.color = fondo })
            val letra = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
                this.color = android.graphics.Color.WHITE; textSize = t * 0.46f; textAlign = android.graphics.Paint.Align.CENTER
                typeface = android.graphics.Typeface.DEFAULT_BOLD
            }
            c.drawText(nombre.trim().take(1).uppercase(), t / 2f, t / 2f - (letra.descent() + letra.ascent()) / 2, letra)
            return bmp
        }

        fun abrirApp(ctx: Context, ruta: String, codigo: Int): PendingIntent = PendingIntent.getActivity(
            ctx, codigo,
            Intent(ctx, IrAviso::class.java).putExtra(MainActivity.RUTA, ruta),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        fun notificar(ctx: Context, tag: String?, id: Int, n: android.app.Notification) {
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            try { NotificationManagerCompat.from(ctx).notify(tag, id, n) } catch (_: SecurityException) {}
        }
    }
}

/**
 * Un botón tocado en un aviso: le cuenta a la oficina cuál (POST /api/push/accion {aviso, accion, texto?}) y la oficina hace
 * lo que corresponde. Si sale bien, el aviso se va; si no, queda con el error para volver a intentar.
 */
class AccionAviso : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val aviso = intent.getStringExtra("aviso") ?: return
        val accion = intent.getStringExtra("accion") ?: return
        val m = try { JSONObject(intent.getStringExtra("mensaje") ?: "{}") } catch (_: Exception) { JSONObject() }
        val texto = androidx.core.app.RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXTO)?.toString()?.trim()
        val prefs = Prefs(ctx)
        val base = prefs.base ?: return
        val token = prefs.token
        val fin = goAsync()
        thread {
            try {
                val cuerpo = JSONObject().put("aviso", aviso).put("accion", accion)
                if (!texto.isNullOrEmpty()) cuerpo.put("texto", texto)
                Api(base, token).post("/api/push/accion", cuerpo)
                NotificationManagerCompat.from(ctx).cancel(aviso, AvisosNativos.ID_AVISO)
                // un vivo (Deshacer, Arrancar ya): la oficina manda enseguida cómo quedó; mientras, no queda el botón ya tocado
                if (aviso.startsWith("vivo-")) NotificationManagerCompat.from(ctx).cancel(aviso, EnCurso.ID)
            } catch (e: ErrorOficina) {
                if (m.length() > 0) AvisosNativos.mostrarAviso(ctx, m, "No se pudo: ${e.message}")
            } catch (_: Exception) {
            } finally { fin.finish() }
        }
    }

    companion object {
        const val TEXTO = "texto"

        fun boton(ctx: Context, m: JSONObject, id: String, titulo: String, escribir: String?): NotificationCompat.Action {
            val aviso = m.optString("tag")
            val i = Intent(ctx, AccionAviso::class.java).putExtra("aviso", aviso).putExtra("accion", id).putExtra("mensaje", m.toString())
            // con campo para escribir, Android le agrega lo escrito al intent: tiene que poder cambiarlo (MUTABLE)
            val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (escribir != null) mutable else PendingIntent.FLAG_IMMUTABLE)
            val pi = PendingIntent.getBroadcast(ctx, (aviso + id).hashCode(), i, flags)
            val b = NotificationCompat.Action.Builder(0, titulo, pi)
            if (escribir != null) b.addRemoteInput(androidx.core.app.RemoteInput.Builder(TEXTO).setLabel(escribir).build())
            return b.build()
        }
    }
}

/** Al prender el teléfono o actualizar la app: si los avisos (o el puente del charm) estaban prendidos, vuelven. */
class ArranqueAvisos : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            AvisosNativos.asegurar(ctx)
            PuenteCharm.asegurar(ctx)
        }
    }
}
