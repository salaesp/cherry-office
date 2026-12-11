// La placa: Waveshare ESP32-S3-Touch-LCD-1.83. Pantalla ST7789P de 240 × 284 por SPI, táctil CST816 y chip de batería AXP2101 (por
// él pasa el botón PWR), acelerómetro QMI8658 (el giroscopio no se usa), dos micrófonos (ES7210) y parlante (ES8311). Todo lo de I2C va por un solo bus.
// Pines: los del paquete de la placa de Waveshare (esp32_s3_touch_lcd_1_83, Apache-2.0) y su esquema; ver placa.c.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PLACA_ANCHO 240
#define PLACA_ALTO  284

/* Arranca todo. Devuelve una máscara con lo que anduvo (PLACA_OK_*): si algo falta, el resto sigue. */
#define PLACA_OK_PANTALLA (1 << 0)
#define PLACA_OK_TACTIL   (1 << 1)
#define PLACA_OK_BATERIA  (1 << 2)
#define PLACA_OK_MOVIM    (1 << 3)
#define PLACA_OK_AUDIO    (1 << 4)
int placa_iniciar(void);

/* ---- pantalla ---- */
uint16_t* placa_lienzo(void);            /* 240 × 284 puntos RGB565, en la PSRAM: se dibuja acá y después placa_mostrar */
void placa_mostrar(void);                /* manda el lienzo entero a la pantalla (~30 ms) */
void placa_brillo(int porciento);        /* la luz de fondo, de 0 a 100 */
void placa_pantalla_dormir(bool dormir); /* apaga el panel (y la luz) o lo vuelve a prender; el táctil duerme y despierta con él */
void placa_girar(bool girada);           /* da vuelta la pantalla (180°) y el táctil con ella; los botones siguen siendo los mismos */

/* ---- entrada ---- */
bool placa_tactil(int* x, int* y);       /* true si hay un dedo apoyado, y dónde (en puntos de la pantalla); con la pantalla apagada, nunca */
bool placa_boot_abajo(void);             /* el botón BOOT */
bool placa_pwr_corto(void);              /* true una vez por cada apretada corta de PWR (la larga apaga la placa: lo hace el AXP2101) */
bool placa_movimiento(void);             /* true si la placa se movió desde la vez anterior (levantarla, darla vuelta) */
void placa_movimiento_prender(bool p);   /* el acelerómetro: arranca apagado; prendido solo mientras se lo mira (las primeras 150 ms no cuentan) */

/* ---- batería ---- */
int  placa_bateria(void);                /* porcentaje, o -1 si no hay batería */
bool placa_cargando(void);
bool placa_enchufada(void);              /* hay USB */

/* ---- audio: 16 kHz, 16 bits, estéreo (un micrófono por lado) ----
   Cada chip prendido solo mientras se usa. El micrófono lo prende y lo apaga quien escucha (placa_mic); el parlante se prende solo al
   sonar algo y placa_parlante_reposo lo apaga al rato de no sonar, salvo que se lo retenga (la llamada). */
bool placa_mic(bool abrir);                              /* prende o apaga los micrófonos; false si no prendieron */
bool placa_audio_leer(int16_t* estereo, size_t pares);   /* bloquea hasta llenar `pares` pares de muestras (con el micrófono prendido) */
void placa_parlante_reposo(bool retener);                /* llamarla seguido: apaga el parlante si no sonó en 1,5 s; `retener` lo deja prendido */
void placa_pitido(int hz, int ms);                       /* un pitido corto por el parlante */
void placa_volumen(int porciento);                       /* el volumen del parlante, de 0 a 100 */
void placa_audio_tocar(const int16_t* mono, size_t n);   /* toca audio mono de 16 kHz (bloquea hasta mandarlo todo) */
bool placa_audio_iniciar(void);                          /* arranca el audio si placa_iniciar no lo hizo (despierto solo); true si anda */

/* ---- dormir ---- */
/* Duerme del todo (gasta casi nada) hasta que se apriete BOOT o pasen `segundos` (0: sin reloj); al despertar,
   el programa arranca de nuevo y placa_desperto_por dice por qué. */
void placa_dormir_profundo(uint32_t segundos);
#define PLACA_DESPERTO_ENCENDIDO 0
#define PLACA_DESPERTO_TOQUE     1   /* la pantalla: ya no pasa (el táctil duerme del todo); queda por los registros viejos */
#define PLACA_DESPERTO_RELOJ     2
#define PLACA_DESPERTO_BOTON     3   /* BOOT */
int placa_desperto_por(void);

#ifdef __cplusplus
}
#endif
