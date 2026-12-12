// Hablar con la oficina: ver oficina.h.
#include "oficina.h"

#include <Arduino.h>
#include <algorithm>
#include <WiFi.h>
#include "ble_charm.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_tls_errors.h"
#include "mbedtls/platform.h"
#include "mbedtls/ssl.h"
#include "mbedtls/x509.h"
#include "mbedtls/x509_crt.h"
#include "mbedtls/bignum.h"
#include "mbedtls/ecp.h"
#include "mbedtls/pk.h"
#include "lwip/netdb.h"
#include <errno.h>
#include <atomic>
#include "logica.h"

using namespace charm;

Config cfg;
static uint32_t ultimoIntento = 0;
static SemaphoreHandle_t wifiMutex = nullptr;
static SemaphoreHandle_t datosMutex = nullptr;      // cfg.base, cfg.bases y el estado de la conexión
static std::atomic<int> pedidosWifi{0};              // pedidos por wifi en curso
static std::atomic<bool> redReservada{false};        // la llamada en vivo está armando su conexión: los pedidos nuevos esperan
static std::atomic<uint32_t> reservadaDesde{0};
static EstadoConexion estado;
static uint32_t wifiNoLlegaHasta = 0, ultimaRonda = 0;
static volatile bool cambioBase = false;
static const uint32_t WIFI_NO_LLEGA_MS = 3 * 60 * 1000;   // por wifi no se llegó: este rato se va directo por el celu
static const uint32_t RONDA_MS = 2 * 60 * 1000;            // probar las otras direcciones, como mucho cada tanto

struct Cerrojo {
  Cerrojo() { if (datosMutex) xSemaphoreTake(datosMutex, portMAX_DELAY); }
  ~Cerrojo() { if (datosMutex) xSemaphoreGive(datosMutex); }
};

std::string baseActual() { Cerrojo c; return cfg.base; }
static std::vector<std::string> basesActuales() { Cerrojo c; return cfg.bases; }
void ponerBases(const std::string& base, const std::vector<std::string>& bases) {
  Cerrojo c;
  cfg.base = base;
  cfg.bases.clear();
  if (!base.empty()) cfg.bases.push_back(base);
  for (auto& b : bases) if (!b.empty() && std::find(cfg.bases.begin(), cfg.bases.end(), b) == cfg.bases.end()) cfg.bases.push_back(b);
  wifiNoLlegaHasta = 0; ultimaRonda = 0;
}
static void cambiarBase(const std::string& b) {
  { Cerrojo c; if (cfg.base == b) return; cfg.base = b; }
  cambioBase = true;
  Serial.printf("[oficina] ahora por wifi voy a %s\n", b.c_str());
}
bool baseCambio() { bool c = cambioBase; cambioBase = false; return c; }
static bool wifiNoLlega() { return wifiNoLlegaHasta && (int32_t)(wifiNoLlegaHasta - millis()) > 0; }

/* La conexión segura (mbedTLS) reserva de la memoria interna, que comparten el wifi, el Bluetooth y la pantalla: con el Bluetooth
   prendido a veces no alcanza y el pedido falla sin explicación. Primero la interna (rápida) y, si no hay, la PSRAM. */
static void* callocTls(size_t n, size_t t) {
  return heap_caps_calloc_prefer(n, t, 2, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}
static void liberarTls(void* p) { heap_caps_free(p); }

/* La red a la que se conectó la última vez (el canal y el punto de acceso): al despertar va directo, sin recorrer todos los canales
   buscándola (es lo que más tarda). Sobrevive al sueño profundo, no a apagarlo. */
RTC_DATA_ATTR static int32_t rtcCanal = 0;
RTC_DATA_ATTR static uint8_t rtcBssid[6] = {0};
RTC_DATA_ATTR static char rtcRed[33] = "";
RTC_DATA_ATTR static bool rtcWifiNoLlega = false;  // al dormirse, por wifi no se llegaba a la oficina
static volatile uint32_t comenzo = 0;              // cuándo empezó el intento de conectarse en curso (0: ninguno)
static volatile bool conPista = false, pistaFallo = false, conectoAlgunaVez = false;
static volatile bool esperando = false;
static uint32_t esperarCeluHasta = 0;
static uint32_t arranqueMs = 0;

static void empezarWifi() {
  conPista = rtcCanal > 0 && cfg.ssid == rtcRed;
  pistaFallo = false;
  uint32_t t = millis(); comenzo = t ? t : 1; ultimoIntento = comenzo;
  if (conPista) WiFi.begin(cfg.ssid.c_str(), cfg.clave.c_str(), rtcCanal, rtcBssid);
  else WiFi.begin(cfg.ssid.c_str(), cfg.clave.c_str());
}

static void alCambiarWifi(arduino_event_id_t ev, arduino_event_info_t info) {
  if (ev == ARDUINO_EVENT_WIFI_STA_CONNECTED) {
    rtcCanal = info.wifi_sta_connected.channel;
    memcpy(rtcBssid, info.wifi_sta_connected.bssid, 6);
    strncpy(rtcRed, cfg.ssid.c_str(), sizeof rtcRed - 1); rtcRed[sizeof rtcRed - 1] = 0;
  } else if (ev == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    if (!conectoAlgunaVez) Serial.printf("[wifi] conectado %u ms después de arrancar (%s)\n", (unsigned)(millis() - arranqueMs), conPista ? "directo al canal de antes" : "buscando la red");
    conectoAlgunaVez = true; conPista = false;
  } else if (ev == ARDUINO_EVENT_WIFI_STA_DISCONNECTED && conPista) {
    // el canal de antes no sirvió (cambió el router, o es otra red): hay que buscarla de nuevo
    rtcCanal = 0; conPista = false; pistaFallo = true;
  }
}

void oficinaIniciar() {
  arranqueMs = millis();
  mbedtls_platform_set_calloc_free(callocTls, liberarTls);
  wifiMutex = xSemaphoreCreateMutex();
  if (!datosMutex) datosMutex = xSemaphoreCreateMutex();
  WiFi.persistent(false);
  WiFi.onEvent(alCambiarWifi);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(true);                           // el módem duerme entre paquetes: gasta mucho menos y convive con el Bluetooth
  if (!cfg.ssid.empty()) empezarWifi();
}

void oficinaDespertar(bool porCelu) {
  if (!porCelu && !rtcWifiNoLlega) return;
  // lo último anduvo por el celu: el primer pedido lo espera un rato (el celu se reconecta solo) en vez de ir por wifi y fallar
  esperarCeluHasta = millis() + 8000;
  if (rtcWifiNoLlega) wifiNoLlegaHasta = millis() + WIFI_NO_LLEGA_MS;
}
void oficinaDormir() { rtcWifiNoLlega = wifiNoLlega(); }

bool hayWifi() { return WiFi.status() == WL_CONNECTED; }
bool wifiConectando() { return comenzo && !hayWifi() && millis() - comenzo < 12000; }
bool esperandoCelu() { return esperando; }

bool conectarWifi(int ms) {
  if (hayWifi()) return true;
  if (cfg.ssid.empty()) return false;
  if (wifiMutex) xSemaphoreTake(wifiMutex, portMAX_DELAY);
  if (!hayWifi()) {
    const uint32_t t0 = millis();
    // si ya lo está intentando (al arrancar empieza solo), espera ese intento: cortarlo y empezar de nuevo lo hacía tardar el doble
    if (!wifiConectando() || pistaFallo) {
      if (WiFi.status() != WL_IDLE_STATUS) { WiFi.disconnect(false); delay(50); }
      empezarWifi();
    }
    while ((int)(millis() - t0) < ms && !hayWifi()) {
      if (pistaFallo) { WiFi.disconnect(false); delay(50); empezarWifi(); }   // el canal de antes no sirvió: buscando la red
      delay(50);
    }
  }
  if (wifiMutex) xSemaphoreGive(wifiMutex);
  return hayWifi();
}

bool porPuente() { return bc_puente_listo() && (!hayWifi() || wifiNoLlega()); }
bool hayCamino() { return hayWifi() || bc_puente_listo(); }

bool reservarRed(bool reservar, uint32_t ms) {
  if (!reservar) { redReservada = false; return true; }
  reservadaDesde = millis(); redReservada = true;
  const uint32_t t0 = millis();
  while (pedidosWifi.load() > 0 && millis() - t0 < ms) delay(20);
  if (pedidosWifi.load() > 0) Serial.printf("[oficina] la llamada no esperó más: %d pedidos siguen en curso\n", pedidosWifi.load());
  else if (millis() - t0 > 20) Serial.printf("[oficina] la llamada esperó %u ms a que terminaran otros pedidos\n", (unsigned)(millis() - t0));
  return pedidosWifi.load() == 0;
}

/* ---------- por wifi ---------- */
/* No se pudo conectar: ¿por qué? Lo dice la conexión segura (el error exacto y, si es el certificado, qué tiene) o el sistema;
   si nadie lo dice, por lo que tardó. `tecnico`: los códigos, para la pantalla y el monitor serie. */
static CausaFalla porQueNoConecta(esp_http_client_handle_t h, const std::string& base, uint32_t tardo, int espera, std::string& tecnico) {
  const std::string host = hostDe(base);
  int tlsCod = 0, tlsBanderas = 0;
  const esp_err_t tlsErr = esp_http_client_get_and_clear_last_tls_error(h, &tlsCod, &tlsBanderas);
  const int en = esp_http_client_get_errno(h);
  char b[64];
  if (tlsCod || tlsBanderas) snprintf(b, sizeof b, "-0x%04X/%X", (unsigned)(-tlsCod), (unsigned)tlsBanderas);
  else if (en) snprintf(b, sizeof b, "errno %d", en);
  else snprintf(b, sizeof b, "0x%X", (unsigned)tlsErr);
  tecnico = b;
  Serial.printf("[oficina] no conecta a %s: %s (tls 0x%X, mbedtls -0x%04X, certificado 0x%X, errno %d) en %u ms; memoria interna libre %u, mayor bloque %u\n",
                base.c_str(), esp_err_to_name(tlsErr), (unsigned)tlsErr, (unsigned)(-tlsCod), (unsigned)tlsBanderas, en,
                (unsigned)tardo, (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL), (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));

  bool esIp = !host.empty();
  for (char c : host) if (!(isdigit((unsigned char)c) || c == '.')) { esIp = false; break; }
  if (!host.empty()) {
    struct addrinfo pista = {}; pista.ai_family = AF_INET; struct addrinfo* res = nullptr;
    if (getaddrinfo(host.c_str(), nullptr, &pista, &res) != 0 || !res) { if (res) freeaddrinfo(res); if (!esIp) return CF_DNS; }
    else {
      const uint32_t ip = ntohl(((struct sockaddr_in*)res->ai_addr)->sin_addr.s_addr);
      freeaddrinfo(res);
      if (esIpDeTailscale(ip >> 24, (ip >> 16) & 255)) return CF_SOLO_TAILSCALE;
    }
  }
  if (tlsErr == ESP_ERR_ESP_TLS_CANNOT_RESOLVE_HOSTNAME) return CF_DNS;
  if (tlsBanderas) {
    if (tlsBanderas & MBEDTLS_X509_BADCERT_CN_MISMATCH) return CF_TLS_NOMBRE;
    if (tlsBanderas & MBEDTLS_X509_BADCERT_NOT_TRUSTED) return CF_TLS_FIRMA;
    return CF_TLS;
  }
  if (tlsCod == MBEDTLS_ERR_SSL_ALLOC_FAILED || tlsCod == MBEDTLS_ERR_MPI_ALLOC_FAILED || tlsCod == MBEDTLS_ERR_ECP_ALLOC_FAILED ||
      tlsCod == MBEDTLS_ERR_X509_ALLOC_FAILED || tlsCod == MBEDTLS_ERR_PK_ALLOC_FAILED || tlsErr == ESP_ERR_MBEDTLS_SSL_SETUP_FAILED ||
      tlsErr == ESP_ERR_ESP_TLS_CANNOT_CREATE_SOCKET) return CF_MEMORIA;
  if (tlsCod == MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) return CF_TLS;
  if (tlsErr == ESP_ERR_ESP_TLS_CONNECTION_TIMEOUT || tlsErr == ESP_ERR_ESP_TLS_SERVER_HANDSHAKE_TIMEOUT) return CF_TIEMPO;
  if (tlsErr == ESP_ERR_ESP_TLS_TCP_CLOSED_FIN || tlsCod == MBEDTLS_ERR_SSL_CONN_EOF || tlsCod == -0x0050 /* NET_CONN_RESET */) return CF_CORTADA;
  if (en == ECONNREFUSED || en == ECONNRESET) return CF_RECHAZADA;
  if (en == ETIMEDOUT || en == EAGAIN || en == EHOSTUNREACH || en == ENETUNREACH || en == EINPROGRESS) return CF_TIEMPO;
  if (tlsErr == ESP_ERR_MBEDTLS_SSL_HANDSHAKE_FAILED || tlsCod) return CF_TLS_CORTADA;
  if ((int)tardo >= espera - 300) return CF_TIEMPO;
  return CF_OTRA;
}

struct EnCurso {
  EnCurso() {
    // la llamada en vivo se está conectando: esperar a que termine (como mucho 15 s, por si algo quedó trabado)
    while (redReservada && millis() - reservadaDesde.load() < 15000) delay(30);
    pedidosWifi++;
  }
  ~EnCurso() { pedidosWifi--; }
};

static Resp porWifi(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>* recibir, const std::string& base) {
  EnCurso enCurso;
  Resp r; r.base = base;
  const std::string url = base + p.ruta;
  esp_http_client_config_t c = {};
  c.url = url.c_str();
  c.method = !strcmp(p.metodo, "POST") ? HTTP_METHOD_POST : !strcmp(p.metodo, "PUT") ? HTTP_METHOD_PUT : HTTP_METHOD_GET;
  c.timeout_ms = p.esperaMs;
  c.crt_bundle_attach = esp_crt_bundle_attach;   // valida el certificado (el de Tailscale, por ejemplo); en http no se usa
  c.buffer_size = 2048;
  c.buffer_size_tx = 1024;
  esp_http_client_handle_t h = esp_http_client_init(&c);
  if (!h) { r.error = "sin memoria"; return r; }
  const std::string token = p.token.empty() ? cfg.token : p.token;
  if (!p.sinToken && !token.empty()) esp_http_client_set_header(h, "Authorization", ("Bearer " + token).c_str());
  if (p.tipo) esp_http_client_set_header(h, "Content-Type", p.tipo);
  const uint32_t t0 = millis();
  esp_err_t e = esp_http_client_open(h, (int)p.n);
  if (e != ESP_OK) {
    r.error = esp_err_to_name(e);
    r.causa = porQueNoConecta(h, base, millis() - t0, p.esperaMs, r.tecnico);
    esp_http_client_cleanup(h); return r;
  }
  r.conecto = true;
  const uint32_t conectar = millis() - t0;          // casi todo es armar la conexión segura (cada pedido arma una nueva)
  for (size_t off = 0; off < p.n;) {
    int w = esp_http_client_write(h, (const char*)p.datos + off, (int)std::min((size_t)4096, p.n - off));
    if (w <= 0) { r.error = "se cortó al mandar"; r.causa = CF_CORTADA; esp_http_client_close(h); esp_http_client_cleanup(h); return r; }
    off += w;
  }
  const int total = (int)esp_http_client_fetch_headers(h);
  r.status = esp_http_client_get_status_code(h);
  if (total < 0 && r.status <= 0) {               // conectó pero no contestó
    r.status = -1; r.error = total == ESP_ERR_HTTP_EAGAIN ? "no contestó" : "se cortó";
    r.causa = total == ESP_ERR_HTTP_EAGAIN ? CF_TIEMPO : CF_CORTADA;
    esp_http_client_close(h); esp_http_client_cleanup(h); return r;
  }
  char* tipo = nullptr;
  if (esp_http_client_get_header(h, "Content-Type", &tipo) == ESP_OK && tipo) r.tipo = tipo;
  static const size_t TROZO = 2048;
  char* buf = (char*)malloc(TROZO);
  int k;
  const bool aCallback = recibir && r.status == 200;
  size_t llegaron = 0;
  while (buf && (k = esp_http_client_read(h, buf, TROZO)) > 0) {
    llegaron += k;
    if (aCallback) { if (!(*recibir)((const uint8_t*)buf, k, total > 0 ? total : -1)) { r.error = "cortado"; break; } }
    else if (r.cuerpo.size() < 65536) r.cuerpo.append(buf, k);
  }
  // si la conexión se cae a la mitad, el read devuelve <= 0 igual que al terminar: sin esto el archivo corto pasa por completo
  if (aCallback && r.error.empty() && (k < 0 || (total > 0 && llegaron < (size_t)total))) {
    r.error = "se cortó la descarga"; r.causa = CF_CORTADA;
    Serial.printf("[oficina] descarga cortada: llegaron %u de %d bytes (read=%d)\n", (unsigned)llegaron, total, k);
  }
  free(buf);
  esp_http_client_close(h);
  esp_http_client_cleanup(h);
  Serial.printf("[oficina] %s %s por wifi: %d en %u ms (conectar %u ms)\n", p.metodo, p.ruta.c_str(), r.status, (unsigned)(millis() - t0), (unsigned)conectar);
  return r;
}

/* ---------- por el celu ---------- */
static Resp porCelu(const Pedido& p) {
  Resp r; r.porPuente = true;
  const std::string token = p.token.empty() ? cfg.token : p.token;
  std::string cab = std::string("{\"m\":\"") + p.metodo + "\",\"r\":\"" + charm::escaparJson(p.ruta) + "\"";
  if (p.tipo) cab += std::string(",\"t\":\"") + charm::escaparJson(p.tipo) + "\"";
  if (!p.sinToken && !token.empty()) cab += ",\"a\":\"Bearer " + charm::escaparJson(token) + "\"";
  cab += "}\n";
  const size_t n = cab.size() + p.n, max = p.maxResp + 256;
  uint8_t* sale = (uint8_t*)heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
  uint8_t* entra = (uint8_t*)heap_caps_malloc(max, MALLOC_CAP_SPIRAM);
  if (!sale || !entra) { free(sale); free(entra); r.error = "sin memoria"; return r; }
  memcpy(sale, cab.data(), cab.size());
  if (p.n) memcpy(sale + cab.size(), p.datos, p.n);
  size_t largo = 0;
  if (!bc_pedir(sale, n, entra, max, &largo, (uint32_t)p.esperaMs)) { r.error = "se cortó el celu"; r.causa = CF_CELU_CORTADO; }
  else {
    std::string todo((const char*)entra, largo);
    size_t salto = todo.find('\n');
    charm::Json j;
    if (salto == std::string::npos || !charm::leerJson(todo.substr(0, salto), j)) { r.error = "el celu contestó cualquier cosa"; r.causa = CF_CELU_CORTADO; }
    else {
      r.status = (int)j["s"].entero(-1);
      r.tipo = j["t"].texto();
      r.cuerpo = todo.substr(salto + 1);
      if (r.status < 0) { r.error = j["e"].texto().empty() ? "el celu no llegó a la oficina" : j["e"].texto(); r.causa = CF_CELU_NO_LLEGA; }
    }
  }
  free(sale); free(entra);
  return r;
}

/* Por wifi a la dirección que anda; si no se puede ni conectar, las otras (rápido, como mucho cada RONDA_MS), y queda la que contesta. */
static Resp porWifiConBases(const Pedido& p) {
  if (!p.base.empty()) return porWifi(p, nullptr, p.base);
  const std::string base = baseActual();
  Resp r = porWifi(p, nullptr, base);
  if (r.conecto || r.status > 0) return r;
  if (ultimaRonda && millis() - ultimaRonda < RONDA_MS) return r;
  ultimaRonda = millis();
  for (const auto& otra : basesActuales()) {
    if (otra == base) continue;
    Pedido q = p; q.esperaMs = std::min(p.esperaMs, 6000);
    Resp o = porWifi(q, nullptr, otra);
    if (!o.conecto && o.status < 1) continue;
    if (o.status > 0 && o.status != 401 && o.status != 403 && o.status != 404 && !(o.status >= 502 && o.status <= 504)) { cambiarBase(otra); ultimaRonda = 0; return o; }
  }
  return r;
}

static bool esFalla(const Pedido& p, const Resp& r) {
  if (r.status < 1 || r.status == 401 || r.status == 403 || (r.status >= 502 && r.status <= 504)) return true;
  return r.status == 404 && (p.ruta.rfind("/api/charm/inicio", 0) == 0 || p.ruta.rfind("/api/charm/estado", 0) == 0);
}

static FallaConexion fallaDe(const Resp& r) {
  FallaConexion f; f.hay = true; f.causa = r.causa; f.status = r.status; f.base = r.base; f.detalle = r.error; f.tecnico = r.tecnico; f.porPuente = r.porPuente; f.ms = millis();
  return f;
}

/* Anota cómo le fue a un pedido (los de la configuración: no los de probar direcciones al sumarlo). */
static void anotar(const Pedido& p, const Resp& r) {
  if (!p.base.empty()) return;
  const bool falla = esFalla(p, r);
  {
    Cerrojo c;
    estado.camino = r.porPuente ? CAMINO_CELU : r.causa == CF_SIN_CAMINO || r.causa == CF_SIN_WIFI ? CAMINO_NINGUNO : CAMINO_WIFI;
    if (falla) { estado.fallos++; estado.ultima = fallaDe(r); }
    else { estado.fallos = 0; estado.huboExito = true; estado.exitoMs = millis(); }
  }
  if (falla) Serial.printf("[oficina] %s %s %s: %d %s (%s)\n", p.metodo, p.ruta.c_str(), r.porPuente ? "por el celu" : ("por wifi a " + r.base).c_str(),
                           r.status, explicarFalla(r.causa, r.status, r.base, cfg.ssid).c_str(), (r.error + (r.tecnico.empty() ? "" : " " + r.tecnico)).c_str());
}

Resp pedir(const Pedido& p) {
  // recién despierto y lo último fue por el celu: esperarlo un rato (o hasta que el wifi conecte, si por wifi se llegaba)
  if (!p.soloWifi && p.base.empty() && esperarCeluHasta && (int32_t)(esperarCeluHasta - millis()) > 0 && !bc_puente_listo()) {
    esperando = true; bc_anuncio_rapido(1);
    const uint32_t t0 = millis();
    while (!bc_puente_listo() && !(hayWifi() && !wifiNoLlega()) && (int32_t)(esperarCeluHasta - millis()) > 0) delay(50);
    bc_anuncio_rapido(0); esperando = false;
    Serial.printf("[oficina] esperé al celu %u ms: %s\n", (unsigned)(millis() - t0), bc_puente_listo() ? "llegó" : hayWifi() ? "conectó el wifi" : "no llegó");
  }
  esperarCeluHasta = 0;
  const bool celu = !p.soloWifi && bc_puente_listo();
  Resp r; bool probo = false;
  if (!p.soloPuente && !(celu && p.base.empty() && wifiNoLlega())) {
    // sin wifi: un intento de reconectar cada 30 s como mucho (si no, cada pedido tardaría lo que tarda en fallar); si está en
    // medio de un intento (recién arrancado), lo espera
    if (!hayWifi() && !cfg.ssid.empty() && (wifiConectando() || millis() - ultimoIntento > 30000 || ultimoIntento == 0)) conectarWifi(bc_puente_listo() ? 3000 : 8000);
    if (hayWifi()) {
      r = porWifiConBases(p); probo = true;
      // por wifi no se llega a la oficina (no salió el pedido): por el celu, si está, y por un rato directo por ahí
      if (celu && p.base.empty() && !r.conecto && r.status < 1) {
        Serial.printf("[oficina] por wifi no llego (%s): voy por el celu\n", explicarFalla(r.causa, r.status, r.base, cfg.ssid).c_str());
        { Cerrojo c; estado.wifi = fallaDe(r); }
        wifiNoLlegaHasta = millis() + WIFI_NO_LLEGA_MS;
      } else { if (p.base.empty() && (r.conecto || r.status > 0)) wifiNoLlegaHasta = 0; anotar(p, r); return r; }
    }
  }
  if (celu) { r = porCelu(p); anotar(p, r); return r; }
  if (!probo) {
    r = Resp(); r.base = p.base.empty() ? baseActual() : p.base;
    const bool sinWifi = !cfg.ssid.empty() && !p.soloPuente;
    r.causa = sinWifi ? CF_SIN_WIFI : CF_SIN_CAMINO; r.error = sinWifi ? "sin wifi" : "sin wifi ni celu";
  }
  anotar(p, r);
  return r;
}

Resp bajar(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>& recibir) {
  if (!hayWifi() && !conectarWifi(8000)) { Resp r; r.error = "sin wifi"; r.causa = CF_SIN_WIFI; return r; }
  return porWifi(p, &recibir, p.base.empty() ? baseActual() : p.base);
}

std::string motivo(const Resp& r) {
  charm::Json j;
  const std::string base = r.base.empty() ? baseActual() : r.base;
  const bool generico = !charm::leerJson(r.cuerpo, j) || j["error"].texto().empty() || j["error"].texto() == "no";
  if (r.status < 1 || r.status == 401 || (r.status >= 502 && r.status <= 504) || ((r.status == 403 || r.status == 404) && generico) ||
      (r.status == 403 && j["error"].texto() == "host no permitido")) return explicarFalla(r.causa, r.status, base, cfg.ssid);
  if (!generico) return j["error"].texto();
  return explicarFalla(r.causa, r.status, base, cfg.ssid);
}

EstadoConexion conexion() {
  Cerrojo c;
  EstadoConexion e = estado;
  e.wifiNoLlega = wifiNoLlega() && bc_puente_listo();
  return e;
}

std::string explicar(const FallaConexion& f) {
  std::string m = explicarFalla(f.causa, f.status, f.base.empty() ? baseActual() : f.base, cfg.ssid);
  if (!f.tecnico.empty() && f.status < 1 && f.causa != CF_DNS && f.causa != CF_SOLO_TAILSCALE) m += " (" + f.tecnico + ")";
  return m;
}
