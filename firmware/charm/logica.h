// Lógica del charm que no toca hardware (texto, páginas, JSON mínimo, WAV, UUID, gestos del táctil, desplazamiento). Se prueba en la
// compu: test/logica_test.cpp.
#pragma once
#include <stdint.h>
#include <algorithm>
#include <string>
#include <vector>

namespace charm {

/* ---------- UTF-8 ---------- */
inline std::u32string decodificar(const std::string& s) {
  std::u32string o;
  for (size_t i = 0; i < s.size();) {
    uint8_t c = (uint8_t)s[i];
    uint32_t cp; int n;
    if (c < 0x80) { cp = c; n = 1; }
    else if ((c >> 5) == 6) { cp = c & 0x1F; n = 2; }
    else if ((c >> 4) == 14) { cp = c & 0x0F; n = 3; }
    else if ((c >> 3) == 30) { cp = c & 0x07; n = 4; }
    else { i++; continue; }
    if (i + n > s.size()) break;
    bool ok = true;
    for (int k = 1; k < n; k++) { uint8_t d = (uint8_t)s[i + k]; if ((d >> 6) != 2) { ok = false; break; } cp = (cp << 6) | (d & 0x3F); }
    i += ok ? n : 1;
    if (ok) o.push_back(cp);
  }
  return o;
}

inline std::string aUtf8(uint32_t cp) {
  std::string o;
  if (cp < 0x80) o += (char)cp;
  else if (cp < 0x800) { o += (char)(0xC0 | (cp >> 6)); o += (char)(0x80 | (cp & 0x3F)); }
  else if (cp < 0x10000) { o += (char)(0xE0 | (cp >> 12)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
  else { o += (char)(0xF0 | (cp >> 18)); o += (char)(0x80 | ((cp >> 12) & 0x3F)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
  return o;
}

/* ---------- JSON mínimo: el valor de texto de una clave ("reply":"…"), con sus escapes ---------- */
inline bool jsonTexto(const std::string& j, const char* clave, std::string& salida) {
  std::string k = std::string("\"") + clave + "\"";
  size_t p = 0;
  for (;;) {
    p = j.find(k, p);
    if (p == std::string::npos) return false;
    size_t q = p + k.size();
    while (q < j.size() && (j[q] == ' ' || j[q] == '\n' || j[q] == '\t' || j[q] == '\r')) q++;
    if (q < j.size() && j[q] == ':') {
      q++;
      while (q < j.size() && (j[q] == ' ' || j[q] == '\n' || j[q] == '\t' || j[q] == '\r')) q++;
      if (q < j.size() && j[q] == '"') { p = q + 1; break; }
      return false; // la clave existe pero no es un texto (null, número…)
    }
    p = q;
  }
  std::string o;
  auto hex4 = [&](size_t i, uint32_t& v) {
    if (i + 4 > j.size()) return false;
    v = 0;
    for (int n = 0; n < 4; n++) {
      char c = j[i + n]; v <<= 4;
      if (c >= '0' && c <= '9') v |= c - '0'; else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10; else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10; else return false;
    }
    return true;
  };
  for (; p < j.size(); p++) {
    char c = j[p];
    if (c == '"') { salida = o; return true; }
    if (c != '\\') { o += c; continue; }
    if (++p >= j.size()) break;
    switch (j[p]) {
      case 'n': o += '\n'; break; case 't': o += '\t'; break; case 'r': break;
      case 'b': case 'f': break;
      case 'u': {
        uint32_t v;
        if (!hex4(p + 1, v)) return false;
        p += 4;
        if (v >= 0xD800 && v < 0xDC00 && p + 6 < j.size() && j[p + 1] == '\\' && j[p + 2] == 'u') {
          uint32_t lo;
          if (hex4(p + 3, lo) && lo >= 0xDC00 && lo < 0xE000) { v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00); p += 6; }
        }
        o += aUtf8(v);
        break;
      }
      default: o += j[p];
    }
  }
  return false; // texto sin cerrar
}

/* El valor numérico (entero) de una clave: {"ancho":22} → 22. */
inline bool jsonEntero(const std::string& j, const char* clave, int& salida) {
  std::string k = std::string("\"") + clave + "\"";
  size_t p = j.find(k);
  if (p == std::string::npos) return false;
  p += k.size();
  while (p < j.size() && (j[p] == ' ' || j[p] == ':' || j[p] == '\n' || j[p] == '\t')) p++;
  bool neg = p < j.size() && j[p] == '-'; if (neg) p++;
  if (p >= j.size() || j[p] < '0' || j[p] > '9') return false;
  long v = 0;
  while (p < j.size() && j[p] >= '0' && j[p] <= '9') { v = v * 10 + (j[p] - '0'); if (v > 1000000) return false; p++; }
  salida = (int)(neg ? -v : v);
  return true;
}

/* De «ff00aa» a bytes; falla si hay algo que no es hexadecimal o sobra un dígito. */
inline bool hexABytes(const std::string& h, std::vector<uint8_t>& salida) {
  if (h.size() % 2) return false;
  auto d = [](char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; };
  std::vector<uint8_t> o;
  for (size_t i = 0; i < h.size(); i += 2) { int a = d(h[i]), b = d(h[i + 1]); if (a < 0 || b < 0) return false; o.push_back((uint8_t)(a * 16 + b)); }
  salida = o;
  return true;
}

/* ¿El punto (x, y) de un dibujo de 1 bit por punto es negro? Filas de ceil(ancho/8) bytes, el bit más alto es el de la izquierda. */
inline bool puntoNegro(const uint8_t* bits, int ancho, int x, int y) {
  return (bits[y * ((ancho + 7) / 8) + (x >> 3)] >> (7 - (x & 7))) & 1;
}

/* ---------- WAV PCM 16 bits ---------- */
inline void cabeceraWav(uint8_t h[44], uint32_t bytesPcm, uint32_t frecuencia = 16000, uint16_t canales = 1) {
  auto u32 = [&](int i, uint32_t v) { h[i] = v; h[i + 1] = v >> 8; h[i + 2] = v >> 16; h[i + 3] = v >> 24; };
  auto u16 = [&](int i, uint16_t v) { h[i] = v; h[i + 1] = v >> 8; };
  const char* t = "RIFF"; for (int i = 0; i < 4; i++) h[i] = t[i];
  u32(4, 36 + bytesPcm);
  t = "WAVEfmt "; for (int i = 0; i < 8; i++) h[8 + i] = t[i];
  u32(16, 16); u16(20, 1); u16(22, canales); u32(24, frecuencia); u32(28, frecuencia * canales * 2); u16(32, canales * 2); u16(34, 16);
  t = "data"; for (int i = 0; i < 4; i++) h[36 + i] = t[i];
  u32(40, bytesPcm);
}

/* De un audio estéreo (L,R intercalados) a mono. Los dos canales son los dos micrófonos de la placa (el ES7210 pone uno en cada lado):
   se promedian, que baja el ruido. Devuelve cuántas muestras mono escribió. */
inline size_t mezclarEstereo(const int16_t* est, size_t pares, int16_t* mono) {
  for (size_t i = 0; i < pares; i++) mono[i] = (int16_t)(((int32_t)est[2 * i] + est[2 * i + 1]) / 2);
  return pares;
}

/* Qué tan fuerte suena un pedazo de audio, de 0 (silencio) a 100 (al máximo), en escala de decibeles (de -50 dB a 0 dB): para dibujar
   el nivel mientras se graba. */
inline int nivelVoz(const int16_t* m, size_t n) {
  if (!n) return 0;
  double suma = 0;
  for (size_t i = 0; i < n; i++) suma += (double)m[i] * m[i];
  double rms = __builtin_sqrt(suma / n) / 32768.0;
  if (rms <= 0) return 0;
  double db = 20.0 * __builtin_log10(rms);              // 0 dB = al máximo
  int v = (int)((db + 50.0) * 2.0);                     // -50 dB → 0, 0 dB → 100
  return v < 0 ? 0 : v > 100 ? 100 : v;
}

/* ---------- UUID v4 a partir de 16 bytes al azar ---------- */
inline std::string uuidV4(const uint8_t r0[16]) {
  uint8_t r[16]; for (int i = 0; i < 16; i++) r[i] = r0[i];
  r[6] = (r[6] & 0x0F) | 0x40; r[8] = (r[8] & 0x3F) | 0x80;
  static const char* H = "0123456789abcdef";
  std::string o;
  for (int i = 0; i < 16; i++) { if (i == 4 || i == 6 || i == 8 || i == 10) o += '-'; o += H[r[i] >> 4]; o += H[r[i] & 15]; }
  return o;
}

/* ---------- direcciones ---------- */
/* «mi-maquina.ts.net», «http://192.168.1.5:8765/» → «https://mi-maquina.ts.net» / «http://192.168.1.5:8765» (sin barra al final). */
inline std::string normalizarBase(std::string s) {
  size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  if (a == std::string::npos) return "";
  s = s.substr(a, b - a + 1);
  if (s.find("://") == std::string::npos) s = "https://" + s;
  if (s.compare(0, 7, "http://") != 0 && s.compare(0, 8, "https://") != 0) return "";
  size_t h = s.find("://") + 3, barra = s.find('/', h);
  if (barra != std::string::npos) s = s.substr(0, barra);
  return s.size() > h ? s : "";
}

/* ---------- vincular ---------- */
/* Lee lo que se pegó en la página de configuración: el enlace de la oficina («https://mi-maquina.ts.net/#vincular=<código>», de Ajustes ›
   Dispositivos › Vincular el charm) o, si se pegó el código solo, el código con la dirección escrita aparte (`baseAparte`).
   Devuelve "" si está bien (y deja `base` y `codigo`), o el problema para mostrarle a la persona. */
inline std::string leerEnlace(const std::string& texto0, const std::string& baseAparte, std::string& base, std::string& codigo) {
  std::string t = texto0;
  size_t a = t.find_first_not_of(" \t\r\n"), b = t.find_last_not_of(" \t\r\n");
  t = a == std::string::npos ? "" : t.substr(a, b - a + 1);
  if (t.empty()) return "Falta el enlace de la oficina.";
  std::string c, dir;
  size_t v = t.find("vincular=");
  if (v != std::string::npos && v > 0 && (t[v - 1] == '#' || t[v - 1] == '&' || t[v - 1] == '?')) {
    size_t fin = t.find_first_of("&# \t\r\n", v + 9);
    c = t.substr(v + 9, fin == std::string::npos ? std::string::npos : fin - (v + 9));
    dir = t.substr(0, v - 1);
  } else if (t.find("://") != std::string::npos || t.find('.') != std::string::npos || t.find('/') != std::string::npos) {
    return "Ese enlace no trae el código: copialo de nuevo de Ajustes › Dispositivos › Vincular el charm.";
  } else {
    c = t; dir = baseAparte;                          // el código solo: la dirección va aparte
    if (normalizarBase(dir).empty()) return "Pegaste el código solo: falta la dirección de la oficina.";
  }
  if (c.size() < 8) return "El código no se entiende: copialo de nuevo.";
  for (char ch : c) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_')) return "El código no se entiende: copialo de nuevo.";
  std::string n = normalizarBase(dir);
  if (n.empty()) return "La dirección de la oficina no es válida.";
  base = n; codigo = c;
  return "";
}

/* El texto del QR para unirse a un wifi abierto (lo entienden las cámaras de iPhone y Android): WIFI:T:nopass;S:<nombre>;; */
inline std::string qrWifi(const std::string& ssid) {
  std::string e;
  for (char ch : ssid) { if (ch == '\\' || ch == ';' || ch == ',' || ch == ':' || ch == '"') e += '\\'; e += ch; }
  return "WIFI:T:nopass;S:" + e + ";;";
}

/* Las redes que encontró el charm, sin repetir (la misma red con varias antenas) ni vacías, de la que mejor se oye a la peor. */
struct Red { std::string ssid; int rssi; };
inline std::vector<Red> redesUnicas(const std::vector<Red>& todas, size_t max = 15) {
  std::vector<Red> o;
  for (const Red& r : todas) {
    if (r.ssid.empty()) continue;
    bool ya = false;
    for (Red& x : o) if (x.ssid == r.ssid) { ya = true; if (r.rssi > x.rssi) x.rssi = r.rssi; }
    if (!ya) o.push_back(r);
  }
  std::sort(o.begin(), o.end(), [](const Red& a, const Red& b) { return a.rssi > b.rssi; });
  if (o.size() > max) o.resize(max);
  return o;
}

/* ---------- el texto en la pantalla: glifos de 5×7 con acentos y páginas ---------- */
inline std::u32string normalizarTexto(const std::u32string& t) {
  std::u32string o;
  for (char32_t c : t) {
    switch (c) {
      case 0x2018: case 0x2019: o += U'\''; break;
      case 0x201C: case 0x201D: case 0xAB: case 0xBB: o += U'"'; break;
      case 0x2013: case 0x2014: case 0x2212: o += U'-'; break;
      case 0x2022: case 0x25CF: case 0xB7: o += U'-'; break;
      case 0x2026: o += U"..."; break;
      case 0xA0: o += U' '; break;
      case '\r': break;
      case '\t': o += U' '; break;
      default: o += c;
    }
  }
  return o;
}

/* Parte `texto` en líneas de `cols` columnas (sin cortar palabras si entran) y las junta en páginas de `filas` líneas. */
inline std::vector<std::vector<std::u32string>> paginar(const std::u32string& texto0, int cols, int filas) {
  std::u32string texto = normalizarTexto(texto0);
  std::vector<std::u32string> lineas;
  std::u32string actual;
  auto cerrar = [&]() { lineas.push_back(actual); actual.clear(); };
  size_t i = 0;
  while (i < texto.size()) {
    if (texto[i] == U'\n') { cerrar(); i++; continue; }
    if (texto[i] == U' ') { if (!actual.empty()) { if ((int)actual.size() + 1 <= cols) actual += U' '; } i++; continue; }
    size_t j = i; while (j < texto.size() && texto[j] != U' ' && texto[j] != U'\n') j++;
    std::u32string pal = texto.substr(i, j - i);
    i = j;
    while ((int)pal.size() > cols) { // palabra más larga que la línea: se corta
      if (!actual.empty()) cerrar();
      lineas.push_back(pal.substr(0, cols)); pal = pal.substr(cols);
    }
    if (!actual.empty() && (int)(actual.size() + pal.size()) > cols) {
      while (!actual.empty() && actual.back() == U' ') actual.pop_back();
      cerrar();
    }
    actual += pal;
  }
  if (!actual.empty()) cerrar();
  while (!lineas.empty() && lineas.back().empty()) lineas.pop_back();
  std::vector<std::vector<std::u32string>> paginas;
  for (size_t k = 0; k < lineas.size(); k += filas) paginas.push_back(std::vector<std::u32string>(lineas.begin() + k, lineas.begin() + std::min(lineas.size(), k + (size_t)filas)));
  if (paginas.empty()) paginas.push_back({});
  return paginas;
}

/* ---------- tiempo y colores ---------- */
/* 7300 ms → «0:07» */
inline std::string minSeg(uint32_t ms) {
  uint32_t s = ms / 1000;
  std::string seg = std::to_string(s % 60);
  return std::to_string(s / 60) + ":" + (seg.size() < 2 ? "0" : "") + seg;
}

/* Un color #rrggbb en el formato de la pantalla (RGB565). */
constexpr uint16_t rgb565(uint8_t r, uint8_t g, uint8_t b) { return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)); }
constexpr uint16_t hex565(uint32_t c) { return rgb565((c >> 16) & 255, (c >> 8) & 255, c & 255); }

/* Mezcla dos colores RGB565: t = 0 da `a`, t = 256 da `b`. */
inline uint16_t mezclar565(uint16_t a, uint16_t b, int t) {
  int ra = a >> 11, ga = (a >> 5) & 63, ba = a & 31, rb = b >> 11, gb = (b >> 5) & 63, bb = b & 31;
  return (uint16_t)(((ra + (rb - ra) * t / 256) << 11) | ((ga + (gb - ga) * t / 256) << 5) | (ba + (bb - ba) * t / 256));
}

/* ---------- el táctil: de los toques a gestos ----------
   Se le pasa, cada pocos milisegundos, si hay un dedo y dónde. Devuelve lo que pasó:
   · TOQUE: tocar y soltar enseguida, casi sin moverse;
   · MANTENER: el dedo quedó quieto MANTENER_MS → empieza a grabar. Al soltar: SOLTAR_MANTENIDO, o MANTENIDO_CANCELADO si antes de
     soltar se deslizó de costado más de DESLIZ_PX (deslizar para cancelar, como en los audios del celular);
   · ARRASTRE: el dedo se mueve más en vertical que de costado (la respuesta se desplaza); `dy` es lo que se movió desde la vez anterior;
   · SOLTAR_ARRASTRE: terminó un arrastre; `vel` es la velocidad del final, en puntos por segundo (para que siga un poco de largo);
   · DESLIZ: se movió de costado más de DESLIZ_PX y soltó (charla nueva). */
enum TipoGesto { G_NADA, G_TOQUE, G_MANTENER, G_SOLTAR_MANTENIDO, G_MANTENIDO_CANCELADO, G_ARRASTRE, G_SOLTAR_ARRASTRE, G_DESLIZ };
struct Gesto { TipoGesto tipo = G_NADA; int x = 0, y = 0, dy = 0; float vel = 0; };

class Tactil {
 public:
  static const int MANTENER_MS = 350, QUIETO_PX = 12, DESLIZ_PX = 60;
  Gesto muestra(bool tocando, int x, int y, uint32_t ms) {
    Gesto g; g.x = x; g.y = y;
    if (tocando && !abajo_) {                                     // apoyó el dedo
      abajo_ = true; modo_ = M_INDECISO; x0_ = px_ = x; y0_ = py_ = y; t0_ = tp_ = ms; vel_ = 0;
      return g;
    }
    if (!tocando && !abajo_) return g;
    if (!tocando) {                                               // soltó: el gesto termina con lo último que se vio
      abajo_ = false;
      g.x = px_; g.y = py_;
      int dx = px_ - x0_, dy = py_ - y0_;
      if (modo_ == M_MANTENIDO) g.tipo = abs_(dx) > DESLIZ_PX ? G_MANTENIDO_CANCELADO : G_SOLTAR_MANTENIDO;
      else if (modo_ == M_ARRASTRE) { g.tipo = G_SOLTAR_ARRASTRE; g.vel = ms - tp_ > 80 ? 0 : vel_; }
      else if (abs_(dx) > DESLIZ_PX && abs_(dx) > abs_(dy)) g.tipo = G_DESLIZ, g.dy = dx;   // en un desliz, dy lleva el sentido (dx)
      else if (modo_ == M_INDECISO) g.tipo = G_TOQUE;
      modo_ = M_NADA;
      return g;
    }
    // sigue apoyado
    int dx = x - x0_, dy = y - y0_;
    if (modo_ == M_INDECISO) {
      if (abs_(dy) > QUIETO_PX && abs_(dy) >= abs_(dx)) { modo_ = M_ARRASTRE; g.tipo = G_ARRASTRE; g.dy = y - py_; }
      else if (abs_(dx) > QUIETO_PX) modo_ = M_COSTADO;
      else if (ms - t0_ >= (uint32_t)MANTENER_MS) { modo_ = M_MANTENIDO; g.tipo = G_MANTENER; }
    } else if (modo_ == M_ARRASTRE) {
      g.tipo = G_ARRASTRE; g.dy = y - py_;
      if (ms > tp_) { float v = (float)(y - py_) * 1000.0f / (float)(ms - tp_); vel_ = vel_ * 0.5f + v * 0.5f; }
    }
    px_ = x; py_ = y; tp_ = ms;
    return g;
  }
  bool abajo() const { return abajo_; }
  bool manteniendo() const { return modo_ == M_MANTENIDO; }
  /* Mientras se mantiene: ¿ya se deslizó lo suficiente para cancelar si suelta ahora? */
  bool cancelariaAlSoltar() const { return modo_ == M_MANTENIDO && abs_(px_ - x0_) > DESLIZ_PX; }
  void olvidar() { abajo_ = false; modo_ = M_NADA; }

 private:
  enum Modo { M_NADA, M_INDECISO, M_MANTENIDO, M_ARRASTRE, M_COSTADO };
  static int abs_(int v) { return v < 0 ? -v : v; }
  bool abajo_ = false; Modo modo_ = M_NADA;
  int x0_ = 0, y0_ = 0, px_ = 0, py_ = 0; uint32_t t0_ = 0, tp_ = 0; float vel_ = 0;
};

/* ---------- desplazar la respuesta ----------
   `y` es cuánto se bajó (0 = arriba de todo), entre 0 y `max` (el alto del texto menos el de la ventana). Al soltar con velocidad sigue
   de largo y frena solo. */
struct Desplazamiento {
  float y = 0, vel = 0; int max = 0;
  void poner(int alto, int ventana) { max = alto > ventana ? alto - ventana : 0; y = 0; vel = 0; }
  void arrastrar(int dy) { vel = 0; y -= dy; acotar(); }                       // el dedo baja → el texto baja (se ve lo de arriba)
  void soltar(float v) { vel = -v; }
  /* Avanza `ms` milisegundos de la inercia. Devuelve true si se movió (hay que redibujar). */
  bool paso(uint32_t ms) {
    if (vel > -20 && vel < 20) { vel = 0; return false; }
    float antes = y;
    y += vel * (float)ms / 1000.0f;
    float f = 1.0f - 0.004f * (float)ms; vel *= f < 0 ? 0 : f;                // frena ~4 % cada 10 ms
    acotar();
    return (int)antes != (int)y;
  }
  void acotar() { if (y < 0) { y = 0; vel = 0; } if (y > max) { y = (float)max; vel = 0; } }
};

/* ---------- la batería ---------- */
/* Del porcentaje a las rayitas del ícono (0 a 4). */
inline int rayasBateria(int pct) { return pct < 0 ? 0 : pct >= 88 ? 4 : pct >= 63 ? 3 : pct >= 38 ? 2 : pct >= 13 ? 1 : 0; }

}  // namespace charm
