// g++ -std=c++17 -I.. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "../fuente.h"
#include "../iconos.h"
#include "../logica.h"
#include "../dibujo.h"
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

  // estéreo → mono: los dos micrófonos se promedian (sin desbordar)
  int16_t est[8] = {0, 100, 0, -200, 32767, 32767, -32768, -32768}, mono[4];
  CHECK(mezclarEstereo(est, 4, mono) == 4 && mono[0] == 50 && mono[1] == -100 && mono[2] == 32767 && mono[3] == -32768);
  // nivel de la voz
  int16_t silencio[100] = {0}, fuerte[100], medio[100];
  for (int i = 0; i < 100; i++) { fuerte[i] = i % 2 ? 32000 : -32000; medio[i] = i % 2 ? 1000 : -1000; }
  CHECK(nivelVoz(silencio, 100) == 0 && nivelVoz(fuerte, 100) >= 99 && nivelVoz(medio, 100) > 20 && nivelVoz(medio, 100) < 80 && nivelVoz(medio, 0) == 0);

  // tiempo y colores
  CHECK(minSeg(7300) == "0:07" && minSeg(60000) == "1:00" && minSeg(0) == "0:00");
  CHECK(hex565(0xFFFFFF) == 0xFFFF && hex565(0x000000) == 0 && hex565(0xFF0000) == 0xF800 && hex565(0x00FF00) == 0x07E0);
  CHECK(mezclar565(0, 0xFFFF, 0) == 0 && mezclar565(0, 0xFFFF, 256) == 0xFFFF);

  // táctil: toque, mantener, cancelar deslizando, arrastre, desliz
  {
    Tactil t;
    CHECK(t.muestra(true, 100, 100, 0).tipo == G_NADA);
    CHECK(t.muestra(true, 102, 101, 100).tipo == G_NADA);
    CHECK(t.muestra(false, 0, 0, 150).tipo == G_TOQUE);
    CHECK(t.muestra(false, 0, 0, 200).tipo == G_NADA);           // sin dedo, nada
    // mantener y soltar
    t.muestra(true, 100, 100, 1000);
    CHECK(t.muestra(true, 101, 100, 1200).tipo == G_NADA);
    CHECK(t.muestra(true, 101, 100, 1360).tipo == G_MANTENER && t.manteniendo());
    CHECK(t.muestra(true, 110, 100, 1500).tipo == G_NADA && !t.cancelariaAlSoltar());
    CHECK(t.muestra(false, 0, 0, 1600).tipo == G_SOLTAR_MANTENIDO && !t.manteniendo());
    // mantener y deslizar de costado: cancela
    t.muestra(true, 120, 100, 2000); t.muestra(true, 120, 100, 2400);
    t.muestra(true, 40, 105, 2500);
    CHECK(t.cancelariaAlSoltar());
    CHECK(t.muestra(false, 0, 0, 2550).tipo == G_MANTENIDO_CANCELADO);
    // arrastre vertical: no se vuelve «mantener» aunque tarde
    t.muestra(true, 100, 200, 3000);
    Gesto a = t.muestra(true, 100, 180, 3050); CHECK(a.tipo == G_ARRASTRE && a.dy == -20);
    a = t.muestra(true, 100, 150, 3600); CHECK(a.tipo == G_ARRASTRE && a.dy == -30);
    a = t.muestra(true, 100, 140, 3620); CHECK(a.tipo == G_ARRASTRE);
    Gesto f = t.muestra(false, 0, 0, 3640); CHECK(f.tipo == G_SOLTAR_ARRASTRE && f.vel < 0);
    // desliz de costado (rápido, sin mantener)
    t.muestra(true, 200, 100, 4000); t.muestra(true, 150, 102, 4050); t.muestra(true, 90, 104, 4100);
    Gesto d = t.muestra(false, 0, 0, 4120); CHECK(d.tipo == G_DESLIZ && d.dy < 0);
    // movido de costado pero poco: ni toque ni desliz
    t.muestra(true, 100, 100, 5000); t.muestra(true, 130, 100, 5050);
    CHECK(t.muestra(false, 0, 0, 5100).tipo == G_NADA);
  }

  // desplazamiento con inercia
  {
    Desplazamiento d; d.poner(1000, 200);
    CHECK(d.max == 800 && d.y == 0);
    d.arrastrar(50); CHECK(d.y == 0);                             // arriba de todo no sube más
    d.arrastrar(-300); CHECK(d.y == 300);
    d.soltar(-2000);                                              // el dedo subía rápido: sigue bajando
    bool movio = d.paso(16); CHECK(movio && d.y > 300);
    for (int i = 0; i < 500; i++) d.paso(16);
    CHECK(d.vel == 0 && d.y <= 800);
    d.arrastrar(-5000); CHECK(d.y == 800);
    Desplazamiento corto; corto.poner(100, 200); CHECK(corto.max == 0); corto.arrastrar(-50); CHECK(corto.y == 0);
  }

  // vincular: el enlace de la oficina, o el código solo con la dirección aparte
  {
    std::string b, c;
    CHECK(leerEnlace(" https://mi-maquina.tu-red.ts.net/#vincular=AbC123_-xyz9876 \n", "", b, c) == "" && b == "https://mi-maquina.tu-red.ts.net" && c == "AbC123_-xyz9876");
    CHECK(leerEnlace("https://of.ts.net/?movil=1#vincular=AbC123_-xyz9876", "", b, c) == "" && b == "https://of.ts.net" && c == "AbC123_-xyz9876");
    CHECK(leerEnlace("http://192.168.1.5:8765/#vincular=abcdefgh&x=1", "", b, c) == "" && b == "http://192.168.1.5:8765" && c == "abcdefgh");
    CHECK(leerEnlace("AbC123_-xyz9876", "mi-maquina.ts.net", b, c) == "" && b == "https://mi-maquina.ts.net" && c == "AbC123_-xyz9876");
    CHECK(leerEnlace("AbC123_-xyz9876", "", b, c) != "");                     // código solo sin dirección
    CHECK(leerEnlace("https://of.ts.net/", "", b, c) != "");                  // la dirección sin código
    CHECK(leerEnlace("https://of.ts.net/#vincular=corto", "", b, c) != "");
    CHECK(leerEnlace("https://of.ts.net/#vincular=con<raros>123", "", b, c) != "");
    CHECK(leerEnlace("   ", "", b, c) != "");
    b = "igual"; leerEnlace("mal", "", b, c); CHECK(b == "igual");            // si falla no toca nada
  }
  CHECK(qrWifi("Charm-3FA2") == "WIFI:T:nopass;S:Charm-3FA2;;");
  CHECK(qrWifi("a;b:c") == "WIFI:T:nopass;S:a\\;b\\:c;;");
  {
    auto r = redesUnicas({{"Casa", -70}, {"", -40}, {"Vecino", -50}, {"Casa", -45}, {"Otro", -90}}, 2);
    CHECK(r.size() == 2 && r[0].ssid == "Casa" && r[0].rssi == -45 && r[1].ssid == "Vecino");
  }

  // batería
  CHECK(rayasBateria(-1) == 0 && rayasBateria(5) == 0 && rayasBateria(50) == 2 && rayasBateria(100) == 4);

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

  // la cara: a color (rgba) o, de una oficina vieja, en blanco y negro (bits)
  {
    Cara c;
    CHECK(caraDeJson("{\"ancho\":2,\"alto\":1,\"rgba\":\"ff0000ff00000000\"}", c, 0x1234));
    CHECK(c.ancho == 2 && c.color[0] == 0xF800 && c.opaco[0] && !c.opaco[1]);
    CHECK(caraDeJson("{\"ancho\":10,\"alto\":1,\"bits\":\"8040\"}", c, 0x1234));
    CHECK(c.ancho == 10 && c.opaco[0] && c.color[0] == 0x1234 && !c.opaco[1] && c.opaco[9]);
    Cara sin = c;
    CHECK(!caraDeJson("{\"ancho\":2,\"alto\":1,\"rgba\":\"ff\"}", sin, 0) && sin.ancho == 10);   // mal: no se toca la que había
    CHECK(!caraDeJson("{\"error\":\"x\"}", sin, 0));
  }
  // el lienzo: rectángulos recortados, círculos y texto sin salirse
  {
    static uint16_t fb[20 * 10];
    Lienzo l(fb, 20, 10);
    l.llenar(1); CHECK(fb[0] == 1 && fb[199] == 1);
    l.rect(-5, -5, 8, 8, 2); CHECK(fb[0] == 2 && fb[2 * 20 + 2] == 2 && fb[3 * 20 + 3] == 1);
    l.recortar(10, 0, 20, 10); l.rect(0, 0, 20, 10, 3); CHECK(fb[9] != 3 && fb[10] == 3); l.sinRecorte();
    l.llenar(0); l.circulo(10, 5, 3, 7); CHECK(fb[5 * 20 + 10] == 7 && fb[5 * 20 + 13] == 7 && fb[5 * 20 + 14] == 0 && fb[1 * 20 + 10] == 0);
    l.llenar(0); l.texto(std::string("Ñandú largo que no entra"), 0, 0, 2, 9);   // no se escribe afuera
    int pintados = 0; for (int i = 0; i < 200; i++) pintados += fb[i] == 9; CHECK(pintados > 10);
  }

  printf(fallas ? "%d fallas\n" : "todo bien\n", fallas);
  return fallas ? 1 : 0;
}
