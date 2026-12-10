// Dibujar en la memoria de la pantalla (RGB565, un uint16_t por punto): rectángulos, círculos y aros con los bordes suavizados, texto
// con la letra Inter (letras.h, 16 tonos por punto), los íconos y la cara de la secretaría. No toca hardware: se prueba y se mira en la
// compu (test/vista.cpp).
#pragma once
#include <math.h>
#include <stdint.h>
#include <string>
#include <vector>
#include "letras.h"
#include "logica.h"

namespace charm {

/* La cara de la secretaría tal como la manda la oficina: a color ({ancho, alto, rgba, boca}) o, si la oficina es vieja, en blanco y
   negro ({ancho, alto, bits}). Se guarda ya en el formato de la pantalla, con qué puntos son transparentes y dónde va la boca. */
struct Cara {
  int ancho = 0, alto = 0;
  std::vector<uint16_t> color;
  std::vector<uint8_t> opaco;
  int bocaX = -1, bocaY = -1, bocaAncho = 0;  // -1: la oficina no dijo (no se anima)
  bool hay() const { return ancho > 0 && alto > 0; }
};

/* Lee la respuesta de GET /api/charm/cara?color=1. `tinta` es el color con el que se pinta la cara de blanco y negro. */
inline bool caraDeJson(const std::string& j, Cara& c, uint16_t tinta) {
  Json v;
  if (!leerJson(j, v)) return false;
  int w = (int)v["ancho"].entero(), h = (int)v["alto"].entero();
  if (w <= 0 || h <= 0 || w > 96 || h > 96) return false;
  std::vector<uint8_t> b;
  Cara n; n.ancho = w; n.alto = h; n.color.assign(w * h, 0); n.opaco.assign(w * h, 0);
  if (hexABytes(v["rgba"].texto(), b) && (int)b.size() == w * h * 4) {
    for (int i = 0; i < w * h; i++) { n.color[i] = rgb565(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]); n.opaco[i] = b[i * 4 + 3] > 128; }
  } else if (hexABytes(v["bits"].texto(), b) && (int)b.size() == ((w + 7) / 8) * h) {
    for (int y = 0; y < h; y++)
      for (int x = 0; x < w; x++) if (puntoNegro(b.data(), w, x, y)) { n.color[y * w + x] = tinta; n.opaco[y * w + x] = 1; }
  } else {
    return false;
  }
  const Json& boca = v["boca"];
  int bx = (int)boca["x"].entero(-1), by = (int)boca["y"].entero(-1), ba = (int)boca["ancho"].entero(2);
  if (bx >= 0 && by >= 0 && bx + ba <= w && by + 1 < h && ba > 0 && ba <= 6) { n.bocaX = bx; n.bocaY = by; n.bocaAncho = ba; }
  c = n;
  return true;
}

/* ---------- el texto ---------- */
/* La letra de un carácter (búsqueda binaria); lo que la letra no tiene se ve como «?». */
inline const Glifo* glifoDe(const Letra& l, char32_t c) {
  int a = 0, b = l.cuantos - 1;
  while (a <= b) {
    int m = (a + b) / 2;
    if (l.glifos[m].cp == (uint32_t)c) return &l.glifos[m];
    if (l.glifos[m].cp < (uint32_t)c) a = m + 1; else b = m - 1;
  }
  if (c != U'?') return glifoDe(l, U'?');
  return &l.glifos[0];
}

inline int anchoTexto(const Letra& l, const std::u32string& t) {
  int w = 0;
  for (char32_t c : t) w += glifoDe(l, c)->avance;
  return w;
}
inline int anchoIcono(char32_t c) { return glifoDe(ICONOS, c)->w; }

/* Parte `texto` en renglones que entran en `ancho` puntos (sin cortar palabras, salvo las que no entran solas). */
inline std::vector<std::u32string> envolver(const Letra& l, const std::u32string& texto0, int ancho) {
  std::u32string texto = normalizarTexto(texto0);
  std::vector<std::u32string> r;
  std::u32string linea; int anchoLinea = 0;
  const int espacio = glifoDe(l, U' ')->avance;
  size_t i = 0;
  while (i <= texto.size()) {
    if (i == texto.size() || texto[i] == U'\n') {
      r.push_back(linea); linea.clear(); anchoLinea = 0;
      i++; continue;
    }
    if (texto[i] == U' ') { i++; continue; }
    size_t j = i; while (j < texto.size() && texto[j] != U' ' && texto[j] != U'\n') j++;
    std::u32string pal = texto.substr(i, j - i);
    i = j;
    int ap = anchoTexto(l, pal);
    if (!linea.empty() && anchoLinea + espacio + ap <= ancho) { linea += U' '; linea += pal; anchoLinea += espacio + ap; continue; }
    if (!linea.empty()) { r.push_back(linea); linea.clear(); anchoLinea = 0; }
    while (ap > ancho && pal.size() > 1) {               // una palabra que no entra sola: se corta donde llegue
      size_t k = 1; int w = glifoDe(l, pal[0])->avance;
      while (k < pal.size() && w + glifoDe(l, pal[k])->avance <= ancho) w += glifoDe(l, pal[k++])->avance;
      r.push_back(pal.substr(0, k)); pal = pal.substr(k); ap = anchoTexto(l, pal);
    }
    linea = pal; anchoLinea = ap;
  }
  while (!r.empty() && r.back().empty()) r.pop_back();
  return r;
}

/* El texto cortado con «…» si no entra en `ancho`. */
inline std::u32string cortarConPuntos(const Letra& l, std::u32string t, int ancho) {
  if (anchoTexto(l, t) <= ancho) return t;
  const int p = glifoDe(l, U'…')->avance;
  while (!t.empty() && anchoTexto(l, t) + p > ancho) t.pop_back();
  while (!t.empty() && t.back() == U' ') t.pop_back();
  return t + U"…";
}

inline std::u32string u32(const std::string& s) { return normalizarTexto(decodificar(s)); }

struct Lienzo {
  uint16_t* px; int w, h;
  int cx0 = 0, cy0 = 0, cx1, cy1;                       // recorte: solo se pinta adentro de [cx0, cx1) × [cy0, cy1)
  Lienzo(uint16_t* p, int ancho, int alto) : px(p), w(ancho), h(alto), cx1(ancho), cy1(alto) {}

  void recortar(int x0, int y0, int x1, int y1) { cx0 = x0 < 0 ? 0 : x0; cy0 = y0 < 0 ? 0 : y0; cx1 = x1 > w ? w : x1; cy1 = y1 > h ? h : y1; }
  void sinRecorte() { cx0 = 0; cy0 = 0; cx1 = w; cy1 = h; }

  void punto(int x, int y, uint16_t c) { if (x >= cx0 && y >= cy0 && x < cx1 && y < cy1) px[y * w + x] = c; }
  /* Un punto mezclado con lo que hay: a = 0 (nada) a 256 (tapa). */
  void mezclar(int x, int y, uint16_t c, int a) {
    if (a <= 0 || x < cx0 || y < cy0 || x >= cx1 || y >= cy1) return;
    uint16_t& p = px[y * w + x];
    p = a >= 256 ? c : mezclar565(p, c, a);
  }
  void rect(int x, int y, int ww, int hh, uint16_t c) {
    int x0 = x < cx0 ? cx0 : x, y0 = y < cy0 ? cy0 : y, x1 = x + ww > cx1 ? cx1 : x + ww, y1 = y + hh > cy1 ? cy1 : y + hh;
    for (int j = y0; j < y1; j++) { uint16_t* f = px + j * w; for (int i = x0; i < x1; i++) f[i] = c; }
  }
  void llenar(uint16_t c) { rect(0, 0, w, h, c); }
  /* Un borde de `g` puntos alrededor de toda la pantalla (los avisos). */
  void marco(int g, uint16_t c) { rect(0, 0, w, g, c); rect(0, h - g, w, g, c); rect(0, 0, g, h, c); rect(w - g, 0, g, h, c); }

  /* Un aro (o un círculo lleno, con rIn = 0) con los bordes suavizados; centro en (cx, cy), en puntos con decimales. */
  void anillo(float cx, float cy, float rOut, float rIn, uint16_t c) {
    int y0 = (int)floorf(cy - rOut - 1), y1 = (int)ceilf(cy + rOut + 1);
    for (int y = y0; y <= y1; y++) {
      if (y < cy0 || y >= cy1) continue;
      float dy = y + 0.5f - cy, dy2 = dy * dy;
      if (dy2 > (rOut + 1) * (rOut + 1)) continue;
      float xo = sqrtf(fmaxf(0.f, (rOut + 1) * (rOut + 1) - dy2));
      int x0 = (int)floorf(cx - xo), x1 = (int)ceilf(cx + xo);
      // lo de adentro, lleno sin cuentas: donde el borde exterior está lejos y el interior también
      float li = rOut - 0.75f;
      int inA = 1, inB = 0;
      if (li > 0 && dy2 < li * li) {
        float xi = sqrtf(li * li - dy2);
        inA = (int)ceilf(cx - xi); inB = (int)floorf(cx + xi) - 1;
      }
      int x = x0;
      while (x <= x1) {
        if (rIn <= 0 && x >= inA && x <= inB) {          // el medio del círculo: lleno, sin cuentas
          int a0 = x < cx0 ? cx0 : x, a1 = inB < cx1 ? inB : cx1 - 1;
          for (int k = a0; k <= a1; k++) px[y * w + k] = c;
          x = inB + 1; continue;
        }
        float dx = x + 0.5f - cx, d = sqrtf(dx * dx + dy2);
        float a = fminf(1.f, fmaxf(0.f, rOut - d + 0.5f));
        if (rIn > 0) a *= fminf(1.f, fmaxf(0.f, d - rIn + 0.5f));
        mezclar(x, y, c, (int)(a * 256));
        x++;
      }
    }
  }
  void circulo(float cx, float cy, float r, uint16_t c) { anillo(cx, cy, r, 0, c); }

  /* Un rectángulo con las esquinas redondeadas (radio r) y suavizadas. */
  void rectRedondeado(int x, int y, int ww, int hh, int r, uint16_t c) {
    if (r * 2 > hh) r = hh / 2;
    if (r * 2 > ww) r = ww / 2;
    if (r <= 0) { rect(x, y, ww, hh, c); return; }
    rect(x, y + r, ww, hh - 2 * r, c);
    rect(x + r, y, ww - 2 * r, r, c);
    rect(x + r, y + hh - r, ww - 2 * r, r, c);
    for (int j = 0; j < r; j++)
      for (int i = 0; i < r; i++) {
        float dx = r - (i + 0.5f), dy = r - (j + 0.5f), d = sqrtf(dx * dx + dy * dy);
        int a = (int)(fminf(1.f, fmaxf(0.f, r - d + 0.5f)) * 256);
        mezclar(x + i, y + j, c, a); mezclar(x + ww - 1 - i, y + j, c, a);
        mezclar(x + i, y + hh - 1 - j, c, a); mezclar(x + ww - 1 - i, y + hh - 1 - j, c, a);
      }
  }

  /* Texto con la letra `l`, con el renglón empezando arriba en `y`. Devuelve el ancho. */
  int escribir(const Letra& l, const std::u32string& t, int x, int y, uint16_t c) {
    int pen = x;
    for (char32_t ch : t) {
      const Glifo* g = glifoDe(l, ch);
      if (g->w && g->h && pen + g->x0 < cx1 && pen + g->x0 + g->w > cx0 && y + g->y0 < cy1 && y + g->y0 + g->h > cy0) {
        const uint8_t* d = l.datos + g->off;
        for (int j = 0; j < g->h; j++)
          for (int i = 0; i < g->w; i++) {
            int k = j * g->w + i, v = (d[k >> 1] >> ((k & 1) ? 0 : 4)) & 15;
            if (v) mezclar(pen + g->x0 + i, y + g->y0 + j, c, v == 15 ? 256 : v * 17);
          }
      }
      pen += g->avance;
    }
    return pen - x;
  }
  int escribir(const Letra& l, const std::string& t, int x, int y, uint16_t c) { return escribir(l, u32(t), x, y, c); }
  /* Centrado entre x0 y x1 (cortado con «…» si no entra). */
  void centrado(const Letra& l, const std::string& t, int y, uint16_t c, int x0 = 0, int x1 = -1) {
    if (x1 < 0) x1 = w;
    std::u32string u = cortarConPuntos(l, u32(t), x1 - x0);
    escribir(l, u, x0 + (x1 - x0 - anchoTexto(l, u)) / 2, y, c);
  }
  /* Un párrafo que se parte en renglones de `ancho`; como mucho `maxRenglones` (el último, con «…» si sobra). Devuelve el alto. */
  int parrafo(const Letra& l, const std::string& t, int x, int y, int ancho, int maxRenglones, int interlinea, uint16_t c, bool centrar = false) {
    std::vector<std::u32string> r = envolver(l, u32(t), ancho);
    if ((int)r.size() > maxRenglones) {
      r.resize(maxRenglones);
      r.back() = cortarConPuntos(l, r.back() + U" …", ancho);
    }
    for (size_t i = 0; i < r.size(); i++) {
      int xx = centrar ? x + (ancho - anchoTexto(l, r[i])) / 2 : x;
      escribir(l, r[i], xx, y + (int)i * interlinea, c);
    }
    return (int)r.size() * interlinea;
  }
  void icono(char32_t cual, int x, int y, uint16_t c) { escribir(ICONOS, std::u32string(1, cual), x, y, c); }
  /* Un ícono centrado en (cx, cy). */
  void iconoEn(char32_t cual, int cx, int cy, uint16_t c) { const Glifo* g = glifoDe(ICONOS, cual); icono(cual, cx - g->w / 2, cy - g->h / 2, c); }

  /* Las filas de y0 a y1 se van fundiendo con `fondo`: tapadas del todo arriba (`arriba`) o abajo, y sin tocar del otro lado
     (el texto que se pierde debajo de la barra de la charla). */
  void desvanecer(int y0, int y1, uint16_t fondo, bool arriba) {
    for (int y = y0; y < y1; y++) {
      if (y < cy0 || y >= cy1) continue;
      int a = (y1 - y) * 256 / (y1 - y0);
      if (!arriba) a = 256 - a;
      uint16_t* f = px + y * w;
      for (int x = cx0; x < cx1; x++) f[x] = mezclar565(f[x], fondo, a);
    }
  }

  /* La cara agrandada k veces, con su esquina de arriba a la izquierda en (x, y), recortada en el círculo de centro (ccx, ccy) y radio
     rc (la foto redonda de un contacto). `boca`: 0 cerrada, 1 entreabierta, 2 abierta (mientras habla). */
  void cara(const Cara& c, int x, int y, int k, int ccx, int ccy, int rc, int boca = 0) {
    static const uint16_t BOCA = hex565(0x5a2a26);
    for (int j = 0; j < c.alto; j++)
      for (int i = 0; i < c.ancho; i++) {
        uint16_t col;
        bool enBoca = boca > 0 && c.bocaX >= 0 && i >= c.bocaX && i < c.bocaX + c.bocaAncho && (j == c.bocaY || (boca > 1 && j == c.bocaY + 1));
        if (enBoca) col = BOCA;
        else if (c.opaco[j * c.ancho + i]) col = c.color[j * c.ancho + i];
        else continue;
        for (int dy = 0; dy < k; dy++)
          for (int dx = 0; dx < k; dx++) {
            int px_ = x + i * k + dx, py_ = y + j * k + dy, ex = px_ - ccx, ey = py_ - ccy;
            if (ex * ex + ey * ey <= rc * rc) punto(px_, py_, col);
          }
      }
  }

  /* La batería: 24 × 12 con su borne, y de 0 a 4 rayitas adentro. */
  void bateria(int x, int y, int pct, uint16_t borde, uint16_t relleno, uint16_t fondo) {
    rectRedondeado(x, y, 22, 12, 3, borde); rectRedondeado(x + 2, y + 2, 18, 8, 2, fondo);
    rect(x + 22, y + 4, 2, 4, borde);
    for (int i = 0; i < rayasBateria(pct); i++) rect(x + 4 + i * 4, y + 4, 3, 4, relleno);
  }
};

}  // namespace charm
