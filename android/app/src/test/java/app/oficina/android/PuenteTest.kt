package app.oficina.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** El puente del charm solo deja pasar lo del charm (PuenteCharm.permitida, lo mismo que oficina/ui/charm-ble.js). */
class PuenteTest {
    @Test fun dejaPasarLoDelCharm() {
        assertTrue(PuenteCharm.permitida("/api/charm/inicio?desde=3"))
        assertTrue(PuenteCharm.permitida("/api/charm/hablar?formato=adpcm8"))
        assertTrue(PuenteCharm.permitida("/api/charm"))
        assertTrue(PuenteCharm.permitida("/api/dispositivos/canjear"))
    }

    @Test fun noDejaPasarLoDemas() {
        assertFalse(PuenteCharm.permitida("/api/chat"))
        assertFalse(PuenteCharm.permitida("/api/charmx"))
        assertFalse(PuenteCharm.permitida("/api/dispositivos"))
        assertFalse(PuenteCharm.permitida("/api/dispositivos/canjear/otra"))
        assertFalse(PuenteCharm.permitida("http://otro/api/charm/inicio"))
    }
}
