// La llamada en vivo con Gemini: ver vivo.h.
#include "vivo.h"

#include <Arduino.h>
#include <atomic>
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_transport.h"
#include "esp_transport_ssl.h"
#include "esp_transport_tcp.h"
#include "esp_transport_ws.h"
#include "logica.h"
#include "oficina.h"
#include "placa.h"

using namespace charm;

static const size_t TANDA = 320;                       // 20 ms
static const size_t MANDA = TANDA * 2;                 // se manda de a 40 ms
static const size_t ANILLO = 16000 * 30;               // lo que puede juntar para sonar: 30 s
static const size_t ARRANCA = 16000 / 5;               // empieza a sonar con 200 ms juntados (que no se trabe por la red)

static TaskHandle_t tarea = nullptr;
static std::atomic<bool> colgar{false}, callar{false}, corriendo{false};
static SemaphoreHandle_t candado = nullptr;           // `info` (menos el nivel, que va aparte)
static InfoVivo info;
static std::atomic<int> nivel{0};
static std::string sesionVivo;

static void poner(EstadoVivo e, const std::string* sub = nullptr, const std::string* err = nullptr) {
  xSemaphoreTake(candado, portMAX_DELAY);
  info.estado = e;
  if (sub) info.subtitulo = *sub;
  if (err) info.error = *err;
  info.version++;
  xSemaphoreGive(candado);
}
static EstadoVivo estadoAhora() { xSemaphoreTake(candado, portMAX_DELAY); EstadoVivo e = info.estado; xSemaphoreGive(candado); return e; }

/* ---------- la conexión ---------- */
struct Url { bool https = false; std::string host, prefijo; int puerto = 80; };
static bool partir(const std::string& base, Url& u) {
  size_t p = base.find("://");
  if (p == std::string::npos) return false;
  u.https = base.compare(0, p, "https") == 0;
  std::string resto = base.substr(p + 3);
  size_t barra = resto.find('/');
  std::string hp = resto.substr(0, barra);
  u.prefijo = barra == std::string::npos ? "" : resto.substr(barra);
  while (!u.prefijo.empty() && u.prefijo.back() == '/') u.prefijo.pop_back();
  size_t dos = hp.rfind(':');
  if (dos != std::string::npos && hp.find(']') == std::string::npos) { u.host = hp.substr(0, dos); u.puerto = atoi(hp.c_str() + dos + 1); }
  else { u.host = hp; u.puerto = u.https ? 443 : 80; }
  return !u.host.empty() && u.puerto > 0;
}

static esp_transport_handle_t padre = nullptr;        // el TCP o TLS de abajo (destruir el WebSocket no lo destruye)

static esp_transport_handle_t abrir(std::string& error) {
  Url u;
  if (!partir(baseActual(), u)) { error = "La dirección de la oficina no se entiende."; return nullptr; }
  esp_transport_handle_t base = u.https ? esp_transport_ssl_init() : esp_transport_tcp_init();
  if (!base) { error = "Sin memoria."; return nullptr; }
  padre = base;
  if (u.https) esp_transport_ssl_crt_bundle_attach(base, esp_crt_bundle_attach);
  esp_transport_handle_t ws = esp_transport_ws_init(base);
  if (!ws) { esp_transport_destroy(base); padre = nullptr; error = "Sin memoria."; return nullptr; }
  const std::string ruta = u.prefijo + "/api/charm/vivo?sesion=" + sesionVivo;
  const std::string cab = "Authorization: Bearer " + cfg.token + "\r\n";
  esp_transport_ws_set_path(ws, ruta.c_str());
  esp_transport_ws_set_headers(ws, cab.c_str());
  if (esp_transport_connect(ws, u.host.c_str(), u.puerto, 10000) < 0) {
    // el rechazo de la oficina (409: la llamada no está en Gemini; 401: desvinculado) llega como el status del pedido
    int st = esp_transport_ws_get_upgrade_request_status(ws);
    error = st == 409 ? "La llamada en vivo no está puesta en Gemini." : st == 401 ? "Este charm ya no está vinculado." :
            st == 503 ? "Falta la clave de Gemini en la oficina." : "No pude abrir la llamada.";
    esp_transport_destroy(ws); esp_transport_destroy(base); padre = nullptr;
    return nullptr;
  }
  return ws;
}

static bool mandarTexto(esp_transport_handle_t ws, const std::string& t) {
  return esp_transport_ws_send_raw(ws, (ws_transport_opcodes_t)(WS_TRANSPORT_OPCODES_TEXT | WS_TRANSPORT_OPCODES_FIN), t.data(), (int)t.size(), 2000) >= 0;
}

/* El final de un texto, desde el comienzo de una palabra (el subtítulo muestra dos renglones). */
static std::string colaDe(const std::string& t, size_t n) {
  size_t i = 0; while (i < t.size() && t[i] == ' ') i++;
  if (t.size() - i <= n) return t.substr(i);
  size_t d = t.size() - n;
  while (d < t.size() && (t[d] & 0xC0) == 0x80) d++;   // no partir una letra con tilde
  size_t esp = t.find(' ', d);
  return "…" + t.substr(esp != std::string::npos && esp + 1 < t.size() ? esp + 1 : d);
}

/* ---------- la tarea ---------- */
struct Anillo {
  int16_t* m = nullptr; size_t ini = 0, n = 0;
  void poner(const int16_t* x, size_t k) {
    for (size_t i = 0; i < k; i++) {
      if (n == ANILLO) { ini = (ini + 1) % ANILLO; n--; }   // lleno: se pierde lo más viejo
      m[(ini + n) % ANILLO] = x[i]; n++;
    }
  }
  size_t sacar(int16_t* x, size_t k) {
    k = std::min(k, n);
    for (size_t i = 0; i < k; i++) x[i] = m[(ini + i) % ANILLO];
    ini = (ini + k) % ANILLO; n -= k;
    return k;
  }
  void vaciar() { ini = n = 0; }
};

static void tareaVivo(void*) {
  std::string error;
  Anillo anillo; anillo.m = (int16_t*)heap_caps_malloc(ANILLO * 2, MALLOC_CAP_SPIRAM);
  uint8_t* buf = (uint8_t*)heap_caps_malloc(8192, MALLOC_CAP_SPIRAM);
  static int16_t est[MANDA * 2], mono[MANDA], suena[TANDA];
  esp_transport_handle_t ws = (anillo.m && buf) ? abrir(error) : nullptr;
  if (!anillo.m || !buf) error = "Sin memoria.";
  bool listo = false, hablando = false, sonando = false, descartar = false;
  std::string texto;                                   // un mensaje de texto que llega en varios pedazos
  uint32_t ultimoAudio = 0, desde = millis();
  int tirarMic = 0;
  std::string dicho; bool ultimoElla = false;            // el subtítulo: lo que va diciendo uno u otro

  while (ws && !colgar) {
    // 1. lo que llega (sin esperar: el resto del tiempo lo marcan el micrófono o el parlante)
    for (int vueltas = 0; vueltas < 16; vueltas++) {
      // primero mirar si hay algo (sin esperar); después leerlo con tiempo, para no cortar un encabezado por la mitad
      int hay = esp_transport_poll_read(ws, 0);
      if (hay < 0) { error = listo ? "Se cortó la llamada." : "No pude abrir la llamada."; goto fin; }
      if (hay == 0) break;
      int k = esp_transport_read(ws, (char*)buf, 8192, 2000);
      if (k < 0) { error = listo ? "Se cortó la llamada." : "No pude abrir la llamada."; goto fin; }
      if (k == 0) break;
      ws_transport_opcodes_t op = esp_transport_ws_get_read_opcode(ws);
      if (op == WS_TRANSPORT_OPCODES_CLOSE) { if (error.empty() && !listo) error = "La oficina cerró la llamada."; goto fin; }
      if (op == WS_TRANSPORT_OPCODES_BINARY || (op == WS_TRANSPORT_OPCODES_CONT && texto.empty())) {
        if (!descartar) { anillo.poner((const int16_t*)buf, (size_t)k / 2); ultimoAudio = millis(); }
        continue;
      }
      if (op != WS_TRANSPORT_OPCODES_TEXT && op != WS_TRANSPORT_OPCODES_CONT) continue;
      texto.append((const char*)buf, k);
      if ((int)texto.size() < esp_transport_ws_get_read_payload_len(ws)) continue;   // falta el resto del mensaje
      Json j;
      if (leerJson(texto, j)) {
        const std::string tipo = j["tipo"].texto();
        if (tipo == "listo") { listo = true; std::string s; poner(VV_ESCUCHA, &s); }   // «Te escucho» lo pone la pantalla
        else if (tipo == "haciendo") { xSemaphoreTake(candado, portMAX_DELAY); info.haciendo = j["texto"].texto(); info.version++; xSemaphoreGive(candado); }
        else if (tipo == "interrumpida") { anillo.vaciar(); descartar = false; }
        else if (tipo == "estado") {
          const std::string e = j["estado"].texto();
          hablando = e == "hablando";
          if (!hablando) descartar = false;                // terminó lo que se había callado
          if (e == "pensando") poner(VV_PIENSA);
          else if (e == "escuchando" && !sonando) poner(VV_ESCUCHA);
        }
        else if (tipo == "oido" || (tipo == "dicho" && !descartar)) {
          // llegan de a pedacitos: se juntan los de quien está hablando, y se empieza de nuevo cuando cambia
          const bool ella = tipo == "dicho";
          if (ella != ultimoElla) { dicho.clear(); ultimoElla = ella; }
          dicho += j["texto"].texto();
          std::string s = colaDe(dicho, 80);
          poner(estadoAhora(), &s);
        }
        else if (tipo == "error") { error = j["mensaje"].texto(); goto fin; }
      }
      texto.clear();
    }
    if (!listo) {
      if (millis() - desde > 20000) { error = "La oficina no contestó."; goto fin; }
      delay(20); continue;
    }
    if (callar.exchange(false)) {                       // la tocaron: que se calle y escuche
      anillo.vaciar(); sonando = false; descartar = hablando; tirarMic = 5;
      nivel = 0; poner(VV_ESCUCHA);
    }
    // 2. suena o escucha (de a uno: medio dúplex)
    // empieza a sonar con un poco juntado, o con lo que haya si ya no llega más (una respuesta cortita)
    if (!sonando && (anillo.n >= ARRANCA || (anillo.n > 0 && millis() - ultimoAudio > 250))) { sonando = true; poner(VV_HABLA); }
    if (sonando && anillo.n == 0 && !hablando && millis() - ultimoAudio > 400) {
      sonando = false; nivel = 0; tirarMic = 8;   // 160 ms: lo que quedó del parlante en el micrófono
      poner(VV_ESCUCHA);
    }
    if (sonando) {
      size_t k = anillo.sacar(suena, TANDA);
      if (k) { nivel = nivelVoz(suena, k); placa_audio_tocar(suena, k); }
      else delay(10);                                  // falta que llegue más
      continue;
    }
    if (!placa_audio_leer(est, MANDA)) { error = "No anda el micrófono."; goto fin; }
    if (tirarMic > 0) { tirarMic -= 2; nivel = 0; continue; }
    mezclarEstereo(est, MANDA, mono);
    nivel = nivelVoz(mono, MANDA);                     // para las barras de «Te escucho»
    if (esp_transport_ws_send_raw(ws, (ws_transport_opcodes_t)(WS_TRANSPORT_OPCODES_BINARY | WS_TRANSPORT_OPCODES_FIN), (const char*)mono, MANDA * 2, 2000) < 0) {
      error = "Se cortó la llamada."; goto fin;
    }
  }
fin:
  if (ws) {
    mandarTexto(ws, "{\"tipo\":\"colgar\"}");
    esp_transport_ws_send_raw(ws, (ws_transport_opcodes_t)(WS_TRANSPORT_OPCODES_CLOSE | WS_TRANSPORT_OPCODES_FIN), nullptr, 0, 500);
    esp_transport_close(ws);
    esp_transport_destroy(ws);
    if (padre) { esp_transport_destroy(padre); padre = nullptr; }
  }
  free(anillo.m); free(buf);
  nivel = 0;
  poner(VV_TERMINADA, nullptr, &error);
  corriendo = false;
  tarea = nullptr;
  vTaskDelete(nullptr);
}

bool vivoEmpezar(const std::string& sesion) {
  if (corriendo) return false;
  if (!candado) candado = xSemaphoreCreateMutex();
  sesionVivo = sesion; colgar = false; callar = false; nivel = 0;
  { std::string vacio; poner(VV_CONECTANDO, &vacio, &vacio); xSemaphoreTake(candado, portMAX_DELAY); info.haciendo.clear(); xSemaphoreGive(candado); }
  corriendo = true;
  if (xTaskCreatePinnedToCore(tareaVivo, "vivo", 10240, nullptr, 6, &tarea, 1) != pdPASS) { corriendo = false; return false; }
  return true;
}

void vivoColgar() { colgar = true; while (corriendo) delay(10); }
void vivoCallar() { callar = true; }
bool vivoCorriendo() { return corriendo; }

InfoVivo vivoInfo() {
  InfoVivo c;
  if (!candado) return c;
  xSemaphoreTake(candado, portMAX_DELAY); c = info; xSemaphoreGive(candado);
  c.nivel = nivel;
  return c;
}
