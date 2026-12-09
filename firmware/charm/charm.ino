// El charm: le habla a la secretaría de la oficina (docs/charm.md). Waveshare ESP32-S3-Touch-LCD-1.83 (pantalla táctil a color).
//   Menú (la cara esperando):  mantener apretada la pantalla → graba mientras la tengas apretada; al soltar, la manda
//                              deslizar de costado o PWR → charla nueva · BOOT → graba (otro BOOT o un toque la manda)
//   Grabando:                  soltar → manda · deslizar de costado antes de soltar o PWR → cancela
//   Pensando:                  tocar o PWR → cancela (la pregunta ya llegó a la oficina; acá se descarta la respuesta)
//   Respuesta:                 deslizar arriba y abajo → la recorre · tocar o PWR → menú · mantener o BOOT → otra pregunta en la charla
//   Una charla sigue mientras no pasen 15 minutos sin hablar; al encender, empieza una nueva.
//   La pantalla baja la luz a los 30 s sin usarla y se apaga al minuto; se prende al tocarla, con un botón o al levantar el charm.
//   Con batería (sin USB), a los 10 minutos apagada duerme del todo y se despierta tocando la pantalla o con BOOT.
//   BOOT apretado 5 segundos al encender → borra la configuración (wifi, dirección y vínculo) y vuelve a pedirla
// La primera vez (o sin configuración) abre su propio wifi «Charm-XXXX» con una página para cargar el wifi de la oficina, la
// dirección de la oficina y el código de Ajustes › Dispositivos › Vincular el charm.
// SIN PROBAR EN LA PLACA: ver firmware/charm/README.md (cómo armarlo y qué mirar al probar).
#include <Arduino.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <atomic>
#include <string>
#include <sys/time.h>
#include <vector>
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_random.h"
#include "esp_sleep.h"

#include "placa.h"
#include "pantallas.h"

using namespace charm;

// ---- ajustes que se pueden tocar ----
static const uint32_t FRECUENCIA = 16000;        // Hz, mono, 16 bits
static const uint32_t MAX_SEGUNDOS = 60;         // lo máximo que acepta la oficina
static const uint32_t MIN_MS = 700;              // menos que esto no se manda («muy corto»)
static const int ESPERA_RESPUESTA_MS = 170000;   // la secretaría es un agente: puede tardar un par de minutos
static const time_t CHARLA_VENCE_S = 15 * 60;
static const int BRILLO = 80, BRILLO_BAJO = 12;  // por ciento
static const uint32_t ATENUAR_MS = 30000, APAGAR_MS = 60000, DORMIR_MS = 10UL * 60 * 1000;
static const size_t TANDA = 320;                 // 20 ms de audio por lectura

// ---- tipos (van antes de la primera función: el Arduino escribe los prototipos al principio del archivo) ----
struct Config { std::string ssid, clave, base, token, sesion; };
struct Resp { int status = -1; std::string cuerpo; std::string error; };
enum Modo { MENU, GRABANDO, PENSANDO, RESPUESTA, MENSAJE };
enum Luz { LUZ_ALTA, LUZ_BAJA, LUZ_APAGADA };
enum AccionMensaje { VOLVER_AL_MENU, REINTENTAR };

/* Un pedido a la oficina que corre en su propia tarea (así la pantalla sigue animada y se puede cancelar). estado: 0 en curso,
   1 listo (lo lee el programa), 2 cancelado (la tarea lo borra al terminar). */
struct Pedido {
  std::string ruta; int buffer = -1; size_t bytes = 0;
  Resp r; std::atomic<int> estado{0};
};

// ---- estado que sobrevive al dormir profundo ----
RTC_DATA_ATTR static int rtcPreguntas = 0;
RTC_DATA_ATTR static time_t rtcUltima = 0;

static Preferences prefs;
static Config cfg;
static Lienzo* lienzo = nullptr;
static int hay = 0;                                   // lo que anduvo de la placa (PLACA_OK_*)

static Modo modo = MENU;
static Cara cara;
static std::string secretaria;
static int bateria = -1; static bool cargando = false;
static int preguntas = 0;
static time_t ultimaRespuesta = 0;                    // cuándo contestó la última vez (time(): sigue contando al dormir)
static bool redibujar = true;

// el estado del menú y los mensajes
static std::string avisoMenu; static uint16_t colorAviso = tema::SUAVE; static uint32_t avisoHasta = 0;
static Mensaje mensaje; static AccionMensaje accionMensaje = VOLVER_AL_MENU;

// la respuesta
static Respuesta respuesta; static Desplazamiento desplaz;

// entrada
static Tactil tactil;
static bool tragar = false;                           // el toque que despertó la pantalla no cuenta
static bool bootAntes = false; static uint32_t bootDesde = 0;

// luz
static Luz luz = LUZ_ALTA; static uint32_t ultimaUi = 0, apagadaDesde = 0, ultimoMovim = 0;

// ---------------- configuración guardada ----------------
static void guardar() {
  prefs.putString("ssid", cfg.ssid.c_str()); prefs.putString("clave", cfg.clave.c_str());
  prefs.putString("base", cfg.base.c_str()); prefs.putString("token", cfg.token.c_str()); prefs.putString("sesion", cfg.sesion.c_str());
}

static void cargar() {
  cfg.ssid = prefs.getString("ssid", "").c_str(); cfg.clave = prefs.getString("clave", "").c_str();
  cfg.base = prefs.getString("base", "").c_str(); cfg.token = prefs.getString("token", "").c_str(); cfg.sesion = prefs.getString("sesion", "").c_str();
}

/* Una charla nueva con la secretaría: otro UUID de sesión (la oficina la ve como otra conversación). */
static void nuevaCharla() {
  uint8_t r[16]; esp_fill_random(r, sizeof r);
  cfg.sesion = uuidV4(r);
  prefs.putString("sesion", cfg.sesion.c_str());
  preguntas = 0; ultimaRespuesta = 0;
  rtcPreguntas = 0; rtcUltima = 0;
}

static std::string estadoCharla() {
  if (preguntas == 0) return "charla nueva";
  return "charla en curso: " + std::to_string(preguntas);
}

static void avisar(const std::string& t, uint16_t color, uint32_t ms = 1800) { avisoMenu = t; colorAviso = color; avisoHasta = millis() + ms; redibujar = true; }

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

/* La cara de la secretaría, a color. Si no hay (o no se entiende), se muestra la inicial del nombre. */
static void cargarCara() {
  Resp r = http(false, cfg.base, "/api/charm/cara?color=1", cfg.token.c_str(), nullptr, nullptr, 0, 15000);
  Cara c;
  if (r.status == 200 && caraDeJson(r.cuerpo, c, tema::TEXTO)) cara = c;
}

/* El mensaje que se le muestra a la persona según lo que contestó la oficina. */
static std::string motivo(const Resp& r) {
  std::string e;
  if (r.status == 401) return "Este charm ya no está vinculado. Mantené BOOT 5 s al encender para configurarlo de nuevo.";
  if (jsonTexto(r.cuerpo, "error", e)) return e;
  if (r.status < 0) return "No llegué a la oficina" + (r.error.empty() ? std::string() : " (" + r.error + ")") + ".";
  return "La oficina respondió " + std::to_string(r.status) + ".";
}

// ---------------- pantallas ----------------
static Cabecera cabecera(const std::string& titulo, uint16_t color = tema::TEXTO) { return {titulo, color, bateria, cargando}; }
static std::string nombre() { return secretaria.empty() ? std::string("Charm") : secretaria; }

static void mostrarMensaje(const std::string& titulo, const std::string& cuerpo, const std::string& pie, uint16_t color = tema::TEXTO, AccionMensaje a = VOLVER_AL_MENU) {
  mensaje.cab = cabecera(titulo, color); mensaje.cuerpo = cuerpo; mensaje.pie = pie;
  accionMensaje = a; modo = MENSAJE; redibujar = true;
}

/* Un mensaje que se muestra enseguida (antes de algo que tarda, como conectarse). */
static void mensajeYa(const std::string& titulo, const std::string& cuerpo, const std::string& pie) {
  if (!lienzo) return;
  Mensaje m; m.cab = cabecera(titulo); m.cuerpo = cuerpo; m.pie = pie;
  pantallaMensaje(*lienzo, m); placa_mostrar();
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
       "<p>Dirección de la oficina<br><input name=base placeholder='https://mi-maquina.tu-red.ts.net' style='width:100%;font-size:1rem' required></p>"
       "<p>Código (Ajustes &rsaquo; Dispositivos &rsaquo; Vincular el charm)<br><input name=codigo style='width:100%;font-size:1rem' required autocapitalize=off autocorrect=off></p>"
       "<p><button style='font-size:1.1rem;padding:.5rem 1.2rem'>Guardar</button></p></form></body></html>";
  return String(h.c_str());
}

static void configurar() {
  uint8_t mac[6]; WiFi.macAddress(mac);
  char ap[16]; snprintf(ap, sizeof ap, "Charm-%02X%02X", mac[4], mac[5]);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(ap);
  mensajeYa("Configurar", std::string("Conectate al wifi\n") + ap + "\n\ny abrí\n192.168.4.1", "desde el celu");
  WebServer web(80);
  web.on("/", HTTP_GET, [&]() { web.send(200, "text/html; charset=utf-8", paginaHtml("")); });
  web.on("/guardar", HTTP_POST, [&]() {
    std::string ssid = web.arg("ssid").c_str(), clave = web.arg("clave").c_str(), codigo = web.arg("codigo").c_str();
    std::string base = normalizarBase(web.arg("base").c_str());
    codigo.erase(0, codigo.find_first_not_of(' '));
    while (!codigo.empty() && codigo.back() == ' ') codigo.pop_back();
    for (char c : codigo) if (!(isalnum((unsigned char)c) || c == '-' || c == '_')) { web.send(200, "text/html; charset=utf-8", paginaHtml("El código tiene caracteres que no van.")); return; }
    if (base.empty() || ssid.empty() || codigo.size() < 8) { web.send(200, "text/html; charset=utf-8", paginaHtml("Faltan datos o la dirección no es válida.")); return; }
    cfg.ssid = ssid; cfg.clave = clave;
    WiFi.begin(ssid.c_str(), clave.c_str());
    for (int t = 0; t < 20000 && WiFi.status() != WL_CONNECTED; t += 250) delay(250);
    if (WiFi.status() != WL_CONNECTED) { web.send(200, "text/html; charset=utf-8", paginaHtml("No pude conectarme a ese wifi: revisá el nombre y la clave.")); return; }
    std::string cuerpo = "{\"codigo\":\"" + codigo + "\",\"nombre\":\"Charm\"}";
    Resp r = http(true, base, "/api/dispositivos/canjear", nullptr, "application/json", (const uint8_t*)cuerpo.data(), cuerpo.size(), 20000);
    std::string token;
    if (r.status != 200 || !jsonTexto(r.cuerpo, "token", token)) { web.send(200, "text/html; charset=utf-8", paginaHtml(motivo(r))); return; }
    cfg.base = base; cfg.token = token;
    guardar();
    web.send(200, "text/html; charset=utf-8", "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:17px system-ui;margin:2rem'><h1>Listo</h1><p>El charm se vinculó. Ya podés cerrar esta página.</p></body>");
    delay(1500);
    ESP.restart();
  });
  web.begin();
  for (;;) { web.handleClient(); delay(5); }
}

// ---------------- grabar (en su propia tarea) ----------------
static int16_t* wavs[2] = {nullptr, nullptr};         // 44 bytes de cabecera + el audio mono, en la PSRAM (uno puede estar viajando)
static std::atomic<bool> wavOcupado[2];
static const size_t MAX_MUESTRAS = (size_t)MAX_SEGUNDOS * FRECUENCIA;
static TaskHandle_t tareaGrabar = nullptr;
static volatile bool grabActiva = false, grabParar = false, grabError = false;
static volatile size_t grabN = 0;
static volatile int grabNivel = 0;
static int16_t* grabDestino = nullptr;
static int grabBuffer = -1;
static bool grabConDedo = true;
static uint32_t grabDesde = 0;

static void tareaDeGrabar(void*) {
  static int16_t est[TANDA * 2];
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    int descartar = 5;                                // 100 ms: lo que quedó en el I2S de antes (y el final del pitido)
    while (!grabParar && grabN + TANDA <= MAX_MUESTRAS) {
      if (!placa_audio_leer(est, TANDA)) { grabError = true; break; }
      if (descartar > 0) { descartar--; continue; }
      mezclarEstereo(est, TANDA, grabDestino + grabN);
      grabNivel = nivelVoz(grabDestino + grabN, TANDA);
      grabN = grabN + TANDA;
    }
    grabActiva = false;
  }
}

static void empezarGrabacion(bool conDedo) {
  if (!(hay & PLACA_OK_AUDIO)) { mostrarMensaje("Ups", "No anda el micrófono de la placa.", "Tocá para volver", tema::PELIGRO); return; }
  int b = !wavOcupado[0] ? 0 : !wavOcupado[1] ? 1 : -1;
  if (b < 0) { avisar("esperá un momento", tema::AVISO); return; }   // la oficina sigue con las anteriores
  if (WiFi.status() != WL_CONNECTED && !conectarWifi(8000)) { mostrarMensaje("Sin wifi", "No pude conectar a " + cfg.ssid + ".", "Tocá para reintentar", tema::PELIGRO, REINTENTAR); return; }
  if (ultimaRespuesta && time(nullptr) - ultimaRespuesta > CHARLA_VENCE_S) nuevaCharla();   // pasó mucho: otra charla
  wavOcupado[b] = true; grabBuffer = b;
  placa_pitido(1320, 60);
  grabDestino = wavs[b] + 22;                         // 44 bytes = 22 muestras de cabecera
  grabN = 0; grabNivel = 0; grabParar = false; grabError = false; grabActiva = true;
  grabConDedo = conDedo; grabDesde = millis();
  xTaskNotifyGive(tareaGrabar);
  modo = GRABANDO; redibujar = true;
}

static void pararGrabacion() {
  grabParar = true;
  while (grabActiva) delay(2);
}

static void cancelarGrabacion() {
  pararGrabacion();
  wavOcupado[grabBuffer] = false;
  modo = MENU; avisar("cancelado", tema::TENUE);
}

// ---------------- mandar (en su propia tarea) ----------------
static Pedido* pedido = nullptr;

static void tareaDePedido(void* arg) {
  Pedido* p = (Pedido*)arg;
  p->r = http(true, cfg.base, p->ruta, cfg.token.c_str(), "audio/wav", (const uint8_t*)wavs[p->buffer], p->bytes, ESPERA_RESPUESTA_MS);
  int enCurso = 0;
  if (!p->estado.compare_exchange_strong(enCurso, 1)) { wavOcupado[p->buffer] = false; delete p; }   // la cancelaron: nadie la espera
  vTaskDelete(nullptr);
}

static void enviarGrabacion() {
  pararGrabacion();
  size_t n = grabN;
  if (n < (size_t)(MIN_MS * FRECUENCIA / 1000)) { wavOcupado[grabBuffer] = false; modo = MENU; avisar("muy corto", tema::AVISO); return; }
  cabeceraWav((uint8_t*)wavs[grabBuffer], (uint32_t)(n * 2), FRECUENCIA, 1);
  placa_pitido(880, 50);
  Pedido* p = new Pedido();
  p->ruta = "/api/charm/voz?sesion=" + cfg.sesion; p->buffer = grabBuffer; p->bytes = 44 + n * 2;
  if (xTaskCreatePinnedToCore(tareaDePedido, "pedido", 12288, p, 5, nullptr, 0) != pdPASS) {
    wavOcupado[grabBuffer] = false; delete p;
    mostrarMensaje("Ups", "No pude mandar la grabación (sin memoria).", "Tocá para volver", tema::PELIGRO);
    return;
  }
  pedido = p;
  modo = PENSANDO; redibujar = true;
}

static void cancelarPedido() {
  if (!pedido) return;
  int enCurso = 0;
  if (!pedido->estado.compare_exchange_strong(enCurso, 2)) { wavOcupado[pedido->buffer] = false; delete pedido; }   // ya había terminado
  pedido = nullptr;
  modo = MENU; avisar("cancelado", tema::TENUE);
}

static void verRespuesta() {
  Pedido* p = pedido; pedido = nullptr;
  Resp r = p->r;
  wavOcupado[p->buffer] = false; delete p;
  std::string entendido, reply;
  if (r.status == 200 && jsonTexto(r.cuerpo, "reply", reply)) {
    jsonTexto(r.cuerpo, "texto", entendido);
    Serial.printf("entendió: %s\n", entendido.c_str());
    if (reply.empty()) reply = "(sin respuesta)";
    preguntas++; ultimaRespuesta = time(nullptr);
    respuesta.lineas = renglones(entendido, reply);
    desplaz.poner(altoRenglones(respuesta.lineas), ALTO_VENTANA);
    respuesta.desplazado = 0;
    modo = RESPUESTA;
  } else {
    mostrarMensaje("Ups", motivo(r), "Tocá para volver", tema::PELIGRO);
  }
  ultimaUi = millis(); redibujar = true;
}

// ---------------- conectarse a la oficina ----------------
static void conectarYCargar() {
  mensajeYa("Charm", "Conectando\nal wifi...", cfg.ssid);
  if (!conectarWifi(20000)) { mostrarMensaje("Sin wifi", "No pude conectar a " + cfg.ssid + ".", "Tocá para reintentar", tema::PELIGRO, REINTENTAR); return; }
  Resp r = http(false, cfg.base, "/api/charm/estado", cfg.token.c_str(), nullptr, nullptr, 0, 15000);
  if (r.status != 200) { mostrarMensaje("Ups", motivo(r), "Tocá para reintentar", tema::PELIGRO, REINTENTAR); return; }
  secretaria.clear();
  jsonTexto(r.cuerpo, "secretaria", secretaria);
  if (secretaria.empty()) { mostrarMensaje("Charm", "La oficina no tiene secretaría que atienda.", "Tocá para reintentar", tema::TEXTO, REINTENTAR); return; }
  cargarCara();
  modo = MENU; redibujar = true;
}

// ---------------- dibujar ----------------
static void dibujar() {
  if (!lienzo) return;
  switch (modo) {
    case MENU: {
      Menu m; m.cab = cabecera(nombre()); m.cara = cara;
      if (!avisoMenu.empty() && millis() < avisoHasta) { m.estado = avisoMenu; m.colorEstado = colorAviso; }
      else m.estado = estadoCharla();
      pantallaMenu(*lienzo, m);
      break;
    }
    case GRABANDO: {
      Grabando g; g.cab = cabecera("Escuchando", tema::PELIGRO); g.ms = (uint32_t)(grabN * 1000 / FRECUENCIA); g.nivel = grabNivel;
      g.conDedo = grabConDedo; g.cancelaria = grabConDedo && tactil.cancelariaAlSoltar();
      pantallaGrabando(*lienzo, g);
      break;
    }
    case PENSANDO: {
      Pensando p; p.cab = cabecera(nombre()); p.cara = cara; p.ms = millis();
      pantallaPensando(*lienzo, p);
      break;
    }
    case RESPUESTA:
      respuesta.cab = cabecera(nombre()); respuesta.desplazado = (int)desplaz.y;
      pantallaRespuesta(*lienzo, respuesta);
      break;
    case MENSAJE:
      mensaje.cab.bateria = bateria; mensaje.cab.cargando = cargando;
      pantallaMensaje(*lienzo, mensaje);
      break;
  }
  placa_mostrar();
}

// ---------------- la luz y dormir ----------------
static void prenderPantalla() {
  if (luz == LUZ_APAGADA) { placa_pantalla_dormir(false); dibujar(); }
  placa_brillo(BRILLO);
  luz = LUZ_ALTA; ultimaUi = millis();
}

static void cuidarLuz() {
  const uint32_t ahora = millis();
  if (modo == GRABANDO || modo == PENSANDO) { if (luz != LUZ_ALTA) prenderPantalla(); ultimaUi = ahora; return; }
  if (luz == LUZ_ALTA && ahora - ultimaUi > ATENUAR_MS) { placa_brillo(BRILLO_BAJO); luz = LUZ_BAJA; }
  if (luz == LUZ_BAJA && ahora - ultimaUi > APAGAR_MS) { placa_pantalla_dormir(true); luz = LUZ_APAGADA; apagadaDesde = ahora; }
  if (luz == LUZ_APAGADA) {
    if ((hay & PLACA_OK_MOVIM) && ahora - ultimoMovim > 150) { ultimoMovim = ahora; if (placa_movimiento()) { prenderPantalla(); return; } }
    if (ahora - apagadaDesde > DORMIR_MS && (hay & PLACA_OK_BATERIA) && !placa_enchufada() && !pedido) {
      rtcPreguntas = preguntas; rtcUltima = ultimaRespuesta;
      placa_dormir_profundo();                       // no vuelve: al despertar, arranca de nuevo
    }
  }
}

// ---------------- arranque ----------------
void setup() {
  Serial.begin(115200);
  prefs.begin("charm", false);
  hay = placa_iniciar();
  if (hay & PLACA_OK_PANTALLA) lienzo = new Lienzo(placa_lienzo(), ANCHO, ALTO);
  if (hay & PLACA_OK_BATERIA) { bateria = placa_bateria(); cargando = placa_cargando(); }
  placa_brillo(BRILLO);

  // BOOT apretado 5 s al encender: borrar la configuración
  if (placa_boot_abajo()) {
    mensajeYa("Charm", "Seguí apretando BOOT para borrar la configuración.", "");
    uint32_t t = millis();
    while (placa_boot_abajo() && millis() - t < 5000) delay(20);
    if (placa_boot_abajo()) {
      prefs.clear();
      mensajeYa("Borrado", "Se borró la configuración. Soltá BOOT.", "");
      while (placa_boot_abajo()) delay(20);
      ESP.restart();
    }
  }

  cargar();
  // al despertar de dormir profundo, la charla sigue si no pasaron 15 minutos; al encender, siempre una nueva
  const bool desperto = esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT1;
  if (desperto && !cfg.sesion.empty() && rtcPreguntas > 0 && time(nullptr) - rtcUltima <= CHARLA_VENCE_S) { preguntas = rtcPreguntas; ultimaRespuesta = rtcUltima; }
  else nuevaCharla();

  for (int i = 0; i < 2; i++) { wavs[i] = (int16_t*)heap_caps_malloc(44 + MAX_MUESTRAS * 2, MALLOC_CAP_SPIRAM); wavOcupado[i] = false; }
  if (!wavs[0] || !wavs[1]) { mensajeYa("Error", "No hay memoria para grabar (PSRAM).", ""); for (;;) delay(1000); }
  xTaskCreatePinnedToCore(tareaDeGrabar, "grabar", 4096, nullptr, 10, &tareaGrabar, 0);

  if (cfg.base.empty() || cfg.token.empty() || cfg.ssid.empty()) configurar();   // no vuelve: reinicia al terminar
  conectarYCargar();
  ultimaUi = millis();
}

// ---------------- el programa ----------------
static bool clicBoot() {
  bool abajo = placa_boot_abajo();
  bool clic = false;
  if (abajo != bootAntes && millis() - bootDesde > 40) { bootAntes = abajo; bootDesde = millis(); clic = abajo; }
  return clic;
}

void loop() {
  const uint32_t ahora = millis();

  // ---- entrada ----
  int tx = 0, ty = 0;
  const bool tocando = (hay & PLACA_OK_TACTIL) && placa_tactil(&tx, &ty);
  const bool boot = clicBoot();
  const bool pwr = (hay & PLACA_OK_BATERIA) && placa_pwr_corto();
  if (tocando || boot || pwr) {
    if (luz == LUZ_APAGADA) {                         // despertar la pantalla; eso no cuenta como apretar nada
      prenderPantalla();
      if (tocando) { tragar = true; tactil.olvidar(); }
      delay(10);
      return;
    }
    if (luz == LUZ_BAJA) prenderPantalla();           // con la luz baja, el toque sí cuenta
    ultimaUi = ahora;
  }
  if (tragar) { if (!tocando) tragar = false; delay(10); return; }
  const Gesto g = tactil.muestra(tocando, tx, ty, ahora);

  // ---- según la pantalla ----
  switch (modo) {
    case MENU:
      if (g.tipo == G_MANTENER) empezarGrabacion(true);
      else if (boot) empezarGrabacion(false);
      else if (g.tipo == G_DESLIZ || pwr) { nuevaCharla(); avisar("charla nueva", tema::OK); }
      // la charla venció: el menú vuelve a decir «charla nueva»
      if (modo == MENU && preguntas > 0 && ultimaRespuesta && time(nullptr) - ultimaRespuesta > CHARLA_VENCE_S) { nuevaCharla(); redibujar = true; }
      if (!avisoMenu.empty() && ahora >= avisoHasta) { avisoMenu.clear(); redibujar = true; }
      break;

    case GRABANDO: {
      static uint32_t ultimoCuadro = 0;
      if (pwr) cancelarGrabacion();
      else if (grabConDedo && g.tipo == G_SOLTAR_MANTENIDO) enviarGrabacion();
      else if (grabConDedo && g.tipo == G_MANTENIDO_CANCELADO) cancelarGrabacion();
      else if (!grabConDedo && (boot || g.tipo == G_TOQUE)) enviarGrabacion();
      else if (!grabConDedo && g.tipo == G_DESLIZ) cancelarGrabacion();
      else if (grabError) { pararGrabacion(); wavOcupado[grabBuffer] = false; mostrarMensaje("Ups", "Se cortó el micrófono.", "Tocá para volver", tema::PELIGRO); }
      else if (!grabActiva) enviarGrabacion();         // llegó al máximo (60 s): se manda lo que hay
      else if (ahora - ultimoCuadro > 50) { ultimoCuadro = ahora; redibujar = true; }
      break;
    }

    case PENSANDO: {
      static int fase = -1;
      if (g.tipo == G_TOQUE || pwr) cancelarPedido();
      else if (pedido && pedido->estado.load() == 1) verRespuesta();
      else { int f = (int)(ahora / 300) % 4; if (f != fase) { fase = f; redibujar = true; } }
      break;
    }

    case RESPUESTA: {
      static uint32_t ultimoPaso = 0;
      if (g.tipo == G_ARRASTRE) { desplaz.arrastrar(g.dy); redibujar = true; }
      else if (g.tipo == G_SOLTAR_ARRASTRE) desplaz.soltar(g.vel);
      else if (g.tipo == G_TOQUE || pwr) { modo = MENU; redibujar = true; }
      else if (g.tipo == G_MANTENER) empezarGrabacion(true);
      else if (boot) empezarGrabacion(false);
      if (modo == RESPUESTA && desplaz.paso(ahora - ultimoPaso)) redibujar = true;
      ultimoPaso = ahora;
      break;
    }

    case MENSAJE:
      if (g.tipo == G_TOQUE || boot || pwr) {
        if (accionMensaje == REINTENTAR) conectarYCargar();
        else { modo = MENU; redibujar = true; }
      }
      break;
  }

  // ---- la batería, cada 20 s ----
  static uint32_t ultimaBateria = 0;
  if ((hay & PLACA_OK_BATERIA) && ahora - ultimaBateria > 20000) {
    ultimaBateria = ahora;
    int b = placa_bateria(); bool c = placa_cargando();
    if (b != bateria || c != cargando) { bateria = b; cargando = c; redibujar = true; }
  }

  cuidarLuz();
  if (redibujar && luz != LUZ_APAGADA) { redibujar = false; dibujar(); }
  delay(modo == RESPUESTA && tactil.abajo() ? 2 : 10);
}
