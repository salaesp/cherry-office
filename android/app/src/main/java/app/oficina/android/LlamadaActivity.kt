package app.oficina.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat

/**
 * La pantalla de la llamada en vivo con la secretaría (Llamada.kt): su busto, su nombre, cómo va la llamada y «Colgar».
 * Como una llamada: suena por el auricular del teléfono (acercarlo a la oreja apaga la pantalla), con Silenciar, Altavoz y,
 * si hay uno conectado, Bluetooth. Se abre desde «Hablar» del widget (si la oficina tiene elegida la llamada con GPT-Live o con Gemini), el atajo «Llamar a la secretaría»
 * o el aviso fijo. Irse de esta pantalla no corta la llamada: sigue en el aviso fijo.
 */
class LlamadaActivity : ComponentActivity() {
    private val pedirMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) Llamada.empezar(this) else sinMic = true
        mostrar()
    }
    private var sinMic = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        if (Prefs(this).base == null) {
            startActivity(Intent(this, MainActivity::class.java).setAction(MainActivity.VINCULAR))
            finish()
            return
        }
        // abierta desde el aviso fijo, con la llamada en curso: solo se muestra
        if (!Llamada.estadoActual.value.activa) arrancar()
        mostrar()
    }

    private fun arrancar() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            Llamada.empezar(this)
        } else {
            pedirMic.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    private fun mostrar() {
        val p = Prefs(this)
        val busto = p.busto()
        val nombre = p.secretariaNombre ?: "Secretaría"
        setContent {
            Tema {
                val estado by Llamada.estadoActual.collectAsState()
                PantallaLlamada(
                    nombre = nombre,
                    busto = busto?.asImageBitmap(),
                    estado = if (sinMic) EstadoLlamada(EstadoLlamada.Fase.ERROR, "Sin permiso para usar el micrófono no puedo llamar.") else estado,
                    alColgar = { Llamada.colgar(this); finish() },
                    alSilenciar = { Llamada.silenciar(this) },
                    alAltavoz = { Llamada.altavoz(this) },
                    alBluetooth = { Llamada.bluetooth(this) },
                    alVolver = { sinMic = false; arrancar(); mostrar() },
                    alCerrar = { finish() },
                )
            }
        }
    }
}

@Composable
private fun PantallaLlamada(
    nombre: String,
    busto: androidx.compose.ui.graphics.ImageBitmap?,
    estado: EstadoLlamada,
    alColgar: () -> Unit,
    alSilenciar: () -> Unit,
    alAltavoz: () -> Unit,
    alBluetooth: () -> Unit,
    alVolver: () -> Unit,
    alCerrar: () -> Unit,
) {
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 32.dp, vertical = 48.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.weight(1f))
            if (busto != null) {
                Image(busto, contentDescription = null, modifier = Modifier.size(160.dp), filterQuality = FilterQuality.None)
                Spacer(Modifier.height(24.dp))
            }
            Text(nombre, fontSize = 28.sp, color = MaterialTheme.colorScheme.onBackground)
            Spacer(Modifier.height(12.dp))
            Text(
                estado.texto,
                fontSize = 17.sp,
                textAlign = TextAlign.Center,
                color = if (estado.fase == EstadoLlamada.Fase.ERROR) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.weight(1f))
            if (estado.activa) {
                // como en una llamada: silenciar, altavoz y (si hay) Bluetooth arriba; colgar abajo
                Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                    BotonLlamada(if (estado.silenciado) Icons.Filled.MicOff else Icons.Filled.Mic, "Silenciar", estado.silenciado, alSilenciar)
                    BotonLlamada(Icons.AutoMirrored.Filled.VolumeUp, "Altavoz", estado.ruta == Ruta.ALTAVOZ, alAltavoz)
                    if (estado.bluetooth) BotonLlamada(Icons.Filled.Bluetooth, "Bluetooth", estado.ruta == Ruta.BLUETOOTH, alBluetooth)
                }
                Spacer(Modifier.height(36.dp))
                Button(
                    onClick = alColgar,
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD93A2F), contentColor = Color.White),
                    modifier = Modifier.size(76.dp),
                ) { Icon(Icons.Filled.CallEnd, contentDescription = "Colgar", modifier = Modifier.size(32.dp)) }
                Spacer(Modifier.height(10.dp))
                Text("Colgar", color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(onClick = alVolver) { Text("Volver a llamar") }
                    OutlinedButton(onClick = alCerrar) { Text("Cerrar") }
                }
            }
        }
    }
}

/** Un botón redondo de la llamada: prendido, relleno (como el altavoz encendido en el teléfono). */
@Composable
private fun BotonLlamada(icono: ImageVector, texto: String, prendido: Boolean, alTocar: () -> Unit) {
    val c = MaterialTheme.colorScheme
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Surface(
            onClick = alTocar,
            shape = CircleShape,
            color = if (prendido) c.onBackground else c.surfaceVariant,
            contentColor = if (prendido) c.background else c.onBackground,
            border = if (prendido) null else BorderStroke(1.dp, c.outlineVariant),
            modifier = Modifier.size(64.dp),
        ) {
            Box(contentAlignment = Alignment.Center) { Icon(icono, contentDescription = null, modifier = Modifier.size(28.dp)) }
        }
        Spacer(Modifier.height(8.dp))
        Text(texto, fontSize = 13.sp, color = c.onSurfaceVariant)
    }
}
