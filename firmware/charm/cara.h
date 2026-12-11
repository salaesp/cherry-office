// La cara grande de la secretaría y sus gestos, y los globos de la oficina. La cara es el busto de 20 × 20 que manda la oficina
// (GET /api/charm/cara?color=1) agrandado al doble con EPX (los bordes en diagonal quedan suaves) y con ojos, boca y cachetes
// dibujados encima: en la oficina el muñequito no tiene cara, acá sí (el estilo «más fina» de los bocetos del lienzo
// «Charm: la cara grande»). Los ojos y la boca van donde la oficina dice que va la boca. Los globos son los mismos de la oficina
// (oficina/ui/pixel/oficina-pixel.js, `globo` e `icono2`), copiados tal cual: si cambian allá, cambiarlos acá.
#pragma once
#include <math.h>
#include <stdint.h>
#include <algorithm>
#include <cstdlib>
#include <vector>
#include "dibujo.h"

namespace charm {

/* ---------- la cara al doble ---------- */
static const int FINA = 40;                // el busto agrandado: 40 × 40
static const int FINA_HOMBROS = 30;        // de esta fila para abajo son los hombros (la cabeza se mueve sola, ellos no)

/* EPX: cada punto se parte en cuatro; una esquina toma el color de sus dos vecinos si son iguales (y no forman una línea). */
inline void agrandarEpx(const Cara& c, uint16_t* color, uint8_t* opaco) {
  const int w = c.ancho, h = c.alto, W = 2 * w;
  auto en = [&](int x, int y) -> int32_t {   // el color, o -1 si es transparente (o afuera)
    if (x < 0 || y < 0 || x >= w || y >= h || !c.opaco[y * w + x]) return -1;
    return c.color[y * w + x];
  };
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      const int32_t P = en(x, y), A = en(x, y - 1), B = en(x + 1, y), C = en(x - 1, y), D = en(x, y + 1);
      int32_t p[4] = {P, P, P, P};
      if (C == A && C != D && A != B) p[0] = A;
      if (A == B && A != C && B != D) p[1] = B;
      if (D == C && D != B && C != A) p[2] = C;
      if (B == D && B != A && D != C) p[3] = D;
      for (int q = 0; q < 4; q++) {
        const int i = (2 * y + q / 2) * W + 2 * x + q % 2;
        opaco[i] = p[q] >= 0; color[i] = p[q] >= 0 ? (uint16_t)p[q] : 0;
      }
    }
}

enum OjosCara { OJ_ABIERTOS, OJ_DERECHA, OJ_ARRIBA, OJ_ABAJO, OJ_CERRADOS, OJ_FELICES, OJ_GRANDES };
enum BocaCara { BC_CERRADA, BC_MEDIA, BC_ABIERTA, BC_SONRISA, BC_O, BC_CHATA, BC_LADO, BC_TRISTE };
/* Los gestos de los bocetos (GestosFina). */
enum GestoCara { GE_QUIETA, GE_ESCUCHA, GE_PIENSA, GE_HABLA, GE_ENTENDIO, GE_TRABAJANDO, GE_LISTO, GE_NOPUDO, GE_DUERME, GE_AVISO };

/* Cómo está la cara en un momento: los ojos, la boca y cuánto se corre (en puntos del busto de 40: todo junto y la cabeza sola). */
struct PoseCara {
  OjosCara ojos = OJ_ABIERTOS; BocaCara boca = BC_CERRADA; bool rubor = false;
  float dy = 0, cabX = 0, cabY = 0;
};

/* Un valor que va de un punto a otro de la vuelta (en %), suave en cada tramo (como los `ease-in-out` de los bocetos). */
struct Paso { float en, v; };
inline float curva(float pct, const Paso* p, int n) {
  if (pct <= p[0].en) return p[0].v;
  for (int i = 1; i < n; i++)
    if (pct <= p[i].en) {
      float t = (pct - p[i - 1].en) / (p[i].en - p[i - 1].en);
      t = t * t * (3 - 2 * t);
      return p[i - 1].v + (p[i].v - p[i - 1].v) * t;
    }
  return p[n - 1].v;
}
/* Qué parte de la vuelta de `periodoMs` va (0 a 100). */
inline float vuelta(uint32_t ms, uint32_t periodoMs) { return (float)(ms % periodoMs) * 100.0f / (float)periodoMs; }
inline bool entre(float pct, float a, float b) { return pct >= a && pct < b; }

/* La pose de un gesto a los `ms`. `habla`: la boca mientras habla (0 cerrada, 1 entreabierta, 2 abierta: la voz de verdad). */
inline PoseCara poseDe(GestoCara g, uint32_t ms, int habla = 0) {
  PoseCara p;
  switch (g) {
    case GE_QUIETA: {      // respira y parpadea
      const float f = vuelta(ms, 4600);
      if (entre(f, 90, 93)) p.ojos = OJ_CERRADOS;
      static const Paso r[] = {{0, 0}, {50, .4f}, {100, 0}};
      p.dy = curva(vuelta(ms, 3200), r, 3);
      break;
    }
    case GE_ESCUCHA: {     // se acerca y asiente apenas
      const float f = vuelta(ms, 3000);
      if (entre(f, 72, 75)) p.ojos = OJ_CERRADOS;
      static const Paso r[] = {{0, .6f}, {50, .9f}, {100, .6f}};
      p.dy = curva(vuelta(ms, 1400), r, 3);
      static const Paso c[] = {{0, 0}, {40, 0}, {50, .7f}, {60, 0}, {100, 0}};
      p.cabY = curva(f, c, 5);
      break;
    }
    case GE_PIENSA: {      // mira para arriba, la boca de lado
      const float f = vuelta(ms, 4000);
      p.ojos = entre(f, 62, 65) ? OJ_CERRADOS : OJ_ARRIBA; p.boca = BC_LADO;
      static const Paso c[] = {{0, 0}, {50, .5f}, {100, 0}};
      p.cabX = curva(f, c, 3);
      break;
    }
    case GE_HABLA: {
      p.boca = habla >= 2 ? BC_ABIERTA : habla == 1 ? BC_MEDIA : BC_CERRADA;
      static const Paso c[] = {{0, 0}, {50, .3f}, {100, 0}};
      p.cabY = curva(vuelta(ms, 800), c, 3);
      if (entre(vuelta(ms, 5200), 92, 95)) p.ojos = OJ_CERRADOS;
      break;
    }
    case GE_ENTENDIO: {    // asiente dos veces, contenta
      const float f = vuelta(ms, 2600);
      if (entre(f, 6, 40)) { p.ojos = OJ_FELICES; p.boca = BC_SONRISA; }
      static const Paso c[] = {{0, 0}, {10, 1.4f}, {20, 0}, {30, 1.4f}, {40, 0}, {100, 0}};
      p.cabY = curva(f, c, 6);
      break;
    }
    case GE_TRABAJANDO: {  // mira para abajo (lo que está haciendo)
      const float f = vuelta(ms, 4000);
      p.ojos = entre(f, 80, 83) ? OJ_CERRADOS : OJ_ABAJO; p.boca = BC_LADO;
      static const Paso r[] = {{0, 0}, {50, .3f}, {100, 0}};
      p.dy = curva(vuelta(ms, 3000), r, 3);
      break;
    }
    case GE_LISTO: {       // un saltito, sonríe y se pone colorada
      p.ojos = OJ_FELICES; p.boca = BC_SONRISA; p.rubor = true;
      static const Paso r[] = {{0, 0}, {12, -2.2f}, {24, 0}, {31, -.7f}, {40, 0}, {100, 0}};
      p.dy = curva(vuelta(ms, 2400), r, 6);
      break;
    }
    case GE_NOPUDO: {      // niega con la cabeza
      p.ojos = OJ_ABAJO; p.boca = BC_TRISTE;
      static const Paso c[] = {{0, 0}, {8, 1}, {16, -1}, {24, 1}, {32, -.8f}, {40, 0}, {100, 0}};
      p.cabX = curva(vuelta(ms, 2800), c, 7);
      break;
    }
    case GE_DUERME: {      // los ojos cerrados y la respiración lenta
      p.ojos = OJ_CERRADOS;
      static const Paso r[] = {{0, 0}, {50, .8f}, {100, 0}};
      p.dy = curva(vuelta(ms, 4400), r, 3);
      break;
    }
    case GE_AVISO: {       // salta, abre grandes los ojos y la boca
      const float f = vuelta(ms, 2600);
      p.ojos = entre(f, 0, 45) ? OJ_GRANDES : entre(f, 85, 88) ? OJ_CERRADOS : OJ_ABIERTOS;
      p.boca = entre(f, 0, 40) ? BC_O : BC_SONRISA;
      static const Paso r[] = {{0, 0}, {8, -1.8f}, {18, 0}, {100, 0}};
      p.dy = curva(f, r, 4);
      break;
    }
  }
  return p;
}

/* La cara: el busto de 40 × 40 con la esquina de arriba a la izquierda en (x, y), cada punto de k × k, en la pose `p`. `apagar`
   (0 a 256) la funde con el negro (el modo mesa). Sin la boca de la oficina, el busto sin cara. */
inline void caraFina(Lienzo& l, const Cara& c, int x, int y, int k, const PoseCara& p, int apagar = 0) {
  if (!c.hay()) return;
  static std::vector<uint16_t> colV; static std::vector<uint8_t> opV;   // en el montón: con la cara de 20 × 20, 4,8 kB
  colV.resize(4 * c.ancho * c.alto); opV.resize(4 * c.ancho * c.alto);
  uint16_t* col = colV.data(); uint8_t* op = opV.data();
  agrandarEpx(c, col, op);
  const int W = 2 * c.ancho, H = 2 * c.alto;
  const int dy = (int)lroundf(p.dy * k), cx = (int)lroundf(p.cabX * k), cy = (int)lroundf(p.cabY * k);
  auto pinta = [&](uint16_t c565) { return apagar ? mezclar565(c565, 0, apagar) : c565; };
  auto bloque = [&](int bx, int by, int bw, int bh, uint16_t c565, bool cabeza) {
    const int ox = x + (cabeza ? cx : 0), oy = y + dy + (cabeza ? cy : 0);
    l.rect(ox + bx * k, oy + by * k, bw * k, bh * k, pinta(c565));
  };
  // el busto, por tramos del mismo color (menos rectángulos)
  for (int j = 0; j < H; j++) {
    const bool cabeza = j < FINA_HOMBROS * H / FINA;
    int i = 0;
    while (i < W) {
      if (!op[j * W + i]) { i++; continue; }
      int n = 1;
      while (i + n < W && op[j * W + i + n] && col[j * W + i + n] == col[j * W + i]) n++;
      bloque(i, j, n, 1, col[j * W + i], cabeza);
      i += n;
    }
  }
  if (c.bocaX < 0) return;
  // los rasgos, desde donde va la boca (en el busto de 20, la boca de 2 puntos; acá, al doble)
  static const uint16_t OJO = hex565(0x2a1d18), BRILLO = hex565(0xffffff), LINEA = hex565(0x8a5a48), LABIO = hex565(0xc98a78);
  static const uint16_t BOCA = hex565(0x5a2a26), LENGUA = hex565(0xc0545a), CHATA = hex565(0xa86a5c), RUBOR = hex565(0xf2a39a);
  const int ex = 2 * c.bocaX, ey = 2 * c.bocaY;
  auto r = [&](int bx, int by, int bw, int bh, uint16_t c565) { bloque(ex + bx, ey + by, bw, bh, c565, true); };
  auto ojos = [&](int ox, int oy) { r(ox, oy - 5, 2, 2, OJO); r(ox + 4, oy - 5, 2, 2, OJO); r(ox, oy - 5, 1, 1, BRILLO); r(ox + 4, oy - 5, 1, 1, BRILLO); };
  switch (p.ojos) {
    case OJ_ABIERTOS: ojos(0, 0); break;
    case OJ_DERECHA: ojos(2, 0); break;
    case OJ_ARRIBA: ojos(2, -2); break;
    case OJ_ABAJO: ojos(0, 2); break;
    case OJ_CERRADOS: r(0, -4, 2, 1, LINEA); r(4, -4, 2, 1, LINEA); break;
    case OJ_FELICES: r(0, -5, 2, 1, OJO); r(-1, -4, 1, 1, OJO); r(2, -4, 1, 1, OJO); r(4, -5, 2, 1, OJO); r(3, -4, 1, 1, OJO); r(6, -4, 1, 1, OJO); break;
    case OJ_GRANDES: r(0, -6, 2, 3, OJO); r(4, -6, 2, 3, OJO); r(0, -6, 1, 1, BRILLO); r(4, -6, 1, 1, BRILLO); break;
  }
  switch (p.boca) {
    case BC_CERRADA: r(1, 0, 3, 1, LABIO); break;
    case BC_MEDIA: r(1, 0, 3, 1, BOCA); break;
    case BC_ABIERTA: r(1, 0, 3, 2, BOCA); r(2, 1, 1, 1, LENGUA); break;
    case BC_SONRISA: r(1, 1, 3, 1, BOCA); r(0, 0, 1, 1, BOCA); r(4, 0, 1, 1, BOCA); break;
    case BC_O: r(2, 0, 2, 2, BOCA); break;
    case BC_CHATA: r(0, 0, 5, 1, CHATA); break;
    case BC_LADO: r(2, 0, 3, 1, LABIO); break;
    case BC_TRISTE: r(1, 0, 3, 1, CHATA); r(0, 1, 1, 1, CHATA); r(4, 1, 1, 1, CHATA); break;
  }
  if (p.rubor) { r(-2, -2, 2, 1, RUBOR); r(5, -2, 1, 1, RUBOR); }
}

/* ---------- los globos de la oficina ---------- */
enum GloboCara { GL_NADA, GL_PENSANDO, GL_ESCRIBIENDO, GL_LEYENDO, GL_BUSCANDO, GL_CONSULTANDO, GL_HABLANDO, GL_DORMIR, GL_CAFE,
                 GL_AVISO, GL_PERMISO, GL_ERROR, GL_LISTO, GL_BANDEJA, GL_REUNION,
                 GL_AGENDA, GL_MENSAJE, GL_TELEFONO, GL_PLATA, GL_TEMPORIZADOR, GL_ALCELU };
/* Los colores de los globos (G2 en la oficina). */
namespace globo_color {
static const uint16_t k = hex565(0x2a1f2e), w = hex565(0xffffff), r = hex565(0xe2574c), R = hex565(0xa83a32), b = hex565(0x4a80c6),
                      B = hex565(0x2f5a94), l = hex565(0xcfe0f5), y = hex565(0xf6c64f), Y = hex565(0xc98a1f), g = hex565(0x4fb176),
                      G = hex565(0x2e7d50), p = hex565(0xf39ab0), s = hex565(0x9aa1ad), S = hex565(0xd9dde4), m = hex565(0xa0644a),
                      M = hex565(0xe8c9a0), o = hex565(0xf08a3c);
}
static const int GLOBO_ANCHO = 24, GLOBO_ALTO = 18;   // sin el piquito (3 más abajo) ni la sombra
static const uint32_t GLOBO_CUADRO_MS = 125;         // como en la oficina: un cuadro cada 125 ms

/* El estado de un agente en la oficina («escribiendo», «leyendo»…, el de /api/actividad) → su globo, como `GLO_EST` allá; o el
   globo de la herramienta que está usando, si tiene uno propio («agenda», «mensaje»…: ActividadRegistro.globo en la oficina). */
inline GloboCara globoDeEstado(const std::string& e) {
  if (e.empty()) return GL_NADA;
  if (e == "agenda") return GL_AGENDA;
  if (e == "mensaje") return GL_MENSAJE;
  if (e == "telefono") return GL_TELEFONO;
  if (e == "plata") return GL_PLATA;
  if (e == "temporizador") return GL_TEMPORIZADOR;
  if (e == "alcelu") return GL_ALCELU;
  if (e == "pensando") return GL_PENSANDO;
  if (e == "leyendo") return GL_LEYENDO;
  if (e == "buscando") return GL_BUSCANDO;
  if (e == "consultando") return GL_CONSULTANDO;
  return GL_ESCRIBIENDO;                             // escribiendo, trabajando, armando y lo que venga
}
inline bool globoSalta(GloboCara g) { return g == GL_AVISO || g == GL_PERMISO || g == GL_ERROR || g == GL_BANDEJA || g == GL_REUNION; }

/* Un globo con la esquina de su cuerpo en (x, y) (sin contar el salto), cada punto de k × k; `t`: el cuadro (ms / 125). `num`: el
   numerito rojo de arriba (la bandeja). `apagar`, como en caraFina. */
inline void globo(Lienzo& l, int x, int y, GloboCara tipo, uint32_t t, int num, int k, int apagar = 0) {
  namespace C = globo_color;
  uint16_t fondo;
  switch (tipo) {
    case GL_NADA: return;
    case GL_DORMIR: fondo = hex565(0xe9eef7); break;
    case GL_AVISO: case GL_PERMISO: case GL_BANDEJA: case GL_REUNION: fondo = hex565(0xf6c64f); break;
    case GL_ERROR: fondo = hex565(0xe2574c); break;
    case GL_LISTO: fondo = hex565(0x4fb176); break;
    default: fondo = hex565(0xffffff);
  }
  if (globoSalta(tipo) && (t >> 2) % 2) y -= 2 * k;
  auto pinta = [&](uint16_t c565) { return apagar ? mezclar565(c565, 0, apagar) : c565; };
  auto rr = [&](int bx, int by, int bw, int bh, uint16_t c565) { l.rect(x + bx * k, y + by * k, bw * k, bh * k, pinta(c565)); };
  const int w = GLOBO_ANCHO, h = GLOBO_ALTO;
  const uint16_t O = C::k;
  // la sombra (negra al 25 %)
  for (int j = 2; j < h + 2; j++)
    for (int i = 2; i < w + 2; i++)
      for (int dy = 0; dy < k; dy++) for (int dx = 0; dx < k; dx++) l.mezclar(x + i * k + dx, y + j * k + dy, 0, 64);
  rr(2, -1, w - 4, h + 2, O); rr(-1, 2, w + 2, h - 4, O); rr(0, 0, w, h, O);
  rr(2, 0, w - 4, h, fondo); rr(0, 2, w, h - 4, fondo); rr(1, 1, w - 2, h - 2, fondo);
  const int tx = w / 2 - 3;
  rr(tx, h, 6, 1, fondo); rr(tx + 1, h + 1, 4, 1, fondo); rr(tx + 2, h + 2, 2, 1, fondo);
  rr(tx - 1, h, 1, 1, O); rr(tx + 6, h, 1, 1, O); rr(tx, h + 1, 1, 1, O); rr(tx + 5, h + 1, 1, 1, O); rr(tx + 1, h + 2, 1, 1, O); rr(tx + 4, h + 2, 1, 1, O);
  rr(tx + 2, h + 3, 2, 1, O);
  // el dibujo de adentro (icono2), corrido 3 y 2
  auto r = [&](int bx, int by, int bw, int bh, uint16_t c565) { rr(3 + bx, 2 + by, bw, bh, c565); };
  auto p = [&](int bx, int by, uint16_t c565) { r(bx, by, 1, 1, c565); };
  auto ln = [&](int x0, int y0, int x1, int y1, uint16_t c565, int s) {
    const int n = std::max(std::abs(x1 - x0), std::abs(y1 - y0)) ? std::max(std::abs(x1 - x0), std::abs(y1 - y0)) : 1;
    for (int i = 0; i <= n; i++) r((int)lroundf(x0 + (x1 - x0) * (float)i / n), (int)lroundf(y0 + (y1 - y0) * (float)i / n), s, s, c565);
  };
  auto aro = [&](int cx, int cy, int rad, uint16_t c565, int32_t relleno) {
    for (int yy = -rad; yy <= rad; yy++)
      for (int xx = -rad; xx <= rad; xx++) {
        const int d = xx * xx + yy * yy;
        if (d > rad * rad + rad) continue;
        const bool adentro = d <= (rad - 1) * (rad - 1) + rad - 1;
        if (adentro) { if (relleno >= 0) p(cx + xx, cy + yy, (uint16_t)relleno); }
        else p(cx + xx, cy + yy, c565);
      }
  };
  auto txt = [&](const char* const* filas, int n, int bx, int by, uint16_t c565, char letra = 'k') {
    for (int j = 0; j < n; j++) for (int i = 0; filas[j][i]; i++) if (filas[j][i] == letra) p(bx + i, by + j, c565);
  };
  switch (tipo) {
    case GL_PENSANDO: for (int i = 0; i < 3; i++) r(2 + i * 5, 5, 4, 4, i <= (int)((t >> 1) % 3) ? C::k : C::S); break;
    case GL_ESCRIBIENDO:
      ln(2, 9, 11, 0, C::k, 4); ln(3, 10, 12, 1, C::y, 2); ln(4, 9, 12, 1, C::Y, 1); ln(11, 1, 13, -1, C::k, 1);
      r(11, 1, 2, 2, C::p); r(12, 0, 1, 1, C::p); r(10, 3, 2, 1, C::s); r(3, 10, 2, 2, C::M); p(2, 12, C::k); p(3, 12, C::k);
      for (int q = 0; q < std::min(10, 4 + (int)(t % 8)); q++) p(6 + q, 12 + ((q >> 1) % 2), C::b);
      break;
    case GL_LEYENDO:
      r(1, 2, 16, 10, C::B); r(2, 2, 7, 9, C::w); r(9, 2, 7, 9, C::w); r(8, 2, 2, 10, C::k); r(2, 11, 14, 1, C::k);
      for (int j = 0; j < 4; j++) { r(3, 4 + j * 2, 4 + (j % 2), 1, C::s); r(11, 4 + j * 2, 4 - (j % 2), 1, C::s); }
      break;
    case GL_BUSCANDO:
      aro(7, 6, 5, C::k, C::l); p(5, 4, C::w); p(6, 4, C::w); p(5, 5, C::w); ln(11, 10, 15, 13, C::m, 2); ln(10, 9, 11, 10, C::k, 2);
      break;
    case GL_CONSULTANDO: {
      aro(4, 5, 2, C::B, C::b); r(1, 9, 7, 4, C::b); r(1, 9, 7, 1, C::B); aro(13, 5, 2, C::G, C::g); r(10, 9, 7, 4, C::g); r(10, 9, 7, 1, C::G);
      static const char* const q[] = {"kk", "  k", " k", "", " k"};
      txt(q, 5, 8, 0, C::k);
      break;
    }
    case GL_HABLANDO:
      r(2, 5, 3, 4, C::k); for (int a = 0; a < 4; a++) r(5 + a, 5 - a, 1, 4 + 2 * a, C::k);
      r(11, 5, 1, 4, C::b); p(10, 4, C::b); p(10, 9, C::b);
      if ((t >> 1) % 2) { r(14, 3, 1, 8, C::b); p(13, 2, C::b); p(13, 11, C::b); }
      break;
    case GL_DORMIR: {
      static const char* const z1[] = {"kkkkkk", "    k ", "   k  ", "  k   ", " k    ", "kkkkkk"};
      static const char* const z2[] = {"kkkk", "  k ", " k  ", "kkkk"};
      static const char* const z3[] = {"kk", "kk"};
      txt(z1, 6, 2, 6, C::B); txt(z2, 4, 10, 2, C::B); txt(z3, 2, 15, 0, C::B);
      break;
    }
    case GL_CAFE: {
      r(3, 6, 9, 7, C::k); r(4, 6, 7, 6, C::w); r(4, 6, 7, 2, C::m); r(12, 7, 3, 4, C::k); r(12, 8, 2, 2, C::w); r(2, 13, 13, 1, C::s);
      const int v = (t >> 1) % 2;
      ln(5, 4 - v, 6, 1 - v, C::s, 1); ln(9, 4 - (1 - v), 10, 1 - (1 - v), C::s, 1);
      break;
    }
    case GL_AVISO: {
      static const char* const q[] = {" kkkkk ", "kkkkkkk", "kk   kk", "     kk", "    kkk", "   kkk ", "   kk  ", "   kk  ", "       ", "   kk  ", "   kk  "};
      txt(q, 11, 5, 1, C::k);
      break;
    }
    case GL_PERMISO:
      aro(9, 6, 4, C::k, -1); aro(9, 6, 3, C::k, -1); r(7, 5, 5, 2, fondo); r(3, 6, 12, 8, C::k); r(4, 7, 10, 6, C::Y); r(4, 7, 10, 1, C::y); r(8, 9, 2, 3, C::k);
      break;
    case GL_ERROR: r(7, 1, 4, 8, C::w); r(8, 9, 2, 1, C::w); r(7, 11, 4, 2, C::w); break;
    case GL_LISTO: ln(2, 7, 6, 11, C::w, 3); ln(6, 11, 14, 2, C::w, 3); break;
    case GL_BANDEJA:
      r(4, 1, 10, 7, C::w); r(4, 1, 10, 1, C::s); r(6, 3, 6, 1, C::s); r(6, 5, 5, 1, C::s); r(1, 8, 16, 6, C::k); r(2, 9, 14, 4, C::m); r(6, 9, 6, 2, C::k); r(7, 9, 4, 1, C::M);
      break;
    case GL_REUNION:
      r(8, 0, 2, 2, C::k); r(6, 2, 6, 1, C::k); r(5, 3, 8, 6, C::k); r(6, 3, 5, 6, C::Y); r(7, 3, 2, 5, C::y); r(3, 9, 12, 2, C::k); r(4, 9, 10, 1, C::Y); r(8, 11, 2, 2, C::k);
      if ((t >> 2) % 2) { ln(1, 3, 2, 1, C::k, 1); ln(16, 3, 15, 1, C::k, 1); }
      break;
    case GL_AGENDA:          // hoja de calendario con los aros y el día marcado
      r(2, 2, 14, 12, C::k); r(3, 3, 12, 3, C::r); r(3, 6, 12, 7, C::w); r(5, 0, 2, 4, C::k); r(11, 0, 2, 4, C::k); p(5, 1, C::s); p(11, 1, C::s);
      for (int fy = 0; fy < 3; fy++) for (int fx = 0; fx < 5; fx++) r(4 + fx * 2, 7 + fy * 2, 1, 1, C::s);
      if ((t >> 2) % 2) { r(9, 8, 3, 3, C::b); p(10, 9, C::w); } else r(10, 9, 1, 1, C::b);
      break;
    case GL_MENSAJE:         // sobre cerrado, y el puntito de nuevo
      r(1, 3, 16, 10, C::k); r(2, 4, 14, 8, C::w); ln(2, 4, 8, 9, C::k, 1); ln(15, 4, 9, 9, C::k, 1); r(8, 9, 2, 1, C::k);
      if ((t >> 2) % 2) { r(14, 0, 4, 4, C::k); r(15, 1, 2, 2, C::g); }
      break;
    case GL_TELEFONO: {      // el tubo del teléfono y el ring
      static const char* const tubo[] = {"GGGG          ", "GgggG         ", "GggggG        ", "GgggG         ", "GggG          ", "GggG          ",
                                         "GgggG         ", " GgggG     GG ", "  GgggG   GggG", "   GggggGGgggG", "    GgggggggG ", "     GGGGGGG  "};
      txt(tubo, 12, 2, 1, C::G, 'G'); txt(tubo, 12, 2, 1, C::g, 'g');
      if ((t >> 1) % 2) { ln(9, 4, 11, 2, C::k, 1); ln(11, 6, 15, 2, C::k, 1); ln(14, 7, 16, 5, C::k, 1); } else { p(10, 3, C::k); p(13, 4, C::k); }
      break;
    }
    case GL_PLATA: {         // billete con el signo y una moneda que cae
      static const char* const pesos[] = {" k ", "kkk", "k  ", "kkk", "  k", "kkk", " k "};
      r(1, 5, 16, 9, C::G); r(2, 6, 14, 7, C::g); txt(pesos, 7, 8, 6, C::G); p(3, 7, C::G); p(14, 11, C::G); p(3, 11, C::G); p(14, 7, C::G);
      const int cy = (t >> 1) % 2;
      aro(14, 2 + cy, 2, C::Y, C::y); p(14, 2 + cy, C::Y);
      break;
    }
    case GL_TEMPORIZADOR: {  // cronómetro con la aguja que da la vuelta
      static const int8_t A[8][2] = {{0, -4}, {3, -3}, {4, 0}, {3, 3}, {0, 4}, {-3, 3}, {-4, 0}, {-3, -3}};
      r(8, 0, 2, 1, C::k); r(7, 1, 4, 1, C::k); aro(9, 8, 6, C::k, C::w); p(15, 3, C::k); p(14, 2, C::k);
      ln(9, 8, 9 + A[t % 8][0], 8 + A[t % 8][1], C::r, 1); p(9, 8, C::k);
      break;
    }
    case GL_ALCELU: {        // flecha que entra al celular
      r(10, 0, 7, 14, C::k); r(11, 1, 5, 10, C::l); r(13, 12, 1, 1, C::s);
      const int dx = t % 4 < 3 ? (int)(t % 4) : 2;
      ln(1 + dx, 6, 6 + dx, 6, C::b, 2); ln(5 + dx, 3, 8 + dx, 6, C::b, 1); ln(5 + dx, 9, 8 + dx, 6, C::b, 1);
      if (t % 4 == 3) { r(12, 3, 3, 1, C::b); r(12, 5, 3, 1, C::b); r(12, 7, 2, 1, C::b); }
      break;
    }
    default: break;
  }
  if (num > 0) {   // el numerito rojo, arriba a la derecha
    static const char* const DIG[] = {"111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001",
                                      "111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111"};
    const int nx = w - 4, ny = -5;
    rr(nx - 1, ny - 1, 9, 9, O); rr(nx, ny, 7, 7, hex565(0xe2574c));
    const char* s = DIG[std::min(9, num)];
    for (int i = 0; i < 15; i++) if (s[i] == '1') rr(nx + 2 + i % 3, ny + 1 + i / 3, 1, 1, C::w);
  }
}

}  // namespace charm
