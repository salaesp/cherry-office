package app.oficina.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Lo que trae el QR de Ajustes › Dispositivos: la dirección de la oficina y, si está protegida, un código de un solo uso. */
class ApiTest {
    @Test
    fun elCodigoVieneEnElFragmentoDelQR() {
        assertEquals("AbC123_-xyz9876", Api.codigoDe("https://of.tu-red.ts.net/?movil=1#vincular=AbC123_-xyz9876"))
        assertEquals("AbC123_-xyz9876", Api.codigoDe("https://of.tu-red.ts.net/#/bandeja&vincular=AbC123_-xyz9876"))
    }

    @Test
    fun sinCodigoOConCodigoRaroNoHayCodigo() {
        assertNull(Api.codigoDe("https://of.tu-red.ts.net/?movil=1#/bandeja"))
        assertNull(Api.codigoDe("compu.tu-red.ts.net"))
        assertNull(Api.codigoDe("https://of.tu-red.ts.net/#vincular=corto"))
        assertNull(Api.codigoDe("https://of.tu-red.ts.net/#vincular=con espacios y <raros>"))
    }

    @Test
    fun laDireccionSeSacaDelQRSinElCodigo() {
        assertEquals("https://of.tu-red.ts.net", Api.normalizar("https://of.tu-red.ts.net/?movil=1#vincular=AbC123_-xyz9876"))
        assertEquals("http://192.168.1.5:8765", Api.normalizar("http://192.168.1.5:8765/"))
    }
}
