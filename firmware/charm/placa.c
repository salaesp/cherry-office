// La placa: Waveshare ESP32-S3-Touch-LCD-1.83 (placa.h). Escrito con el driver de ESP-IDF directo (esp_lcd, i2c_master, i2s_std) y
// la librería esp_codec_dev de Espressif (src/esp_codec_dev, Apache-2.0), sin librerías de Arduino: así todo lo de I2C (táctil, batería,
// acelerómetro y los dos chips de audio) comparte un solo bus del driver nuevo.
// Pines y ajustes: del paquete de la placa de Waveshare (componente esp32_s3_touch_lcd_1_83 2.0.0, Apache-2.0), de sus ejemplos
// (github.com/waveshareteam/ESP32-S3-Touch-LCD-1.83, Apache-2.0) y del esquema: el botón PWR va al AXP2101 (PWRON), no a un pin del ESP32.
// SIN PROBAR EN LA PLACA: ver README.md, «Qué mirar al probar por primera vez».
#include "placa.h"

#include <string.h>
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/i2s_std.h"
#include "driver/ledc.h"
#include "driver/rtc_io.h"
#include "driver/spi_master.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_vendor.h"
#include "esp_log.h"
#include "esp_sleep.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include "src/esp_codec_dev/include/esp_codec_dev.h"
#include "src/esp_codec_dev/include/esp_codec_dev_defaults.h"
#include "src/esp_codec_dev/device/include/es7210_adc.h"
#include "src/esp_codec_dev/device/include/es8311_codec.h"

static const char* TAG = "placa";

/* ---------------- pines ---------------- */
#define PIN_I2C_SDA   GPIO_NUM_15
#define PIN_I2C_SCL   GPIO_NUM_14
#define PIN_LCD_SCK   GPIO_NUM_6
#define PIN_LCD_MOSI  GPIO_NUM_7
#define PIN_LCD_CS    GPIO_NUM_5
#define PIN_LCD_DC    GPIO_NUM_4
#define PIN_LCD_RST   GPIO_NUM_38
#define PIN_LCD_LUZ   GPIO_NUM_40
#define PIN_TP_RST    GPIO_NUM_39
#define PIN_TP_INT    GPIO_NUM_13
#define PIN_BOOT      GPIO_NUM_0
#define PIN_I2S_MCLK  GPIO_NUM_16
#define PIN_I2S_BCLK  GPIO_NUM_9
#define PIN_I2S_WS    GPIO_NUM_45
#define PIN_I2S_DOUT  GPIO_NUM_8
#define PIN_I2S_DIN   GPIO_NUM_10
#define PIN_PARLANTE  GPIO_NUM_46      /* habilita el amplificador */

/* ---------------- ajustes que se pueden tocar al probar ---------------- */
#define LCD_HZ          (40 * 1000 * 1000)   /* Waveshare usa 24 MHz; si la imagen sale con basura, bajar a 24 */
#define LCD_GAP_X       0                    /* corrimiento del panel dentro de la memoria del ST7789 (Waveshare usa 0, 0) */
#define LCD_GAP_Y       0
#define LCD_INVERTIR    true                 /* los IPS van con los colores invertidos (como el ejemplo); si se ven en negativo, false */
#define TACTIL_ESPEJO_X false                /* si el toque sale del otro lado, darlos vuelta */
#define TACTIL_ESPEJO_Y false
#define MIC_GANANCIA    30.0f                /* dB; Waveshare usa 24. Si la voz llega baja, subir; si satura, bajar */
#define PARLANTE_VOL    60                   /* 0 a 100 */
#define FRECUENCIA      16000

#define ADDR_TACTIL 0x15
#define ADDR_PMU    0x34
#define ADDR_IMU    0x6B
#define ADDR_IMU2   0x6A

static i2c_master_bus_handle_t bus;
static i2c_master_dev_handle_t dev_tactil, dev_pmu, dev_imu;

static esp_err_t escribir(i2c_master_dev_handle_t d, uint8_t reg, uint8_t v) {
  uint8_t b[2] = {reg, v};
  return d ? i2c_master_transmit(d, b, 2, 50) : ESP_FAIL;
}
static esp_err_t leer(i2c_master_dev_handle_t d, uint8_t reg, uint8_t* v, size_t n) {
  return d ? i2c_master_transmit_receive(d, &reg, 1, v, n, 50) : ESP_FAIL;
}
static i2c_master_dev_handle_t agregar(uint8_t addr) {
  if (i2c_master_probe(bus, addr, 50) != ESP_OK) return NULL;
  i2c_device_config_t c = {0};
  c.dev_addr_length = I2C_ADDR_BIT_LEN_7;
  c.device_address = addr;
  c.scl_speed_hz = 400000;
  i2c_master_dev_handle_t d = NULL;
  return i2c_master_bus_add_device(bus, &c, &d) == ESP_OK ? d : NULL;
}

/* ---------------- pantalla ---------------- */
#define FRANJA 24                                   /* renglones por envío */
static esp_lcd_panel_handle_t panel;
static uint16_t* lienzo;
static uint16_t* franjas[2];
static SemaphoreHandle_t libres;

static bool envio_listo(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t* e, void* ctx) {
  BaseType_t despertar = pdFALSE;
  xSemaphoreGiveFromISR(libres, &despertar);
  return despertar == pdTRUE;
}

static bool iniciar_pantalla(void) {
  /* la luz, apagada desde el primer momento: suelta (o retenida por el dormir) puede prenderse sola mientras arranca el panel */
  gpio_hold_dis(PIN_LCD_LUZ);
  gpio_reset_pin(PIN_LCD_LUZ);
  gpio_set_direction(PIN_LCD_LUZ, GPIO_MODE_OUTPUT);
  gpio_set_level(PIN_LCD_LUZ, 0);
  lienzo = heap_caps_calloc(PLACA_ANCHO * PLACA_ALTO, 2, MALLOC_CAP_SPIRAM);
  for (int i = 0; i < 2; i++) franjas[i] = heap_caps_malloc(PLACA_ANCHO * FRANJA * 2, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
  libres = xSemaphoreCreateCounting(2, 2);
  if (!lienzo || !franjas[0] || !franjas[1] || !libres) return false;

  spi_bus_config_t b = {0};
  b.sclk_io_num = PIN_LCD_SCK; b.mosi_io_num = PIN_LCD_MOSI; b.miso_io_num = -1; b.quadwp_io_num = -1; b.quadhd_io_num = -1;
  b.max_transfer_sz = PLACA_ANCHO * FRANJA * 2;
  if (spi_bus_initialize(SPI2_HOST, &b, SPI_DMA_CH_AUTO) != ESP_OK) return false;

  esp_lcd_panel_io_spi_config_t io = {0};
  io.cs_gpio_num = PIN_LCD_CS; io.dc_gpio_num = PIN_LCD_DC; io.spi_mode = 0; io.pclk_hz = LCD_HZ;
  io.trans_queue_depth = 10; io.lcd_cmd_bits = 8; io.lcd_param_bits = 8; io.on_color_trans_done = envio_listo;
  esp_lcd_panel_io_handle_t ioh = NULL;
  if (esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io, &ioh) != ESP_OK) return false;

  esp_lcd_panel_dev_config_t pc = {0};
  pc.reset_gpio_num = PIN_LCD_RST; pc.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB; pc.bits_per_pixel = 16;
  if (esp_lcd_new_panel_st7789(ioh, &pc, &panel) != ESP_OK) return false;
  esp_lcd_panel_reset(panel);
  esp_lcd_panel_init(panel);
  esp_lcd_panel_invert_color(panel, LCD_INVERTIR);
  esp_lcd_panel_set_gap(panel, LCD_GAP_X, LCD_GAP_Y);
  placa_mostrar();                                   /* negro antes de prender la luz */
  esp_lcd_panel_disp_on_off(panel, true);

  ledc_timer_config_t t = {0};
  t.speed_mode = LEDC_LOW_SPEED_MODE; t.duty_resolution = LEDC_TIMER_10_BIT; t.timer_num = LEDC_TIMER_1; t.freq_hz = 5000; t.clk_cfg = LEDC_AUTO_CLK;
  ledc_timer_config(&t);
  ledc_channel_config_t ch = {0};
  ch.gpio_num = PIN_LCD_LUZ; ch.speed_mode = LEDC_LOW_SPEED_MODE; ch.channel = LEDC_CHANNEL_1; ch.timer_sel = LEDC_TIMER_1; ch.duty = 0;
  ledc_channel_config(&ch);
  return true;
}

uint16_t* placa_lienzo(void) { return lienzo; }

static bool girada = false;                           /* la pantalla dada vuelta: el lienzo sale al revés y el táctil también */
void placa_girar(bool g) { girada = g; }

void placa_mostrar(void) {
  if (!panel) return;
  int k = 0;
  for (int y = 0; y < PLACA_ALTO; y += FRANJA, k ^= 1) {
    int n = PLACA_ALTO - y < FRANJA ? PLACA_ALTO - y : FRANJA;
    xSemaphoreTake(libres, portMAX_DELAY);                     /* espera a que esta franja haya salido */
    uint16_t* d = franjas[k];
    if (girada) {                                              /* dada vuelta: el último punto del lienzo va primero */
      const uint16_t* o = lienzo + PLACA_ANCHO * PLACA_ALTO - 1 - y * PLACA_ANCHO;
      for (int i = 0; i < n * PLACA_ANCHO; i++) d[i] = (uint16_t)((o[-i] >> 8) | (o[-i] << 8));
    } else {
      const uint16_t* o = lienzo + y * PLACA_ANCHO;
      for (int i = 0; i < n * PLACA_ANCHO; i++) d[i] = (uint16_t)((o[i] >> 8) | (o[i] << 8));   /* el panel quiere el byte alto primero */
    }
    esp_lcd_panel_draw_bitmap(panel, 0, y, PLACA_ANCHO, y + n, d);
  }
  xSemaphoreTake(libres, portMAX_DELAY); xSemaphoreTake(libres, portMAX_DELAY);   /* que termine todo */
  xSemaphoreGive(libres); xSemaphoreGive(libres);
}

void placa_brillo(int p) {
  if (p < 0) p = 0;
  if (p > 100) p = 100;
  ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1, 1023 * p / 100);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1);
}

static void tactil_dormir(bool dormir);

void placa_pantalla_dormir(bool dormir) {
  tactil_dormir(dormir);                              /* con la pantalla apagada no hay nada que tocar: el táctil duerme también */
  if (!panel) return;
  if (dormir) { placa_brillo(0); esp_lcd_panel_disp_sleep(panel, true); }
  else { esp_lcd_panel_disp_sleep(panel, false); vTaskDelay(pdMS_TO_TICKS(10)); }
}

/* ---------------- táctil (CST816) ---------------- */
/* Con la pantalla apagada duerme del todo (no despierta nada: se prende con un botón). Dormido no contesta por I2C y solo lo
   despierta un pulso en TP_RST; después de eso tarda ~60 ms en arrancar, así que se lo configura en la primera lectura pasado ese rato. */
static bool tactil_dormido = false;
static TickType_t tactil_listo = 0;                   /* desde cuándo se lo puede configurar (0: ya está) */

static void tactil_dormir(bool dormir) {
  if (!dev_tactil || dormir == tactil_dormido) return;
  if (dormir) { escribir(dev_tactil, 0xE5, 0x03); tactil_dormido = true; return; }   /* 0xE5 = 3: dormir del todo */
  gpio_set_level(PIN_TP_RST, 0); vTaskDelay(pdMS_TO_TICKS(5));
  gpio_set_level(PIN_TP_RST, 1);
  tactil_listo = xTaskGetTickCount() + pdMS_TO_TICKS(60);
  if (!tactil_listo) tactil_listo = 1;
  tactil_dormido = false;
}

static bool iniciar_tactil(void) {
  gpio_config_t g = {0};
  g.pin_bit_mask = 1ULL << PIN_TP_RST; g.mode = GPIO_MODE_OUTPUT;
  gpio_config(&g);
  gpio_set_level(PIN_TP_RST, 0); vTaskDelay(pdMS_TO_TICKS(10));
  gpio_set_level(PIN_TP_RST, 1); vTaskDelay(pdMS_TO_TICKS(60));
  gpio_config_t i = {0};
  i.pin_bit_mask = 1ULL << PIN_TP_INT; i.mode = GPIO_MODE_INPUT; i.pull_up_en = GPIO_PULLUP_ENABLE;
  gpio_config(&i);
  dev_tactil = agregar(ADDR_TACTIL);
  if (!dev_tactil) return false;
  escribir(dev_tactil, 0xFE, 0x01);          /* que no se duerma solo: dormido no contesta por I2C */
  return true;
}

bool placa_tactil(int* x, int* y) {
  if (tactil_dormido) return false;
  if (tactil_listo) {                                  /* recién despierto: esperar a que arranque y que no se duerma solo */
    if ((int32_t)(xTaskGetTickCount() - tactil_listo) < 0) return false;
    if (escribir(dev_tactil, 0xFE, 0x01) != ESP_OK) return false;
    tactil_listo = 0;
  }
  uint8_t b[5];
  if (leer(dev_tactil, 0x02, b, 5) != ESP_OK) return false;
  if ((b[0] & 0x0F) == 0) return false;
  int px = ((b[1] & 0x0F) << 8) | b[2], py = ((b[3] & 0x0F) << 8) | b[4];
  if (TACTIL_ESPEJO_X) px = PLACA_ANCHO - 1 - px;
  if (TACTIL_ESPEJO_Y) py = PLACA_ALTO - 1 - py;
  if (px < 0 || py < 0 || px >= PLACA_ANCHO || py >= PLACA_ALTO) return false;
  if (girada) { px = PLACA_ANCHO - 1 - px; py = PLACA_ALTO - 1 - py; }
  *x = px; *y = py;
  return true;
}

bool placa_boot_abajo(void) { return gpio_get_level(PIN_BOOT) == 0; }

/* ---------------- batería y botón PWR (AXP2101) ---------------- */
static bool iniciar_pmu(void) {
  dev_pmu = agregar(ADDR_PMU);
  uint8_t v = 0;
  if (leer(dev_pmu, 0x03, &v, 1) != ESP_OK || v != 0x4A) { ESP_LOGW(TAG, "AXP2101: no contesta (id 0x%02x)", v); return false; }
  if (leer(dev_pmu, 0x30, &v, 1) == ESP_OK) escribir(dev_pmu, 0x30, (v & ~0x02) | 0x1D);   /* medir batería, VBUS, sistema y temperatura */
  if (leer(dev_pmu, 0x41, &v, 1) == ESP_OK) escribir(dev_pmu, 0x41, v | 0x0C);            /* avisos de PWR corto (bit 3) y largo (bit 2) */
  escribir(dev_pmu, 0x49, 0x0C);                                                          /* borrar los que hubiera */
  return true;
}

bool placa_pwr_corto(void) {
  static TickType_t ultima = 0;
  TickType_t ahora = xTaskGetTickCount();
  if (!dev_pmu || ahora - ultima < pdMS_TO_TICKS(40)) return false;
  ultima = ahora;
  uint8_t v = 0;
  if (leer(dev_pmu, 0x49, &v, 1) != ESP_OK || !(v & 0x0C)) return false;
  escribir(dev_pmu, 0x49, v & 0x0C);
  return (v & 0x08) != 0;
}

int placa_bateria(void) {
  uint8_t s = 0, p = 0;
  if (leer(dev_pmu, 0x00, &s, 1) != ESP_OK || !(s & 0x08)) return -1;
  if (leer(dev_pmu, 0xA4, &p, 1) != ESP_OK) return -1;
  return p > 100 ? 100 : p;
}
bool placa_cargando(void) { uint8_t s = 0; return leer(dev_pmu, 0x01, &s, 1) == ESP_OK && (s >> 5) == 1; }
bool placa_enchufada(void) { uint8_t s = 0; return leer(dev_pmu, 0x00, &s, 1) == ESP_OK && (s & 0x20); }

/* ---------------- movimiento (QMI8658) ---------------- */
static int16_t ultimo[3];
static bool hay_ultimo = false, imu_prendido = false;
static TickType_t imu_desde = 0;                       /* recién prendido: las primeras lecturas no valen */

/* Prendido solo cuando se usa (la pantalla apagada con «Al levantarlo»), en el modo de bajo consumo: 21 lecturas por segundo, y
   el charm mira una cada 150 ms. Apagado: CTRL7 sin sensores y CTRL1 sin su reloj interno. El giroscopio no se prende nunca. */
#define IMU_ODR 0x0D                                   /* CTRL2, los 4 bits de abajo: 21 Hz de bajo consumo (normal de antes: 0x06, 125 Hz) */
void placa_movimiento_prender(bool prender) {
  if (!dev_imu || prender == imu_prendido) return;
  if (prender) {
    escribir(dev_imu, 0x02, 0x40);                     /* CTRL1: direcciones que avanzan solas, con el reloj interno */
    escribir(dev_imu, 0x03, 0x10 | IMU_ODR);           /* CTRL2: ±4 g */
    escribir(dev_imu, 0x08, 0x01);                     /* CTRL7: solo el acelerómetro */
    imu_desde = xTaskGetTickCount();
  } else {
    escribir(dev_imu, 0x08, 0x00); escribir(dev_imu, 0x02, 0x41);
  }
  imu_prendido = prender; hay_ultimo = false;
}

static bool iniciar_imu(void) {
  dev_imu = agregar(ADDR_IMU);
  if (!dev_imu) dev_imu = agregar(ADDR_IMU2);
  uint8_t v = 0;
  if (leer(dev_imu, 0x00, &v, 1) != ESP_OK || v != 0x05) { ESP_LOGW(TAG, "QMI8658: no contesta (id 0x%02x)", v); dev_imu = NULL; return false; }
  imu_prendido = true; placa_movimiento_prender(false);   /* queda apagado hasta que se use */
  return true;
}

bool placa_movimiento(void) {
  if (!imu_prendido || xTaskGetTickCount() - imu_desde < pdMS_TO_TICKS(150)) return false;
  uint8_t b[6];
  if (leer(dev_imu, 0x35, b, 6) != ESP_OK) return false;
  int16_t a[3] = {(int16_t)(b[0] | b[1] << 8), (int16_t)(b[2] | b[3] << 8), (int16_t)(b[4] | b[5] << 8)};
  bool movio = false;
  if (hay_ultimo) {
    int d = 0;
    for (int i = 0; i < 3; i++) d += a[i] > ultimo[i] ? a[i] - ultimo[i] : ultimo[i] - a[i];
    movio = d > 2400;                        /* ~0,3 g de cambio entre dos lecturas (a ±4 g son 8192 por g) */
  }
  memcpy(ultimo, a, sizeof a); hay_ultimo = true;
  return movio;
}

/* ---------------- audio (ES7210: micrófonos · ES8311: parlante) ---------------- */
static esp_codec_dev_handle_t mic, parlante;
/* Cada chip prendido solo mientras se usa: los dos gastan varios mA prendidos. El micrófono, mientras escucha (placa_mic); el
   parlante se prende al sonar algo y se apaga solo al rato (placa_parlante_reposo), salvo en la llamada, que lo retiene. Abrir y
   cerrar comparten el I2S entre tareas: van con candado. */
static SemaphoreHandle_t audio_mx;
static bool mic_abierto = false, parlante_abierto = false;
static volatile int parlante_usos = 0;                 /* sonidos andando ahora */
static volatile TickType_t parlante_ultimo = 0;        /* cuándo terminó el último */
static int volumen = PARLANTE_VOL;
static const esp_codec_dev_sample_info_t FORMATO = { .bits_per_sample = 16, .channel = 2, .sample_rate = FRECUENCIA };
#define PARLANTE_REPOSO_MS 1500                        /* sin sonar este rato, se apaga */

static bool iniciar_audio(void) {
  i2s_chan_handle_t tx = NULL, rx = NULL;
  i2s_chan_config_t cc = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  cc.auto_clear = true;
  if (i2s_new_channel(&cc, &tx, &rx) != ESP_OK) return false;
  i2s_std_config_t std = {
    .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(FRECUENCIA),
    .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
    .gpio_cfg = { .mclk = PIN_I2S_MCLK, .bclk = PIN_I2S_BCLK, .ws = PIN_I2S_WS, .dout = PIN_I2S_DOUT, .din = PIN_I2S_DIN },
  };
  if (i2s_channel_init_std_mode(tx, &std) != ESP_OK || i2s_channel_init_std_mode(rx, &std) != ESP_OK) return false;
  i2s_channel_enable(tx); i2s_channel_enable(rx);

  audio_codec_i2s_cfg_t ic = { .port = I2S_NUM_0, .rx_handle = rx, .tx_handle = tx };
  const audio_codec_data_if_t* datos = audio_codec_new_i2s_data(&ic);
  if (!datos) return false;

  audio_codec_i2c_cfg_t c_es8311 = { .port = I2C_NUM_0, .addr = ES8311_CODEC_DEFAULT_ADDR, .bus_handle = bus };
  es8311_codec_cfg_t es8311 = {0};
  es8311.ctrl_if = audio_codec_new_i2c_ctrl(&c_es8311);
  es8311.gpio_if = audio_codec_new_gpio();
  es8311.codec_mode = ESP_CODEC_DEV_WORK_MODE_DAC;
  es8311.pa_pin = PIN_PARLANTE;
  es8311.use_mclk = true;
  es8311.hw_gain.pa_voltage = 5.0; es8311.hw_gain.codec_dac_voltage = 3.3;
  esp_codec_dev_cfg_t dp = { .dev_type = ESP_CODEC_DEV_TYPE_OUT, .codec_if = es8311_codec_new(&es8311), .data_if = datos };
  parlante = dp.codec_if ? esp_codec_dev_new(&dp) : NULL;

  audio_codec_i2c_cfg_t c_es7210 = { .port = I2C_NUM_0, .addr = ES7210_CODEC_DEFAULT_ADDR, .bus_handle = bus };
  es7210_codec_cfg_t es7210 = {0};
  es7210.ctrl_if = audio_codec_new_i2c_ctrl(&c_es7210);
  es7210.mic_selected = ES7120_SEL_MIC1 | ES7120_SEL_MIC2;
  esp_codec_dev_cfg_t dm = { .dev_type = ESP_CODEC_DEV_TYPE_IN, .codec_if = es7210_codec_new(&es7210), .data_if = datos };
  mic = dm.codec_if ? esp_codec_dev_new(&dm) : NULL;
  if (!mic) return false;

  audio_mx = xSemaphoreCreateMutex();
  if (!audio_mx) return false;
  /* se prueban los dos y quedan cerrados: el micrófono se abre al escuchar y el parlante al sonar */
  esp_codec_dev_sample_info_t fs = FORMATO;
  if (esp_codec_dev_open(mic, &fs) != ESP_CODEC_DEV_OK) return false;
  esp_codec_dev_close(mic);
  if (parlante && esp_codec_dev_open(parlante, &fs) == ESP_CODEC_DEV_OK) esp_codec_dev_close(parlante);
  else parlante = NULL;
  return true;
}

bool placa_mic(bool abrir) {
  if (!mic || !audio_mx) return false;
  bool ok = true;
  xSemaphoreTake(audio_mx, portMAX_DELAY);
  if (abrir && !mic_abierto) {
    esp_codec_dev_sample_info_t fs = FORMATO;
    ok = esp_codec_dev_open(mic, &fs) == ESP_CODEC_DEV_OK;
    if (ok) { esp_codec_dev_set_in_gain(mic, MIC_GANANCIA); mic_abierto = true; }
  } else if (!abrir && mic_abierto) {
    esp_codec_dev_close(mic); mic_abierto = false;
  }
  xSemaphoreGive(audio_mx);
  return ok;
}

bool placa_audio_leer(int16_t* estereo, size_t pares) {
  return mic && mic_abierto && esp_codec_dev_read(mic, estereo, (int)(pares * 4)) == ESP_CODEC_DEV_OK;
}

/* Para sonar algo: lo prende si hace falta (y cuenta que está sonando, así el reposo no lo apaga en medio). */
static bool parlante_tomar(void) {
  if (!parlante || !audio_mx) return false;
  xSemaphoreTake(audio_mx, portMAX_DELAY);
  if (!parlante_abierto) {
    esp_codec_dev_sample_info_t fs = FORMATO;
    if (esp_codec_dev_open(parlante, &fs) == ESP_CODEC_DEV_OK) {
      esp_codec_dev_set_out_vol(parlante, volumen);
      parlante_abierto = true;
      static int16_t silencio[2 * 160];                /* 10 ms de silencio: que arranque antes de lo que suena */
      esp_codec_dev_write(parlante, silencio, sizeof silencio);
      esp_codec_dev_write(parlante, silencio, sizeof silencio);
    }
  }
  const bool ok = parlante_abierto;
  if (ok) parlante_usos++;
  xSemaphoreGive(audio_mx);
  return ok;
}
static void parlante_soltar(void) {
  xSemaphoreTake(audio_mx, portMAX_DELAY);
  parlante_usos--; parlante_ultimo = xTaskGetTickCount();
  xSemaphoreGive(audio_mx);
}

void placa_parlante_reposo(bool retener) {
  if (!parlante || !audio_mx) return;
  if (retener) { if (!parlante_abierto && parlante_tomar()) parlante_soltar(); return; }   /* la llamada: prendido de punta a punta */
  /* con el micrófono abierto no se apaga: comparten el I2S y la librería deja colgado el cierre de uno mientras el otro anda */
  if (!parlante_abierto || mic_abierto || parlante_usos > 0 || xTaskGetTickCount() - parlante_ultimo < pdMS_TO_TICKS(PARLANTE_REPOSO_MS)) return;
  xSemaphoreTake(audio_mx, portMAX_DELAY);
  if (parlante_abierto && !mic_abierto && parlante_usos == 0) { esp_codec_dev_close(parlante); parlante_abierto = false; }
  xSemaphoreGive(audio_mx);
}

void placa_volumen(int p) {
  if (p < 0) p = 0;
  if (p > 100) p = 100;
  volumen = p;
  if (parlante && audio_mx) {
    xSemaphoreTake(audio_mx, portMAX_DELAY);
    if (parlante_abierto) esp_codec_dev_set_out_vol(parlante, p);
    xSemaphoreGive(audio_mx);
  }
}

void placa_pitido(int hz, int ms) {
  if (!parlante_tomar()) return;
  static int16_t b[2 * 160];                   /* 10 ms */
  const int vueltas = ms / 10;
  uint32_t fase = 0, paso = (uint32_t)((uint64_t)hz * 65536 / FRECUENCIA);
  for (int v = 0; v < vueltas; v++) {
    for (int i = 0; i < 160; i++) {
      // onda triangular (suena más suave que la cuadrada), con entrada y salida para que no haga «clic»
      int f = (int)((fase >> 4) & 0xFFF);       /* 0..4095 */
      int tri = f < 2048 ? f * 2 - 2048 : 6143 - f * 2;
      int env = v == 0 ? i * 64 / 160 : v == vueltas - 1 ? (160 - i) * 64 / 160 : 64;
      int16_t s = (int16_t)(tri * 3 * env / 64);
      b[2 * i] = s; b[2 * i + 1] = s;
      fase += paso;
    }
    esp_codec_dev_write(parlante, b, sizeof b);
  }
  parlante_soltar();
}

void placa_audio_tocar(const int16_t* mono, size_t n) {
  if (!parlante_tomar()) return;
  static int16_t b[2 * 256];
  for (size_t i = 0; i < n; i += 256) {
    size_t k = n - i < 256 ? n - i : 256;
    for (size_t j = 0; j < k; j++) { b[2 * j] = mono[i + j]; b[2 * j + 1] = mono[i + j]; }
    esp_codec_dev_write(parlante, b, (int)(k * 4));
  }
  parlante_soltar();
}

/* ---------------- dormir ---------------- */
int placa_desperto_por(void) {
  switch (esp_sleep_get_wakeup_cause()) {
    case ESP_SLEEP_WAKEUP_EXT1: return (esp_sleep_get_ext1_wakeup_status() & (1ULL << PIN_BOOT)) ? PLACA_DESPERTO_BOTON : PLACA_DESPERTO_TOQUE;
    case ESP_SLEEP_WAKEUP_TIMER: return PLACA_DESPERTO_RELOJ;
    default: return PLACA_DESPERTO_ENCENDIDO;
  }
}

/* Los dos chips de audio quedan con corriente mientras el ESP32 duerme (el AXP2101 no corta su línea): prendidos, con los micrófonos
   polarizados, gastan varios mA, mucho más que el ESP32 dormido. Se los manda a dormir con lo mismo que hace esp_codec_dev al cerrarlos
   (es7210_stop, es8311_suspend). Si este arranque no los abrió (despierto solo), se escribe directo: lo que quedó de antes se apaga igual. */
static void escribir_todos(i2c_master_dev_handle_t d, const uint8_t (*regs)[2], size_t n) {
  for (size_t i = 0; i < n; i++) escribir(d, regs[i][0], regs[i][1]);
}
static void dormir_audio(void) {
  static const uint8_t es7210[][2] = {{0x47, 0xFF}, {0x48, 0xFF}, {0x49, 0xFF}, {0x4A, 0xFF}, {0x4B, 0xFF}, {0x4C, 0xFF},
                                      {0x40, 0xC0}, {0x01, 0x7F}, {0x06, 0x07}};
  static const uint8_t es8311[][2] = {{0x32, 0x00}, {0x17, 0x00}, {0x0E, 0xFF}, {0x12, 0x02}, {0x14, 0x00}, {0x0D, 0xFA}, {0x15, 0x00},
                                      {0x02, 0x10}, {0x00, 0x00}, {0x00, 0x1F}, {0x01, 0x30}, {0x01, 0x00}, {0x45, 0x00}, {0x0D, 0xFC},
                                      {0x02, 0x00}};
  if (audio_mx) {                                     /* este arranque los abrió: cerrar lo que siga abierto alcanza */
    xSemaphoreTake(audio_mx, portMAX_DELAY);
    if (mic_abierto) { esp_codec_dev_close(mic); mic_abierto = false; }
    if (parlante_abierto) { esp_codec_dev_close(parlante); parlante_abierto = false; }
    xSemaphoreGive(audio_mx);
    return;
  }
  if (!bus) return;
  i2c_master_dev_handle_t d;
  if ((d = agregar(ES7210_CODEC_DEFAULT_ADDR >> 1))) { escribir_todos(d, es7210, sizeof es7210 / sizeof es7210[0]); i2c_master_bus_rm_device(d); }
  if ((d = agregar(ES8311_CODEC_DEFAULT_ADDR >> 1))) { escribir_todos(d, es8311, sizeof es8311 / sizeof es8311[0]); i2c_master_bus_rm_device(d); }
}

void placa_dormir_profundo(uint32_t segundos) {
  if (segundos) esp_sleep_enable_timer_wakeup((uint64_t)segundos * 1000000ULL);
  placa_pantalla_dormir(true);
  dormir_audio();
  placa_movimiento_prender(false);                    /* el acelerómetro: dormido no se usa */
  /* la luz y el amplificador quedan abajo mientras duerme (sueltos, el amplificador hace «clic» y la luz puede prenderse) */
  ledc_stop(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1, 0);
  gpio_set_level(PIN_LCD_LUZ, 0); gpio_hold_en(PIN_LCD_LUZ);
  gpio_set_direction(PIN_PARLANTE, GPIO_MODE_OUTPUT); gpio_set_level(PIN_PARLANTE, 0); gpio_hold_en(PIN_PARLANTE);
  gpio_deep_sleep_hold_en();
  /* el táctil ya quedó dormido del todo con la pantalla: tocarla no lo despierta, solo BOOT (o el reloj) */
  rtc_gpio_pullup_en(PIN_BOOT); rtc_gpio_pulldown_dis(PIN_BOOT);
  esp_sleep_enable_ext1_wakeup(1ULL << PIN_BOOT, ESP_EXT1_WAKEUP_ANY_LOW);
  esp_deep_sleep_start();
}

/* ---------------- arranque ---------------- */
bool placa_audio_iniciar(void) {
  static int hecho = 0;                          /* 0: no se intentó; 1: anduvo; -1: no anduvo */
  if (!hecho) { gpio_hold_dis(PIN_PARLANTE); hecho = bus && iniciar_audio() ? 1 : -1; }
  return hecho == 1;
}

int placa_iniciar(void) {
  int ok = 0;
  gpio_config_t g = {0};
  g.pin_bit_mask = 1ULL << PIN_BOOT; g.mode = GPIO_MODE_INPUT; g.pull_up_en = GPIO_PULLUP_ENABLE;
  gpio_config(&g);
  i2c_master_bus_config_t bc = {0};
  bc.i2c_port = I2C_NUM_0; bc.sda_io_num = PIN_I2C_SDA; bc.scl_io_num = PIN_I2C_SCL; bc.clk_source = I2C_CLK_SRC_DEFAULT;
  bc.glitch_ignore_cnt = 7; bc.flags.enable_internal_pullup = 1;
  if (i2c_new_master_bus(&bc, &bus) != ESP_OK) { ESP_LOGE(TAG, "no arrancó el I2C"); bus = NULL; }
  if (iniciar_pantalla()) ok |= PLACA_OK_PANTALLA;
  if (bus) {
    if (iniciar_pmu()) ok |= PLACA_OK_BATERIA;
    if (iniciar_tactil()) ok |= PLACA_OK_TACTIL;
    if (iniciar_imu()) ok |= PLACA_OK_MOVIM;
    /* despierto solo (el reloj, a ver si hay avisos): el audio no se arranca, porque prender el amplificador hace «clic»; si hay
       algo que mostrar, el programa lo arranca con placa_audio_iniciar */
    if (esp_sleep_get_wakeup_cause() != ESP_SLEEP_WAKEUP_TIMER && placa_audio_iniciar()) ok |= PLACA_OK_AUDIO;
  }
  ESP_LOGI(TAG, "pantalla %d · táctil %d · batería %d · movimiento %d · audio %d", !!(ok & PLACA_OK_PANTALLA), !!(ok & PLACA_OK_TACTIL),
           !!(ok & PLACA_OK_BATERIA), !!(ok & PLACA_OK_MOVIM), !!(ok & PLACA_OK_AUDIO));
  return ok;
}
