// Dibujar en la memoria de la pantalla (RGB565, un uint16_t por punto): rectángulos, círculos, texto con la letra de 5×7 agrandada,
// la cara de la secretaría y el ícono de la batería. No toca hardware: se prueba y se mira en la compu (test/vista.cpp).
#pragma once
#include <stdint.h>
#include <string>
#include <vector>
#include "fuente.h"
#include "logica.h"

namespace charm {

/* La cara de la secretaría tal como la manda la oficina: a color ({ancho, alto, rgba}) o, si la oficina es vieja, en blanco y negro
   ({ancho, alto, bits}). Se guarda ya en el formato de la pantalla, con qué puntos son transparentes. */
struct Cara {
  int ancho = 0, alto = 0;
  std::vector<uint16_t> color;
  std::vector<uint8_t> opaco;
  bool hay() const { return ancho > 0 && alto > 0; }
};

/* Lee la respuesta de GET /api/charm/cara?color=1. `tinta` es el color con el que se pinta la cara de blanco y negro. */
inline bool caraDeJson(const std::string& j, Cara& c, uint16_t tinta) {
  int w = 0, h = 0; std::string hex; std::vector<uint8_t> b;
  if (!jsonEntero(j, "ancho", w) || !jsonEntero(j, "alto", h) || w <= 0 || h <= 0 || w > 96 || h > 96) return false;
  Cara n; n.ancho = w; n.alto = h; n.color.assign(w * h, 0); n.opaco.assign(w * h, 0);
  if (jsonTexto(j, "rgba", hex) && hexABytes(hex, b) && (int)b.size() == w * h * 4) {
    for (int i = 0; i < w * h; i++) { n.color[i] = rgb565(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]); n.opaco[i] = b[i * 4 + 3] > 128; }
  } else if (jsonTexto(j, "bits", hex) && hexABytes(hex, b) && (int)b.size() == ((w + 7) / 8) * h) {
    for (int y = 0; y < h; y++)
      for (int x = 0; x < w; x++) if (puntoNegro(b.data(), w, x, y)) { n.color[y * w + x] = tinta; n.opaco[y * w + x] = 1; }
  } else {
    return false;
  }
  c = n;
  return true;
}

struct Lienzo {
  uint16_t* px; int w, h;
  int cx0 = 0, cy0 = 0, cx1, cy1;                       // recorte: solo se pinta adentro de [cx0, cx1) × [cy0, cy1)
  Lienzo(uint16_t* p, int ancho, int alto) : px(p), w(ancho), h(alto), cx1(ancho), cy1(alto) {}

  void recortar(int x0, int y0, int x1, int y1) { cx0 = x0 < 0 ? 0 : x0; cy0 = y0 < 0 ? 0 : y0; cx1 = x1 > w ? w : x1; cy1 = y1 > h ? h : y1; }
  void sinRecorte() { cx0 = 0; cy0 = 0; cx1 = w; cy1 = h; }

  void punto(int x, int y, uint16_t c) { if (x >= cx0 && y >= cy0 && x < cx1 && y < cy1) px[y * w + x] = c; }
  void rect(int x, int y, int ww, int hh, uint16_t c) {
    int x0 = x < cx0 ? cx0 : x, y0 = y < cy0 ? cy0 : y, x1 = x + ww > cx1 ? cx1 : x + ww, y1 = y + hh > cy1 ? cy1 : y + hh;
    for (int j = y0; j < y1; j++) { uint16_t* f = px + j * w; for (int i = x0; i < x1; i++) f[i] = c; }
  }
  void llenar(uint16_t c) { rect(0, 0, w, h, c); }

  /* Un círculo lleno de radio r. */
  void circulo(int cx, int cy, int r, uint16_t c) {
    for (int dy = -r; dy <= r; dy++) {
      int dx = 0; while ((dx + 1) * (dx + 1) + dy * dy <= r * r) dx++;
      rect(cx - dx, cy + dy, 2 * dx + 1, 1, c);
    }
  }
  /* Un rectángulo con las esquinas redondeadas (radio r). */
  void rectRedondeado(int x, int y, int ww, int hh, int r, uint16_t c) {
    if (r * 2 > hh) r = hh / 2;
    if (r * 2 > ww) r = ww / 2;
    rect(x, y + r, ww, hh - 2 * r, c);
    for (int j = 0; j < r; j++) {
      int dy = r - j, dx = 0; while ((dx + 1) * (dx + 1) + dy * dy <= r * r) dx++;
      int in = r - dx;
      rect(x + in, y + j, ww - 2 * in, 1, c);
      rect(x + in, y + hh - 1 - j, ww - 2 * in, 1, c);
    }
  }

  /* Texto con la letra de 5×7 agrandada `e` veces (cada letra mide 6e × 9e). */
  void texto(const std::u32string& t, int x, int y, int e, uint16_t c) {
    for (size_t i = 0; i < t.size(); i++) {
      int gx = x + (int)i * GLIFO_ANCHO * e;
      if (gx >= cx1 || gx + GLIFO_ANCHO * e <= cx0 || y >= cy1 || y + GLIFO_ALTO * e <= cy0) continue;
      dibujarGlifo(t[i], gx, y, 1, [&](int px_, int py_) { rect(gx + (px_ - gx) * e, y + (py_ - y) * e, e, e, c); });
    }
  }
  void texto(const std::string& t, int x, int y, int e, uint16_t c) { texto(normalizarTexto(decodificar(t)), x, y, e, c); }
  static int anchoTexto(size_t letras, int e) { return letras ? (int)letras * GLIFO_ANCHO * e - e : 0; }
  /* Texto centrado a lo ancho; si no entra, se corta. */
  void textoCentrado(const std::string& t, int y, int e, uint16_t c) {
    std::u32string u = normalizarTexto(decodificar(t));
    size_t cabe = (size_t)((w - 8) / (GLIFO_ANCHO * e));
    if (u.size() > cabe) u = u.substr(0, cabe);
    texto(u, (w - anchoTexto(u.size(), e)) / 2, y, e, c);
  }

  /* La cara agrandada k veces, con su esquina de arriba a la izquierda en (x, y). Si se da un círculo (rc > 0), solo se pinta lo que cae
     adentro (la cara queda como la foto redonda de un contacto). */
  void cara(const Cara& c, int x, int y, int k, int ccx = 0, int ccy = 0, int rc = 0) {
    for (int j = 0; j < c.alto; j++)
      for (int i = 0; i < c.ancho; i++) {
        if (!c.opaco[j * c.ancho + i]) continue;
        uint16_t col = c.color[j * c.ancho + i];
        if (!rc) { rect(x + i * k, y + j * k, k, k, col); continue; }
        for (int dy = 0; dy < k; dy++)
          for (int dx = 0; dx < k; dx++) {
            int px_ = x + i * k + dx, py_ = y + j * k + dy, ex = px_ - ccx, ey = py_ - ccy;
            if (ex * ex + ey * ey <= rc * rc) punto(px_, py_, col);
          }
      }
  }

  /* Un ícono de 16 × 16 (iconos.h) agrandado k veces. */
  void icono(const uint16_t* f, int x, int y, int k, uint16_t c) {
    for (int fila = 0; fila < 16; fila++)
      for (int col = 0; col < 16; col++)
        if ((f[fila] >> (15 - col)) & 1) rect(x + col * k, y + fila * k, k, k, c);
  }

  /* La batería: 24 × 12 con su borne, y de 0 a 4 rayitas adentro. */
  void bateria(int x, int y, int pct, uint16_t borde, uint16_t relleno) {
    rect(x, y, 22, 2, borde); rect(x, y + 10, 22, 2, borde); rect(x, y, 2, 12, borde); rect(x + 20, y, 2, 12, borde);
    rect(x + 22, y + 3, 2, 6, borde);
    for (int i = 0; i < rayasBateria(pct); i++) rect(x + 4 + i * 4, y + 4, 3, 4, relleno);
  }
};

}  // namespace charm
