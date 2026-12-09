// Las pantallas del charm (240 × 284, tema oscuro con los colores de la app). Cada función dibuja la pantalla entera en el lienzo; el
// programa decide cuándo mandarla a la pantalla. Sin hardware: test/vista.cpp las dibuja en la compu para verlas.
// Poca cosa por pantalla: la cara y una línea de estado; el resto aparece cuando hace falta.
#pragma once
#include <string>
#include <vector>
#include "dibujo.h"
#include "iconos.h"

namespace charm {

static const int ANCHO = 240, ALTO = 284;

/* Los colores del tema oscuro de la app (oficina/ui/estilo.css). */
namespace tema {
static const uint16_t FONDO = hex565(0x19191b), PANEL = hex565(0x232326), LINEA = hex565(0x333337);
static const uint16_t TEXTO = hex565(0xf1f1f2), SUAVE = hex565(0xa3a3a8), TENUE = hex565(0x75757b);
static const uint16_t PELIGRO = hex565(0xe0675d), PELIGRO_SUAVE = hex565(0x3a2220), OK = hex565(0x6cbf80), AVISO = hex565(0xe0a84a);
static const uint16_t PREGUNTA = hex565(0x7fb0ea);   // lo que dijo la persona, arriba de la respuesta
}

static const int E = 2;                                       // la letra, ×2: 12 × 18 por letra
static const int MARGEN = 12;
static const int COLS = (ANCHO - 2 * MARGEN) / (GLIFO_ANCHO * E);   // 18
static const int ALTO_RENGLON = GLIFO_ALTO * E + 3;           // 21
static const int ALTO_BARRA = 38;                             // la barra de arriba (nombre y batería)

/* Lo que se muestra arriba en todas las pantallas. */
struct Cabecera {
  std::string titulo;
  uint16_t color = tema::TEXTO;
  int bateria = -1;          // porcentaje; -1 = sin batería (solo USB): no se dibuja
  bool cargando = false;
};

inline void barra(Lienzo& l, const Cabecera& c) {
  std::u32string t = normalizarTexto(decodificar(c.titulo));
  const int cabe = c.bateria >= 0 ? COLS - 3 : COLS;
  if ((int)t.size() > cabe) t = t.substr(0, cabe - 1) + U"...";
  if ((int)t.size() > cabe) t = t.substr(0, cabe);
  l.texto(t, MARGEN, 11, E, c.color);
  if (c.bateria >= 0) l.bateria(ANCHO - MARGEN - 24, 14, c.bateria, c.cargando ? tema::OK : tema::SUAVE, c.cargando ? tema::OK : c.bateria < 13 ? tema::PELIGRO : tema::SUAVE);
}

/* La cara en su círculo; sin cara, la inicial del nombre. */
inline void caraEnCirculo(Lienzo& l, const Cara& cara, const std::string& nombre, int cx, int cy, int r) {
  l.circulo(cx, cy, r, tema::PANEL);
  if (cara.hay()) {
    int k = (2 * r) / cara.ancho; if (k < 1) k = 1;
    // el busto un poco más abajo del centro: la cabeza queda en el medio y los hombros los corta el círculo
    l.cara(cara, cx - cara.ancho * k / 2, cy - cara.alto * k / 2 + k, k, cx, cy, r);
  } else {
    std::u32string u = normalizarTexto(decodificar(nombre.empty() ? std::string("?") : nombre));
    std::u32string ini(1, u.empty() ? U'?' : u[0]);
    int e = r / 9; if (e < 2) e = 2;
    l.texto(ini, cx - Lienzo::anchoTexto(1, e) / 2, cy - GLIFO_ALTO * e / 2, e, tema::SUAVE);
  }
}

/* ---------- el menú: la secretaría esperando ---------- */
struct Menu {
  Cabecera cab;
  Cara cara;
  std::string estado;          // «charla nueva», «charla en curso: 2»
  uint16_t colorEstado = tema::SUAVE;   // recién cambió (charla nueva, muy corto): se ve en color un momento
  std::string ayuda = "Mantené y hablá";
};

inline void pantallaMenu(Lienzo& l, const Menu& m) {
  l.llenar(tema::FONDO);
  barra(l, m.cab);
  caraEnCirculo(l, m.cara, m.cab.titulo, ANCHO / 2, 130, 90);
  l.textoCentrado(m.estado, 234, E, m.colorEstado);
  if (!m.ayuda.empty()) l.textoCentrado(m.ayuda, 258, E, tema::TENUE);
}

/* ---------- grabando ---------- */
struct Grabando {
  Cabecera cab;                // título «Escuchando»
  uint32_t ms = 0;             // lo que lleva
  int nivel = 0;               // 0 a 100: qué tan fuerte suena ahora
  bool conDedo = true;         // se graba manteniendo apretado (si no, se empezó con BOOT)
  bool cancelaria = false;     // con el dedo: ya se deslizó lo suficiente para cancelar al soltar
};

inline void pantallaGrabando(Lienzo& l, const Grabando& g) {
  l.llenar(tema::FONDO);
  Cabecera c = g.cab; c.color = tema::PELIGRO;
  barra(l, c);
  const int cx = ANCHO / 2, cy = 118;
  const uint16_t rojo = g.cancelaria ? tema::TENUE : tema::PELIGRO;
  l.circulo(cx, cy, 54 + g.nivel * 22 / 100, g.cancelaria ? tema::PANEL : tema::PELIGRO_SUAVE);   // el anillo crece con la voz
  l.circulo(cx, cy, 50, rojo);
  l.icono(ICONO_MIC, cx - 24, cy - 26, 3, tema::TEXTO);
  l.textoCentrado(minSeg(g.ms), 202, 3, tema::TEXTO);
  if (g.conDedo) {
    if (g.cancelaria) l.textoCentrado("Soltá: cancelar", 250, E, tema::PELIGRO);
    else { l.textoCentrado("Soltá: enviar", 238, E, tema::SUAVE); l.textoCentrado("Deslizá: cancelar", 260, E, tema::TENUE); }
  } else {
    l.textoCentrado("Tocá: enviar", 238, E, tema::SUAVE);
    l.textoCentrado("PWR: cancelar", 260, E, tema::TENUE);
  }
}

/* ---------- pensando (esperando la respuesta) ---------- */
struct Pensando {
  Cabecera cab;
  Cara cara;
  uint32_t ms = 0;             // para la animación de los puntitos
};

inline void pantallaPensando(Lienzo& l, const Pensando& p) {
  l.llenar(tema::FONDO);
  barra(l, p.cab);
  caraEnCirculo(l, p.cara, p.cab.titulo, ANCHO / 2, 122, 78);
  // tres puntitos que se encienden de a uno
  const int fase = (int)(p.ms / 300) % 4;
  for (int i = 0; i < 3; i++) l.circulo(ANCHO / 2 - 24 + i * 24, 222, 6, i < fase ? tema::TEXTO : tema::LINEA);
  l.textoCentrado("Tocá: cancelar", 258, E, tema::TENUE);
}

/* ---------- la respuesta, que se desplaza con el dedo ---------- */
struct Renglon { std::u32string texto; uint16_t color; };

/* Arma los renglones de la respuesta: lo que entendió de lo que dijiste (en azul, como la burbuja propia del chat) y la respuesta. */
inline std::vector<Renglon> renglones(const std::string& pregunta, const std::string& respuesta) {
  std::vector<Renglon> r;
  if (!pregunta.empty()) {
    auto pp = paginar(decodificar(pregunta), COLS, 1 << 20);
    for (auto& t : pp[0]) r.push_back({t, tema::PREGUNTA});
    r.push_back({U"", tema::TEXTO});
  }
  auto pr = paginar(decodificar(respuesta), COLS, 1 << 20);
  for (auto& t : pr[0]) r.push_back({t, tema::TEXTO});
  return r;
}

static const int ARRIBA_TEXTO = ALTO_BARRA + 6, ALTO_VENTANA = ALTO - ARRIBA_TEXTO - 6;
inline int altoRenglones(const std::vector<Renglon>& r) { return (int)r.size() * ALTO_RENGLON; }

struct Respuesta {
  Cabecera cab;
  std::vector<Renglon> lineas;
  int desplazado = 0;          // cuánto se bajó (Desplazamiento::y)
};

inline void pantallaRespuesta(Lienzo& l, const Respuesta& r) {
  l.llenar(tema::FONDO);
  barra(l, r.cab);
  l.recortar(0, ARRIBA_TEXTO, ANCHO, ARRIBA_TEXTO + ALTO_VENTANA);
  const int primero = r.desplazado / ALTO_RENGLON;
  for (int i = primero; i < (int)r.lineas.size(); i++) {
    int y = ARRIBA_TEXTO + i * ALTO_RENGLON - r.desplazado;
    if (y >= ARRIBA_TEXTO + ALTO_VENTANA) break;
    l.texto(r.lineas[i].texto, MARGEN, y, E, r.lineas[i].color);
  }
  l.sinRecorte();
  // la barrita de la derecha, si no entra todo
  const int alto = altoRenglones(r.lineas);
  if (alto > ALTO_VENTANA) {
    int h = ALTO_VENTANA * ALTO_VENTANA / alto; if (h < 20) h = 20;
    int y = ARRIBA_TEXTO + (ALTO_VENTANA - h) * r.desplazado / (alto - ALTO_VENTANA);
    l.rectRedondeado(ANCHO - 5, y, 3, h, 1, tema::LINEA);
  }
}

/* ---------- un mensaje: errores, configurar, conectando ---------- */
struct Mensaje {
  Cabecera cab;
  std::string cuerpo;
  std::string pie;
};

inline void pantallaMensaje(Lienzo& l, const Mensaje& m) {
  l.llenar(tema::FONDO);
  barra(l, m.cab);
  auto p = paginar(decodificar(m.cuerpo), COLS, (ALTO - ALTO_BARRA - 50) / ALTO_RENGLON);
  for (size_t i = 0; i < p[0].size(); i++) l.texto(p[0][i], MARGEN, ALTO_BARRA + 14 + (int)i * ALTO_RENGLON, E, tema::TEXTO);
  if (!m.pie.empty()) l.textoCentrado(m.pie, 258, E, tema::TENUE);
}

}  // namespace charm
