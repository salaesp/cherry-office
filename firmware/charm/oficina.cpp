// Hablar con la oficina: ver oficina.h.
#include "oficina.h"

#include <Arduino.h>
#include <WiFi.h>
#include "ble_charm.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "logica.h"

Config cfg;
static uint32_t ultimoIntento = 0;
static SemaphoreHandle_t wifiMutex = nullptr;

void oficinaIniciar() {
  wifiMutex = xSemaphoreCreateMutex();
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(true);                           // el módem duerme entre paquetes: gasta mucho menos y convive con el Bluetooth
  if (!cfg.ssid.empty()) WiFi.begin(cfg.ssid.c_str(), cfg.clave.c_str());
}

bool hayWifi() { return WiFi.status() == WL_CONNECTED; }

bool conectarWifi(int ms) {
  if (hayWifi()) return true;
  if (cfg.ssid.empty()) return false;
  if (wifiMutex) xSemaphoreTake(wifiMutex, portMAX_DELAY);
  if (!hayWifi()) {
    ultimoIntento = millis();
    if (WiFi.status() != WL_IDLE_STATUS) { WiFi.disconnect(false); delay(50); }
    WiFi.begin(cfg.ssid.c_str(), cfg.clave.c_str());
    for (int t = 0; t < ms && !hayWifi(); t += 100) delay(100);
  }
  if (wifiMutex) xSemaphoreGive(wifiMutex);
  return hayWifi();
}

bool porPuente() { return !hayWifi() && bc_puente_listo(); }
bool hayCamino() { return hayWifi() || bc_puente_listo(); }

/* ---------- por wifi ---------- */
static Resp porWifi(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>* recibir) {
  Resp r;
  const std::string base = p.base.empty() ? cfg.base : p.base;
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
  esp_err_t e = esp_http_client_open(h, (int)p.n);
  if (e != ESP_OK) { r.error = esp_err_to_name(e); esp_http_client_cleanup(h); return r; }
  for (size_t off = 0; off < p.n;) {
    int w = esp_http_client_write(h, (const char*)p.datos + off, (int)std::min((size_t)4096, p.n - off));
    if (w <= 0) { r.error = "se cortó al mandar"; esp_http_client_close(h); esp_http_client_cleanup(h); return r; }
    off += w;
  }
  const int total = (int)esp_http_client_fetch_headers(h);
  r.status = esp_http_client_get_status_code(h);
  char* tipo = nullptr;
  if (esp_http_client_get_header(h, "Content-Type", &tipo) == ESP_OK && tipo) r.tipo = tipo;
  static const size_t TROZO = 2048;
  char* buf = (char*)malloc(TROZO);
  int k;
  const bool aCallback = recibir && r.status == 200;
  while (buf && (k = esp_http_client_read(h, buf, TROZO)) > 0) {
    if (aCallback) { if (!(*recibir)((const uint8_t*)buf, k, total > 0 ? total : -1)) { r.error = "cortado"; break; } }
    else if (r.cuerpo.size() < 65536) r.cuerpo.append(buf, k);
  }
  free(buf);
  esp_http_client_close(h);
  esp_http_client_cleanup(h);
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
  if (!bc_pedir(sale, n, entra, max, &largo, (uint32_t)p.esperaMs)) r.error = "se cortó el celu";
  else {
    std::string todo((const char*)entra, largo);
    size_t salto = todo.find('\n');
    charm::Json j;
    if (salto == std::string::npos || !charm::leerJson(todo.substr(0, salto), j)) r.error = "el celu contestó cualquier cosa";
    else {
      r.status = (int)j["s"].entero(-1);
      r.tipo = j["t"].texto();
      r.cuerpo = todo.substr(salto + 1);
      if (r.status < 0) r.error = j["e"].texto().empty() ? "el celu no llegó a la oficina" : j["e"].texto();
    }
  }
  free(sale); free(entra);
  return r;
}

Resp pedir(const Pedido& p) {
  if (!p.soloPuente) {
    // sin wifi: un intento de reconectar cada 30 s como mucho (si no, cada pedido tardaría lo que tarda en fallar)
    if (!hayWifi() && !cfg.ssid.empty() && (millis() - ultimoIntento > 30000 || ultimoIntento == 0)) conectarWifi(bc_puente_listo() ? 3000 : 8000);
    if (hayWifi()) return porWifi(p, nullptr);
  }
  if (!p.soloWifi && bc_puente_listo()) return porCelu(p);
  Resp r; r.error = cfg.ssid.empty() ? "sin wifi ni celu" : "sin wifi";
  return r;
}

Resp bajar(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>& recibir) {
  if (!hayWifi() && !conectarWifi(8000)) { Resp r; r.error = "sin wifi"; return r; }
  return porWifi(p, &recibir);
}

std::string motivo(const Resp& r) {
  charm::Json j;
  if (r.status == 401) return "Este charm ya no está vinculado. Volvé a sumarlo desde el celu.";
  if (charm::leerJson(r.cuerpo, j) && !j["error"].texto().empty()) return j["error"].texto();
  if (r.status < 0) return "No llegué a la oficina" + (r.error.empty() ? std::string() : " (" + r.error + ")") + ".";
  return "La oficina respondió " + std::to_string(r.status) + ".";
}
