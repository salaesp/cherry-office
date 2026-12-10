package app.oficina.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

/**
 * El puente del charm, nativo: el charm (firmware/charm/) le pasa por Bluetooth LE sus pedidos a la oficina y este servicio los
 * hace con la conexión del celular, también con la pantalla apagada o la app cerrada. Es lo mismo que la pantalla «Puente» de la
 * oficina web (oficina/ui/charm-ble.js), que solo anda con esa pantalla abierta.
 *
 * El charm ya tiene que estar sumado desde este celular (Ajustes › Dispositivos › Sumar charm): el vínculo Bluetooth es del
 * teléfono, así que la app lo usa sin pedir el número otra vez. Se conecta con `autoConnect` (Android lo busca solo, gastando
 * poco) y, cuando el charm se aleja o se apaga, espera a que vuelva.
 *
 * Los pedidos llegan por SALIDA en pedazos (primer byte: bit 0 «primero», bit 1 «último»): una cabecera JSON {m, r, t, a}, un salto
 * de línea y el cuerpo. Solo pasa lo del charm (`/api/charm…` y `/api/dispositivos/canjear`), con el token del charm (`a`), sin el
 * de este celular. La respuesta vuelve por ENTRADA igual: {s, t, e?}, un salto y el cuerpo.
 *
 * Se prende desde la oficina web (Ajustes › Dispositivos › Puente → oficina-android://puente, PuenteActivity) y se apaga desde su
 * aviso fijo. Vuelve a arrancar al prender el teléfono si estaba prendido.
 */
@SuppressLint("MissingPermission")   // sin BLUETOOTH_CONNECT no arranca (puedeUsarBluetooth)
class PuenteCharm : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val trabajo = Executors.newSingleThreadExecutor()
    private var gatt: BluetoothGatt? = null
    private var salida: BluetoothGattCharacteristic? = null
    private var entrada: BluetoothGattCharacteristic? = null
    private var pedazo = 20
    private val partes = ByteArrayOutputStream()
    private val porEscribir = ArrayDeque<ByteArray>()
    private var escribiendo = false
    private var corriendo = false
    private var textoFijo = ""
    private var pedidos = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == APAGAR) { Prefs(this).puenteActivo = false; terminar(); return START_NOT_STICKY }
        if (!Prefs(this).puenteActivo || Prefs(this).base == null || !puedeUsarBluetooth(this)) { terminar(); return START_NOT_STICKY }
        AvisosNativos.crearCanales(this)
        val tipo = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE else 0
        try {
            ServiceCompat.startForeground(this, ID_FIJO, fijo("Puente del charm: buscándolo…"), tipo)
        } catch (_: Exception) {
            stopSelf(); return START_NOT_STICKY
        }
        if (!corriendo) { corriendo = true; conectar() }
        return START_STICKY
    }

    override fun onDestroy() {
        corriendo = false
        main.removeCallbacksAndMessages(null)
        try { gatt?.close() } catch (_: Exception) {}
        gatt = null
        trabajo.shutdownNow()
        super.onDestroy()
    }

    private fun terminar() {
        corriendo = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // ---------------- la conexión ----------------

    /** El charm vinculado con este teléfono: el que se usó la última vez o, si no, el primero que se llame «Charm». */
    private fun buscarCharm(): BluetoothDevice? {
        val adaptador = getSystemService(BluetoothManager::class.java)?.adapter ?: return null
        if (!adaptador.isEnabled) return null
        val vinculados = adaptador.bondedDevices ?: return null
        val prefs = Prefs(this)
        return vinculados.firstOrNull { it.address == prefs.puenteDireccion }
            ?: vinculados.firstOrNull { (it.name ?: "").contains("charm", ignoreCase = true) }?.also { prefs.puenteDireccion = it.address }
    }

    private fun conectar() {
        if (!corriendo) return
        val charm = buscarCharm()
        if (charm == null) {
            actualizarFijo("Puente del charm: no encuentro un charm sumado (o el Bluetooth está apagado)")
            main.postDelayed({ conectar() }, 30_000)
            return
        }
        actualizarFijo("Puente del charm: esperando al charm")
        gatt = charm.connectGatt(this, true, llamadas, BluetoothDevice.TRANSPORT_LE)
    }

    private fun reconectar() {
        try { gatt?.close() } catch (_: Exception) {}
        gatt = null; salida = null; entrada = null
        synchronized(porEscribir) { porEscribir.clear(); escribiendo = false }
        if (corriendo) main.postDelayed({ conectar() }, 2_000)
    }

    private val llamadas = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, nuevo: Int) {
            if (nuevo == BluetoothProfile.STATE_CONNECTED) {
                actualizarFijo("Puente del charm: conectando…")
                g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_BALANCED)
                if (!g.requestMtu(247)) g.discoverServices()
            } else if (nuevo == BluetoothProfile.STATE_DISCONNECTED) {
                actualizarFijo("Puente del charm: esperando al charm")
                reconectar()
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            // lo que entra en una escritura: el MTU menos 3 de ATT y 1 del byte de los pedazos (como mucho 180, como la web)
            pedazo = ((if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23) - 4).coerceIn(19, 180)
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val s = g.getService(SERVICIO)
            salida = s?.getCharacteristic(SALIDA)
            entrada = s?.getCharacteristic(ENTRADA)
            val sal = salida
            if (sal == null || entrada == null) { actualizarFijo("Puente del charm: ese aparato no es un charm"); g.disconnect(); return }
            // avisar de SALIDA: escribir el descriptor pide la conexión cifrada (el vínculo ya está, no pregunta nada)
            g.setCharacteristicNotification(sal, true)
            val d = sal.getDescriptor(CCCD) ?: return
            if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
            else { @Suppress("DEPRECATION") run { d.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE; g.writeDescriptor(d) } }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) actualizarFijo("Puente del charm: conectado")
            else { actualizarFijo("Puente del charm: el charm no aceptó la conexión (¿lo sumaste desde este celu?)"); g.disconnect() }
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, valor: ByteArray) {
            if (c.uuid == SALIDA) juntar(valor)
        }

        @Deprecated("Android 12 y anteriores")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < 33 && c.uuid == SALIDA) juntar(c.value ?: return)
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            synchronized(porEscribir) { escribiendo = false }
            escribirSiguiente()
        }
    }

    // ---------------- los pedidos ----------------

    private fun juntar(v: ByteArray) {
        if (v.isEmpty()) return
        if ((v[0].toInt() and 1) != 0) partes.reset()
        partes.write(v, 1, v.size - 1)
        if ((v[0].toInt() and 2) != 0) {
            val todo = partes.toByteArray()
            partes.reset()
            trabajo.execute { contestar(atender(todo)) }
        }
    }

    /** Hace el pedido del charm con la conexión de este celular y arma la respuesta (cabecera, salto y cuerpo). */
    private fun atender(todo: ByteArray): ByteArray {
        val salto = todo.indexOf('\n'.code.toByte())
        val cab = try { JSONObject(String(todo, 0, if (salto < 0) todo.size else salto, Charsets.UTF_8)) } catch (_: Exception) {
            return armar(JSONObject().put("s", -1).put("e", "pedido mal armado"), ByteArray(0))
        }
        val ruta = cab.optString("r")
        if (!permitida(ruta)) return armar(JSONObject().put("s", 403).put("t", "application/json"), """{"error":"el puente no pasa eso"}""".toByteArray())
        val base = Prefs(this).base ?: return armar(JSONObject().put("s", -1).put("e", "el celu no tiene una oficina vinculada"), ByteArray(0))
        val metodo = cab.optString("m", "GET")
        val cuerpo = if (salto >= 0 && metodo != "GET") todo.copyOfRange(salto + 1, todo.size) else null
        pedidos++
        actualizarFijo("Puente del charm: conectado · $pedidos ${if (pedidos == 1) "pedido" else "pedidos"}")
        return try {
            val con = URL(base.trimEnd('/') + ruta).openConnection() as HttpURLConnection
            con.requestMethod = metodo
            con.connectTimeout = 15_000
            con.readTimeout = 180_000                  // la secretaría puede tardar un par de minutos
            con.useCaches = false
            cab.optString("t").takeIf { it.isNotEmpty() }?.let { con.setRequestProperty("Content-Type", it) }
            cab.optString("a").takeIf { it.isNotEmpty() }?.let { con.setRequestProperty("Authorization", it) }
            if (cuerpo != null) {
                con.setRequestProperty("Origin", base.trimEnd('/'))
                con.doOutput = true
                con.setFixedLengthStreamingMode(cuerpo.size)
                con.outputStream.use { it.write(cuerpo) }
            }
            val st = con.responseCode
            val datos = (if (st >= 400) con.errorStream else con.inputStream)?.use { it.readBytes() } ?: ByteArray(0)
            con.disconnect()
            armar(JSONObject().put("s", st).put("t", con.contentType ?: ""), datos)
        } catch (_: Exception) {
            armar(JSONObject().put("s", -1).put("e", "el celu no llegó a la oficina"), ByteArray(0))
        }
    }

    private fun armar(cab: JSONObject, cuerpo: ByteArray): ByteArray = (cab.toString() + "\n").toByteArray(Charsets.UTF_8) + cuerpo

    private fun contestar(todo: ByteArray) {
        val trozos = ArrayList<ByteArray>()
        var off = 0
        do {
            val k = minOf(pedazo, todo.size - off)
            val b = ByteArray(k + 1)
            b[0] = ((if (off == 0) 1 else 0) or (if (off + k >= todo.size) 2 else 0)).toByte()
            System.arraycopy(todo, off, b, 1, k)
            trozos.add(b)
            off += k
        } while (off < todo.size)
        synchronized(porEscribir) { porEscribir.addAll(trozos) }
        escribirSiguiente()
    }

    /** De a una escritura: la siguiente cuando Android avisa que salió la anterior (onCharacteristicWrite). */
    private fun escribirSiguiente() {
        val g = gatt ?: return
        val c = entrada ?: return
        val b: ByteArray
        synchronized(porEscribir) {
            if (escribiendo) return
            b = porEscribir.removeFirstOrNull() ?: return
            escribiendo = true
        }
        val tipo = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        val salio = if (Build.VERSION.SDK_INT >= 33) g.writeCharacteristic(c, b, tipo) == BluetoothGatt.GATT_SUCCESS
        else @Suppress("DEPRECATION") run { c.writeType = tipo; c.value = b; g.writeCharacteristic(c) }
        if (!salio) {
            // la pila está llena: se vuelve a probar en un ratito con el mismo pedazo
            synchronized(porEscribir) { porEscribir.addFirst(b); escribiendo = false }
            main.postDelayed({ escribirSiguiente() }, 15)
        }
    }

    // ---------------- el aviso fijo ----------------

    private fun fijo(texto: String) = NotificationCompat.Builder(this, AvisosNativos.CANAL_FIJO)
        .setSmallIcon(R.drawable.ic_aviso)
        .setContentTitle(texto)
        .setOngoing(true)
        .setSilent(true)
        .setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .addAction(0, "Apagar el puente", PendingIntent.getService(this, 1, Intent(this, PuenteCharm::class.java).setAction(APAGAR),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        .setContentIntent(AvisosNativos.abrirApp(this, "#/", 7))
        .build()

    private fun actualizarFijo(texto: String) {
        if (texto == textoFijo) return
        textoFijo = texto
        AvisosNativos.notificar(this, null, ID_FIJO, fijo(texto))
    }

    companion object {
        private const val ID_FIJO = 7301
        private const val APAGAR = "app.oficina.android.PUENTE_APAGAR"
        private fun uuid(n: Int): UUID = UUID.fromString("c4a7000$n-6b1d-4f3e-9a52-3c7e1d0f8b21")
        val SERVICIO: UUID = uuid(1)
        val SALIDA: UUID = uuid(6)
        val ENTRADA: UUID = uuid(7)
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        /** Lo que el puente deja pasar: solo lo del charm (lo mismo que la web). */
        fun permitida(ruta: String): Boolean = Regex("""^/api/(charm(/|\?|$)|dispositivos/canjear$)""").containsMatchIn(ruta)

        fun puedeUsarBluetooth(ctx: Context): Boolean = Build.VERSION.SDK_INT < 31 ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

        fun prender(ctx: Context) {
            Prefs(ctx).puenteActivo = true
            ContextCompat.startForegroundService(ctx, Intent(ctx, PuenteCharm::class.java))
        }

        fun apagar(ctx: Context) {
            Prefs(ctx).puenteActivo = false
            ctx.stopService(Intent(ctx, PuenteCharm::class.java))
        }

        /** Al prender el teléfono o actualizar la app: si estaba prendido, vuelve. */
        fun asegurar(ctx: Context) {
            if (!Prefs(ctx).puenteActivo || !puedeUsarBluetooth(ctx)) return
            try { ContextCompat.startForegroundService(ctx, Intent(ctx, PuenteCharm::class.java)) } catch (_: Exception) {}
        }
    }
}
