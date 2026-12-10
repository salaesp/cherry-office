package app.oficina.android

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast

/**
 * Lo que la oficina web le pide a la app para el puente del charm (oficina/ui/dispositivos.js), sin pantalla propia:
 * - oficina-android://puente → pide el permiso de Bluetooth (y el de avisos, para el aviso fijo) si falta y prende PuenteCharm;
 * - oficina-android://puente-apagar → lo apaga.
 */
class PuenteActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent?.data?.host == "puente-apagar") {
            PuenteCharm.apagar(this)
            avisar("Puente del charm apagado")
            finish(); return
        }
        if (Prefs(this).base == null) { avisar("Primero vinculá la app con la oficina"); finish(); return }
        val faltan = buildList {
            if (Build.VERSION.SDK_INT >= 31 && falta(Manifest.permission.BLUETOOTH_CONNECT)) add(Manifest.permission.BLUETOOTH_CONNECT)
            if (Build.VERSION.SDK_INT >= 33 && falta(Manifest.permission.POST_NOTIFICATIONS)) add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (faltan.isEmpty()) prender() else requestPermissions(faltan.toTypedArray(), PEDIDO)
    }

    override fun onRequestPermissionsResult(codigo: Int, permisos: Array<out String>, resultados: IntArray) {
        super.onRequestPermissionsResult(codigo, permisos, resultados)
        if (PuenteCharm.puedeUsarBluetooth(this)) prender()
        else { avisar("Sin el permiso de «Dispositivos cercanos», la app no puede hablar con el charm"); finish() }
    }

    private fun prender() {
        try {
            PuenteCharm.prender(this)
            avisar("Puente del charm prendido: el charm usa este celu cuando no tiene wifi")
        } catch (_: Exception) {
            avisar("Android no dejó prender el puente: probá de nuevo con la app abierta")
        }
        finish()
    }

    private fun falta(p: String) = checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED
    private fun avisar(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()

    private companion object { const val PEDIDO = 41 }
}
