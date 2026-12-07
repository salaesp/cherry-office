package app.oficina.android

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * El toque en un aviso (AvisosNativos.abrirApp). Pantalla de paso, lisa y del color de la oficina (opaca: si es
 * transparente, Android cancela la animación del aviso que se abre y la barra de avisos vuelve a bajar un momento):
 * - con la oficina ya abierta (detrás), no abre otra: le anota a la oficina a qué pantalla ir (POST /api/push/nativo/ir,
 *   backend/src/push.ts) y se cierra, así queda al frente la oficina que estaba; la web, al volver a verse, la pide y va
 *   (oficina/ui/push.js). Abrir otra vez la oficina desde MainActivity no andaba: singleTask cerraba la de Chrome y la nueva
 *   no se veía, y sin singleTask Chrome cargaba una oficina nueva encima de la que había.
 * - si no, abre la app en esa pantalla, como siempre (MainActivity).
 */
class IrAviso : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val ruta = intent.getStringExtra(MainActivity.RUTA)?.takeIf { it.startsWith("#/") } ?: "#/bandeja/hoy"
        val prefs = Prefs(this)
        val base = prefs.base
        // isTaskRoot: no hay nada debajo de esta pantalla (sacaste la app de recientes), aunque el proceso siga vivo
        if (!MainActivity.oficinaAbierta || isTaskRoot || base == null) {
            startActivity(Intent(this, MainActivity::class.java).setAction(MainActivity.ABRIR).putExtra(MainActivity.RUTA, ruta))
            finish()
            return
        }
        val token = prefs.token
        val id = prefs.dispositivo
        // se cierra ya, sin esperar el pedido (el servicio de avisos mantiene viva la app): la web espera hasta 2,5 s a que llegue
        thread {
            try { Api(base, token).post("/api/push/nativo/ir", JSONObject().put("id", id).put("ruta", ruta), 5_000) } catch (_: Exception) {}
        }
        finish()
        if (Build.VERSION.SDK_INT >= 34) overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        else @Suppress("DEPRECATION") overridePendingTransition(0, 0)
    }
}
