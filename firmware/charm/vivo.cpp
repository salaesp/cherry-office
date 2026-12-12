// La llamada en vivo con Gemini: ver vivo.h.
#include "vivo.h"

#include <Arduino.h>
#include <WiFi.h>
#include <atomic>
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_transport.h"
#include "esp_transport_ssl.h"
#include "esp_transport_tcp.h"
#include "esp_transport_ws.h"
#include "lwip/sockets.h"
#include "logica.h"
#include "oficina.h"
#include "placa.h"

using namespace charm;

static const size_t TANDA = 320;                       // 20 ms
static const size_t MANDA = TANDA * 2;                 // se manda de a 40 ms
static const size_t ANILLO = 16000 * 10;               // lo que puede juntar para sonar: 10 s
static const size_t ARRANCA = 16000 * 3 / 10;          // empieza a sonar con 300 ms juntados (que no se trabe por la red)
static const size_t OREJA = 16000 * 5;                 // lo que el micrófono puede juntar mientras la red se demora: 5 s
static const size_t MANDA_MAX = 16000 / 5;             // se manda de a 200 ms como mucho (si la red se demoró, lo juntado)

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

static esp_transport_handle_t abrirUna(std::string& error, int& status, int esperaMs) {
  status = 0;
  Url u;
  if (!partir(baseActual(), u)) { error = "La dirección de la oficina no se entiende."; return nullptr; }
  esp_transport_handle_t base = u.https ? esp_transport_ssl_init() : esp_transport_tcp_init();
  if (!base) { error = "Sin memoria."; return nullptr; }
  padre = base;
  if (u.https) esp_transport_ssl_crt_bundle_attach(base, esp_crt_bundle_attach);
  esp_transport_handle_t ws = esp_transport_ws_init(base);
  if (!ws) { esp_transport_destroy(base); padre = nullptr; error = "Sin memoria."; return nullptr; }
  // audio=adpcm: la voz va y viene comprimida (4 veces menos); sin comprimir, la conexión del charm no daba abasto.
  // pronto=1: «listo» apenas se conecta con la oficina (lo que se dice mientras Gemini atiende lo guarda la oficina)
  const std::string ruta = u.prefijo + "/api/charm/vivo?sesion=" + sesionVivo + "&audio=adpcm&pronto=1";
  const std::string cab = "Authorization: Bearer " + cfg.token + "\r\n";
  esp_transport_ws_set_path(ws, ruta.c_str());
  esp_transport_ws_set_headers(ws, cab.c_str());
  if (esp_transport_connect(ws, u.host.c_str(), u.puerto, esperaMs) < 0) {
    // el rechazo de la oficina (409: la llamada no está en Gemini; 401: desvinculado) llega como el status del pedido
    int st = esp_transport_ws_get_upgrade_request_status(ws);
    status = st;
    error = st == 409 ? "La llamada en vivo no está puesta en Gemini." : st == 401 ? "Este charm ya no está vinculado." :
            st == 503 ? "Falta la clave de Gemini en la oficina." :
            st > 0 ? "La oficina rechazó la llamada en vivo (" + std::to_string(st) + ")." :
            "No llegué a la oficina para la llamada en vivo.";   // ni contestó: la conexión (o el TLS) no se armó
    esp_transport_destroy(ws); esp_transport_destroy(base); padre = nullptr;
    return nullptr;
  }
  return ws;
}

/* La conexión con la oficina: sin otros pedidos armando la suya a la vez (no le entra a la memoria), y si no llegó ni a contestar,
   un segundo intento (la primera conexión segura después de despertar a veces falla). */
static esp_transport_handle_t abrir(std::string& error) {
  esp_transport_handle_t ws = nullptr;
  for (int intento = 0; intento < 2 && !ws && !colgar; intento++) {
    if (intento) delay(300);
    xSemaphoreTake(candado, portMAX_DELAY); info.intentos = intento + 1; xSemaphoreGive(candado);
    reservarRed(true, 6000);
    const uint32_t t0 = millis();
    int st = 0;
    ws = abrirUna(error, st, 8000);
    const uint32_t dt = millis() - t0;
    reservarRed(false);
    Serial.printf("[vivo] conexión con la oficina, intento %d: %s en %u ms\n", intento + 1, ws ? "anduvo" : error.c_str(), (unsigned)dt);
    if (ws || st > 0) break;                           // contestó (y rechazó): otro intento no cambia nada
    if (dt > 7500) break;                              // ni contestó en todo el tiempo: otro intento haría esperar el doble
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
  int16_t* m = nullptr; size_t ini = 0, n = 0, cap = ANILLO;
  void poner(const int16_t* x, size_t k) {
    for (size_t i = 0; i < k; i++) {
      if (n == cap) { ini = (ini + 1) % cap; n--; }   // lleno: se pierde lo más viejo
      m[(ini + n) % cap] = x[i]; n++;
    }
  }
  size_t sacar(int16_t* x, size_t k) {
    k = std::min(k, n);
    for (size_t i = 0; i < k; i++) x[i] = m[(ini + i) % cap];
    ini = (ini + k) % cap; n -= k;
    return k;
  }
  void vaciar() { ini = n = 0; }
};

/* ---------- la oreja: una tarea que solo lee el micrófono ----------
   Leer y mandar en la misma tarea perdía audio: el micrófono guarda ~90 ms, y cada vez que mandar por la red tardaba más que eso se
   perdía un pedazo (llegaba entrecortado y Gemini no entendía nada). Ahora la oreja junta en un anillo y la llamada manda lo que haya. */
static Anillo oreja;
static portMUX_TYPE orejaMux = portMUX_INITIALIZER_UNLOCKED;
static std::atomic<bool> orejaSigue{false}, orejaCorre{false}, oir{false}, micMal{false};
static std::atomic<uint32_t> oirDesde{0};
static std::atomic<uint32_t> statLeido{0}, statPerdido{0}, statMandado{0}, statEnvioMax{0};

static void tareaOreja(void*) {
  static int16_t est[TANDA * 2], mono[TANDA];
  if (!placa_mic(true)) micMal = true;               // el micrófono, prendido mientras dura la llamada
  while (orejaSigue && !micMal) {
    if (!placa_audio_leer(est, TANDA)) { micMal = true; break; }
    if (!oir || (int32_t)(millis() - oirDesde.load()) < 0) continue;   // ella habla, o lo que quedó del parlante
    mezclarEstereo(est, TANDA, mono);
    nivel = nivelVoz(mono, TANDA);                      // para las barras de «Te escucho»
    portENTER_CRITICAL(&orejaMux);
    const size_t antes = oreja.n;
    oreja.poner(mono, TANDA);
    const size_t perdidas = antes + TANDA - oreja.n;
    portEXIT_CRITICAL(&orejaMux);
    statLeido += TANDA; statPerdido += perdidas;
  }
  placa_mic(false);
  orejaCorre = false;
  vTaskDelete(nullptr);
}
static void escuchar(uint32_t tirarMs) {                 // empieza a juntar lo que oye (sin lo de los primeros `tirarMs`)
  portENTER_CRITICAL(&orejaMux); oreja.vaciar(); portEXIT_CRITICAL(&orejaMux);
  oirDesde = millis() + tirarMs; oir = true;
}
static void noEscuchar() { oir = false; portENTER_CRITICAL(&orejaMux); oreja.vaciar(); portEXIT_CRITICAL(&orejaMux); }

static uint32_t arranco = 0;                          // cuándo se tocó «llamar» (para el monitor serie)

static void tareaVivo(void*) {
  std::string error;
  Anillo anillo; anillo.m = (int16_t*)heap_caps_malloc(ANILLO * 2, MALLOC_CAP_SPIRAM);
  uint8_t* buf = (uint8_t*)heap_caps_malloc(8192, MALLOC_CAP_SPIRAM);
  int16_t* manda = (int16_t*)heap_caps_malloc(MANDA_MAX * 2, MALLOC_CAP_SPIRAM);
  uint8_t* comp = (uint8_t*)heap_caps_malloc(MANDA_MAX / 2, MALLOC_CAP_SPIRAM);
  int16_t* llega = (int16_t*)heap_caps_malloc(8192 * 2 * sizeof(int16_t), MALLOC_CAP_SPIRAM);
  Adpcm codificador; AdpcmDec decodificador;          // con estado: uno por llamada, de corrido
  static int16_t suena[TANDA];
  oreja = Anillo(); oreja.cap = OREJA; oreja.m = (int16_t*)heap_caps_malloc(OREJA * 2, MALLOC_CAP_SPIRAM);
  statLeido = 0; statPerdido = 0; statMandado = 0; statEnvioMax = 0; micMal = false; oir = false;
  const bool memoria = anillo.m && buf && manda && comp && llega && oreja.m;
  esp_transport_handle_t ws = memoria ? abrir(error) : nullptr;
  if (!memoria) error = "Sin memoria.";
  if (ws) {
    // sin esperar a juntar (Nagle): cada pedazo de voz sale enseguida
    int fd = esp_transport_get_socket(ws), uno = 1;
    if (fd >= 0) setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &uno, sizeof uno);
    orejaSigue = true; orejaCorre = true;
    if (xTaskCreatePinnedToCore(tareaOreja, "oreja", 4096, nullptr, 7, nullptr, 1) != pdPASS) { orejaCorre = false; error = "Sin memoria."; }
  }
  bool listo = false, hablando = false, sonando = false, descartar = false, oyendo = false;
  std::string texto;                                   // un mensaje de texto que llega en varios pedazos
  uint32_t ultimoAudio = 0, desde = millis();
  const uint32_t llamo = arranco;
  std::string dicho; bool ultimoElla = false;            // el subtítulo: lo que va diciendo uno u otro

  while (ws && orejaCorre && !colgar) {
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
        // ADPCM de corrido: cada byte son dos muestras (un pedazo nunca corta una muestra por la mitad). Se decodifica aunque se
        // descarte, para no perder el estado del decodificador.
        decodificador.decodificar(buf, (size_t)k, llega);
        if (!descartar) { anillo.poner(llega, (size_t)k * 2); ultimoAudio = millis(); }
        continue;
      }
      if (op != WS_TRANSPORT_OPCODES_TEXT && op != WS_TRANSPORT_OPCODES_CONT) continue;
      texto.append((const char*)buf, k);
      if ((int)texto.size() < esp_transport_ws_get_read_payload_len(ws)) continue;   // falta el resto del mensaje
      Json j;
      if (leerJson(texto, j)) {
        const std::string tipo = j["tipo"].texto();
        if (tipo == "listo") {                           // «Te escucho» lo pone la pantalla
          listo = true; std::string s; poner(VV_ESCUCHA, &s);
          // una oficina sin `pronto` manda «listo» recién cuando Gemini atendió
          xSemaphoreTake(candado, portMAX_DELAY);
          info.msOficina = millis() - llamo;
          if (!j["pronto"].verdad()) { info.atendio = true; info.msGemini = info.msOficina; info.version++; }
          xSemaphoreGive(candado);
          Serial.printf("[vivo] la oficina atendió %u ms después de llamar\n", (unsigned)(millis() - llamo));
        }
        else if (tipo == "atendio") {                    // Gemini atendió (lo dicho hasta acá la oficina se lo pasa)
          Serial.printf("[vivo] Gemini atendió %u ms después de llamar\n", (unsigned)(millis() - llamo));
          xSemaphoreTake(candado, portMAX_DELAY); info.atendio = true; info.msGemini = millis() - llamo; info.version++; xSemaphoreGive(candado);
        }
        else if (tipo == "haciendo") { xSemaphoreTake(candado, portMAX_DELAY); info.haciendo = j["texto"].texto(); info.version++; xSemaphoreGive(candado); }
        else if (tipo == "interrumpida") { anillo.vaciar(); descartar = false; decodificador.reiniciar(); }   // la oficina también empieza de cero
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
          std::string s = colaDe(dicho, 60);
          poner(estadoAhora(), &s);
        }
        else if (tipo == "error") { error = j["mensaje"].texto(); goto fin; }
      }
      texto.clear();
    }
    if (listo && millis() - desde > 30000) {             // la oficina avisa si Gemini no atiende; esto es por si nunca llega
      xSemaphoreTake(candado, portMAX_DELAY); const bool at = info.atendio; xSemaphoreGive(candado);
      if (!at) { error = "Gemini no atendió."; goto fin; }
    }
    if (!listo) {
      if (millis() - desde > 20000) { error = "La oficina no contestó."; goto fin; }
      delay(20); continue;
    }
    if (callar.exchange(false)) {                       // la tocaron: que se calle y escuche
      anillo.vaciar(); sonando = false; descartar = hablando; oyendo = false;
      nivel = 0; poner(VV_ESCUCHA);
    }
    // 2. suena o escucha (de a uno: medio dúplex)
    // empieza a sonar con un poco juntado, o con lo que haya si ya no llega más (una respuesta cortita)
    if (!sonando && (anillo.n >= ARRANCA || (anillo.n > 0 && millis() - ultimoAudio > 250))) { sonando = true; noEscuchar(); oyendo = false; poner(VV_HABLA); }
    if (sonando && anillo.n == 0 && !hablando && millis() - ultimoAudio > 400) {
      sonando = false; nivel = 0;
      poner(VV_ESCUCHA);
    }
    if (sonando) {
      size_t k = anillo.sacar(suena, TANDA);
      if (k) { nivel = nivelVoz(suena, k); placa_audio_tocar(suena, k); }
      else delay(10);                                  // falta que llegue más
      continue;
    }
    // escucha: la oreja junta; acá se manda lo que haya (si la red se demoró, todo lo juntado de una vez)
    if (!oyendo) { escuchar(160); oyendo = true; nivel = 0; }   // 160 ms: lo que quedó del parlante en el micrófono
    size_t k = 0;
    portENTER_CRITICAL(&orejaMux);
    if (oreja.n >= MANDA) k = oreja.sacar(manda, std::min(oreja.n, MANDA_MAX));
    portEXIT_CRITICAL(&orejaMux);
    if (!k) { delay(10); continue; }
    const uint32_t t0 = millis();
    codificador.codificar(manda, k, comp);             // k es par (la oreja junta de a 320)
    if (esp_transport_ws_send_raw(ws, (ws_transport_opcodes_t)(WS_TRANSPORT_OPCODES_BINARY | WS_TRANSPORT_OPCODES_FIN), (const char*)comp, (int)(k / 2), 5000) < 0) {
      error = "Se cortó la llamada."; goto fin;
    }
    const uint32_t dt = millis() - t0;
    statMandado += k; if (dt > statEnvioMax) statEnvioMax = dt;
  }
  if (micMal && error.empty()) error = "No anda el micrófono.";
fin:
  orejaSigue = false; oir = false;
  while (orejaCorre) delay(5);
  if (ws) {
    // al colgar, cómo anduvo el audio (la oficina lo anota en su registro): grabado, mandado y perdido, en ms
    char c[160];
    snprintf(c, sizeof c, "{\"tipo\":\"colgar\",\"grabado_ms\":%u,\"mandado_ms\":%u,\"perdido_ms\":%u,\"envio_max_ms\":%u}",
             (unsigned)(statLeido / 16), (unsigned)(statMandado / 16), (unsigned)(statPerdido / 16), (unsigned)statEnvioMax.load());
    mandarTexto(ws, c);
    esp_transport_ws_send_raw(ws, (ws_transport_opcodes_t)(WS_TRANSPORT_OPCODES_CLOSE | WS_TRANSPORT_OPCODES_FIN), nullptr, 0, 500);
    esp_transport_close(ws);
    esp_transport_destroy(ws);
    if (padre) { esp_transport_destroy(padre); padre = nullptr; }
  }
  free(anillo.m); free(buf); free(manda); free(comp); free(llega); free(oreja.m); oreja.m = nullptr;
  nivel = 0;
  WiFi.setSleep(true);                                 // como siempre: gasta menos y convive con el Bluetooth
  poner(VV_TERMINADA, nullptr, &error);
  corriendo = false;
  tarea = nullptr;
  vTaskDelete(nullptr);
}

bool vivoEmpezar(const std::string& sesion) {
  if (corriendo) return false;
  if (!candado) candado = xSemaphoreCreateMutex();
  sesionVivo = sesion; colgar = false; callar = false; nivel = 0; arranco = millis();
  { std::string vacio; poner(VV_CONECTANDO, &vacio, &vacio); xSemaphoreTake(candado, portMAX_DELAY); info.haciendo.clear(); info.atendio = false; info.msOficina = info.msGemini = 0; info.intentos = 0; xSemaphoreGive(candado); }
  corriendo = true;
  WiFi.setSleep(false);                                // en la llamada el módem no duerme entre paquetes (dormido, cada envío esperaba)
  if (xTaskCreatePinnedToCore(tareaVivo, "vivo", 10240, nullptr, 6, &tarea, 1) != pdPASS) { corriendo = false; WiFi.setSleep(true); return false; }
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
  c.msLlamando = millis() - arranco;
  return c;
}
