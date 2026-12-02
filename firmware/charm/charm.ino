// El charm: le habla a la secretaría de la oficina (docs/charm.md). Waveshare ESP32-S3-ePaper-1.54 (V2).
//   En el menú:       BOOT → empieza a grabar · PWR → charla nueva (la siguiente pregunta no sigue la anterior)
//   Grabando:         BOOT → termina y lo manda a la oficina · PWR → cancela y descarta la grabación
//   Con la respuesta: BOOT → vuelve al menú · PWR → página siguiente
//   Una charla sigue mientras no pasen 15 minutos sin hablar; al encender, siempre empieza una nueva.
//   BOOT apretado 5 segundos al encender → borra la configuración (wifi, dirección y vínculo) y vuelve a pedirla
// La primera vez (o sin configuración) abre su propio wifi «Charm-XXXX» con una página para cargar el wifi de la oficina, la
// dirección de la oficina y el código de Ajustes › Dispositivos › Vincular el charm.
// SIN PROBAR EN LA PLACA: ver firmware/charm/README.md (cómo armarlo y qué mirar al probar). El código de Waveshare va incluido (NOTICE.md).
#include <Arduino.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <string>
#include <vector>
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_random.h"

// código de Waveshare para la placa (08_Audio_Test), incluido en esta carpeta sin cambios: ver NOTICE.md
#include "audio_bsp.h"
#include "src/display/epaper_driver_bsp.h"
#include "src/power/board_power_bsp.h"
#include "user_config.h"

#include "fuente.h"
#include "iconos.h"
#include "logica.h"

using namespace charm;

// ---- ajustes que se pueden tocar ----
static const int COLOR_NEGRO = 0x00;           // si la pantalla sale con los colores al revés, intercambiar estos dos
static const int COLOR_BLANCO = 0xFF;
static const int ESCALA = 2;                    // letra ×2: 16 columnas por 8 líneas de cuerpo
static const uint32_t FRECUENCIA = 16000;       // Hz, mono, 16 bits
static const uint32_t MAX_SEGUNDOS = 60;        // lo máximo que acepta la oficina
static const uint32_t MIN_MS = 800;
static const size_t TANDA_PARES = 4000;         // 250 ms de audio por lectura
static const int ESPERA_RESPUESTA_MS = 170000;  // la secretaría es un agente: puede tardar un par de minutos

static const int MARGEN = 4;                    // a los costados, para que la letra no toque el borde del panel
static const int COLS = (200 - 2 * MARGEN) / (GLIFO_ANCHO * ESCALA);   // 16
static const int ALTO_LINEA = GLIFO_ALTO * ESCALA + 2;           // 20
static const int LINEAS_CUERPO = 8;

// ---- hardware ----
static board_power_bsp_t energia(EPD_PWR_PIN, Audio_PWR_PIN, VBAT_PWR_PIN);
static epaper_driver_display* epd = nullptr;
static Preferences prefs;

struct Config { std::string ssid, clave, base, token, sesion; };
static Config cfg;

// Los tipos propios van acá, antes de la primera función: el Arduino genera los prototipos de las funciones al principio del archivo
// y los tipos que usan tienen que estar definidos antes.
enum Icono { SIN_ICONO, ICONO_ESPERANDO, ICONO_GRABANDO, ICONO_PENSANDO };
struct Resp { int status = -1; std::string cuerpo; std::string error; };

static void guardar() {
  prefs.putString("ssid", cfg.ssid.c_str()); prefs.putString("clave", cfg.clave.c_str());
  prefs.putString("base", cfg.base.c_str()); prefs.putString("token", cfg.token.c_str()); prefs.putString("sesion", cfg.sesion.c_str());
}

static void cargar() {
  cfg.ssid = prefs.getString("ssid", "").c_str(); cfg.clave = prefs.getString("clave", "").c_str();
  cfg.base = prefs.getString("base", "").c_str(); cfg.token = prefs.getString("token", "").c_str(); cfg.sesion = prefs.getString("sesion", "").c_str();
  if (cfg.sesion.empty()) {  // el UUID de su charla con la secretaría: se crea una vez y no cambia
    uint8_t r[16]; esp_fill_random(r, sizeof r);
    cfg.sesion = uuidV4(r);
    prefs.putString("sesion", cfg.sesion.c_str());
  }
}

static int preguntas = 0;   // cuántas preguntas lleva la charla actual (para mostrar si hay una en curso)

/* Una charla nueva con la secretaría: otro UUID de sesión (la oficina la ve como otra conversación). */
static void nuevaCharla() {
  uint8_t r[16]; esp_fill_random(r, sizeof r);
  cfg.sesion = uuidV4(r);
  prefs.putString("sesion", cfg.sesion.c_str());
  preguntas = 0;
}

/* Lo que dice la pantalla de la charla: si lo próximo que digas sigue una conversación o empieza una. */
static std::string estadoCharla() {
  if (preguntas == 0) return "charla nueva";
  return "charla en curso: " + std::to_string(preguntas) + (preguntas == 1 ? " pregunta" : " preguntas");
}

// ---------------- pantalla ----------------
static std::vector<uint8_t> caraBits;                  // la cara de la secretaría, en blanco y negro (la sube la interfaz de la oficina)
static int caraAncho = 0, caraAlto = 0;
static const int ICONO_LADO = 16;
static const int COLS_TITULO = (200 - 2 * 4 - ICONO_LADO - 4) / (GLIFO_ANCHO * 2);  // el título deja sitio al ícono, arriba a la derecha

static void pixelNegro(int x, int y) {
  if (x >= 0 && y >= 0 && x < EPD_WIDTH && y < EPD_HEIGHT) epd->EPD_DrawColorPixel(x, y, COLOR_NEGRO);
}

static void texto(const std::u32string& t, int x, int y, int escala) {
  for (size_t i = 0; i < t.size(); i++) dibujarGlifo(t[i], x + (int)i * GLIFO_ANCHO * escala, y, escala, pixelNegro);
}

static void dibujarIcono(Icono i, int x, int y) {
  const uint16_t* f = i == ICONO_ESPERANDO ? ICONO_MIC : i == ICONO_GRABANDO ? ICONO_REC : i == ICONO_PENSANDO ? ICONO_ESPERA : nullptr;
  if (!f) return;
  for (int fila = 0; fila < 16; fila++)
    for (int col = 0; col < 16; col++)
      if ((f[fila] >> (15 - col)) & 1) pixelNegro(x + col, y + fila);
}

/* La cara, lo más grande que entre (entera) en el hueco entre el título y el pie, centrada. */
static void dibujarCara(int reservado) {   // reservado: alto de la línea de estado que va arriba de la cara (0 si no hay)
  const int hueco = 166 - reservado;
  const int k = std::min(hueco / caraAlto, (200 - 2 * MARGEN) / caraAncho);
  if (k < 1) return;
  const int x0 = (EPD_WIDTH - caraAncho * k) / 2, y0 = ALTO_LINEA + 3 + reservado + (hueco - caraAlto * k) / 2;
  for (int y = 0; y < caraAlto; y++)
    for (int x = 0; x < caraAncho; x++)
      if (puntoNegro(caraBits.data(), caraAncho, x, y))
        for (int dy = 0; dy < k; dy++) for (int dx = 0; dx < k; dx++) pixelNegro(x0 + x * k + dx, y0 + y * k + dy);
}

/* Una pantalla completa: título arriba (con su ícono de estado a la derecha), hasta 8 líneas de cuerpo o la cara, y un pie chico.
   Refresca todo el panel (~2-3 s). */
static void pantalla(const std::string& titulo, const std::vector<std::u32string>& cuerpo, const std::string& pie, Icono icono = SIN_ICONO, bool conCara = false, const std::string& estado = "") {
  epd->EPD_Init();
  epd->EPD_Clear();
  dibujarIcono(icono, EPD_WIDTH - MARGEN - ICONO_LADO, 1);
  if (conCara && caraAncho > 0) {
    if (!estado.empty()) {   // una línea chica justo debajo del título
      auto e = paginar(decodificar(estado), (200 - 2 * MARGEN) / GLIFO_ANCHO, 1);
      if (!e[0].empty()) texto(e[0][0], MARGEN, ALTO_LINEA + 3, 1);
    }
    dibujarCara(estado.empty() ? 0 : 11);
  }
  auto tt = paginar(decodificar(titulo), icono == SIN_ICONO ? COLS : COLS_TITULO, 1);
  if (!tt[0].empty()) texto(tt[0][0], MARGEN, 0, ESCALA);
  for (int x = MARGEN; x < EPD_WIDTH - MARGEN; x++) { pixelNegro(x, ALTO_LINEA - 1); pixelNegro(x, ALTO_LINEA); }
  for (size_t i = 0; i < cuerpo.size() && (int)i < LINEAS_CUERPO; i++) texto(cuerpo[i], MARGEN, ALTO_LINEA + 4 + (int)i * ALTO_LINEA, ESCALA);
  auto pp = paginar(decodificar(pie), (200 - 2 * MARGEN) / GLIFO_ANCHO, 1);
  if (!pp[0].empty()) texto(pp[0][0], MARGEN, EPD_HEIGHT - GLIFO_ALTO - 1, 1);
  epd->EPD_Display();
}

static void pantallaTexto(const std::string& titulo, const std::string& cuerpo, const std::string& pie, Icono icono = SIN_ICONO) {
  auto p = paginar(decodificar(cuerpo), COLS, LINEAS_CUERPO);
  pantalla(titulo, p[0], pie, icono);
}

/* La cara y nada más (sin texto en el cuerpo): esperando y pensando. Si todavía no hay cara, la pantalla de texto de siempre. */
static void pantallaCara(const std::string& titulo, const std::string& textoSinCara, const std::string& pie, Icono icono, const std::string& estado = "") {
  if (caraAncho > 0) pantalla(titulo, {}, pie, icono, true, estado);
  else pantallaTexto(titulo, textoSinCara, pie, icono);
}

// ---------------- red ----------------
static Resp http(bool post, const std::string& base, const std::string& ruta, const char* token, const char* tipo, const uint8_t* datos, size_t n, int esperaMs) {
  Resp r;
  std::string url = base + ruta;
  esp_http_client_config_t c = {};
  c.url = url.c_str();
  c.method = post ? HTTP_METHOD_POST : HTTP_METHOD_GET;
  c.timeout_ms = esperaMs;
  c.crt_bundle_attach = esp_crt_bundle_attach;  // valida el certificado (Let's Encrypt de Tailscale, etc.); en http no se usa
  c.buffer_size = 2048;
  c.buffer_size_tx = 1024;
  esp_http_client_handle_t h = esp_http_client_init(&c);
  if (!h) { r.error = "no pude preparar el pedido"; return r; }
  if (token && *token) esp_http_client_set_header(h, "Authorization", (std::string("Bearer ") + token).c_str());
  if (tipo) esp_http_client_set_header(h, "Content-Type", tipo);
  esp_err_t e = esp_http_client_open(h, post ? (int)n : 0);
  if (e != ESP_OK) { r.error = esp_err_to_name(e); esp_http_client_cleanup(h); return r; }
  for (size_t off = 0; post && off < n;) {
    int w = esp_http_client_write(h, (const char*)datos + off, (int)std::min((size_t)4096, n - off));
    if (w < 0) { r.error = "se cortó al mandar"; esp_http_client_close(h); esp_http_client_cleanup(h); return r; }
    off += w;
  }
  esp_http_client_fetch_headers(h);
  r.status = esp_http_client_get_status_code(h);
  char buf[512];
  int k;
  while ((k = esp_http_client_read(h, buf, sizeof buf)) > 0 && r.cuerpo.size() < 32768) r.cuerpo.append(buf, k);
  esp_http_client_close(h);
  esp_http_client_cleanup(h);
  return r;
}

static bool conectarWifi(int ms) {
  WiFi.mode(WIFI_STA);
  WiFi.begin(cfg.ssid.c_str(), cfg.clave.c_str());
  for (int t = 0; t < ms && WiFi.status() != WL_CONNECTED; t += 250) delay(250);
  return WiFi.status() == WL_CONNECTED;
}

/* La cara que subió la interfaz de la oficina: {ancho, alto, bits}. Si no hay (o no se entiende), el charm sigue con texto. */
static void cargarCara() {
  Resp r = http(false, cfg.base, "/api/charm/cara", cfg.token.c_str(), nullptr, nullptr, 0, 15000);
  int w = 0, h = 0; std::string hex; std::vector<uint8_t> b;
  if (r.status == 200 && jsonEntero(r.cuerpo, "ancho", w) && jsonEntero(r.cuerpo, "alto", h) && jsonTexto(r.cuerpo, "bits", hex) && w > 0 && h > 0 && w <= 64 && h <= 64
      && hexABytes(hex, b) && (int)b.size() == ((w + 7) / 8) * h) { caraBits = b; caraAncho = w; caraAlto = h; }
}

/* El mensaje que se le muestra a la persona según lo que contestó la oficina. */
static std::string motivo(const Resp& r) {
  std::string e;
  if (r.status == 401) return "Este charm ya no esta vinculado. Mantene BOOT 5 s al encender para configurarlo de nuevo.";
  if (jsonTexto(r.cuerpo, "error", e)) return e;
  if (r.status < 0) return "No llegue a la oficina" + (r.error.empty() ? std::string() : " (" + r.error + ")") + ".";
  return "La oficina respondio " + std::to_string(r.status) + ".";
}

// ---------------- configuración por wifi propio ----------------
static std::string esc(const std::string& s) {
  std::string o;
  for (char c : s) { if (c == '&') o += "&amp;"; else if (c == '<') o += "&lt;"; else if (c == '>') o += "&gt;"; else if (c == '"') o += "&quot;"; else o += c; }
  return o;
}

static String paginaHtml(const std::string& aviso) {
  std::string h = "<!doctype html><html lang=es><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Charm</title>"
    "<body style='font:17px system-ui;max-width:26rem;margin:2rem auto;padding:0 1rem'><h1>Configurar el charm</h1>";
  if (!aviso.empty()) h += "<p style='color:#b00'><b>" + esc(aviso) + "</b></p>";
  h += "<form method=post action=/guardar>"
       "<p>Wifi de la oficina<br><input name=ssid style='width:100%;font-size:1rem' required></p>"
       "<p>Clave del wifi<br><input name=clave type=password style='width:100%;font-size:1rem'></p>"
       "<p>Direccion de la oficina<br><input name=base placeholder='https://mi-maquina.tu-red.ts.net' style='width:100%;font-size:1rem' required></p>"
       "<p>Codigo (Ajustes &rsaquo; Dispositivos &rsaquo; Vincular el charm)<br><input name=codigo style='width:100%;font-size:1rem' required autocapitalize=off autocorrect=off></p>"
       "<p><button style='font-size:1.1rem;padding:.5rem 1.2rem'>Guardar</button></p></form></body></html>";
  return String(h.c_str());
}

static void configurar() {
  uint8_t mac[6]; WiFi.macAddress(mac);
  char ap[16]; snprintf(ap, sizeof ap, "Charm-%02X%02X", mac[4], mac[5]);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(ap);
  pantallaTexto("Configurar", std::string("Conectate al wifi\n") + ap + "\ny abri\n192.168.4.1", "desde el celular o la compu");
  WebServer web(80);
  web.on("/", HTTP_GET, [&]() { web.send(200, "text/html; charset=utf-8", paginaHtml("")); });
  web.on("/guardar", HTTP_POST, [&]() {
    std::string ssid = web.arg("ssid").c_str(), clave = web.arg("clave").c_str(), codigo = web.arg("codigo").c_str();
    std::string base = normalizarBase(web.arg("base").c_str());
    for (char c : codigo) if (!(isalnum((unsigned char)c) || c == '-' || c == '_')) { web.send(200, "text/html; charset=utf-8", paginaHtml("El codigo tiene caracteres que no van.")); return; }
    codigo.erase(0, codigo.find_first_not_of(' '));
    if (base.empty() || ssid.empty() || codigo.size() < 8) { web.send(200, "text/html; charset=utf-8", paginaHtml("Faltan datos o la direccion no es valida.")); return; }
    cfg.ssid = ssid; cfg.clave = clave;
    WiFi.begin(ssid.c_str(), clave.c_str());
    for (int t = 0; t < 20000 && WiFi.status() != WL_CONNECTED; t += 250) delay(250);
    if (WiFi.status() != WL_CONNECTED) { web.send(200, "text/html; charset=utf-8", paginaHtml("No pude conectarme a ese wifi: revisa el nombre y la clave.")); return; }
    std::string cuerpo = "{\"codigo\":\"" + codigo + "\",\"nombre\":\"Charm\"}";
    Resp r = http(true, base, "/api/dispositivos/canjear", nullptr, "application/json", (const uint8_t*)cuerpo.data(), cuerpo.size(), 20000);
    std::string token;
    if (r.status != 200 || !jsonTexto(r.cuerpo, "token", token)) { web.send(200, "text/html; charset=utf-8", paginaHtml(motivo(r))); return; }
    cfg.base = base; cfg.token = token;
    guardar();
    web.send(200, "text/html; charset=utf-8", "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:17px system-ui;margin:2rem'><h1>Listo</h1><p>El charm se vinculo. Ya podes cerrar esta pagina.</p></body>");
    delay(1500);
    ESP.restart();
  });
  web.begin();
  for (;;) { web.handleClient(); delay(5); }
}

// ---------------- botones ----------------
struct Boton {
  int pin; bool previo = false; uint32_t desde = 0;
  explicit Boton(int p) : pin(p) {}
  void iniciar() { pinMode(pin, INPUT_PULLUP); }
  bool abajo() const { return digitalRead(pin) == LOW; }
  /* true una vez por pulsación, al apretar (con antirrebote) */
  bool clic() {
    bool a = abajo();
    if (a && !previo && millis() - desde > 40) { previo = true; desde = millis(); return true; }
    if (!a && previo && millis() - desde > 40) { previo = false; desde = millis(); }
    return false;
  }
};
static Boton botonBoot(BOOT_BUTTON_PIN), botonPwr(PWR_BUTTON_PIN);

// ---------------- hablar ----------------
static uint8_t* wav = nullptr;                       // 44 bytes de cabecera + el audio mono, en la PSRAM
static std::vector<std::u32string> respuesta;         // la respuesta, ya en líneas
static std::vector<std::vector<std::u32string>> paginas;
static size_t paginaActual = 0;
static std::string secretaria;
static bool enResultado = false;                     // se está viendo una respuesta (o un error): BOOT vuelve al menú
static uint32_t ultimaActividad = 0;                 // cuándo terminó la última respuesta (millis)
static const uint32_t CHARLA_VENCE_MS = 15UL * 60 * 1000;
static const char* PIE_MENU = "BOOT: hablar - PWR: charla nueva";  // 32 columnas, justo

static void mostrarPagina(size_t i) {
  paginaActual = i;
  enResultado = true;
  std::string pie = paginas.size() > 1 ? "pag " + std::to_string(i + 1) + "/" + std::to_string(paginas.size()) + " PWR: sigue BOOT: menu" : "BOOT: menu";
  pantalla(secretaria.empty() ? "Respuesta" : secretaria, paginas[i], pie);
}

/* El menú: la cara de la secretaría esperando (o un aviso en texto). */
static void reposo(const std::string& aviso = "", const std::string& pie = PIE_MENU) {
  enResultado = false;
  const std::string nombre = secretaria.empty() ? "Charm" : secretaria;
  if (aviso.empty()) pantallaCara(nombre, "Apretá BOOT\ny hablale\n\n" + estadoCharla(), pie, ICONO_ESPERANDO, estadoCharla());
  else pantallaTexto(nombre, aviso, pie, ICONO_ESPERANDO);
}

static void errorEnPantalla(const std::string& motivoTexto) {
  paginas.clear();
  enResultado = true;
  pantallaTexto("Ups", motivoTexto, "BOOT: menu");
}

static void hablar() {
  while (botonBoot.abajo()) delay(10);  // soltar el botón con el que se empezó
  if (ultimaActividad != 0 && millis() - ultimaActividad > CHARLA_VENCE_MS) nuevaCharla();   // pasó mucho: otra charla
  pantallaTexto("Escuchando", "Hablá ahora.\n\nBOOT: enviar\nPWR: cancelar", "BOOT: enviar - PWR: cancelar", ICONO_GRABANDO);
  const size_t maxMuestras = (size_t)MAX_SEGUNDOS * FRECUENCIA;
  int16_t* mono = (int16_t*)(wav + 44);
  static int16_t estereo[TANDA_PARES * 2];
  size_t n = 0;
  uint32_t t0 = millis();
  while (n + TANDA_PARES <= maxMuestras) {
    audio_playback_read(estereo, sizeof estereo);     // bloquea 250 ms
    n += estereoAMono(estereo, TANDA_PARES, mono + n);
    if (botonPwr.abajo()) {                            // cancelar: se descarta lo grabado y se vuelve al menú
      while (botonPwr.abajo()) delay(10);
      reposo();
      return;
    }
    if (botonBoot.abajo() && millis() - t0 > MIN_MS) break;
  }
  while (botonBoot.abajo()) delay(10);
  if (n < (size_t)(MIN_MS * FRECUENCIA / 1000)) { reposo("Muy corto.\nProba de nuevo"); return; }
  cabeceraWav(wav, (uint32_t)(n * 2), FRECUENCIA, 1);
  pantallaCara("Pensando", "Un momento...\n\n" + estadoCharla(), "un momento...", ICONO_PENSANDO, estadoCharla());
  std::string ruta = "/api/charm/voz?sesion=" + cfg.sesion;
  Resp r = http(true, cfg.base, ruta, cfg.token.c_str(), "audio/wav", wav, 44 + n * 2, ESPERA_RESPUESTA_MS);
  std::string entendido, reply;
  if (r.status == 200 && jsonTexto(r.cuerpo, "reply", reply)) {
    jsonTexto(r.cuerpo, "texto", entendido);
    Serial.printf("entendio: %s\n", entendido.c_str());
    if (reply.empty()) reply = "(sin respuesta)";
    ultimaActividad = millis();
    preguntas++;
    paginas = paginar(decodificar(reply), COLS, LINEAS_CUERPO);
    mostrarPagina(0);
  } else {
    errorEnPantalla(motivo(r));
  }
}

// ---------------- arranque ----------------
void setup() {
  Serial.begin(115200);
  botonBoot.iniciar(); botonPwr.iniciar();
  energia.POWEER_EPD_ON();
  energia.POWEER_Audio_ON();
  energia.VBAT_POWER_ON();  // mantiene prendida la placa con batería al soltar PWR (en USB no hace nada)
  prefs.begin("charm", false);

  custom_lcd_spi_t spi = {};
  spi.cs = EPD_CS_PIN; spi.dc = EPD_DC_PIN; spi.rst = EPD_RST_PIN; spi.busy = EPD_BUSY_PIN;
  spi.mosi = EPD_MOSI_PIN; spi.scl = EPD_SCK_PIN; spi.spi_host = EPD_SPI_NUM; spi.buffer_len = 5000;
  epd = new epaper_driver_display(EPD_WIDTH, EPD_HEIGHT, spi);

  // BOOT apretado 5 s al encender: borrar la configuración
  uint32_t t = millis();
  while (botonBoot.abajo() && millis() - t < 5000) delay(20);
  if (botonBoot.abajo()) { prefs.clear(); pantallaTexto("Borrado", "Se borro la\nconfiguracion.\nSoltá BOOT", ""); while (botonBoot.abajo()) delay(20); ESP.restart(); }

  cargar();
  nuevaCharla();   // al encender, siempre una charla nueva
  audio_bsp_init();
  audio_play_init();
  wav = (uint8_t*)heap_caps_malloc(44 + (size_t)MAX_SEGUNDOS * FRECUENCIA * 2, MALLOC_CAP_SPIRAM);
  if (!wav) { pantallaTexto("Error", "No hay memoria\npara grabar\n(PSRAM)", ""); for (;;) delay(1000); }

  if (cfg.base.empty() || cfg.token.empty() || cfg.ssid.empty()) configurar();  // no vuelve: reinicia al terminar

  pantallaTexto("Charm", "Conectando\nal wifi...", cfg.ssid);
  if (!conectarWifi(20000)) { pantallaTexto("Sin wifi", "No pude conectar\na " + cfg.ssid + ".\n\nBOOT: reintentar", "BOOT 5 s al encender: configurar"); }
  else {
    Resp r = http(false, cfg.base, "/api/charm/estado", cfg.token.c_str(), nullptr, nullptr, 0, 15000);
    if (r.status == 200) { jsonTexto(r.cuerpo, "secretaria", secretaria); cargarCara(); reposo(secretaria.empty() ? "La oficina no tiene\nsecretaria que\natienda" : ""); }
    else pantallaTexto("Ups", motivo(r), "BOOT: reintentar");
  }
}

void loop() {
  if (botonBoot.clic()) {
    if (enResultado) {
      reposo();                                        // con una respuesta en pantalla, BOOT vuelve al menú (no graba)
    } else {
      if (WiFi.status() != WL_CONNECTED && !conectarWifi(15000)) { pantallaTexto("Sin wifi", "No pude conectar.\nBOOT: reintentar", ""); return; }
      hablar();
    }
  } else if (botonPwr.clic()) {
    if (enResultado) {
      if (paginas.size() > 1) mostrarPagina((paginaActual + 1) % paginas.size());
    } else {
      nuevaCharla();                                   // en el menú, PWR empieza una charla nueva
      reposo();
    }
  }
  // pasaron 15 minutos sin hablar: la charla venció; si está el menú en pantalla, se redibuja para que diga «charla nueva»
  if (!enResultado && preguntas > 0 && ultimaActividad != 0 && millis() - ultimaActividad > CHARLA_VENCE_MS) {
    nuevaCharla();
    reposo();
  }
  delay(20);
}
