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
import androidx.compose.foundation.Image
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
 * Se abre desde «Hablar» del widget (si la oficina tiene elegida la llamada con GPT-Live), el atajo «Llamar a la secretaría»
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
