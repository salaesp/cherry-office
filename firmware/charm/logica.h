// Lógica del charm que no toca hardware (texto, páginas, JSON mínimo, WAV, UUID). Se prueba en la compu: test/logica_test.cpp.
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

/* De un audio estéreo (L,R intercalados) a mono, tomando en cada tanda el canal que más suena (de cuál de los dos sale el micrófono
   depende de la placa). Devuelve cuántas muestras mono escribió. */
inline size_t estereoAMono(const int16_t* est, size_t pares, int16_t* mono) {
  uint64_t l = 0, r = 0;
  for (size_t i = 0; i < pares; i++) { l += est[2 * i] < 0 ? -(int32_t)est[2 * i] : est[2 * i]; r += est[2 * i + 1] < 0 ? -(int32_t)est[2 * i + 1] : est[2 * i + 1]; }
  size_t c = r > l ? 1 : 0;
  for (size_t i = 0; i < pares; i++) mono[i] = est[2 * i + c];
  return pares;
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

/* ---------- el texto en la pantalla: glifos de 5×7 con acentos y páginas ---------- */
inline std::u32string normalizarTexto(const std::u32string& t) {
  std::u32string o;
  for (char32_t c : t) {
    switch (c) {
      case 0x2018: case 0x2019: o += U'\''; break;
      case 0x201C: case 0x201D: case 0xAB: case 0xBB: o += U'"'; break;
      case 0x2013: case 0x2014: case 0x2212: o += U'-'; break;
      case 0x2022: case 0x25CF: o += U'-'; break;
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

}  // namespace charm
