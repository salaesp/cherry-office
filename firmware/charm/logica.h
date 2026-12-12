// Lógica del charm que no toca hardware (texto, páginas, JSON mínimo, WAV, UUID, gestos del táctil, desplazamiento). Se prueba en la
// compu: test/logica_test.cpp.
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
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

/* ---------- JSON entero (para las listas de tarjetas): lee cualquier JSON a un árbol chico ---------- */
struct Json {
  enum Tipo { NADA, NULO, BOOL, NUM, TEXTO, LISTA, OBJETO } t = NADA;
  double n = 0; bool b = false; std::string s;
  std::vector<Json> v; std::vector<std::string> k;   // en un objeto, k[i] es la clave de v[i]
  bool hay() const { return t != NADA && t != NULO; }
  size_t size() const { return v.size(); }
  const Json& operator[](size_t i) const { static const Json nada; return i < v.size() ? v[i] : nada; }
  const Json& operator[](int i) const { return (*this)[(size_t)(i < 0 ? v.size() : (size_t)i)]; }
  const Json& operator[](const char* clave) const {
    static const Json nada;
    if (t != OBJETO) return nada;
    for (size_t i = 0; i < k.size(); i++) if (k[i] == clave) return v[i];
    return nada;
  }
  std::string texto(const std::string& si_no = "") const { return t == TEXTO ? s : si_no; }
  long long entero(long long si_no = 0) const { return t == NUM ? (long long)n : si_no; }
  bool verdad() const { return (t == BOOL && b) || (t == NUM && n != 0); }
};

namespace detalle {
struct LectorJson {
  const std::string& j; size_t p = 0; int hondo = 0;
  explicit LectorJson(const std::string& s) : j(s) {}
  void blancos() { while (p < j.size() && (j[p] == ' ' || j[p] == '\n' || j[p] == '\t' || j[p] == '\r')) p++; }
  bool hex4(uint32_t& v) {
    if (p + 4 > j.size()) return false;
    v = 0;
    for (int i = 0; i < 4; i++) {
      char c = j[p + i]; v <<= 4;
      if (c >= '0' && c <= '9') v |= c - '0'; else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10; else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10; else return false;
    }
    p += 4;
    return true;
  }
  bool texto(std::string& o) {
    if (p >= j.size() || j[p] != '"') return false;
    p++;
    while (p < j.size()) {
      char c = j[p++];
      if (c == '"') return true;
      if (c != '\\') { o += c; continue; }
      if (p >= j.size()) return false;
      char e = j[p++];
      switch (e) {
        case 'n': o += '\n'; break; case 't': o += '\t'; break; case 'r': case 'b': case 'f': break;
        case 'u': {
          uint32_t v; if (!hex4(v)) return false;
          if (v >= 0xD800 && v < 0xDC00 && p + 1 < j.size() && j[p] == '\\' && j[p + 1] == 'u') {
            size_t antes = p; p += 2; uint32_t lo;
            if (hex4(lo) && lo >= 0xDC00 && lo < 0xE000) v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00); else p = antes;
          }
          o += aUtf8(v);
          break;
        }
        default: o += e;
      }
    }
    return false;
  }
  bool valor(Json& o) {
    if (++hondo > 24) return false;
    blancos();
    if (p >= j.size()) return false;
    char c = j[p];
    bool ok = true;
    if (c == '"') { o.t = Json::TEXTO; ok = texto(o.s); }
    else if (c == '{') {
      o.t = Json::OBJETO; p++; blancos();
      if (p < j.size() && j[p] == '}') p++;
      else for (;;) {
        blancos(); std::string clave;
        if (!texto(clave)) { ok = false; break; }
        blancos(); if (p >= j.size() || j[p] != ':') { ok = false; break; } p++;
        Json h; if (!valor(h)) { ok = false; break; }
        o.k.push_back(clave); o.v.push_back(std::move(h));
        blancos(); if (p < j.size() && j[p] == ',') { p++; continue; }
        if (p < j.size() && j[p] == '}') { p++; break; }
        ok = false; break;
      }
    } else if (c == '[') {
      o.t = Json::LISTA; p++; blancos();
      if (p < j.size() && j[p] == ']') p++;
      else for (;;) {
        Json h; if (!valor(h)) { ok = false; break; }
        o.v.push_back(std::move(h));
        blancos(); if (p < j.size() && j[p] == ',') { p++; continue; }
        if (p < j.size() && j[p] == ']') { p++; break; }
        ok = false; break;
      }
    } else if (j.compare(p, 4, "true") == 0) { o.t = Json::BOOL; o.b = true; p += 4; }
    else if (j.compare(p, 5, "false") == 0) { o.t = Json::BOOL; p += 5; }
    else if (j.compare(p, 4, "null") == 0) { o.t = Json::NULO; p += 4; }
    else if (c == '-' || (c >= '0' && c <= '9')) {
      size_t q = p; if (j[q] == '-') q++;
      while (q < j.size() && ((j[q] >= '0' && j[q] <= '9') || j[q] == '.' || j[q] == 'e' || j[q] == 'E' || j[q] == '+' || j[q] == '-')) q++;
      o.t = Json::NUM; o.n = strtod(j.substr(p, q - p).c_str(), nullptr); p = q;
    } else ok = false;
    hondo--;
    return ok;
  }
};
}  // namespace detalle

/* Lee `j` entero; false si no es JSON (y `o` queda vacío). */
inline bool leerJson(const std::string& j, Json& o) {
  detalle::LectorJson l(j);
  Json r;
  if (!l.valor(r)) { o = Json(); return false; }
  l.blancos();
  if (l.p != j.size()) { o = Json(); return false; }
  o = std::move(r);
  return true;
}

/* Un texto listo para ir entre comillas en un JSON. */
inline std::string escaparJson(const std::string& s) {
  std::string o;
  for (unsigned char c : s) {
    if (c == '"') o += "\\\""; else if (c == '\\') o += "\\\\"; else if (c == '\n') o += "\\n"; else if (c == '\r') o += "\\r"; else if (c == '\t') o += "\\t";
    else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += (char)c;
  }
  return o;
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

/* Lee la cabecera de un WAV PCM de 16 bits (la voz de la secretaría que manda la oficina). Deja dónde empieza el audio y cuántos
   bytes tiene; false si no es un WAV que se pueda tocar. */
inline bool leerWav(const uint8_t* w, size_t n, uint32_t& frecuencia, uint16_t& canales, size_t& inicio, size_t& bytes) {
  if (n < 12 || w[0] != 'R' || w[1] != 'I' || w[2] != 'F' || w[3] != 'F' || w[8] != 'W' || w[9] != 'A' || w[10] != 'V' || w[11] != 'E') return false;
  auto u32 = [&](size_t i) { return (uint32_t)w[i] | ((uint32_t)w[i + 1] << 8) | ((uint32_t)w[i + 2] << 16) | ((uint32_t)w[i + 3] << 24); };
  auto u16 = [&](size_t i) { return (uint16_t)(w[i] | (w[i + 1] << 8)); };
  bool fmt = false; size_t p = 12;
  while (p + 8 <= n) {
    uint32_t largo = u32(p + 4);
    if (w[p] == 'f' && w[p + 1] == 'm' && w[p + 2] == 't' && w[p + 3] == ' ' && p + 24 <= n) {
      if (u16(p + 8) != 1 || u16(p + 22) != 16) return false;      // solo PCM de 16 bits
      canales = u16(p + 10); frecuencia = u32(p + 12); fmt = true;
    } else if (w[p] == 'd' && w[p + 1] == 'a' && w[p + 2] == 't' && w[p + 3] == 'a') {
      if (!fmt || !canales) return false;
      inicio = p + 8;
      bytes = std::min((size_t)largo, n - inicio);                  // 0xFFFFFFFF: «hasta el final» (audio que se va generando)
      bytes -= bytes % (2 * canales);
      return true;
    }
    p += 8 + largo + (largo & 1);
  }
  return false;
}

/* ---------- IMA ADPCM: el audio en 4 bits por muestra, para que la voz entre por Bluetooth (4 veces menos) ----------
   La oficina lo vuelve a PCM (charm.ts). Empieza en 0 y sigue de corrido: el que lee arranca igual. */
class Adpcm {
 public:
  /* Codifica `n` muestras (n par) en n/2 bytes: la primera muestra en los 4 bits de abajo. */
  void codificar(const int16_t* in, size_t n, uint8_t* out) {
    for (size_t i = 0; i + 1 < n; i += 2) {
      uint8_t a = una(in[i]), b = una(in[i + 1]);   // en dos pasos: el orden importa (cada una cambia el estado)
      out[i / 2] = (uint8_t)(a | (b << 4));
    }
  }
  int pred = 0, idx = 0;
  static int paso(int i) {
    static const int16_t T[89] = {7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,
      279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,
      5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767};
    return T[i];
  }
  static int ajuste(int nib) { static const int8_t A[8] = {-1, -1, -1, -1, 2, 4, 6, 8}; return A[nib & 7]; }
 private:
  uint8_t una(int16_t m) {
    int p = paso(idx), d = m - pred, nib = 0;
    if (d < 0) { nib = 8; d = -d; }
    int dif = p >> 3;
    if (d >= p) { nib |= 4; d -= p; dif += p; }
    if (d >= p >> 1) { nib |= 2; d -= p >> 1; dif += p >> 1; }
    if (d >= p >> 2) { nib |= 1; dif += p >> 2; }
    pred += (nib & 8) ? -dif : dif;
    pred = pred > 32767 ? 32767 : pred < -32768 ? -32768 : pred;
    idx += ajuste(nib); idx = idx < 0 ? 0 : idx > 88 ? 88 : idx;
    return (uint8_t)nib;
  }
};
/* Lo inverso: el ADPCM de corrido → muestras (`bytes * 2`). */
inline void decodificarAdpcm(const uint8_t* in, size_t bytes, int16_t* out) {
  int pred = 0, idx = 0;
  for (size_t i = 0; i < bytes * 2; i++) {
    int nib = (in[i / 2] >> ((i & 1) * 4)) & 15, p = Adpcm::paso(idx), dif = p >> 3;
    if (nib & 4) dif += p;
    if (nib & 2) dif += p >> 1;
    if (nib & 1) dif += p >> 2;
    pred += (nib & 8) ? -dif : dif;
    pred = pred > 32767 ? 32767 : pred < -32768 ? -32768 : pred;
    idx += Adpcm::ajuste(nib); idx = idx < 0 ? 0 : idx > 88 ? 88 : idx;
    out[i] = (int16_t)pred;
  }
}

/* IMA ADPCM de corrido, por pedazos: guarda el estado entre uno y otro (la voz de la llamada en vivo, que llega de a poco).
   `bytes` bytes → `bytes * 2` muestras en `out`. */
class AdpcmDec {
 public:
  void decodificar(const uint8_t* in, size_t bytes, int16_t* out) {
    for (size_t i = 0; i < bytes * 2; i++) {
      int nib = (in[i / 2] >> ((i & 1) * 4)) & 15, p = Adpcm::paso(idx), dif = p >> 3;
      if (nib & 4) dif += p;
      if (nib & 2) dif += p >> 1;
      if (nib & 1) dif += p >> 2;
      pred += (nib & 8) ? -dif : dif;
      pred = pred > 32767 ? 32767 : pred < -32768 ? -32768 : pred;
      idx += Adpcm::ajuste(nib); idx = idx < 0 ? 0 : idx > 88 ? 88 : idx;
      out[i] = (int16_t)pred;
    }
  }
  void reiniciar() { pred = 0; idx = 0; }
 private:
  int pred = 0, idx = 0;
};

/* La voz que llega por el celu: ADPCM de 8 kHz → 16 kHz (`bytes * 4` muestras en `out`), intercalando el promedio entre dos. */
inline void adpcm8A16k(const uint8_t* in, size_t bytes, int16_t* out) {
  const size_t n = bytes * 2;
  int16_t* medio = out + n * 2 - n;                     // decodifica en la mitad de arriba y abre hacia abajo (sin otro buffer)
  decodificarAdpcm(in, bytes, medio);
  for (size_t i = 0; i < n; i++) {
    int16_t a = medio[i], b = i + 1 < n ? medio[i + 1] : a;
    out[2 * i] = a; out[2 * i + 1] = (int16_t)(((int)a + b) / 2);
  }
}

/* ---------- ¿terminó de hablar? (la llamada: no hay que mantener nada apretado) ----------
   Se le pasa el nivel de cada pedacito de audio (nivelVoz, 0 a 100) y cuánto dura. Aprende el ruido del lugar, espera a que
   haya voz un rato (HABLA_MS) y dice que terminó cuando sigue SILENCIO_MS en silencio. Si nunca empieza a hablar, a los
   ESPERA_MS se da por vencido (vencio()). */
class FinDeHabla {
 public:
  static const uint32_t HABLA_MS = 250, SILENCIO_MS = 1100, ESPERA_MS = 8000;
  void empezar() { ruido_ = 30; voz_ = 0; silencio_ = 0; total_ = 0; hablo_ = false; }
  /* true cuando terminó de hablar. */
  bool muestra(int nivel, uint32_t ms) {
    total_ += ms;
    const int umbral = ruido_ + 12;
    if (nivel > umbral) { voz_ += ms; silencio_ = 0; if (voz_ >= HABLA_MS) hablo_ = true; }
    else {
      silencio_ += ms; if (!hablo_) voz_ = 0;
      ruido_ += (nivel - ruido_) / 8;                               // el ruido se aprende en los silencios
    }
    return hablo_ && silencio_ >= SILENCIO_MS;
  }
  bool hablo() const { return hablo_; }
  bool vencio() const { return !hablo_ && total_ >= ESPERA_MS; }
 private:
  int ruido_ = 30; uint32_t voz_ = 0, silencio_ = 0, total_ = 0; bool hablo_ = false;
};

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

/* ---------- el texto: lo que la letra no tiene ---------- */
inline std::u32string normalizarTexto(const std::u32string& t) {
  std::u32string o;
  for (char32_t c : t) {
    switch (c) {
      case 0x2022: case 0x25CF: o += U'·'; break;
      case 0x2212: o += U'-'; break;
      case 0xA0: case 0x202F: case '\t': o += U' '; break;
      case '\r': break;
      default: o += c;
    }
  }
  return o;
}

/* ---------- tiempo y colores ---------- */
/* 7300 ms → «0:07» */
inline std::string minSeg(uint32_t ms) {
  uint32_t s = ms / 1000;
  std::string seg = std::to_string(s % 60);
  return std::to_string(s / 60) + ":" + (seg.size() < 2 ? "0" : "") + seg;
}

/* La hora del lugar («10:42»), a partir de los segundos desde 1970 y la diferencia con UTC en minutos (la que manda la oficina). */
inline std::string horaTexto(long long epoch, int zonaMin) {
  long long t = epoch + (long long)zonaMin * 60;
  long long d = ((t % 86400) + 86400) % 86400;
  char b[8]; snprintf(b, sizeof b, "%d:%02d", (int)(d / 3600), (int)(d / 60 % 60));
  return b;
}
/* «miércoles 9» */
inline std::string fechaTexto(long long epoch, int zonaMin) {
  static const char* D[7] = {"jueves", "viernes", "sábado", "domingo", "lunes", "martes", "miércoles"};   // el 1/1/1970 fue jueves
  long long t = epoch + (long long)zonaMin * 60;
  long long dias = t >= 0 ? t / 86400 : (t - 86399) / 86400;
  // de días a fecha (Howard Hinnant, días desde 1970)
  long long z = dias + 719468, era = (z >= 0 ? z : z - 146096) / 146097;
  unsigned doe = (unsigned)(z - era * 146097), yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153, dia = doy - (153 * mp + 2) / 5 + 1;
  return std::string(D[((dias % 7) + 7) % 7]) + " " + std::to_string(dia);
}

/* Cuándo fue algo, corto: «10:42» si fue hoy, «ayer 10:42», «lunes» en la última semana y si no «9/12». */
inline std::string cuandoTexto(long long epoch, long long ahora, int zonaMin) {
  auto dia = [&](long long t) { t += (long long)zonaMin * 60; return t >= 0 ? t / 86400 : (t - 86399) / 86400; };
  const long long d = dia(ahora) - dia(epoch);
  if (d <= 0) return horaTexto(epoch, zonaMin);
  if (d == 1) return "ayer " + horaTexto(epoch, zonaMin);
  std::string f = fechaTexto(epoch, zonaMin);             // «miércoles 9»
  if (d < 7) return f.substr(0, f.find(' '));
  long long t = epoch + (long long)zonaMin * 60, dias = t >= 0 ? t / 86400 : (t - 86399) / 86400;
  long long z = dias + 719468, era = (z >= 0 ? z : z - 146096) / 146097;
  unsigned doe = (unsigned)(z - era * 146097), yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153, di = doy - (153 * mp + 2) / 5 + 1;
  unsigned mes = mp < 10 ? mp + 3 : mp - 9;
  return std::to_string(di) + "/" + std::to_string(mes);
}

/* Cuánto hace, corto: «recién», «hace 40 s», «hace 3 min», «hace 2 h», «hace 3 días». */
inline std::string haceTexto(uint32_t segundos) {
  if (segundos < 10) return "recién";
  if (segundos < 60) return "hace " + std::to_string(segundos) + " s";
  if (segundos < 3600) return "hace " + std::to_string(segundos / 60) + " min";
  if (segundos < 86400) return "hace " + std::to_string(segundos / 3600) + " h";
  const uint32_t d = segundos / 86400;
  return d == 1 ? std::string("hace 1 día") : "hace " + std::to_string(d) + " días";
}

/* ---------- por qué no se llega a la oficina ---------- */
/* Lo que salió mal antes de que la oficina contestara (lo que no es un código HTTP). */
enum CausaFalla { CF_NADA, CF_SIN_WIFI, CF_SIN_CAMINO, CF_DNS, CF_RECHAZADA, CF_TIEMPO, CF_TLS, CF_CORTADA, CF_CELU_CORTADO, CF_CELU_NO_LLEGA, CF_OTRA,
                  CF_SOLO_TAILSCALE,   // el nombre da una IP de Tailscale (100.64.0.0/10): desde el wifi no se llega
                  CF_TLS_FIRMA,        // el certificado lo firmó alguien que el charm no conoce
                  CF_TLS_NOMBRE,       // el certificado es de otro nombre
                  CF_TLS_CORTADA,      // la conexión segura no se pudo armar (la otra punta la cortó o no se entendieron)
                  CF_MEMORIA };        // no alcanzó la memoria para la conexión segura

/* «https://ana.tail1234.ts.net:8443/x» → «ana.tail1234.ts.net» */
inline std::string hostDe(const std::string& base) {
  size_t i = base.find("://"); i = i == std::string::npos ? 0 : i + 3;
  size_t f = base.find_first_of(":/", i);
  return base.substr(i, f == std::string::npos ? std::string::npos : f - i);
}
/* ¿Es una dirección de Tailscale? (el charm no está en Tailscale: solo llega si la oficina está publicada con Funnel) */
inline bool esDeTailscale(const std::string& base) {
  std::string h = hostDe(base);
  for (auto& c : h) c = (char)tolower((unsigned char)c);
  return (h.size() > 7 && h.compare(h.size() - 7, 7, ".ts.net") == 0) || h.rfind("100.", 0) == 0;
}

/* Lo que salió mal, en una frase corta para la pantalla. `status`: el de la oficina (o < 1 si no contestó); `ssid`: el wifi
   configurado; `base`: a dónde se quiso llegar. */
/* ¿La IP (a.b.c.d) es de Tailscale (100.64.0.0/10)? */
inline bool esIpDeTailscale(uint32_t a, uint32_t b) { return a == 100 && b >= 64 && b <= 127; }

inline std::string explicarFalla(CausaFalla causa, int status, const std::string& base, const std::string& ssid) {
  const std::string host = hostDe(base);
  if (status == 401) return "La oficina no reconoce este charm: sumalo de nuevo desde el celu.";
  if (status == 403) return "La oficina rechazó el pedido: no acepta la dirección «" + host + "».";
  if (status == 404) return "La oficina no tiene el charm: puede que esté sin actualizar.";
  if (status == 502 || status == 503 || status == 504) return "Hay algo en el medio que no llega a la oficina: fijate que esté abierta.";
  if (status >= 500) return "La oficina tuvo un problema (" + std::to_string(status) + ").";
  if (status > 0) return "La oficina respondió " + std::to_string(status) + ".";
  switch (causa) {
    case CF_SIN_WIFI: return ssid.empty() ? "No hay wifi configurado." : "No me puedo conectar al wifi «" + ssid + "».";
    case CF_SIN_CAMINO: return ssid.empty() ? "No hay wifi configurado y el puente del celu está cerrado." : "No hay wifi y el puente del celu está cerrado.";
    case CF_DNS: return esDeTailscale(base) ? "La dirección es de Tailscale: desde este wifi solo se llega si la oficina está publicada (Funnel)."
                                            : "No encuentro la dirección «" + host + "».";
    case CF_RECHAZADA: return "La compu de la oficina no acepta la conexión: fijate que la oficina esté abierta.";
    case CF_TIEMPO: return esDeTailscale(base) ? "La dirección es de Tailscale: desde este wifi solo se llega si la oficina está publicada (Funnel)."
                                               : "La oficina no contestó a tiempo.";
    case CF_SOLO_TAILSCALE: return "La dirección es de Tailscale: desde este wifi solo se llega si la oficina está publicada (Funnel).";
    case CF_TLS: return "El certificado de la oficina no es válido.";
    case CF_TLS_FIRMA: return "No reconozco quién firmó el certificado de la oficina.";
    case CF_TLS_NOMBRE: return "El certificado es de otra dirección.";
    case CF_TLS_CORTADA: return "No se pudo armar la conexión segura con la oficina.";
    case CF_MEMORIA: return "Me faltó memoria para la conexión segura.";
    case CF_CORTADA: return "Se cortó la conexión con la oficina.";
    case CF_CELU_CORTADO: return "Se cortó el Bluetooth con el celu.";
    case CF_CELU_NO_LLEGA: return "El celu no llega a la oficina.";
    default: return "No llegué a la oficina.";
  }
}

/* ¿La versión `a` («1.4.2») es más nueva que `b`? */
inline bool versionMayor(const std::string& a, const std::string& b) {
  size_t i = 0, j = 0;
  for (int k = 0; k < 4; k++) {
    long x = 0, y = 0;
    while (i < a.size() && a[i] >= '0' && a[i] <= '9') x = x * 10 + (a[i++] - '0');
    while (j < b.size() && b[j] >= '0' && b[j] <= '9') y = y * 10 + (b[j++] - '0');
    if (x != y) return x > y;
    if (i < a.size()) i++;
    if (j < b.size()) j++;
  }
  return false;
}

/* El número de seis cifras de la vinculación, en dos grupos: 48219 → «048 219». */
inline std::string seisCifras(uint32_t n) { char b[12]; snprintf(b, sizeof b, "%03u %03u", (unsigned)(n / 1000 % 1000), (unsigned)(n % 1000)); return b; }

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
   · SOLTAR_ARRASTRE: terminó un arrastre; `vel` es la velocidad del final, en puntos por segundo (para que siga un poco de largo), y
     `dy` lo que se movió en total;
   · DESLIZ: se movió de costado más de DESLIZ_PX y soltó (cambia de pantalla); `dx` dice para qué lado (negativo: a la izquierda).
   Mientras el dedo se mueve de costado, desliz() dice cuánto (para que la pantalla lo siga). */
enum TipoGesto { G_NADA, G_TOQUE, G_MANTENER, G_SOLTAR_MANTENIDO, G_MANTENIDO_CANCELADO, G_ARRASTRE, G_SOLTAR_ARRASTRE, G_DESLIZ };
struct Gesto { TipoGesto tipo = G_NADA; int x = 0, y = 0, dx = 0, dy = 0; float vel = 0; int x0 = 0, y0 = 0; };   // x0, y0: dónde se apoyó (al soltar)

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
      g.x = px_; g.y = py_; g.x0 = x0_; g.y0 = y0_;
      int dx = px_ - x0_, dy = py_ - y0_;
      if (modo_ == M_MANTENIDO) g.tipo = abs_(dx) > DESLIZ_PX ? G_MANTENIDO_CANCELADO : G_SOLTAR_MANTENIDO;
      else if (modo_ == M_ARRASTRE) { g.tipo = G_SOLTAR_ARRASTRE; g.vel = ms - tp_ > 80 ? 0 : vel_; g.dy = dy; }   // dy: todo el recorrido
      else if (abs_(dx) > DESLIZ_PX && abs_(dx) > abs_(dy)) { g.tipo = G_DESLIZ; g.dx = dx; }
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
  int desliz() const { return modo_ == M_COSTADO ? px_ - x0_ : 0; }
  /* Dónde se apoyó el dedo (para saber si empezó sobre un botón). */
  int x0() const { return x0_; }
  int y0() const { return y0_; }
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

/* ---------- desplazar la charla ----------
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

/* ---------- dormir ---------- */
/* Lo que no lo deja dormir del todo con la pantalla apagada (FRENO_NADA: puede dormirse). El celu de puente NO lo frena (al despertar
   cada 15 minutos lo vuelve a buscar); un celu conectado que no es el puente lo está sumando o configurando, y eso lo frena un rato. */
enum Freno { FRENO_NADA, FRENO_SIN_BATERIA, FRENO_ENCHUFADO, FRENO_SIN_VINCULAR, FRENO_PREGUNTA, FRENO_DESHACER, FRENO_CONFIGURANDO };
struct EstadoDormir {
  bool bateria = true, enchufado = false, configurado = true;
  bool pregunta = false;             // una pregunta en camino (espera la respuesta: como mucho ~3 minutos)
  bool pendiente = false;            // un botón de una tarjeta con los 4 segundos para deshacer
  bool celuConectado = false, celuPuente = false; uint32_t celuConectadoMs = 0;   // hace cuánto está conectado
};
static const uint32_t CONFIGURANDO_MAX_MS = 5UL * 60 * 1000;   // un celu conectado sin ser el puente frena el dormir como mucho esto
inline Freno frenoDormir(const EstadoDormir& e) {
  if (!e.bateria) return FRENO_SIN_BATERIA;
  if (e.enchufado) return FRENO_ENCHUFADO;
  if (!e.configurado) return FRENO_SIN_VINCULAR;
  if (e.pregunta) return FRENO_PREGUNTA;
  if (e.pendiente) return FRENO_DESHACER;
  if (e.celuConectado && !e.celuPuente && e.celuConectadoMs < CONFIGURANDO_MAX_MS) return FRENO_CONFIGURANDO;
  return FRENO_NADA;
}
inline const char* textoFreno(Freno f) {
  switch (f) {
    case FRENO_SIN_BATERIA: return "no veo la batería";
    case FRENO_ENCHUFADO: return "está enchufado";
    case FRENO_SIN_VINCULAR: return "no está sumado";
    case FRENO_PREGUNTA: return "espera una respuesta";
    case FRENO_DESHACER: return "hay algo por mandar";
    case FRENO_CONFIGURANDO: return "un celu lo configura";
    default: return "";
  }
}

/* Cuánto tiempo, corto: «40 min», «6 h 20 min», «2 días 3 h». */
inline std::string duracionTexto(uint32_t segundos) {
  const uint32_t min = segundos / 60, h = min / 60, d = h / 24;
  if (h == 0) return std::to_string(min) + " min";
  if (d == 0) return std::to_string(h) + " h" + (min % 60 ? " " + std::to_string(min % 60) + " min" : std::string());
  return std::to_string(d) + (d == 1 ? " día" : " días") + (h % 24 ? " " + std::to_string(h % 24) + " h" : std::string());
}

/* ---------- el registro de llamadas ----------
   Las últimas llamadas, para ver en Ajustes › Más ajustes › Estado › Llamadas si conectan en vivo, cuánto tardan y, si no, por qué.
   Va en la memoria que sobrevive al sueño (sin constructores, como el de batería). */
enum ResultadoLlamada : uint8_t { RL_VIVO = 1, RL_VIVO_CORTADA, RL_TURNOS, RL_SIN_CONEXION, RL_COLGASTE };
struct RegLlamada {
  uint32_t t;                 // cuándo (segundos desde 1970; 0: no se sabía la hora)
  uint16_t msOficina;         // cuánto tardó la oficina en atender (0: no atendió)
  uint16_t msGemini;          // cuánto tardó Gemini, desde que se tocó llamar (0: no atendió)
  uint16_t msLlamando;        // cuánto estuvo llamando antes de que se terminara (para «colgaste»)
  uint8_t resultado, intentos;
  char motivo[72];            // por qué no fue en vivo, o por qué se cortó
};
static const uint32_t LLAMADAS_MARCA = 0x4C4C3031;
struct RegistroLlamadas {
  static const int N = 6;
  uint32_t marca, total;
  RegLlamada r[N];
  bool valido() const { return marca == LLAMADAS_MARCA; }
  void anotar(uint32_t t, uint8_t resultado, const std::string& motivo, uint32_t msOficina = 0, uint32_t msGemini = 0, uint8_t intentos = 0, uint32_t msLlamando = 0) {
    if (!valido()) { marca = LLAMADAS_MARCA; total = 0; }
    RegLlamada& x = r[total % N];
    x.t = t; x.resultado = resultado; x.intentos = intentos;
    x.msOficina = (uint16_t)std::min<uint32_t>(msOficina, 65535); x.msGemini = (uint16_t)std::min<uint32_t>(msGemini, 65535);
    x.msLlamando = (uint16_t)std::min<uint32_t>(msLlamando, 65535);
    size_t n = std::min(motivo.size(), sizeof x.motivo - 1);
    while (n > 0 && n < motivo.size() && (motivo[n] & 0xC0) == 0x80) n--;   // no partir una letra con tilde
    memcpy(x.motivo, motivo.data(), n); x.motivo[n] = 0;
    total++;
  }
  int cuantas() const { return valido() ? (int)std::min<uint32_t>(total, N) : 0; }
  /* La i-ésima empezando por la última (i = 0). */
  const RegLlamada& de(int i) const { return r[(total - 1 - i) % N]; }
};
/* «1,8 s» */
inline std::string segundosComa(uint32_t ms) {
  const uint32_t d = (ms + 50) / 100;
  return std::to_string(d / 10) + "," + std::to_string(d % 10) + " s";
}
inline std::string tituloLlamada(const RegLlamada& x) {
  switch (x.resultado) {
    case RL_VIVO: return "En vivo";
    case RL_VIVO_CORTADA: return "En vivo, se cortó";
    case RL_TURNOS: return "Por turnos";
    case RL_SIN_CONEXION: return "Sin conexión";
    case RL_COLGASTE: return "Colgaste";
    default: return "Llamada";
  }
}
/* El renglón de abajo: cuánto tardó (en vivo) o por qué no. */
inline std::string detalleLlamada(const RegLlamada& x) {
  if (x.resultado == RL_VIVO || (x.resultado == RL_VIVO_CORTADA && !x.motivo[0])) {
    std::string d = "Oficina " + segundosComa(x.msOficina) + " · Gemini " + segundosComa(x.msGemini);
    if (x.intentos > 1) d += " · 2 intentos";
    return d;
  }
  if (x.resultado == RL_COLGASTE) return "Llamaba hacía " + segundosComa(x.msLlamando) + (x.msOficina ? " (la oficina atendió en " + segundosComa(x.msOficina) + ")" : std::string(" (la oficina no había atendido)"));
  return x.motivo;
}

/* ---------- el registro de batería ----------
   Cada tanto (cada 5 minutos despierto, al dormirse y al despertar solo) anota el porcentaje y qué hizo desde la muestra anterior:
   cuánto tuvo la pantalla prendida, cuánto escuchó o habló y cuánto durmió del todo. Va en la memoria que sobrevive al sueño (por
   eso es una estructura sin constructores: RTC_DATA_ATTR no la vuelve a armar al despertar) y se manda a la oficina de a tandas
   (POST /api/charm/bateria), que arma el gráfico y calcula cuánto dura guardado y usándolo. */
enum { BAT_CARGANDO = 1, BAT_ENCHUFADO = 2, BAT_WIFI = 4, BAT_CELU = 8 };
struct MuestraBat {
  uint32_t t;                        // segundos desde 1970
  uint8_t pct, marcas, brillo, _;    // marcas: BAT_*; brillo: el de Ajustes, en %
  uint16_t prendidaS, hablandoS, dormidoS;   // desde la muestra anterior
};
static const uint32_t REGISTRO_MARCA = 0xBA7E0001;
struct RegistroBat {
  static const int N = 64;
  uint32_t marca, total, enviado;    // total: cuántas se anotaron; enviado: hasta cuál llegó a la oficina
  MuestraBat m[N];
  bool valido() const { return marca == REGISTRO_MARCA && enviado <= total; }
  void limpiar() { marca = REGISTRO_MARCA; total = enviado = 0; }
  void anotar(const MuestraBat& x) { if (!valido()) limpiar(); m[total % N] = x; total++; }
  /* Las que faltan mandar (las más viejas que no entran ya se perdieron). */
  uint32_t desde() const { return std::max(enviado, total > (uint32_t)N ? total - N : 0u); }
  int pendientes() const { return valido() ? (int)(total - desde()) : 0; }
  /* Lo que se manda: {"charm":…, "version":…, "muestras":[[t,pct,marcas,brillo,prendida,hablando,dormido],…]}; `hasta` es lo
     que hay que pasarle a enviadoHasta si la oficina lo recibió. */
  std::string json(const std::string& charm, const std::string& version, uint32_t& hasta) const {
    hasta = valido() ? total : 0;
    std::string s = "{\"charm\":\"" + escaparJson(charm) + "\",\"version\":\"" + escaparJson(version) + "\",\"muestras\":[";
    if (valido()) for (uint32_t k = desde(); k < total; k++) {
      const MuestraBat& x = m[k % N];
      char b[96];
      snprintf(b, sizeof b, "%s[%lu,%u,%u,%u,%u,%u,%u]", k == desde() ? "" : ",", (unsigned long)x.t, x.pct, x.marcas, x.brillo,
               x.prendidaS, x.hablandoS, x.dormidoS);
      s += b;
    }
    return s + "]}";
  }
  void enviadoHasta(uint32_t h) { if (valido() && h <= total && h > enviado) enviado = h; }
};

/* ---------- los eventos de la batería ----------
   Lo que pasó y no se ve en las muestras: qué lo despertó, cuándo se durmió, qué no lo dejó dormir, cuándo se cayó o volvió el
   wifi, cuándo lo enchufaron, cuánto duró cada charla. Como el registro de batería: en la memoria que sobrevive al sueño, sin
   constructores, y se manda en el mismo POST /api/charm/bateria («eventos»). Sin la hora no se anota. */
enum TipoEvento : uint8_t {
  EV_DESPERTO = 1,     // dato: PLACA_DESPERTO_* (0 al prenderlo, 1 la pantalla, 2 el reloj, 3 BOOT)
  EV_DURMIO = 2,       // dato: 0 después de 10 min sin usarlo, 1 después de fijarse solo si había avisos; n: segundos despierto
  EV_NO_DUERME = 3,    // dato: el Freno (FRENO_*) que no lo deja dormir
  EV_WIFI = 4,         // dato: 1 se conectó, 0 se cayó
  EV_ENCHUFE = 5,      // dato: 1 lo enchufaron, 0 lo desenchufaron
  EV_CHARLA = 6,       // n: segundos escuchando, hablando o en la llamada
  EV_REINICIO = 7,     // dato: 1 se colgó, 2 se trabó, 3 le faltó batería
};
struct EventoBat {
  uint32_t t;          // segundos desde 1970
  uint8_t tipo, dato;
  uint16_t n;
};
static const uint32_t EVENTOS_MARCA = 0xE7E70001;
struct RegistroEv {
  static const int N = 64;
  uint32_t marca, total, enviado;
  EventoBat e[N];
  bool valido() const { return marca == EVENTOS_MARCA && enviado <= total; }
  void limpiar() { marca = EVENTOS_MARCA; total = enviado = 0; }
  void anotar(uint32_t t, uint8_t tipo, uint8_t dato = 0, uint32_t n = 0) {
    if (t < 1600000000) return;
    if (!valido()) limpiar();
    e[total % N] = EventoBat{t, tipo, dato, (uint16_t)std::min<uint32_t>(n, 65535)};
    total++;
  }
  uint32_t desde() const { return std::max(enviado, total > (uint32_t)N ? total - N : 0u); }
  int pendientes() const { return valido() ? (int)(total - desde()) : 0; }
  /* Lo que va en el POST, después de las muestras: ,"eventos":[[t,tipo,dato,n],…] (vacío si no hay). */
  std::string json(uint32_t& hasta) const {
    hasta = valido() ? total : 0;
    if (pendientes() <= 0) return "";
    std::string s = ",\"eventos\":[";
    for (uint32_t k = desde(); k < total; k++) {
      const EventoBat& x = e[k % N];
      char b[64];
      snprintf(b, sizeof b, "%s[%lu,%u,%u,%u]", k == desde() ? "" : ",", (unsigned long)x.t, x.tipo, x.dato, x.n);
      s += b;
    }
    return s + "]";
  }
  void enviadoHasta(uint32_t h) { if (valido() && h <= total && h > enviado) enviado = h; }
};

/* Levantarlo prende la pantalla; un golpe suelto (apoyarlo, un sacudón en la mochila) no. Se le pasa cada lectura del acelerómetro
   (si se movió más de ~0,3 g desde la anterior) y dice que sí cuando hubo dos movimientos separados, entre 250 ms y 1,2 s uno del
   otro: el arranque y la frenada de levantarlo. Las dos lecturas pegadas de un golpe solo cuentan como uno. */
struct Levantar {
  bool hay = false; uint32_t primero = 0, ultimo = 0;
  bool muestra(bool movio, uint32_t ms) {
    if (hay && ms - primero > 1200) hay = false;
    if (!movio) return false;
    if (!hay) { hay = true; primero = ultimo = ms; return false; }
    if (ms - ultimo < 250) { ultimo = ms; return false; }         // el mismo golpe
    hay = false; return true;
  }
};

/* ---------- el temporizador ---------- */
/* Lo que le falta, corto para la fila de Inicio: «7:42» (minutos y segundos) o, de una hora para arriba, «1h05». */
inline std::string cuentaAtras(uint32_t s) {
  char b[16];
  if (s >= 3600) snprintf(b, sizeof b, "%uh%02u", (unsigned)(s / 3600), (unsigned)(s % 3600 / 60));
  else snprintf(b, sizeof b, "%u:%02u", (unsigned)(s / 60), (unsigned)(s % 60));
  return b;
}

/* ---------- «lo de ahora»: la tarjeta de abajo en Inicio ---------- */
/* Los minutos del día de una hora de la agenda («9:30», «15:00»); -1 si no es una hora («Hoy», «Ayer», «3/12»). */
inline int minutosDeHora(const std::string& h) {
  const size_t p = h.find(':');
  if (p == std::string::npos || p == 0 || p > 2 || h.size() != p + 3) return -1;
  int hh = 0, mm = 0;
  for (size_t i = 0; i < h.size(); i++) {
    if (i == p) continue;
    if (h[i] < '0' || h[i] > '9') return -1;
    if (i < p) hh = hh * 10 + (h[i] - '0'); else mm = mm * 10 + (h[i] - '0');
  }
  return hh < 24 && mm < 60 ? hh * 60 + mm : -1;
}

enum TipoAhora { AH_NADA, AH_AVISO, AH_REUNION, AH_TEMPORIZADOR, AH_PROBLEMA, AH_ESPERA, AH_RESUMEN };
/* Lo que se sabe para elegir. */
struct QueAhora {
  bool anda = true;                 // llega a la oficina y alguien atiende (si no: «Sin conexión», «Nadie atiende»)
  bool avisoConBotones = false;     // un aviso que pide decidir y su tarjeta sigue esperando
  long avisoHace = -1;              // hace cuántos segundos llegó el último aviso sin cerrar (-1: ninguno)
  int minuto = -1;                  // los minutos del día ahora (-1: todavía no se sabe la hora)
  std::vector<std::string> horas;   // las horas de la agenda de hoy, en orden
  long temporizador = -1;           // cuánto le falta (-1: no hay)
  int esperan = 0;                  // cuántas cosas te esperan
};
struct Ahora { TipoAhora tipo = AH_NADA; int indice = -1; int falta = 0; };   // la reunión: cuál de la agenda y en cuántos minutos
static const long AVISO_RECIENTE_S = 15 * 60;
static const int REUNION_ANTES_MIN = 30, REUNION_DESPUES_MIN = 5, RESUMEN_DESDE_MIN = 5 * 60, RESUMEN_HASTA_MIN = 12 * 60;
/* Una cosa sola, la más urgente: un aviso que pide decidir, uno de recién, la reunión de dentro de un rato, el temporizador, por qué
   no anda, lo que te espera hace más y, a la mañana, cómo viene el día. */
inline Ahora queAhora(const QueAhora& q) {
  Ahora a;
  if (q.anda && q.avisoConBotones) { a.tipo = AH_AVISO; return a; }
  if (q.avisoHace >= 0 && q.avisoHace < AVISO_RECIENTE_S) { a.tipo = AH_AVISO; return a; }
  if (q.minuto >= 0)
    for (size_t i = 0; i < q.horas.size(); i++) {
      const int m = minutosDeHora(q.horas[i]);
      if (m < 0) continue;
      const int falta = m - q.minuto;
      if (falta >= -REUNION_DESPUES_MIN && falta <= REUNION_ANTES_MIN) { a.tipo = AH_REUNION; a.indice = (int)i; a.falta = falta; return a; }
    }
  if (q.temporizador > 0) { a.tipo = AH_TEMPORIZADOR; return a; }
  if (!q.anda) { a.tipo = AH_PROBLEMA; return a; }
  if (q.esperan > 0) { a.tipo = AH_ESPERA; return a; }
  if (q.minuto >= RESUMEN_DESDE_MIN && q.minuto < RESUMEN_HASTA_MIN && !q.horas.empty()) a.tipo = AH_RESUMEN;
  return a;
}

/* ---------- la batería ---------- */
/* Del porcentaje a las rayitas del ícono (0 a 4). */
inline int rayasBateria(int pct) { return pct < 0 ? 0 : pct >= 88 ? 4 : pct >= 63 ? 3 : pct >= 38 ? 2 : pct >= 13 ? 1 : 0; }

/* ---------- el arranque ---------- */
/* Al prenderlo, la oficina en pixel va prendiendo sus ventanas a medida que arranca: prendiendo, el wifi (o el celu), la oficina y
   listo. Cada paso deja prender hasta cierta ventana; las ventanas se prenden de a una, así la barra avanza parejo aunque un paso
   tarde, y cuando la oficina contesta se completan rápido. */
enum PasoArranque { PA_PRENDIENDO, PA_CAMINO, PA_OFICINA, PA_LISTO };
static const int ARRANQUE_VENTANAS = 12;
static const uint32_t ARRANQUE_MIN_PRENDIENDO_MS = 500;   // «Prendiendo…» se llega a leer aunque el wifi conecte enseguida
static const uint32_t ARRANQUE_VENTANA_MS = 110;          // una ventana nueva cada tanto…
static const uint32_t ARRANQUE_VENTANA_LISTO_MS = 45;     // …y más rápido cuando ya llegó a la oficina
static const uint32_t ARRANQUE_LISTO_MS = 600;            // cuánto queda «Listo» con todo prendido
static const uint32_t ARRANQUE_MAX_MS = 6000;             // si la oficina no contesta, no espera más: sigue a Inicio
inline int topeArranque(PasoArranque p) { return p == PA_PRENDIENDO ? 3 : p == PA_CAMINO ? 7 : p == PA_OFICINA ? 11 : ARRANQUE_VENTANAS; }

/* El paso en que va (nunca vuelve atrás). `ms`: desde que arrancó; `camino`: hay wifi o el puente del celu; `oficina`: ya contestó. */
inline PasoArranque pasoArranque(PasoArranque antes, uint32_t ms, bool camino, bool oficina) {
  PasoArranque p = antes;
  if (p == PA_PRENDIENDO && ms >= ARRANQUE_MIN_PRENDIENDO_MS) p = PA_CAMINO;
  if (p == PA_CAMINO && (camino || oficina)) p = PA_OFICINA;
  if (p == PA_OFICINA && oficina) p = PA_LISTO;
  return p;
}

/* Cuántas ventanas van prendidas. muestra() devuelve true si se prendió otra (hay que redibujar). */
struct LucesArranque {
  int luces = 0; uint32_t ultima = 0;
  bool muestra(PasoArranque p, uint32_t ms) {
    const uint32_t cada = p == PA_LISTO ? ARRANQUE_VENTANA_LISTO_MS : ARRANQUE_VENTANA_MS;
    if (luces >= topeArranque(p) || ms - ultima < cada) return false;
    luces++; ultima = ms;
    return true;
  }
  bool llenas() const { return luces >= ARRANQUE_VENTANAS; }
};

}  // namespace charm
