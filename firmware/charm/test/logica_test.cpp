// g++ -std=c++17 -I.. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "../fuente.h"
#include "../iconos.h"
#include "../logica.h"
using namespace charm;

static int fallas = 0;
#define CHECK(c) do { if (!(c)) { printf("FALLA %s:%d  %s\n", __FILE__, __LINE__, #c); fallas++; } } while (0)

int main() {
  // UTF-8 ida y vuelta
  std::string t = "¿Qué tenés hoy? ñandú — 😀";
  std::u32string u = decodificar(t);
  std::string v; for (auto c : u) v += aUtf8(c);
  CHECK(v == t);
  CHECK(decodificar("a\xC3").size() == 1); // secuencia cortada: se descarta

  // JSON
  std::string s;
  CHECK(jsonTexto("{\"texto\":\"hola\",\"reply\":\"Tenés dos cosas.\\nUna: ir\\u00e1\\\"ya\\\"\"}", "reply", s));
  CHECK(s == "Tenés dos cosas.\nUna: irá\"ya\"");
  CHECK(jsonTexto("{ \"reply\" :  \"x\" }", "reply", s) && s == "x");
  CHECK(jsonTexto("{\"reply\":\"\\ud83d\\ude00\"}", "reply", s) && s == "😀");
  CHECK(!jsonTexto("{\"reply\":null}", "reply", s));
  CHECK(!jsonTexto("{\"otro\":\"x\"}", "reply", s));
  CHECK(!jsonTexto("{\"reply\":\"sin cerrar", "reply", s));
  CHECK(jsonTexto("{\"error\":\"La oficina no tiene una secretaría\"}", "error", s) && s.find("secretaría") != std::string::npos);

  // números y puntos
  int n1 = 0; CHECK(jsonEntero("{\"ancho\":22,\"alto\": 30}", "ancho", n1) && n1 == 22);
  CHECK(jsonEntero("{\"ancho\":22,\"alto\": 30}", "alto", n1) && n1 == 30);
  CHECK(!jsonEntero("{\"ancho\":\"22\"}", "ancho", n1) && !jsonEntero("{}", "ancho", n1));
  std::vector<uint8_t> hb; CHECK(hexABytes("ff00A5", hb) && hb.size() == 3 && hb[0] == 255 && hb[2] == 0xA5);
  CHECK(!hexABytes("f", hb) && !hexABytes("zz", hb));
  uint8_t bm[4] = {0x80, 0x40, 0x00, 0x40}; // 10 × 2: filas de 2 bytes
  CHECK(puntoNegro(bm, 10, 0, 0) && !puntoNegro(bm, 10, 1, 0) && puntoNegro(bm, 10, 9, 0) && !puntoNegro(bm, 10, 0, 1) && puntoNegro(bm, 10, 9, 1));
  // íconos: cada uno tiene algo dibujado y entra en 16 × 16
  int mic = 0, rec = 0, esp = 0;
  for (int i = 0; i < 16; i++) { mic += __builtin_popcount(ICONO_MIC[i]); rec += __builtin_popcount(ICONO_REC[i]); esp += __builtin_popcount(ICONO_ESPERA[i]); }
  CHECK(mic > 30 && rec > 100 && esp > 50);

  // WAV
  uint8_t h[44]; cabeceraWav(h, 32000);
  CHECK(memcmp(h, "RIFF", 4) == 0 && memcmp(h + 8, "WAVEfmt ", 8) == 0 && memcmp(h + 36, "data", 4) == 0);
  CHECK(h[4] == ((36 + 32000) & 255) && h[22] == 1 && h[24] == 0x80 && h[25] == 0x3E); // 1 canal, 16000 Hz
  CHECK(h[28] == 0x00 && h[29] == 0x7D); // 32000 bytes por segundo

  // estéreo → mono: gana el canal que suena
  int16_t est[8] = {0, 100, 0, -200, 0, 300, 0, -400}, mono[4];
  CHECK(estereoAMono(est, 4, mono) == 4 && mono[0] == 100 && mono[3] == -400);
  int16_t est2[4] = {500, 1, -600, 2}; estereoAMono(est2, 2, mono); CHECK(mono[0] == 500 && mono[1] == -600);

  // UUID
  uint8_t r[16]; for (int i = 0; i < 16; i++) r[i] = (uint8_t)(i * 17);
  std::string id = uuidV4(r);
  CHECK(id.size() == 36 && id[8] == '-' && id[13] == '-' && id[14] == '4' && id[18] == '-' && (id[19] == '8' || id[19] == '9' || id[19] == 'a' || id[19] == 'b'));

  // direcciones
  CHECK(normalizarBase("  mi-maquina.tu-red.ts.net ") == "https://mi-maquina.tu-red.ts.net");
  CHECK(normalizarBase("http://192.168.1.5:8765/") == "http://192.168.1.5:8765");
  CHECK(normalizarBase("https://x.net/entrar/abc?x=1") == "https://x.net");
  CHECK(normalizarBase("ftp://x") == "" && normalizarBase("   ") == "" && normalizarBase("https://") == "");

  // glifos: las marcas y la ¿ invertida
  CHECK(glifoDe(0xE9).base == 'e' && glifoDe(0xE9).marca == 1);
  CHECK(glifoDe(0xF1).marca == 2 && glifoDe(0xFC).marca == 3);
  CHECK(glifoDe(0xBF).invertir && glifoDe(0xBF).base == '?');
  CHECK(glifoDe(0x4E2D).base == '?'); // lo que no hay se ve como «?»
  int n = 0, minY = 99; dibujarGlifo(0xE1, 0, 0, 1, [&](int, int y) { n++; if (y < minY) minY = y; });
  int n0 = 0; dibujarGlifo('a', 0, 0, 1, [&](int, int) { n0++; });
  CHECK(n == n0 + 2 && minY == 0); // «á» = «a» + 2 puntos de la marca, arriba de todo
  int nx = 0; dibujarGlifo('a', 0, 0, 3, [&](int, int) { nx++; }); CHECK(nx == n0 * 9);

  // páginas
  auto p = paginar(decodificar("Hola, ¿cómo estás? Tenés dos cosas para hoy."), 16, 9);
  CHECK(p.size() == 1);
  for (auto& l : p[0]) CHECK((int)l.size() <= 16);
  auto largo = paginar(decodificar("uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince"), 10, 3);
  CHECK(largo.size() >= 2);
  for (auto& pg : largo) { CHECK(pg.size() <= 3); for (auto& l : pg) CHECK((int)l.size() <= 10); }
  auto cortada = paginar(decodificar("supercalifragilisticoespialidoso"), 10, 9);
  CHECK(cortada[0].size() == 4 && cortada[0][0].size() == 10);
  auto saltos = paginar(decodificar("a\n\nb"), 10, 9); CHECK(saltos[0].size() == 3 && saltos[0][1].empty());
  CHECK(paginar(decodificar(""), 10, 9).size() == 1);
  auto comillas = paginar(decodificar("“hola” — ok…"), 20, 9);
  std::string pl; for (auto c : comillas[0][0]) pl += (char)c; CHECK(pl == "\"hola\" - ok...");

  printf(fallas ? "%d fallas\n" : "todo bien\n", fallas);
  return fallas ? 1 : 0;
}
