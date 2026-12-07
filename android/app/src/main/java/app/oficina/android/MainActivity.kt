package app.oficina.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.trusted.TrustedWebActivityIntentBuilder
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.androidbrowserhelper.trusted.TwaLauncher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * La app es la oficina web del celular abierta en Chrome como Trusted Web Activity: pantalla completa, sin barra de
 * direcciones, y los avisos de la oficina (Web Push, backend/src/push.ts) llegan como avisos de esta app
 * (DelegationService en el manifest). Lo nativo es lo que la web no puede: el widget, vincular con el QR y los atajos.
 */
class MainActivity : ComponentActivity() {
    private var lanzador: TwaLauncher? = null
    private var abierta = false
    private var reabierta = 0L
    private var pendiente: String? = null
    private val alcance = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private val pedirAvisos = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        pendiente?.let { abrir(it) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        atender(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // un aviso o atajo con la app ya abierta: Android llama a onRestart justo después, y con «abierta» todavía en true
        // cerraba esta pantalla (y cancelaba la apertura en curso) antes de llegar a la oficina
        if (abierta) {
            // la oficina ya está abierta (detrás): relanzar de cero. Abrirla otra vez desde acá no se ve (Chrome sigue en su
            // pantalla); de cero, con la tarea limpia, es lo mismo que abrir la app cerrada, que sí anda
            startActivity(Intent(intent).setClass(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            finish()
            return
        }
        abierta = false
        reabierta = SystemClock.elapsedRealtime()
        atender(intent)
    }

    /** Volvieron desde la oficina (Atrás): esta pantalla no tiene nada que mostrar, se cierra. */
    override fun onRestart() {
        super.onRestart()
        // onNewIntent llega justo antes: sin oficina abierta todavía, o recién lanzada por él, no hay que cerrar
        if (abierta && SystemClock.elapsedRealtime() - reabierta > 3000) finish()
    }

    override fun onDestroy() {
        alcance.cancel()
        lanzador?.destroy()
        super.onDestroy()
    }

    private fun atender(i: Intent?) {
        // prueba (temporal): si al tocar un aviso sale este cartel, el toque sí llegó a la app
        if (i?.action == ABRIR) android.widget.Toast.makeText(this, "Abriendo la oficina… (${i.getStringExtra(RUTA)})", android.widget.Toast.LENGTH_LONG).show()
        val prefs = Prefs(this)
        if (prefs.base == null || i?.action == VINCULAR) { mostrarVincular(); return }
        // el atajo «Llamar a la secretaría»: la llamada nativa, sin abrir la oficina en Chrome
        if (i?.action == LLAMAR) { startActivity(Intent(this, LlamadaActivity::class.java)); finish(); return }
        Secretaria.actualizar(this)
        AvisosNativos.asegurar(this)
        abrir(
            when (i?.action) {
                ABRIR -> i.getStringExtra(RUTA)?.takeIf { it.startsWith("#/") } ?: "#/bandeja/hoy"
                WidgetSecretaria.ESCRIBIR -> "#/secretaria/escribir"
                WidgetSecretaria.AUDIO -> "#/secretaria/hablar"
                else -> "#/bandeja/hoy"
            }
        )
    }

    private fun abrir(ruta: String) {
        val base = Prefs(this).base ?: return
        // Android 13+: el permiso de avisos se pide una vez, antes de abrir la oficina
        if (Build.VERSION.SDK_INT >= 33 && pendiente == null &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !getSharedPreferences("oficina", MODE_PRIVATE).getBoolean("avisos_pedidos", false)
        ) {
            getSharedPreferences("oficina", MODE_PRIVATE).edit().putBoolean("avisos_pedidos", true).apply()
            pendiente = ruta
            pedirAvisos.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        pendiente = null
        // Chrome si está: la librería elige el navegador predeterminado, y no todos le pasan los avisos a la app
        val l = lanzador ?: TwaLauncher(this, chrome()).also { lanzador = it }
        // avisosApp: si Android tiene prendidos los avisos de esta app; la web lo usa para explicar un «bloqueado» de Chrome
        val avisos = if (NotificationManagerCompat.from(this).areNotificationsEnabled()) "si" else "no"
        val diag = Uri.encode("navegador=${l.providerPackage} " + Delegacion.diagnostico(this))
        // avisosId: con él la web prende los avisos de la app (AvisosNativos) en vez de los de Chrome
        val id = Uri.encode(Prefs(this).dispositivo)
        val destino = "/?movil=1&avisosApp=$avisos&avisosId=$id&avisosDiag=$diag"
        val token = Prefs(this).token
        if (token == null) {
            l.launch(TrustedWebActivityIntentBuilder(Uri.parse("$base$destino$ruta")), null, null, null)
            abierta = true
            return
        }
        // oficina protegida: Chrome no deja agregar headers, así que con el token se pide un ticket de 30 s y se abre
        // /entrar/<ticket>, que le pone a Chrome la cookie de sesión y sigue a la oficina (el #ruta se conserva en la redirección)
        alcance.launch {
            val ticket = try {
                withContext(Dispatchers.IO) { Api(base, token).post("/api/dispositivos/sesion", JSONObject()).optString("ticket") }
            } catch (e: ErrorOficina) {
                // revocado o desvinculado desde la oficina: volver a la pantalla de vincular
                if (e.status == 401) { Prefs(this@MainActivity).olvidar(); WidgetSecretaria.refrescar(this@MainActivity); mostrarVincular(); return@launch }
                ""
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                // sin red todavía (por ejemplo recién al tocar un aviso, con la VPN dormida): abrir igual, sin ticket
                aviso("No pude pedir la entrada: ${e.javaClass.simpleName} ${e.message ?: ""}")
                ""
            }
            val url = if (ticket.isNotBlank()) "$base/entrar/$ticket?siguiente=${Uri.encode(destino)}$ruta" else "$base$destino$ruta"
            try {
                l.launch(TrustedWebActivityIntentBuilder(Uri.parse(url)), null, null, null)
                abierta = true
            } catch (e: Exception) {
                aviso("No pude abrir Chrome: ${e.javaClass.simpleName} ${e.message ?: ""}")
            }
        }
    }

    private fun aviso(t: String) = android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_LONG).show()

    /** Chrome estable, si está instalado y habilitado; si no, null (la librería elige). */
    private fun chrome(): String? = try {
        if (packageManager.getApplicationInfo(CHROME, 0).enabled) CHROME else null
    } catch (_: Exception) { null }

    private fun mostrarVincular() {
        abierta = false
        setContent {
            Tema {
                PantallaVincular(
                    actual = Prefs(this).base,
                    alVincular = { base, token ->
                        Prefs(this).base = base
                        Prefs(this).token = token
                        Secretaria.actualizar(this)
                        abrir("#/bandeja/hoy")
                    },
                    alDesvincular = {
                        Prefs(this).olvidar()
                        WidgetSecretaria.refrescar(this)
                    },
                )
            }
        }
    }

    companion object {
        const val VINCULAR = "app.oficina.android.VINCULAR"
        const val LLAMAR = "app.oficina.android.LLAMAR"
        /** abrir la oficina en [RUTA] (al tocar un aviso de AvisosNativos) */
        const val ABRIR = "app.oficina.android.ABRIR"
        const val RUTA = "ruta"
        private const val CHROME = "com.android.chrome"
    }
}
