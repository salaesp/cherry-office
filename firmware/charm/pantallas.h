// Las pantallas del charm (240 × 284, tema oscuro con los colores de la app). Cada función dibuja la pantalla entera en el lienzo a
// partir de lo que hay que mostrar; el programa decide cuándo mandarla a la pantalla. Sin hardware: test/vista.cpp las dibuja en la
// compu para verlas.
// Una cosa por pantalla, letra grande y como mucho dos botones. Tres pantallas que se recorren de costado (Charla · Inicio · Para vos);
// lo demás (escuchar, pensar, la llamada, un aviso, las charlas, los ajustes) aparece encima cuando hace falta. Al lado de los dos
// botones del costado, la pantalla dice qué hace cada uno (las guías); ese costado queda libre de texto.
#pragma once
#include <string>
#include <vector>
#include "dibujo.h"

namespace charm {

static const int ANCHO = 240, ALTO = 284;

/* Los colores del tema oscuro de la app (oficina/ui/estilo.css). */
namespace tema {
static const uint16_t FONDO = hex565(0x19191b), PANEL = hex565(0x232326), PANEL2 = hex565(0x2e2e32), LINEA = hex565(0x333337);
static const uint16_t TEXTO = hex565(0xf1f1f2), SUAVE = hex565(0xa3a3a8), TENUE = hex565(0x75757b);
static const uint16_t OK = hex565(0x6cbf80), SOBRE_OK = hex565(0x0f1f12), PELIGRO = hex565(0xe0675d), PELIGRO_SUAVE = hex565(0x3a2220);
static const uint16_t AVISO = hex565(0xe0a84a), INFO = hex565(0x7fb0ea), INFO_SUAVE = hex565(0x1f2b3a), YO = hex565(0x3a5778);
}

static const int MARGEN = 16;
enum Pagina { P_CHARLA = 0, P_INICIO = 1, P_PARA_VOS = 2 };

struct Rect {
  int x = 0, y = 0, w = 0, h = 0;
  bool dentro(int px, int py) const { return w > 0 && px >= x && py >= y && px < x + w && py < y + h; }
};

/* ---------- los botones del costado ---------- */
/* Dónde están los dos botones de la placa (BOOT, el de hablar, y PWR): de qué lado y cuál va arriba. Se cambia en Ajustes. */
struct Botonera { bool izquierda = false, bootAbajo = false; };
inline Botonera& botonera() { static Botonera b; return b; }
/* La altura de cada botón en el borde de la pantalla. */
static const Rect BANDA_ARRIBA = {0, 84, 0, 46}, BANDA_ABAJO = {0, 168, 0, 34};
/* Lo que ocupan las guías desde el borde: el texto de las pantallas va entre izq() y der(). */
static const int GUIA_LUGAR = 66;
inline int izq() { return botonera().izquierda ? GUIA_LUGAR : MARGEN; }
inline int der() { return botonera().izquierda ? ANCHO - MARGEN : ANCHO - GUIA_LUGAR; }
/* Dónde está la guía de PWR, y los bordes del texto en una franja (de y a y + h): si no la cruza, a todo el ancho (en las pantallas
   que solo usan PWR). */
inline const Rect& bandaPwr() { return botonera().bootAbajo ? BANDA_ARRIBA : BANDA_ABAJO; }
inline bool cruzaPwr(int y, int h) { const Rect& b = bandaPwr(); return y < b.y + b.h && y + h > b.y; }
inline int izqLibre(int y, int h) { return cruzaPwr(y, h) ? izq() : MARGEN; }
inline int derLibre(int y, int h) { return cruzaPwr(y, h) ? der() : ANCHO - MARGEN; }
/* El centro de lo que va en el medio (la cara): un poco corrido hacia el lado sin guías. */
inline int centroX() { return botonera().izquierda ? ANCHO / 2 + 14 : ANCHO / 2 - 14; }

/* Qué hace cada botón en esta pantalla (vacío: nada, no se dibuja). `colorBoot`: la raya de BOOT en otro color (rojo mientras escucha). */
struct Guias { std::string boot, pwr; uint16_t colorBoot = 0; };
inline void guias(Lienzo& l, const Guias& g) {
  const Botonera& b = botonera();
  for (int k = 0; k < 2; k++) {
    const std::string& t = k == 0 ? g.boot : g.pwr;
    if (t.empty()) continue;
    const Rect& banda = (k == 0) != b.bootAbajo ? BANDA_ARRIBA : BANDA_ABAJO;
    const uint16_t raya = k == 0 ? (g.colorBoot ? g.colorBoot : tema::INFO) : tema::TENUE;
    const int h = banda.h - 16;
    l.rectRedondeado(b.izquierda ? 2 : ANCHO - 5, banda.y + 8, 3, h, 1, raya);
    std::u32string u = cortarConPuntos(GUIA, u32(t), GUIA_LUGAR - 6);
    const int w = anchoTexto(GUIA, u), x = b.izquierda ? 10 : ANCHO - 10 - w;
    l.escribir(GUIA, u, x, banda.y + (banda.h - GUIA.alto) / 2, k == 0 && g.colorBoot ? tema::TEXTO : tema::SUAVE);
  }
}

/* ---------- piezas que se repiten ---------- */
inline void puntos(Lienzo& l, int pagina) {
  int x = ANCHO / 2 - 20;
  for (int i = 0; i < 3; i++) {
    int ancho = i == pagina ? 16 : 6;
    l.rectRedondeado(x, ALTO - 16, ancho, 6, 3, i == pagina ? tema::TEXTO : tema::LINEA);
    x += ancho + 6;
  }
}

/* La batería, solo cuando hay algo que decir: baja o cargando. */
inline void bateriaSiHace(Lienzo& l, int bateria, bool cargando) {
  if (bateria < 0 || (!cargando && bateria >= 20)) return;
  uint16_t c = cargando ? tema::OK : tema::PELIGRO;
  l.bateria(ANCHO - 14 - 24, 16, bateria, c, c, tema::FONDO);
}

/* La cara en su círculo, con un aro de color (el estado: rojo escucha, azul piensa, verde habla); sin cara, la inicial del nombre. */
inline void caraEnCirculo(Lienzo& l, const Cara& cara, const std::string& nombre, int cx, int cy, int r, uint16_t aro = 0, int boca = 0) {
  if (aro) l.anillo(cx, cy, r + 10, r + 5, aro);
  l.circulo(cx, cy, r, tema::PANEL);
  if (cara.hay()) {
    int k = (2 * r) / cara.ancho; if (k < 1) k = 1;
    // el busto un poco más abajo del centro: la cabeza queda en el medio y los hombros los corta el círculo
    l.cara(cara, cx - cara.ancho * k / 2, cy - cara.alto * k / 2 + k, k, cx, cy, r, boca);
  } else {
    std::u32string u = u32(nombre.empty() ? std::string("?") : nombre);
    std::u32string ini(1, u.empty() ? U'?' : u[0]);
    const Letra& le = r >= 40 ? TITULO : CHICA;
    l.escribir(le, ini, cx - anchoTexto(le, ini) / 2, cy - le.alto / 2, tema::SUAVE);
  }
}

/* Lo que dijiste vos: chico, en una burbuja azul a la derecha (como en el chat de la app). Devuelve el alto. */
inline int burbujaTuya(Lienzo& l, const std::string& t, int y, int maxRenglones = 3) {
  const int anchoMax = der() - izq() - 30, pad = 10;
  std::vector<std::u32string> r = envolver(MEDIA, u32(t), anchoMax - 2 * pad);
  if ((int)r.size() > maxRenglones) { r.resize(maxRenglones); r.back() = cortarConPuntos(MEDIA, r.back() + U" …", anchoMax - 2 * pad); }
  int ancho = 0; for (auto& x : r) ancho = std::max(ancho, anchoTexto(MEDIA, x));
  const int inter = 21, alto = (int)r.size() * inter + 10, x = der() - ancho - 2 * pad;
  l.rectRedondeado(x, y, ancho + 2 * pad, alto, 13, tema::YO);
  for (size_t i = 0; i < r.size(); i++) l.escribir(MEDIA, r[i], x + pad, y + 4 + (int)i * inter, tema::TEXTO);
  return alto;
}

/* ---------- botones ---------- */
struct Boton {
  std::string texto;
  bool fuerte = false;          // el verde (la acción principal)
  char32_t icono = 0;
};
static const int ALTO_BOTON = 56;
/* Dónde van `n` botones (1 o 2) con la fila en `y`. */
inline Rect rectBoton(int n, int i, int y) {
  const int x0 = 12, ancho = ANCHO - 2 * x0, sep = 8;
  if (n <= 1) return {x0, y, ancho, ALTO_BOTON};
  int w = (ancho - sep) / 2;
  return {x0 + i * (w + sep), y, w, ALTO_BOTON};
}
inline void boton(Lienzo& l, const Boton& b, const Rect& r) {
  l.rectRedondeado(r.x, r.y, r.w, r.h, 18, b.fuerte ? tema::OK : tema::PANEL2);
  const uint16_t c = b.fuerte ? tema::SOBRE_OK : tema::TEXTO;
  std::u32string t = cortarConPuntos(BOTON, u32(b.texto), r.w - 16 - (b.icono ? 28 : 0));
  int w = anchoTexto(BOTON, t) + (b.icono ? 28 : 0), x = r.x + (r.w - w) / 2;
  if (b.icono) { l.icono(b.icono, x, r.y + (r.h - 24) / 2, c); x += 28; }
  l.escribir(BOTON, t, x, r.y + (r.h - BOTON.alto) / 2, c);
}

/* Un cartelito abajo, encima de lo que haya («Cancelado», «Listo, se lo mandé»), con un botón opcional a la derecha («Deshacer»).
   y: dónde va (por defecto, abajo; encima de una tarjeta, filaBotones). Devuelve dónde quedó el botón. */
inline Rect cartel(Lienzo& l, const std::string& texto, const std::string& accion = "", uint16_t color = tema::TEXTO, int y = -1) {
  if (y < 0) y = ALTO - 16 - 6 - ALTO_BOTON;
  l.rect(0, y - 4, ANCHO, ALTO_BOTON + 8, tema::FONDO);   // tapa lo que hubiera ahí (los botones de la tarjeta)
  l.rectRedondeado(12, y, ANCHO - 24, ALTO_BOTON, 18, tema::PANEL2);
  Rect r;
  if (!accion.empty()) {
    int w = anchoTexto(BOTON, u32(accion)) + 24;
    r = {ANCHO - 12 - w, y, w, ALTO_BOTON};
    l.escribir(BOTON, accion, r.x + 12, y + (ALTO_BOTON - BOTON.alto) / 2, tema::INFO);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(texto), r.x - 24 - 2), 24, y + (ALTO_BOTON - MEDIA.alto) / 2, color);
  } else {
    l.centrado(MEDIA, texto, y + (ALTO_BOTON - MEDIA.alto) / 2, color, 24, ANCHO - 24);
  }
  return r;
}

/* ---------- Inicio: la hora, la secretaría y una sola línea ---------- */
struct Inicio {
  std::string hora;             // «10:42»; vacío si todavía no se sabe (se muestra el nombre)
  std::string nombre;
  Cara cara;
  std::string linea;            // «3 para vos», «15:00 · Reunión con Juli», «Sin conexión»; vacío: nada
  uint16_t colorPunto = 0;      // el puntito de la línea (0: sin puntito)
  int bateria = -1; bool cargando = false;
};
static const int INICIO_CY = 124, INICIO_R = 60;
inline int inicioCX() { return centroX(); }
static const Rect INICIO_LINEA = {20, 202, ANCHO - 40, 42};
static const Rect INICIO_TUERCA = {4, 4, 48, 48};   // los ajustes (arriba a la izquierda)

inline void pantallaInicio(Lienzo& l, const Inicio& v) {
  l.llenar(tema::FONDO);
  if (!v.hora.empty()) l.centrado(HORA, v.hora, 10, tema::TEXTO);
  else l.centrado(TITULO, v.nombre, 18, tema::TEXTO);
  bateriaSiHace(l, v.bateria, v.cargando);
  l.circulo(MARGEN + 13, 26, 15, tema::PANEL);
  l.icono(I_TUERCA, MARGEN + 3, 16, tema::SUAVE);
  caraEnCirculo(l, v.cara, v.nombre, inicioCX(), INICIO_CY, INICIO_R);
  if (!v.linea.empty()) {
    std::u32string t = cortarConPuntos(MEDIA, u32(v.linea), INICIO_LINEA.w - 40);
    int w = anchoTexto(MEDIA, t) + 32 + (v.colorPunto ? 17 : 0), x = (ANCHO - w) / 2, y = INICIO_LINEA.y;
    l.rectRedondeado(x, y, w, 40, 20, tema::PANEL2);
    int tx = x + 16;
    if (v.colorPunto) { l.circulo(tx + 4.5f, y + 20, 4.5f, v.colorPunto); tx += 17; }
    l.escribir(MEDIA, t, tx, y + (40 - MEDIA.alto) / 2, tema::TEXTO);
  }
  puntos(l, P_INICIO);
}

/* ---------- la tarjeta: Para vos, avisos, preguntas de sí o no y lo demás que se contesta con un toque ---------- */
struct Tarjeta {
  std::string rotulo;           // arriba a la izquierda: «Finanzas», «Juli», «Recordatorio · 17:00»
  std::string indice;           // arriba a la derecha: «1 de 3»
  std::string titulo;           // grande; vacío: el texto va en letra de leer (un mensaje de la secretaría)
  std::string detalle;
  std::vector<Boton> botones;   // 0 a 2
  uint16_t colorRotulo = tema::SUAVE;
  uint16_t marco = 0;           // un borde de color (los avisos)
  bool conCara = false;         // la cara chiquita al lado del rótulo (lo que pregunta la secretaría)
  Cara cara;
  int pagina = -1;              // con los puntitos de las pantallas (Para vos); -1: encima de todo
};
inline int filaBotones(const Tarjeta& t) { return ALTO - (t.pagina >= 0 ? 28 : 14) - ALTO_BOTON; }
inline Rect rectBotonTarjeta(const Tarjeta& t, int i) { return rectBoton((int)t.botones.size(), i, filaBotones(t)); }

inline void pantallaTarjeta(Lienzo& l, const Tarjeta& t) {
  l.llenar(tema::FONDO);
  if (t.marco) l.marco(3, t.marco);
  int x = MARGEN, y = 16;
  if (t.conCara) { caraEnCirculo(l, t.cara, t.rotulo, x + 14, y + 10, 14); x += 36; }
  int anchoIndice = t.indice.empty() ? 0 : anchoTexto(CHICA, u32(t.indice));
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.rotulo), ANCHO - MARGEN - x - anchoIndice - 10), x, y + (t.conCara ? 1 : 0), t.colorRotulo);
  if (anchoIndice) l.escribir(CHICA, t.indice, ANCHO - MARGEN - anchoIndice, y, tema::TENUE);
  const int abajo = t.botones.empty() ? ALTO - 20 : filaBotones(t) - 10;
  y = 48;
  if (!t.titulo.empty()) {
    int maxR = t.detalle.empty() ? 4 : 2;
    y += l.parrafo(TITULO, t.titulo, izq(), y, der() - izq(), maxR, 29, tema::TEXTO) + 6;
    int cabe = (abajo - y) / 22;
    if (cabe > 0 && !t.detalle.empty()) l.parrafo(MEDIA, t.detalle, izq(), y, der() - izq(), cabe, 22, tema::SUAVE);
  } else {
    int cabe = (abajo - y) / 25;
    if (cabe > 0) l.parrafo(CUERPO, t.detalle, izq(), y, der() - izq(), cabe, 25, tema::TEXTO);
  }
  for (size_t i = 0; i < t.botones.size() && i < 2; i++) boton(l, t.botones[i], rectBotonTarjeta(t, (int)i));
  if (t.pagina >= 0) puntos(l, t.pagina);
}

/* Para vos sin nada. */
inline void pantallaNadaParaVos(Lienzo& l) {
  l.llenar(tema::FONDO);
  // entre las guías (130 a 168) y debajo de ellas: a todo el ancho
  l.centrado(TITULO, "Nada para vos", 134, tema::TEXTO);
  l.parrafo(MEDIA, "Cuando algo te espere, aparece acá.", MARGEN, 208, ANCHO - 2 * MARGEN, 2, 22, tema::SUAVE, true);
  puntos(l, P_PARA_VOS);
}

/* ---------- la charla: lo tuyo chico, la respuesta grande ---------- */
struct Intercambio { std::string tuyo, respuesta; };
/* Un renglón ya armado de la charla (se arma una vez y se desplaza). */
struct RenglonCharla { int item; bool tuyo; std::u32string texto; int y; };
struct Charla {
  std::string nombre; Cara cara;
  std::string titulo;           // de qué es la charla (lo primero que dijiste); vacío: una charla nueva
  std::vector<RenglonCharla> renglones;
  std::vector<int> yItem;       // dónde empieza cada intercambio
  int alto = 0;                 // de todo
  int desplazado = 0;
  int tocando = -1;             // el intercambio cuya respuesta se está escuchando
};
static const int CHARLA_ARRIBA = 50, CHARLA_ABAJO = ALTO - 26, CHARLA_VENTANA = CHARLA_ABAJO - CHARLA_ARRIBA;
static const int CHARLA_INTER_TUYO = 21, CHARLA_INTER = 25;

inline void armarCharla(Charla& c, const std::vector<Intercambio>& items) {
  c.renglones.clear(); c.yItem.clear();
  int y = 0;
  for (size_t i = 0; i < items.size(); i++) {
    c.yItem.push_back(y);
    if (!items[i].tuyo.empty()) {
      auto r = envolver(MEDIA, u32(items[i].tuyo), der() - izq() - 40);
      for (auto& t : r) { c.renglones.push_back({(int)i, true, t, y}); y += CHARLA_INTER_TUYO; }
      y += 10 + 8;
    }
    auto r = envolver(CUERPO, u32(items[i].respuesta), der() - izq());
    for (auto& t : r) { c.renglones.push_back({(int)i, false, t, y}); y += CHARLA_INTER; }
    y += 20;
  }
  c.alto = y;
}

/* ¿Qué intercambio hay a la altura `py` de la pantalla? -1 si ninguno. */
inline int itemEn(const Charla& c, int py) {
  if (py < CHARLA_ARRIBA || py >= CHARLA_ABAJO) return -1;
  int y = py - CHARLA_ARRIBA + c.desplazado, item = -1;
  for (size_t i = 0; i < c.yItem.size(); i++) if (c.yItem[i] <= y) item = (int)i;
  return item;
}

/* Arriba de la charla: «+ Nueva» a la derecha (empieza otra) y el nombre de la charla (abre la lista de charlas). */
inline Rect rectNuevaCharla() { int w = anchoTexto(CHICA, u32("+ Nueva")) + 24; return {ANCHO - MARGEN - w, 12, w, 32}; }
inline Rect rectTituloCharla() { return {0, 0, rectNuevaCharla().x - 4, CHARLA_ARRIBA - 2}; }

inline void pantallaCharla(Lienzo& l, const Charla& c) {
  l.llenar(tema::FONDO);
  caraEnCirculo(l, c.cara, c.nombre, MARGEN + 14, 26, 14);
  const bool vacia = c.renglones.empty();
  const Rect nueva = rectNuevaCharla();
  const int xt = MARGEN + 36, wt = (vacia ? ANCHO - MARGEN : nueva.x - 8) - xt;
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(c.nombre), wt), xt, 8, tema::SUAVE);
  l.escribir(CHICA, cortarConPuntos(CHICA, u32((c.titulo.empty() ? std::string("Charla nueva") : c.titulo) + " ›"), wt), xt, 27, tema::TEXTO);
  if (vacia) {
    l.parrafo(CUERPO, "Apretá el botón de hablar y empezamos.", izq(), 112, der() - izq(), 3, 25, tema::SUAVE, true);
    puntos(l, P_CHARLA);
    return;
  }
  l.rectRedondeado(nueva.x, nueva.y, nueva.w, nueva.h, 16, tema::PANEL2);
  l.escribir(CHICA, "+ Nueva", nueva.x + 12, nueva.y + (nueva.h - CHICA.alto) / 2, tema::TEXTO);
  l.recortar(0, CHARLA_ARRIBA, ANCHO, CHARLA_ABAJO);
  // las burbujas de lo tuyo: una por intercambio, del ancho de su renglón más largo
  for (size_t i = 0; i < c.renglones.size();) {
    if (!c.renglones[i].tuyo) { i++; continue; }
    size_t j = i; int ancho = 0;
    while (j < c.renglones.size() && c.renglones[j].tuyo && c.renglones[j].item == c.renglones[i].item) { ancho = std::max(ancho, anchoTexto(MEDIA, c.renglones[j].texto)); j++; }
    int y0 = CHARLA_ARRIBA + c.renglones[i].y - c.desplazado, alto = (int)(j - i) * CHARLA_INTER_TUYO + 10;
    if (y0 < CHARLA_ABAJO && y0 + alto > CHARLA_ARRIBA) {
      int x = der() - ancho - 20;
      l.rectRedondeado(x, y0, ancho + 20, alto, 13, tema::YO);
      for (size_t k = i; k < j; k++) l.escribir(MEDIA, c.renglones[k].texto, x + 10, y0 + 4 + (int)(k - i) * CHARLA_INTER_TUYO, tema::TEXTO);
    }
    i = j;
  }
  for (const auto& r : c.renglones) {
    if (r.tuyo) continue;
    int y = CHARLA_ARRIBA + r.y - c.desplazado;
    if (y >= CHARLA_ABAJO || y + CHARLA_INTER < CHARLA_ARRIBA) continue;
    l.escribir(CUERPO, r.texto, izq(), y, r.item == c.tocando ? tema::OK : tema::TEXTO);
  }
  l.sinRecorte();
  if (c.alto > CHARLA_VENTANA) {
    int h = std::max(20, CHARLA_VENTANA * CHARLA_VENTANA / c.alto);
    int y = CHARLA_ARRIBA + (CHARLA_VENTANA - h) * c.desplazado / (c.alto - CHARLA_VENTANA);
    l.rectRedondeado(botonera().izquierda ? ANCHO - 6 : 3, y, 3, h, 1, tema::LINEA);   // del lado sin guías
  }
  puntos(l, P_CHARLA);
}

/* ---------- hablarle ---------- */
struct Escuchando {
  std::string nombre; Cara cara;
  std::string arriba = "Te escucho";      // o «Contestando a Juli»
  int niveles[9] = {0};                  // lo último que se oyó (0 a 100), el más nuevo al final: las barras
  bool soltar = true;                    // se manda al soltar el botón (si no, apretándolo otra vez)
};
inline void pantallaEscuchando(Lienzo& l, const Escuchando& e) {
  l.llenar(tema::FONDO);
  const int cx = centroX();
  l.centrado(MEDIA, e.arriba, 18, tema::PELIGRO, MARGEN, ANCHO - MARGEN);
  caraEnCirculo(l, e.cara, e.nombre, cx, 116, 54, tema::PELIGRO);
  for (int i = 0; i < 9; i++) {
    int h = 6 + e.niveles[i] * 34 / 100, x = cx - 4 * 9 - 2 + i * 9;
    l.rectRedondeado(x, 216 - h / 2, 5, h, 2, tema::PELIGRO);
  }
  l.centrado(MEDIA, e.soltar ? "Soltá para mandar" : "Apretá para mandar", ALTO - 36, tema::SUAVE, MARGEN, ANCHO - MARGEN);
}

struct Pensando {
  std::string nombre; Cara cara;
  std::string entendido;                  // lo que entendió de lo que dijiste (vacío: todavía no)
  std::string parcial;                    // lo que la secretaría lleva escrito (la respuesta en vivo)
  std::string haciendo;                   // qué está haciendo ahora («Mirando la agenda»)
  uint32_t ms = 0;                        // para la animación
};
inline void pantallaPensando(Lienzo& l, const Pensando& p) {
  l.llenar(tema::FONDO);
  const int fase = (int)(p.ms / 250) % 3;
  if (!p.parcial.empty()) {
    // ya escribe: arriba quién, en el medio lo último que escribió (se lee por abajo), abajo los puntitos y qué hace
    caraEnCirculo(l, p.cara, p.nombre, MARGEN + 14, 28, 14);
    l.escribir(CHICA, p.nombre, MARGEN + 36, 19, tema::SUAVE);
    std::vector<std::u32string> r = envolver(CUERPO, u32(p.parcial), der() - izq());
    const int inter = 25, max = 7;
    size_t desde = r.size() > (size_t)max ? r.size() - max : 0;
    while (desde + 1 < r.size() && r[desde].empty()) desde++;      // sin el renglón vacío entre párrafos arriba de todo
    int y = 58;
    for (size_t i = desde; i < r.size(); i++, y += inter) l.escribir(CUERPO, r[i], izq(), y, i + 1 == r.size() ? tema::TEXTO : tema::SUAVE);
    for (int i = 0; i < 3; i++) l.circulo(MARGEN + 4 + i * 12, ALTO - 30, 3.5f, i == fase ? tema::INFO : tema::INFO_SUAVE);
    if (!p.haciendo.empty()) l.escribir(CHICA, cortarConPuntos(CHICA, u32(p.haciendo), ANCHO - 2 * MARGEN - 44), MARGEN + 40, ALTO - 39, tema::TENUE);
    return;
  }
  int y = 18;
  if (!p.entendido.empty()) y += burbujaTuya(l, p.entendido, y, 2) + 10;
  const int cy = std::max(126, y + 64), cx = centroX();
  caraEnCirculo(l, p.cara, p.nombre, cx, cy, 52, tema::INFO);
  for (int i = 0; i < 3; i++) l.circulo(cx - 18 + i * 18, cy + 80, 4.5f, i == fase ? tema::INFO : tema::INFO_SUAVE);
  if (!p.haciendo.empty()) l.centrado(CHICA, p.haciendo, ALTO - 28, tema::TENUE, MARGEN, ANCHO - MARGEN);
}

/* ---------- la llamada ---------- */
enum EstadoLlamada { L_ESCUCHA, L_PIENSA, L_HABLA };
struct Llamada {
  std::string nombre; Cara cara;
  EstadoLlamada estado = L_ESCUCHA;
  std::string subtitulo;                  // lo que dice ella (o lo que entendió de vos)
  uint32_t ms = 0;                        // lo que lleva
  int boca = 0;
};
static const Rect LLAMADA_COLGAR = {ANCHO / 2 - 40, ALTO - 58, 80, 46};
inline void pantallaLlamada(Lienzo& l, const Llamada& c) {
  l.llenar(tema::FONDO);
  l.centrado(CHICA, minSeg(c.ms), 14, tema::SUAVE);
  const uint16_t aro = c.estado == L_ESCUCHA ? tema::PELIGRO : c.estado == L_PIENSA ? tema::INFO : tema::OK;
  caraEnCirculo(l, c.cara, c.nombre, centroX(), 98, 52, aro, c.boca);
  std::string sub = !c.subtitulo.empty() ? c.subtitulo : c.estado == L_ESCUCHA ? "Te escucho" : c.estado == L_PIENSA ? "…" : "";
  l.parrafo(MEDIA, sub, izq(), 166, der() - izq(), 2, 22, c.subtitulo.empty() ? tema::SUAVE : tema::TEXTO, true);
  const Rect& b = LLAMADA_COLGAR;
  l.rectRedondeado(b.x, b.y, b.w, b.h, 23, tema::PELIGRO);
  l.icono(I_COLGAR, b.x + (b.w - 32) / 2, b.y + (b.h - 14) / 2, tema::TEXTO);
}

/* ---------- las charlas: las últimas con la secretaría (también las de la web), para seguir una ---------- */
struct ItemCharla { std::string titulo, cuando; bool actual = false; };
struct Charlas {
  std::string nombre;
  std::vector<ItemCharla> items;          // hasta 4
  std::string estado;                     // «Buscando…» o lo que salió mal; vacío: la lista
};
static const int MAX_ITEMS_CHARLAS = 4;
inline Rect rectItemCharla(int i) { return {izq() - 4, 50 + i * 56, der() - izq() + 8, 50}; }
inline void pantallaCharlas(Lienzo& l, const Charlas& c) {
  l.llenar(tema::FONDO);
  l.escribir(MEDIA, cortarConPuntos(MEDIA, u32("Charlas con " + (c.nombre.empty() ? std::string("la secretaría") : c.nombre)), ANCHO - 2 * MARGEN), MARGEN, 16, tema::TEXTO);
  if (!c.estado.empty() || c.items.empty()) {
    l.parrafo(MEDIA, c.estado.empty() ? std::string("Todavía no hay charlas.") : c.estado, izq(), 112, der() - izq(), 4, 22, tema::SUAVE, true);
    return;
  }
  for (int i = 0; i < (int)c.items.size() && i < MAX_ITEMS_CHARLAS; i++) {
    const Rect r = rectItemCharla(i);
    if (c.items[i].actual) { l.rectRedondeado(r.x, r.y, r.w, r.h, 14, tema::INFO); l.rectRedondeado(r.x + 2, r.y + 2, r.w - 4, r.h - 4, 12, tema::PANEL); }
    else l.rectRedondeado(r.x, r.y, r.w, r.h, 14, tema::PANEL);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(c.items[i].titulo), r.w - 24), r.x + 12, r.y + 5, tema::TEXTO);
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(c.items[i].cuando + (c.items[i].actual ? " · esta" : "")), r.w - 24), r.x + 12, r.y + 27, tema::TENUE);
  }
}

/* ---------- ajustes: brillo, volumen, cuándo se apaga y dónde está el botón de hablar ---------- */
struct Ajustes {
  int brillo = 4, volumen = 3;            // 1 a 5
  int apaga = 1;                          // 0: 30 s · 1: 1 min · 2: 5 min
  int botones = 0;                        // 0 derecha, arriba · 1 derecha, abajo · 2 izquierda, arriba · 3 izquierda, abajo
};
static const char* const APAGA_TEXTO[3] = {"30 s", "1 min", "5 min"};
static const char* const BOTONES_TEXTO[4] = {"Derecha, arriba", "Derecha, abajo", "Izquierda, arriba", "Izquierda, abajo"};
inline int filaAjuste(int fila) { return 44 + fila * 57; }
/* El control de cada fila: los 5 escalones (brillo y volumen), las 3 opciones (cuándo se apaga) o el botón (dónde está). */
inline Rect rectEscalon(int fila, int i) { const int w = (der() - izq() - 16) / 5; return {izq() + i * (w + 4), filaAjuste(fila) + 23, w, 26}; }
inline Rect rectOpcion(int fila, int i) { const int w = (der() - izq() - 12) / 3; return {izq() + i * (w + 6), filaAjuste(fila) + 23, w, 26}; }
inline Rect rectBotonesAjuste() { return {izq(), filaAjuste(3) + 23, der() - izq(), 26}; }
/* Arriba a la derecha de Ajustes: la pantalla de la conexión. */
inline Rect rectConexionAjuste() { int w = anchoTexto(CHICA, u32("Conexión ›")) + 24; return {ANCHO - MARGEN - w, 8, w, 30}; }
inline void pantallaAjustes(Lienzo& l, const Ajustes& a) {
  l.llenar(tema::FONDO);
  l.escribir(MEDIA, "Ajustes", MARGEN, 12, tema::TEXTO);
  const Rect c = rectConexionAjuste();
  l.rectRedondeado(c.x, c.y, c.w, c.h, 15, tema::PANEL2);
  l.escribir(CHICA, "Conexión ›", c.x + 12, c.y + (c.h - CHICA.alto) / 2, tema::TEXTO);
  const char* rotulos[4] = {"Brillo", "Volumen", "Se apaga a los", "Botón de hablar"};
  for (int f = 0; f < 4; f++) l.escribir(CHICA, rotulos[f], izq(), filaAjuste(f), tema::SUAVE);
  for (int f = 0; f < 2; f++) {
    const int nivel = f == 0 ? a.brillo : a.volumen;
    for (int i = 0; i < 5; i++) { Rect r = rectEscalon(f, i); l.rectRedondeado(r.x, r.y + 8, r.w, r.h - 16, 5, i < nivel ? tema::INFO : tema::PANEL2); }
  }
  for (int i = 0; i < 3; i++) {
    Rect r = rectOpcion(2, i);
    const bool si = i == a.apaga;
    l.rectRedondeado(r.x, r.y, r.w, r.h, 13, si ? tema::INFO : tema::PANEL2);
    l.centrado(CHICA, APAGA_TEXTO[i], r.y + (r.h - CHICA.alto) / 2, si ? tema::FONDO : tema::TEXTO, r.x, r.x + r.w);
  }
  Rect b = rectBotonesAjuste();
  l.rectRedondeado(b.x, b.y, b.w, b.h, 13, tema::PANEL2);
  l.centrado(CHICA, BOTONES_TEXTO[a.botones & 3], b.y + (b.h - CHICA.alto) / 2, tema::TEXTO, b.x, b.x + b.w);
}

/* ---------- conexión: por qué dice «Sin conexión», por dónde intentó y cuándo anduvo ---------- */
struct Conexion {
  bool anda = false;
  std::string camino;                     // «Wifi «Casa»», «Celu (el wifi no llega)», «Ninguno»
  std::string oficina;                    // la dirección (el nombre)
  std::string anduvo;                     // «hace 3 min», «Todavía no»
  std::string durmio;                     // cuánto durmió del todo desde que se usó, o por qué no se duerme («No: espera una respuesta»)
  std::string mensaje;                    // la última falla en palabras, o «Anda bien.»
  uint16_t colorMensaje = tema::SUAVE;
  bool probando = false;
};
inline Rect rectProbarConexion() { int w = anchoTexto(CHICA, u32("Probando…")) + 24; return {ANCHO - MARGEN - w, 8, w, 30}; }
inline void pantallaConexion(Lienzo& l, const Conexion& c) {
  l.llenar(tema::FONDO);
  l.escribir(MEDIA, "Conexión", MARGEN, 12, tema::TEXTO);
  const Rect p = rectProbarConexion();
  l.rectRedondeado(p.x, p.y, p.w, p.h, 15, c.probando ? tema::PANEL : tema::PANEL2);
  l.centrado(CHICA, c.probando ? "Probando…" : "Probar", p.y + (p.h - CHICA.alto) / 2, c.probando ? tema::TENUE : tema::TEXTO, p.x, p.x + p.w);
  const uint16_t ce = c.anda ? tema::OK : tema::PELIGRO;
  l.circulo(MARGEN + 5, 44 + MEDIA.alto / 2, 5, ce);
  l.escribir(MEDIA, c.anda ? "Anda" : "Sin conexión", MARGEN + 18, 44, ce);
  // los datos: rótulo chico y el valor al lado (la dirección puede ocupar dos renglones)
  int y = 74;
  const char* rotulos[4] = {"Camino", "Oficina", "Anduvo", "Durmió"};
  const std::string* valores[4] = {&c.camino, &c.oficina, &c.anduvo, &c.durmio};
  for (int i = 0; i < 4; i++) {
    if (i == 3 && c.durmio.empty()) break;
    const bool dos = i == 1 || i == 3;      // la dirección y por qué no se duerme pueden ocupar dos renglones
    const int alto = dos ? 38 : 19, x0 = izqLibre(y, alto), x1 = x0 + 62, x2 = derLibre(y, alto);
    l.escribir(CHICA, rotulos[i], x0, y, tema::TENUE);
    y += dos ? l.parrafo(CHICA, *valores[i], x1, y, x2 - x1, 2, 19, tema::TEXTO) + 3 : (l.escribir(CHICA, cortarConPuntos(CHICA, u32(*valores[i]), x2 - x1), x1, y, tema::TEXTO), 22);
  }
  y += 6;
  const int x0 = izqLibre(y, ALTO - 16 - y), x1 = derLibre(y, ALTO - 16 - y);
  l.parrafo(CHICA, c.mensaje, x0, y, x1 - x0, (ALTO - 16 - y) / 19, 19, c.colorMensaje);
}

/* ---------- modo mesa: enchufado, de reloj ---------- */
struct Mesa {
  std::string hora, fecha, nombre; Cara cara;
  std::string proximoHora, proximoTexto;  // lo próximo de la agenda («15:00», «Reunión con Juli»); o solo el texto («3 para vos»)
  uint16_t colorPunto = 0;
};
inline void pantallaMesa(Lienzo& l, const Mesa& m) {
  l.llenar(tema::FONDO);
  l.centrado(ENORME, m.hora, 44, tema::TEXTO);
  l.centrado(MEDIA, m.fecha, 124, tema::SUAVE);
  if (!m.proximoTexto.empty()) {
    caraEnCirculo(l, m.cara, m.nombre, MARGEN + 22, ALTO - 50, 22);
    int x = MARGEN + 56;
    if (m.colorPunto) { l.circulo(x + 4.5f, ALTO - 50, 4.5f, m.colorPunto); x += 16; }
    if (!m.proximoHora.empty()) {
      l.escribir(CHICA, m.proximoHora, x, ALTO - 72, tema::TEXTO);
      l.escribir(CHICA, cortarConPuntos(CHICA, u32(m.proximoTexto), ANCHO - MARGEN - x), x, ALTO - 52, tema::SUAVE);
    } else {
      l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(m.proximoTexto), ANCHO - MARGEN - x), x, ALTO - 50 - MEDIA.alto / 2, tema::TEXTO);
    }
  }
}

/* ---------- vincular con el celu (Bluetooth) ---------- */
enum PasoVincular { V_HOLA, V_NUMERO, V_CONECTANDO, V_LISTO, V_ERROR };
struct Vincular {
  PasoVincular paso = V_HOLA;
  std::string numero;           // «482 193»
  std::string red;              // el wifi al que se conecta
  std::string nombre; Cara cara;
  std::string error;
  uint32_t ms = 0;
};
inline Rect rectBotonVincular(int i) { return rectBoton(2, i, ALTO - 16 - ALTO_BOTON); }
inline void pantallaVincular(Lienzo& l, const Vincular& v) {
  l.llenar(tema::FONDO);
  switch (v.paso) {
    case V_HOLA:
      l.circulo(ANCHO / 2, 78, 34, tema::INFO_SUAVE);
      l.icono(I_BLUETOOTH, ANCHO / 2 - 17, 78 - 17, tema::INFO);
      l.centrado(TITULO, "Hola", 132, tema::TEXTO);
      l.parrafo(MEDIA, "Abrí la oficina en el celu y tocá «Sumar charm»", MARGEN, 172, ANCHO - 2 * MARGEN, 3, 22, tema::SUAVE, true);
      break;
    case V_NUMERO:
      l.parrafo(MEDIA, "¿Es el mismo número que en el celu?", MARGEN, 26, ANCHO - 2 * MARGEN, 2, 22, tema::SUAVE, true);
      l.centrado(HORA, v.numero, 98, tema::TEXTO);
      boton(l, {"No"}, rectBotonVincular(0));
      boton(l, {"Sí", true}, rectBotonVincular(1));
      break;
    case V_CONECTANDO: {
      const int fase = (int)(v.ms / 250) % 3;
      for (int i = 0; i < 3; i++) l.circulo(ANCHO / 2 - 18 + i * 18, 100, 5, i == fase ? tema::INFO : tema::INFO_SUAVE);
      l.centrado(TITULO, "Conectando", 136, tema::TEXTO);
      l.parrafo(MEDIA, v.red.empty() ? std::string("con la oficina") : "al wifi «" + v.red + "»", MARGEN, 174, ANCHO - 2 * MARGEN, 2, 22, tema::SUAVE, true);
      break;
    }
    case V_LISTO:
      caraEnCirculo(l, v.cara, v.nombre, ANCHO / 2, 80, 48);
      l.centrado(TITULO, "Listo", 144, tema::TEXTO);
      l.parrafo(MEDIA, "Soy " + (v.nombre.empty() ? std::string("tu secretaria") : v.nombre) + ". Mantené el botón del costado y hablame.", MARGEN, 184, ANCHO - 2 * MARGEN, 3, 22, tema::SUAVE, true);
      break;
    case V_ERROR:
      l.centrado(TITULO, "No pude", 70, tema::PELIGRO);
      l.parrafo(MEDIA, v.error, MARGEN, 112, ANCHO - 2 * MARGEN, 5, 22, tema::TEXTO, true);
      l.centrado(CHICA, "Probá de nuevo desde el celu", ALTO - 34, tema::TENUE);
      break;
  }
}

/* ---------- un mensaje: errores, conectando, actualizando ---------- */
struct Mensaje {
  std::string titulo, cuerpo, pie;
  uint16_t color = tema::TEXTO;
  int progreso = -1;            // 0 a 100: una barra (actualizando); -1 sin barra
};
inline void pantallaMensaje(Lienzo& l, const Mensaje& m) {
  l.llenar(tema::FONDO);
  int y = 64;
  y += l.parrafo(TITULO, m.titulo, MARGEN, y, ANCHO - 2 * MARGEN, 2, 29, m.color, true) + 12;
  if (!m.cuerpo.empty()) y += l.parrafo(MEDIA, m.cuerpo, MARGEN, y, ANCHO - 2 * MARGEN, 5, 22, tema::SUAVE, true) + 12;
  if (m.progreso >= 0) {
    l.rectRedondeado(MARGEN + 10, y + 8, ANCHO - 2 * MARGEN - 20, 8, 4, tema::PANEL2);
    l.rectRedondeado(MARGEN + 10, y + 8, std::max(8, (ANCHO - 2 * MARGEN - 20) * m.progreso / 100), 8, 4, tema::INFO);
  }
  if (!m.pie.empty()) l.centrado(CHICA, m.pie, ALTO - 34, tema::TENUE);
}

}  // namespace charm
