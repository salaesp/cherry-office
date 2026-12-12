// g++ -std=c++17 -Wall -fsanitize=address,undefined -I.. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "../logica.h"
#include "../pantallas.h"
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

  // el lector de JSON completo
  {
    Json j;
    CHECK(leerJson("{\"a\":[1,-2.5,true,null,\"x\\u00e1\"],\"b\":{\"c\":\"d\"},\"e\":false}", j));
    CHECK(j["a"][0].entero() == 1 && j["a"][2].verdad() && !j["a"][3].hay() && j["a"][4].texto() == "xá");
    CHECK(j["b"]["c"].texto() == "d" && !j["e"].verdad() && j["e"].hay() && !j["zz"].hay() && !j["a"][99].hay());
    CHECK(j["zz"]["y"][3].entero(7) == 7);                              // lo que no está no rompe
    CHECK(!leerJson("{\"a\":1", j) && !leerJson("{\"a\":1} basura", j) && !leerJson("", j));
    std::string anidado(5000, '['); CHECK(!leerJson(anidado, j));       // demasiado hondo: no se cuelga
    CHECK(escaparJson("a\"b\\c\nd\x01") == "a\\\"b\\\\c\\nd\\u0001");
    Json e; CHECK(leerJson("{\"t\":\"" + escaparJson("dijo \"hola\"\n") + "\"}", e) && e["t"].texto() == "dijo \"hola\"\n");
  }

  // WAV
  uint8_t h[44]; cabeceraWav(h, 32000);
  {
    uint32_t f; uint16_t ca; size_t ini, by;
    CHECK(leerWav(h, 44, f, ca, ini, by) && f == 16000 && ca == 1 && ini == 44 && by == 0);   // dice 32000 pero no están: se recorta
    uint8_t chico[10] = {0}; CHECK(!leerWav(chico, 10, f, ca, ini, by));
  }
  // ADPCM: ida y vuelta, el mismo vector que el de la oficina
  {
    int16_t in[8] = {0, 1000, 2000, 3000, -500, -4000, 12000, 0}, out[8];
    uint8_t c[4]; Adpcm a; a.codificar(in, 8, c);
    CHECK(c[0] == 0x70 && c[1] == 0x77 && c[2] == 0xff && c[3] == 0x97);
    decodificarAdpcm(c, 4, out);
    int16_t esperado[8] = {0, 11, 41, 104, -32, -325, 306, 35};
    CHECK(memcmp(out, esperado, sizeof out) == 0);
    int16_t seno[1600], vuelta[1600]; uint8_t comp[800];
    for (int i = 0; i < 1600; i++) seno[i] = (int16_t)(8000 * __builtin_sin(i * 0.05));
    Adpcm b; b.codificar(seno, 1600, comp); decodificarAdpcm(comp, 800, vuelta);
    long err = 0; for (int i = 800; i < 1600; i++) err += abs(seno[i] - vuelta[i]);
    CHECK(err / 800 < 300);                                               // una vez que agarra el paso, sigue a la onda
    // por pedazos (la llamada en vivo): codificar y decodificar de a tandas da lo mismo que de corrido
    { Adpcm e; uint8_t c2[800]; for (int i = 0; i < 1600; i += 320) e.codificar(seno + i, 320, c2 + i / 2);
      CHECK(memcmp(c2, comp, 800) == 0);
      AdpcmDec d; int16_t v2[1600]; d.decodificar(c2, 300, v2); d.decodificar(c2 + 300, 500, v2 + 600);
      CHECK(memcmp(v2, vuelta, sizeof v2) == 0); }
    // la voz por el celu: 8 kHz → 16 kHz, cada muestra y el promedio con la siguiente
    int16_t a16[16];
    adpcm8A16k(c, 4, a16);
    for (int i = 0; i < 8; i++) {
      CHECK(a16[2 * i] == esperado[i]);
      CHECK(a16[2 * i + 1] == (i < 7 ? (esperado[i] + esperado[i + 1]) / 2 : esperado[7]));
    }
  }
  // cuándo terminó de hablar (la llamada)
  {
    FinDeHabla f; f.empezar(); bool fin = false; uint32_t t = 0;
    for (; t < 2000 && !fin; t += 20) fin = f.muestra(5, 20);           // silencio
    CHECK(!fin && !f.hablo());
    for (int i = 0; i < 30; i++) fin = f.muestra(60, 20);               // habla 600 ms
    CHECK(!fin && f.hablo());
    int k = 0; while (!fin && k < 200) { fin = f.muestra(5, 20); k++; } // calla
    CHECK(fin && k * 20 >= 1000 && k * 20 <= 1300);
    FinDeHabla g; g.empezar(); for (int i = 0; i < 500; i++) g.muestra(4, 20);
    CHECK(g.vencio());                                                    // 10 s sin decir nada
  }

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
  CHECK(horaTexto(1765374120, -180) == "10:42" && horaTexto(1765374120, 0) == "13:42");   // 10/12/2025 13:42 UTC
  CHECK(fechaTexto(1765374120, -180) == "miércoles 10" && fechaTexto(1765335600 - 1, -180) == "martes 9");
  {
    const long long ahora = 1765374120;   // miércoles 10/12/2025 10:42 en Buenos Aires
    CHECK(cuandoTexto(ahora - 3600, ahora, -180) == "9:42");
    CHECK(cuandoTexto(ahora - 86400, ahora, -180) == "ayer 10:42");
    CHECK(cuandoTexto(ahora - 2 * 86400, ahora, -180) == "lunes");
    CHECK(cuandoTexto(ahora - 20 * 86400, ahora, -180) == "20/11");
    CHECK(cuandoTexto(ahora - 11 * 3600, ahora, -180) == "ayer 23:42");
  }
  CHECK(haceTexto(3) == "recién" && haceTexto(40) == "hace 40 s" && haceTexto(185) == "hace 3 min" && haceTexto(7300) == "hace 2 h");
  CHECK(haceTexto(86400) == "hace 1 día" && haceTexto(3 * 86400 + 5) == "hace 3 días");
  CHECK(hostDe("https://ana.tail1234.ts.net:8443/api") == "ana.tail1234.ts.net" && hostDe("http://192.168.0.10:8765") == "192.168.0.10" && hostDe("x.com") == "x.com");
  CHECK(esDeTailscale("https://Ana.tail1234.TS.NET") && esDeTailscale("http://100.101.5.7:8765") && !esDeTailscale("https://oficina.ejemplo.com"));
  CHECK(explicarFalla(CF_DNS, -1, "https://ana.tail1234.ts.net", "Casa") == "La dirección es de Tailscale: desde este wifi solo se llega si la oficina está publicada (Funnel).");
  CHECK(explicarFalla(CF_DNS, -1, "https://oficina.ejemplo.com", "Casa") == "No encuentro la dirección «oficina.ejemplo.com».");
  CHECK(explicarFalla(CF_NADA, 401, "https://x.com", "") == "La oficina no reconoce este charm: sumalo de nuevo desde el celu.");
  CHECK(explicarFalla(CF_NADA, 404, "https://x.com", "").find("sin actualizar") != std::string::npos);
  CHECK(explicarFalla(CF_SIN_WIFI, -1, "https://x.com", "Casa") == "No me puedo conectar al wifi «Casa».");
  CHECK(explicarFalla(CF_TIEMPO, 0, "https://x.com", "Casa") == "La oficina no contestó a tiempo.");
  CHECK(explicarFalla(CF_TLS_FIRMA, -1, "https://x.com", "") == "No reconozco quién firmó el certificado de la oficina.");
  CHECK(explicarFalla(CF_TLS_NOMBRE, -1, "https://x.com", "") == "El certificado es de otra dirección.");
  CHECK(explicarFalla(CF_MEMORIA, -1, "https://x.com", "").find("memoria") != std::string::npos);
  CHECK(explicarFalla(CF_SOLO_TAILSCALE, -1, "https://ana.tail1234.ts.net", "").find("Funnel") != std::string::npos);
  CHECK(esIpDeTailscale(100, 64) && esIpDeTailscale(100, 127) && !esIpDeTailscale(100, 63) && !esIpDeTailscale(100, 128) && !esIpDeTailscale(192, 100));
  CHECK(explicarFalla(CF_NADA, 503, "https://x.com", "").find("abierta") != std::string::npos);
  CHECK(versionMayor("2.0.1", "2.0.0") && versionMayor("2.10.0", "2.9.9") && !versionMayor("2.0.0", "2.0.0") && !versionMayor("1.9", "2.0.0"));
  CHECK(versionMayor("2.1", "2.0.5") && !versionMayor("", "1.0.0") && versionMayor("1.0.0", ""));
  CHECK(seisCifras(482193) == "482 193" && seisCifras(48219) == "048 219" && seisCifras(1482193) == "482 193");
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
    Gesto f = t.muestra(false, 0, 0, 3640); CHECK(f.tipo == G_SOLTAR_ARRASTRE && f.vel < 0 && f.dy == -60 && f.y0 == 200 && f.x0 == 100);   // y dónde empezó (tirar desde el borde)
    // desliz de costado (rápido, sin mantener)
    t.muestra(true, 200, 100, 4000); t.muestra(true, 150, 102, 4050); t.muestra(true, 90, 104, 4100);
    CHECK(t.desliz() == -110);
    Gesto d = t.muestra(false, 0, 0, 4120); CHECK(d.tipo == G_DESLIZ && d.dx == -110);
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

  // batería
  CHECK(rayasBateria(-1) == 0 && rayasBateria(5) == 0 && rayasBateria(50) == 2 && rayasBateria(100) == 4);
  CHECK(cuentaAtras(0) == "0:00" && cuentaAtras(462) == "7:42" && cuentaAtras(3599) == "59:59" && cuentaAtras(3900) == "1h05" && cuentaAtras(43200) == "12h00");

  // lo de ahora: las horas de la agenda y qué va en la tarjeta de Inicio
  CHECK(minutosDeHora("9:30") == 570 && minutosDeHora("15:00") == 900 && minutosDeHora("00:05") == 5);
  CHECK(minutosDeHora("Hoy") < 0 && minutosDeHora("Ayer") < 0 && minutosDeHora("3/12") < 0 && minutosDeHora("24:00") < 0 && minutosDeHora("9:3") < 0 && minutosDeHora("") < 0);
  {
    QueAhora q; CHECK(queAhora(q).tipo == AH_NADA);
    q.minuto = 9 * 60; q.horas = {"Ayer", "Hoy", "9:20", "15:00"}; q.esperan = 2; q.temporizador = 300;
    Ahora a = queAhora(q); CHECK(a.tipo == AH_REUNION && a.indice == 2 && a.falta == 20);          // la reunión, antes que el temporizador
    q.minuto = 9 * 60 + 24; a = queAhora(q); CHECK(a.tipo == AH_REUNION && a.falta == -4);       // empezó hace poco: sigue
    q.minuto = 9 * 60 + 26; CHECK(queAhora(q).tipo == AH_TEMPORIZADOR);                        // ya pasó
    q.avisoHace = 60; CHECK(queAhora(q).tipo == AH_AVISO);                                      // un aviso de recién, antes que todo
    q.avisoHace = AVISO_RECIENTE_S; CHECK(queAhora(q).tipo == AH_TEMPORIZADOR);                 // a los 15 minutos, ya no
    q.avisoConBotones = true; CHECK(queAhora(q).tipo == AH_AVISO);                              // pide decidir: queda hasta que se decida
    q.anda = false; CHECK(queAhora(q).tipo == AH_TEMPORIZADOR);                                 // sin conexión no se decide nada
    q.temporizador = -1; CHECK(queAhora(q).tipo == AH_PROBLEMA);
    q.anda = true; q.avisoConBotones = false; CHECK(queAhora(q).tipo == AH_ESPERA);
    q.esperan = 0; CHECK(queAhora(q).tipo == AH_RESUMEN);                                       // a la mañana, cómo viene el día
    q.minuto = 13 * 60; CHECK(queAhora(q).tipo == AH_NADA);
    q.minuto = -1; q.horas = {"0:10"}; CHECK(queAhora(q).tipo == AH_NADA);                     // sin la hora, ni reunión ni resumen
  }

  // UUID
  uint8_t r[16]; for (int i = 0; i < 16; i++) r[i] = (uint8_t)(i * 17);
  std::string id = uuidV4(r);
  CHECK(id.size() == 36 && id[8] == '-' && id[13] == '-' && id[14] == '4' && id[18] == '-' && (id[19] == '8' || id[19] == '9' || id[19] == 'a' || id[19] == 'b'));

  // direcciones
  CHECK(normalizarBase("  mi-maquina.tu-red.ts.net ") == "https://mi-maquina.tu-red.ts.net");
  CHECK(normalizarBase("http://192.168.1.5:8765/") == "http://192.168.1.5:8765");
  CHECK(normalizarBase("https://x.net/entrar/abc?x=1") == "https://x.net");
  CHECK(normalizarBase("ftp://x") == "" && normalizarBase("   ") == "" && normalizarBase("https://") == "");

  // las letras: lo que no hay se ve como «?»; envolver no se pasa del ancho
  CHECK(glifoDe(CUERPO, U'á') && glifoDe(CUERPO, U'á')->cp == U'á' && glifoDe(CUERPO, U'¿')->cp == U'¿');
  CHECK(glifoDe(CUERPO, 0x4E2D)->cp == '?' && glifoDe(ENORME, U' ') && glifoDe(ICONOS, I_MIC)->cp == I_MIC);
  CHECK(anchoTexto(CUERPO, U"ii") < anchoTexto(CUERPO, U"MM") && anchoTexto(CUERPO, U"") == 0);
  {
    auto r = envolver(CUERPO, u32("Hola, ¿cómo estás? Tenés dos cosas para hoy y una para mañana."), 200);
    CHECK(r.size() >= 2);
    for (auto& x : r) CHECK(anchoTexto(CUERPO, x) <= 200);
    auto c = envolver(CUERPO, u32("supercalifragilisticoespialidosoextralargo"), 100);   // una palabra que no entra: se corta
    CHECK(c.size() >= 2); for (auto& x : c) CHECK(anchoTexto(CUERPO, x) <= 100);
    auto s2 = envolver(CUERPO, u32("a\n\nb"), 100); CHECK(s2.size() == 3 && s2[1].empty());
    CHECK(envolver(CUERPO, U"", 100).size() <= 1);
    auto p = cortarConPuntos(CUERPO, u32("Una frase bastante larga para el lugar"), 120);
    CHECK(anchoTexto(CUERPO, p) <= 120 && p.size() > 3 && (p.back() == U'…' || p.substr(p.size() - 3) == U"..."));
    CHECK(cortarConPuntos(CUERPO, U"corta", 200) == U"corta");
  }
  { std::string pl; for (auto c : u32("“hola” — ok… • x")) pl += aUtf8(c); CHECK(pl.find("·") != std::string::npos); }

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
    CHECK(caraDeJson("{\"ancho\":4,\"alto\":4,\"rgba\":\"" + std::string(128, 'f') + "\",\"boca\":{\"x\":1,\"y\":2,\"ancho\":2}}", c, 0));
    CHECK(c.bocaX == 1 && c.bocaY == 2 && c.bocaAncho == 2);
    CHECK(caraDeJson("{\"ancho\":4,\"alto\":4,\"rgba\":\"" + std::string(128, 'f') + "\",\"boca\":{\"x\":3,\"y\":9}}", c, 0) && c.bocaX == -1);   // afuera: sin boca
  }
  // el lienzo: rectángulos recortados, círculos y texto sin salirse
  {
    static uint16_t fb[20 * 10];
    Lienzo l(fb, 20, 10);
    l.llenar(1); CHECK(fb[0] == 1 && fb[199] == 1);
    l.rect(-5, -5, 8, 8, 2); CHECK(fb[0] == 2 && fb[2 * 20 + 2] == 2 && fb[3 * 20 + 3] == 1);
    l.recortar(10, 0, 20, 10); l.rect(0, 0, 20, 10, 3); CHECK(fb[9] != 3 && fb[10] == 3); l.sinRecorte();
    l.llenar(0); l.circulo(10.5f, 5.5f, 3, 7); CHECK(fb[5 * 20 + 10] == 7 && fb[5 * 20 + 12] == 7 && fb[5 * 20 + 14] == 0 && fb[1 * 20 + 10] == 0);
    l.llenar(0); int w = l.escribir(CHICA, std::string("Ñandú largo que no entra"), -3, -2, 0xFFFF);   // no se escribe afuera
    int pintados = 0; for (int i = 0; i < 200; i++) pintados += fb[i] != 0; CHECK(pintados > 10 && w > 100);
    l.llenar(0); l.mezclar(0, 0, 0xFFFF, 128); CHECK(fb[0] != 0 && fb[0] != 0xFFFF); l.mezclar(-1, 50, 0xFFFF, 256);
    l.llenar(0); l.anillo(10.5f, 5.5f, 4, 2, 0xFFFF); CHECK(fb[5 * 20 + 10] == 0 && fb[5 * 20 + 13] == 0xFFFF);
    l.llenar(0); l.rectRedondeado(-4, -4, 30, 30, 6, 0xF800); CHECK(fb[5 * 20 + 5] == 0xF800);
  }
  // las pantallas con lo peor que puede llegar: nada, textos larguísimos
  {
    static uint16_t fb[ANCHO * ALTO]; Lienzo l(fb, ANCHO, ALTO);
    std::string largo; for (int i = 0; i < 200; i++) largo += "palabra ";
    Cara cara; cara.ancho = 20; cara.alto = 20; cara.color.assign(400, 0x8410); cara.opaco.assign(400, 1); cara.bocaX = 10; cara.bocaY = 12; cara.bocaAncho = 2;
    for (int lado = 0; lado < 4; lado++) {           // con los botones de los cuatro lugares
      botonera().izquierda = lado >= 2; botonera().bootAbajo = lado & 1;
      Tarjeta t; pantallaTarjeta(l, t); t.titulo = largo; t.detalle = largo; t.rotulo = largo; t.indice = largo; t.icono = I_CAMPANA;
      t.botones = {{largo}, {largo, true}}; pantallaTarjeta(l, t);
      Inicio i; pantallaInicio(l, i); i.hora = "88:88"; i.verHora = true; pantallaInicio(l, i);
      i.nombre = largo; i.hora.clear(); pantallaInicio(l, i);
      CHECK(rectAhoraInicio(i).w == 0);
      i.cara = cara; i.globo = GL_BANDEJA; i.globoNum = 120;
      for (int g = 0; g <= GE_AVISO; g++) { i.gesto = (GestoCara)g; i.ms = 0xFFFFFF00u + (uint32_t)g * 977; pantallaInicio(l, i); }
      // la tarjeta de lo de ahora, con todo lo largo: entra en la pantalla y deja ver a ella
      TarjetaAhora ta; ta.rotulo = largo; ta.titulo = largo; ta.detalle = largo; ta.pie = largo; ta.iconoPie = I_MIC; ta.borde = tema::AVISO;
      ta.botones = {{largo}, {largo, true}}; ta.progreso = 2.5f;
      for (bool hora : {false, true}) {
        i.verHora = hora; i.ahora = ta; pantallaInicio(l, i);
        const Rect r = rectAhoraInicio(i);
        CHECK(r.w > 0 && r.y >= 60 && r.y + r.h <= ALTO);
        for (int b = 0; b < 2; b++) { TarjetaAhora tt = ta; tt.asa = true; const Rect rb = rectBotonAhora(tt, r, b); CHECK(rb.y + rb.h <= r.y + r.h && rb.x >= r.x); }
        i.ahora.numero = "88:88:88"; i.ahora.botones.clear(); pantallaInicio(l, i);
      }
      i.ahora = TarjetaAhora(); i.ahora.rotulo = "x"; CHECK(rectAhoraInicio(i).w > 0 && rectBotonAhora(i.ahora, rectAhoraInicio(i), 0).w == 0);
      Tarjeta tc; tc.titulo = largo; tc.detalle = largo; tc.rotulo = largo; tc.indice = largo; tc.pie = largo; pantallaTarjeta(l, tc);
      tc.titulo.clear(); pantallaTarjeta(l, tc); tc.botones = {{largo}}; pantallaTarjeta(l, tc);
      Hoy h; pantallaHoy(l, h); h.teEspera.assign(20, largo); h.recordar = 3; h.agenda.assign(20, FilaAgenda{largo, largo}); h.desplazado = 1 << 20; pantallaHoy(l, h);
      std::vector<ItemHoy> its; int alto = armarHoy(h, its); CHECK(alto > HOY_VENTANA && itemHoyEn(its, 0, 10) < 0);
      const int k = itemHoyEn(its, 0, HOY_ARRIBA + its[1].y + 2); CHECK(k == 1 && its[k].tipo == IH_ESPERA);
      // con lo de ahora arriba: va primero, se toca por sus botones (itemHoyEn lo da), y «Te espera» queda si hay algo más
      h.ahora = ta; h.desplazado = 0; pantallaHoy(l, h); armarHoy(h, its);
      CHECK(its[0].tipo == IH_AHORA && its[1].tipo == IH_ROTULO && rectAhoraHoy(h).y == HOY_ARRIBA + 6 && rectAhoraHoy(h).h == its[0].h);
      h.teEspera.clear(); h.recordar = 0; armarHoy(h, its); CHECK(its[1].tipo == IH_ROTULO && its[1].indice == 1);   // solo la agenda
      h.desplazado = 1 << 20; pantallaHoy(l, h);
      Charla c; armarCharla(c, {}); pantallaCharla(l, c); CHECK(desplazamientoAlUltimo(c) == 0);
      std::vector<Intercambio> muchos(30, Intercambio{largo, largo}); armarCharla(c, muchos); c.desplazado = 1 << 20; pantallaCharla(l, c);
      CHECK(itemEn(c, -50) < 0 && desplazamientoAlUltimo(c) == c.alto - charlaVentana(c) && maxDesplazamiento(c) >= desplazamientoAlUltimo(c));
      for (int m = MC_NORMAL; m <= MC_ESCRIBE; m++) { c.modo = (ModoCharla)m; c.haciendo = largo; c.arriba = largo; c.sino = true; pantallaCharla(l, c); }
      Charla o; o.opciones.assign(9, largo); o.sobre = largo; armarCharla(o, {{largo, ""}}); pantallaCharla(l, o);
      CHECK(o.yPuntos >= 0 && rectOpcion(o, 0).w > 0);
      // la última pregunta, corta: queda arriba (con un poquito de la anterior) aunque sobre lugar abajo
      Charla u; armarCharla(u, {{"a", "b"}, {"c", "d"}}); CHECK(desplazamientoAlUltimo(u) == u.yItem[1] - 26 && maxDesplazamiento(u) >= u.yItem[1] - 26);
      Charlas cs; pantallaCharlas(l, cs); cs.items.assign(9, ItemCharla{largo, largo, true}); pantallaCharlas(l, cs);
      Llamada ll; ll.subtitulo = largo; pantallaLlamada(l, ll); ll.estado = L_HABLA; ll.hechos = {{largo}}; ll.haciendo = largo; pantallaLlamada(l, ll);
      CHECK(rectDeshacerLlamada(ll).h == PASTILLA_ALTO + 12);
      ll.cara = cara; for (int e = L_ESCUCHA; e <= L_HABLA; e++) { ll.estado = (EstadoLlamada)e; ll.boca = e; pantallaLlamada(l, ll); }
      ll.ms = PASTILLA_MS; CHECK(rectDeshacerLlamada(ll).w == 0);   // la pastillita se fue sola
      ll.ms = 0; ll.hechos.back().deshecho = true; pantallaLlamada(l, ll); CHECK(rectDeshacerLlamada(ll).w == 0);
      // los globos: el estado o el de la herramienta (ActividadRegistro.globo), y todos se dibujan en todos sus cuadros
      CHECK(globoDeEstado("") == GL_NADA && globoDeEstado("leyendo") == GL_LEYENDO && globoDeEstado("armando") == GL_ESCRIBIENDO);
      CHECK(globoDeEstado("agenda") == GL_AGENDA && globoDeEstado("mensaje") == GL_MENSAJE && globoDeEstado("plata") == GL_PLATA);
      CHECK(globoDeEstado("telefono") == GL_TELEFONO && globoDeEstado("alcelu") == GL_ALCELU && globoDeEstado("temporizador") == GL_TEMPORIZADOR);
      for (int g = GL_PENSANDO; g <= GL_ALCELU; g++) for (uint32_t t = 0; t < 16; t++) globo(l, -30, -30, (GloboCara)g, t, 12, 3);
      CHECK(cuadroGlobo(GL_TEMPORIZADOR, 3) != cuadroGlobo(GL_TEMPORIZADOR, 4) && cuadroGlobo(GL_AGENDA, 0) != cuadroGlobo(GL_AGENDA, 4));
      ll.estado = L_PIENSA; ll.haciendo = "Mirando la agenda"; ll.globo = GL_AGENDA; pantallaLlamada(l, ll); CHECK(animado().globo == GL_AGENDA);
      ll.globo = GL_NADA; pantallaLlamada(l, ll); CHECK(animado().globo == GL_ESCRIBIENDO);
      Ajustes a; pantallaAjustes(l, a); a.conexion = largo; a.noMolestar = true; a.noMolestarHasta = largo; a.bateria = 100; a.cargando = true; pantallaAjustes(l, a);
      CHECK(escalonEn(AJ_BRILLO(), 0) == 1 && escalonEn(AJ_BRILLO(), 239) == 5);
      for (const Rect& r : {AJ_BRILLO(), AJ_VOLUMEN(), AJ_NO_MOLESTAR(), AJ_APAGA(), AJ_MESA(), AJ_MAS()})   // nada pisa la columna de las guías
        CHECK(r.x >= GUIA_LUGAR && r.x + r.w <= ANCHO - GUIA_LUGAR);
      MasAjustes ma; ma.estado = largo; ma.version = largo; pantallaMasAjustes(l, ma);
      Estado e; e.oficina.assign(9, FilaEstado{I_COMPU, largo, largo}); e.charm = {0, largo, largo}; e.version = largo; pantallaEstado(l, e);
      pantallaBotones(l, lado); pantallaBotones(l, lado, true);
      CHECK(!rectGirarBotones().cerca(rectSegmento(1, 0).x + 4, rectSegmento(1, 0).y + rectSegmento(1, 0).h - 1, 4));   // no se pisa con «¿Cuál va arriba?»
      EsteCharm ec; ec.nombre = largo; ec.nueva = largo; ec.confirmar = true; pantallaEsteCharm(l, ec);
      Mesa m; m.filas.assign(9, FilaAgenda{largo, largo}); m.hora = "88:88"; m.fecha = largo; m.bateria = 5; pantallaMesa(l, m);
      m.cara = cara; m.noche = lado & 1; pantallaMesa(l, m);
      AvisoApagado ap; ap.quien = largo; pantallaAvisoApagado(l, ap);
      Vincular v; for (int p = V_HOLA; p <= V_ERROR; p++) { v.paso = (PasoVincular)p; v.error = largo; v.red = largo; v.nombre = largo; v.etapa = 1; pantallaVincular(l, v); }
      pantallaRecorrido(l, 0); pantallaRecorrido(l, 1);
      Biblioteca b; pantallaBiblioteca(l, b); b.items.assign(20, ItemArchivo{largo, largo, largo}); b.desplazado = 1 << 20; pantallaBiblioteca(l, b);
      Archivo ar; ar.titulo = ar.resumen = ar.tipo = largo; ar.datos.assign(9, DatoArchivo{largo, largo}); pantallaArchivo(l, ar);
      Mensaje ms; ms.cuerpo = largo; ms.progreso = 150; pantallaMensaje(l, ms);
      cartel(l, largo, "Deshacer");
      Conexion cx; pantallaConexion(l, cx); cx.camino = cx.oficina = cx.anduvo = cx.durmio = cx.mensaje = largo; pantallaConexion(l, cx);
      guias(l, {I_MIC, I_COLGAR, tema::PELIGRO, tema::PELIGRO}); guias(l, {});
    }
    botonera() = Botonera();
    // el texto va entre izq() y der(): el lugar de las guías queda de los dos lados, estén donde estén los botones
    CHECK(izq() == GUIA_LUGAR && der() == ANCHO - GUIA_LUGAR && centroCol() == ANCHO / 2);
    botonera().izquierda = true; CHECK(izq() == GUIA_LUGAR && der() == ANCHO - GUIA_LUGAR); botonera() = Botonera();
    // los íconos: los que dibujan las pantallas están todos
    for (char32_t ic : {I_MIC, I_APAGAR, I_VOLVER, I_CRUZ, I_MANO, I_COLGAR, I_TELEFONO, I_MAS, I_CAMPANA, I_FLECHA, I_FLECHA_IZQ, I_TILDE})
      CHECK(glifoDe(ICONOS, ic)->cp == ic && anchoIcono(ic) > 0);
  }

  // dormir: qué lo frena
  {
    EstadoDormir e; CHECK(frenoDormir(e) == FRENO_NADA);
    e.celuConectado = true; e.celuPuente = true; CHECK(frenoDormir(e) == FRENO_NADA);          // el puente no lo frena
    e.celuPuente = false; e.celuConectadoMs = 1000; CHECK(frenoDormir(e) == FRENO_CONFIGURANDO);
    e.celuConectadoMs = CONFIGURANDO_MAX_MS; CHECK(frenoDormir(e) == FRENO_NADA);              // conectado de más: no frena para siempre
    e.pregunta = true; CHECK(frenoDormir(e) == FRENO_PREGUNTA); e.pregunta = false;
    e.pendiente = true; CHECK(frenoDormir(e) == FRENO_DESHACER); e.pendiente = false;
    e.enchufado = true; CHECK(frenoDormir(e) == FRENO_ENCHUFADO); e.enchufado = false;
    e.bateria = false; CHECK(frenoDormir(e) == FRENO_SIN_BATERIA);
    for (int f = FRENO_SIN_BATERIA; f <= FRENO_CONFIGURANDO; f++) CHECK(*textoFreno((Freno)f));
    CHECK(duracionTexto(0) == "0 min" && duracionTexto(40 * 60 + 59) == "40 min");
    CHECK(duracionTexto(6 * 3600 + 20 * 60) == "6 h 20 min" && duracionTexto(2 * 3600) == "2 h");
    CHECK(duracionTexto(86400 + 3 * 3600) == "1 día 3 h" && duracionTexto(3 * 86400) == "3 días");
  }
  // levantarlo: dos movimientos separados sí, un golpe solo no
  {
    Levantar l;
    CHECK(!l.muestra(true, 1000) && !l.muestra(true, 1150) && !l.muestra(false, 1300));   // un golpe (dos lecturas pegadas)
    CHECK(!l.muestra(false, 3000));                                                       // y se olvida
    CHECK(!l.muestra(true, 3000) && !l.muestra(false, 3150) && l.muestra(true, 3450));    // arranque y frenada: sí
    CHECK(!l.muestra(true, 6000) && !l.muestra(true, 7500));                              // muy separados: no
    CHECK(l.muestra(true, 7800));                                                         // (el segundo empezó otro)
    CHECK(!l.muestra(false, 9000));
  }

  {  // el arranque: los pasos no vuelven atrás y las ventanas no pasan del tope de cada paso
    CHECK(pasoArranque(PA_PRENDIENDO, 100, true, false) == PA_PRENDIENDO);        // «Prendiendo…» se llega a leer
    CHECK(pasoArranque(PA_PRENDIENDO, 600, false, false) == PA_CAMINO);
    CHECK(pasoArranque(PA_PRENDIENDO, 600, true, false) == PA_OFICINA);
    CHECK(pasoArranque(PA_PRENDIENDO, 600, true, true) == PA_LISTO);
    CHECK(pasoArranque(PA_CAMINO, 900, false, true) == PA_LISTO);                 // contestó sin ver el camino: igual listo
    CHECK(pasoArranque(PA_OFICINA, 900, false, false) == PA_OFICINA);             // se cortó el wifi: no vuelve atrás
    LucesArranque l;
    for (uint32_t ms = 0; ms < 3000; ms += 10) l.muestra(PA_CAMINO, ms);
    CHECK(l.luces == topeArranque(PA_CAMINO));                                   // esperando el wifi se queda en su tope
    for (uint32_t ms = 3000; ms < 4000; ms += 10) l.muestra(PA_LISTO, ms);
    CHECK(l.llenas() && l.luces == ARRANQUE_VENTANAS);
    LucesArranque r; int prendidas = 0;
    for (uint32_t ms = 0; ms <= 1000; ms += 5) if (r.muestra(PA_LISTO, ms)) prendidas++;
    CHECK(prendidas == ARRANQUE_VENTANAS && r.llenas());                         // de a una, hasta las 12
  }

  // el registro de batería
  {
    static RegistroBat r;                                                        // en cero, como recién prendido
    CHECK(!r.valido() && r.pendientes() == 0);
    uint32_t hasta = 99;
    CHECK(r.json("Charm-AB12", "3.0.13", hasta) == "{\"charm\":\"Charm-AB12\",\"version\":\"3.0.13\",\"muestras\":[]}" && hasta == 0);
    MuestraBat x{}; x.t = 1765400000; x.pct = 80; x.marcas = BAT_WIFI; x.brillo = 50; x.prendidaS = 120; x.dormidoS = 0;
    r.anotar(x); x.t += 900; x.pct = 79; x.prendidaS = 0; x.dormidoS = 890; r.anotar(x);
    CHECK(r.valido() && r.pendientes() == 2);
    std::string j = r.json("Charm-AB12", "3.0.13", hasta);
    CHECK(hasta == 2 && j.find("\"muestras\":[[1765400000,80,4,50,120,0,0],[1765400900,79,4,50,0,0,890]]") != std::string::npos);
    r.enviadoHasta(hasta);
    CHECK(r.pendientes() == 0);
    r.enviadoHasta(1);                                                           // no vuelve atrás
    CHECK(r.pendientes() == 0);
    for (int i = 0; i < RegistroBat::N + 10; i++) { x.t += 300; r.anotar(x); }
    CHECK(r.pendientes() == RegistroBat::N);                                     // las más viejas se pierden
    j = r.json("c", "v", hasta);
    CHECK(j.find("[1765400900,") == std::string::npos && hasta == r.total);
    r.marca = 0; CHECK(r.pendientes() == 0);                                     // memoria rota: se descarta
    r.anotar(x); CHECK(r.valido() && r.pendientes() == 1);
  }

  // los eventos de la batería
  {
    static RegistroEv r;                                                         // en cero, como recién prendido
    uint32_t hasta = 99;
    CHECK(r.pendientes() == 0 && r.json(hasta) == "" && hasta == 0);
    r.anotar(5, EV_DESPERTO, 1);                                                 // sin la hora no se anota
    CHECK(r.pendientes() == 0);
    r.anotar(1765400000, EV_DESPERTO, 2); r.anotar(1765400030, EV_DURMIO, 1, 30); r.anotar(1765400100, EV_CHARLA, 0, 70000);
    CHECK(r.pendientes() == 3);
    std::string j = r.json(hasta);
    CHECK(hasta == 3 && j == ",\"eventos\":[[1765400000,1,2,0],[1765400030,2,1,30],[1765400100,6,0,65535]]");
    r.enviadoHasta(hasta);
    CHECK(r.pendientes() == 0 && r.json(hasta) == "");
    for (int i = 0; i < RegistroEv::N + 5; i++) r.anotar(1765401000 + i, EV_WIFI, i % 2);
    CHECK(r.pendientes() == RegistroEv::N);                                      // los más viejos se pierden
    j = r.json(hasta);
    CHECK(j.find("[1765401000,") == std::string::npos && j.find("[1765401004,") == std::string::npos && j.find("[1765401005,") != std::string::npos);
  }

  // el registro de llamadas: las últimas 6, la última primero, el motivo cortado sin partir letras
  {
    RegistroLlamadas rl{};
    CHECK(rl.cuantas() == 0);
    rl.anotar(100, RL_VIVO, "", 1400, 2950, 1);
    CHECK(rl.cuantas() == 1 && tituloLlamada(rl.de(0)) == "En vivo");
    CHECK(detalleLlamada(rl.de(0)) == "Oficina 1,4 s · Gemini 3,0 s");
    rl.anotar(200, RL_VIVO, "", 2000, 3000, 2);
    CHECK(detalleLlamada(rl.de(0)) == "Oficina 2,0 s · Gemini 3,0 s · 2 intentos");
    rl.anotar(300, RL_COLGASTE, "", 0, 0, 1, 8200);
    CHECK(detalleLlamada(rl.de(0)) == "Llamaba hacía 8,2 s (la oficina no había atendido)");
    std::string largo; for (int i = 0; i < 40; i++) largo += "ñ";
    rl.anotar(400, RL_TURNOS, largo);
    CHECK(strlen(rl.de(0).motivo) == 70 && decodificar(rl.de(0).motivo).size() == 35);
    for (int i = 0; i < 5; i++) rl.anotar(500 + i, RL_TURNOS, "x");
    CHECK(rl.cuantas() == RegistroLlamadas::N && rl.de(0).t == 504 && rl.de(5).t == 400);
  }

  printf(fallas ? "%d fallas\n" : "todo bien\n", fallas);
  return fallas ? 1 : 0;
}
