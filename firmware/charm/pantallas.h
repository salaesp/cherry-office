// Las pantallas del charm (240 × 284, tema oscuro con los colores de la app). Cada función dibuja la pantalla entera en el lienzo a
// partir de lo que hay que mostrar; el programa decide cuándo mandarla a la pantalla. Sin hardware: test/vista.cpp las dibuja en la
// compu para verlas.
// Una cosa por pantalla, letra grande y como mucho dos botones. Tres pantallas que se recorren de costado (Charla · Inicio · Para vos);
// lo demás (escuchar, pensar, la llamada, un aviso) aparece encima cuando hace falta.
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
  const int anchoMax = ANCHO - 2 * MARGEN - 30, pad = 10;
  std::vector<std::u32string> r = envolver(MEDIA, u32(t), anchoMax - 2 * pad);
  if ((int)r.size() > maxRenglones) { r.resize(maxRenglones); r.back() = cortarConPuntos(MEDIA, r.back() + U" …", anchoMax - 2 * pad); }
  int ancho = 0; for (auto& x : r) ancho = std::max(ancho, anchoTexto(MEDIA, x));
  const int inter = 21, alto = (int)r.size() * inter + 10, x = ANCHO - MARGEN - ancho - 2 * pad;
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
static const int INICIO_CX = ANCHO / 2, INICIO_CY = 124, INICIO_R = 62;
static const Rect INICIO_LINEA = {20, 202, ANCHO - 40, 42};

inline void pantallaInicio(Lienzo& l, const Inicio& v) {
  l.llenar(tema::FONDO);
  if (!v.hora.empty()) l.centrado(HORA, v.hora, 10, tema::TEXTO);
  else l.centrado(TITULO, v.nombre, 18, tema::TEXTO);
  bateriaSiHace(l, v.bateria, v.cargando);
  caraEnCirculo(l, v.cara, v.nombre, INICIO_CX, INICIO_CY, INICIO_R);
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
    y += l.parrafo(TITULO, t.titulo, MARGEN, y, ANCHO - 2 * MARGEN, maxR, 29, tema::TEXTO) + 6;
    int cabe = (abajo - y) / 22;
    if (cabe > 0 && !t.detalle.empty()) l.parrafo(MEDIA, t.detalle, MARGEN, y, ANCHO - 2 * MARGEN, cabe, 22, tema::SUAVE);
  } else {
    int cabe = (abajo - y) / 25;
    if (cabe > 0) l.parrafo(CUERPO, t.detalle, MARGEN, y, ANCHO - 2 * MARGEN, cabe, 25, tema::TEXTO);
  }
  for (size_t i = 0; i < t.botones.size() && i < 2; i++) boton(l, t.botones[i], rectBotonTarjeta(t, (int)i));
  if (t.pagina >= 0) puntos(l, t.pagina);
}

/* Para vos sin nada. */
inline void pantallaNadaParaVos(Lienzo& l) {
  l.llenar(tema::FONDO);
  l.centrado(TITULO, "Nada para vos", 104, tema::TEXTO);
  l.parrafo(MEDIA, "Cuando algo te espere, aparece acá.", MARGEN, 142, ANCHO - 2 * MARGEN, 2, 22, tema::SUAVE, true);
  puntos(l, P_PARA_VOS);
}

/* ---------- la charla: lo tuyo chico, la respuesta grande ---------- */
struct Intercambio { std::string tuyo, respuesta; };
/* Un renglón ya armado de la charla (se arma una vez y se desplaza). */
struct RenglonCharla { int item; bool tuyo; std::u32string texto; int y; };
struct Charla {
  std::string nombre; Cara cara;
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
      auto r = envolver(MEDIA, u32(items[i].tuyo), ANCHO - 2 * MARGEN - 50);
      for (auto& t : r) { c.renglones.push_back({(int)i, true, t, y}); y += CHARLA_INTER_TUYO; }
      y += 10 + 8;
    }
    auto r = envolver(CUERPO, u32(items[i].respuesta), ANCHO - 2 * MARGEN);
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

inline void pantallaCharla(Lienzo& l, const Charla& c) {
  l.llenar(tema::FONDO);
  caraEnCirculo(l, c.cara, c.nombre, MARGEN + 14, 28, 14);
  l.escribir(CHICA, c.nombre, MARGEN + 36, 19, tema::SUAVE);
  if (c.renglones.empty()) {
    l.parrafo(CUERPO, "Mantené el botón del costado y hablame.", MARGEN, 112, ANCHO - 2 * MARGEN, 3, 25, tema::SUAVE, true);
    puntos(l, P_CHARLA);
    return;
  }
  l.recortar(0, CHARLA_ARRIBA, ANCHO, CHARLA_ABAJO);
  // las burbujas de lo tuyo: una por intercambio, del ancho de su renglón más largo
  for (size_t i = 0; i < c.renglones.size();) {
    if (!c.renglones[i].tuyo) { i++; continue; }
    size_t j = i; int ancho = 0;
    while (j < c.renglones.size() && c.renglones[j].tuyo && c.renglones[j].item == c.renglones[i].item) { ancho = std::max(ancho, anchoTexto(MEDIA, c.renglones[j].texto)); j++; }
    int y0 = CHARLA_ARRIBA + c.renglones[i].y - c.desplazado, alto = (int)(j - i) * CHARLA_INTER_TUYO + 10;
    if (y0 < CHARLA_ABAJO && y0 + alto > CHARLA_ARRIBA) {
      int x = ANCHO - MARGEN - ancho - 20;
      l.rectRedondeado(x, y0, ancho + 20, alto, 13, tema::YO);
      for (size_t k = i; k < j; k++) l.escribir(MEDIA, c.renglones[k].texto, x + 10, y0 + 4 + (int)(k - i) * CHARLA_INTER_TUYO, tema::TEXTO);
    }
    i = j;
  }
  for (const auto& r : c.renglones) {
    if (r.tuyo) continue;
    int y = CHARLA_ARRIBA + r.y - c.desplazado;
    if (y >= CHARLA_ABAJO || y + CHARLA_INTER < CHARLA_ARRIBA) continue;
    l.escribir(CUERPO, r.texto, MARGEN, y, r.item == c.tocando ? tema::OK : tema::TEXTO);
  }
  l.sinRecorte();
  if (c.alto > CHARLA_VENTANA) {
    int h = std::max(20, CHARLA_VENTANA * CHARLA_VENTANA / c.alto);
    int y = CHARLA_ARRIBA + (CHARLA_VENTANA - h) * c.desplazado / (c.alto - CHARLA_VENTANA);
    l.rectRedondeado(ANCHO - 6, y, 3, h, 1, tema::LINEA);
  }
  if (c.tocando >= 0) l.icono(I_PARLANTE, ANCHO - MARGEN - 20, 18, tema::OK);
  puntos(l, P_CHARLA);
}

/* ---------- hablarle ---------- */
struct Escuchando {
  std::string nombre; Cara cara;
  std::string arriba = "Te escucho";      // o «Contestando a Juli»
  int niveles[9] = {0};                  // lo último que se oyó (0 a 100), el más nuevo al final: las barras
  bool cancelaria = false;               // con el dedo: ya se deslizó para cancelar
};
inline void pantallaEscuchando(Lienzo& l, const Escuchando& e) {
  l.llenar(tema::FONDO);
  l.centrado(MEDIA, e.arriba, 18, tema::PELIGRO, MARGEN, ANCHO - MARGEN);
  const uint16_t c = e.cancelaria ? tema::TENUE : tema::PELIGRO;
  caraEnCirculo(l, e.cara, e.nombre, ANCHO / 2, 116, 56, c);
  for (int i = 0; i < 9; i++) {
    int h = 6 + e.niveles[i] * 34 / 100, x = ANCHO / 2 - 4 * 9 - 2 + i * 9;
    l.rectRedondeado(x, 216 - h / 2, 5, h, 2, c);
  }
  l.centrado(MEDIA, e.cancelaria ? "Soltá para cancelar" : "Soltá para enviar", ALTO - 36, e.cancelaria ? tema::PELIGRO : tema::SUAVE);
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
    std::vector<std::u32string> r = envolver(CUERPO, u32(p.parcial), ANCHO - 2 * MARGEN);
    const int inter = 25, max = 7;
    size_t desde = r.size() > (size_t)max ? r.size() - max : 0;
    while (desde + 1 < r.size() && r[desde].empty()) desde++;      // sin el renglón vacío entre párrafos arriba de todo
    int y = 58;
    for (size_t i = desde; i < r.size(); i++, y += inter) l.escribir(CUERPO, r[i], MARGEN, y, i + 1 == r.size() ? tema::TEXTO : tema::SUAVE);
    for (int i = 0; i < 3; i++) l.circulo(MARGEN + 4 + i * 12, ALTO - 30, 3.5f, i == fase ? tema::INFO : tema::INFO_SUAVE);
    if (!p.haciendo.empty()) l.escribir(CHICA, cortarConPuntos(CHICA, u32(p.haciendo), ANCHO - 2 * MARGEN - 44), MARGEN + 40, ALTO - 39, tema::TENUE);
    return;
  }
  int y = 18;
  if (!p.entendido.empty()) y += burbujaTuya(l, p.entendido, y, 2) + 10;
  const int cy = std::max(126, y + 64);
  caraEnCirculo(l, p.cara, p.nombre, ANCHO / 2, cy, 52, tema::INFO);
  for (int i = 0; i < 3; i++) l.circulo(ANCHO / 2 - 18 + i * 18, cy + 80, 4.5f, i == fase ? tema::INFO : tema::INFO_SUAVE);
  if (!p.haciendo.empty()) l.centrado(CHICA, p.haciendo, ALTO - 28, tema::TENUE, MARGEN, ANCHO - MARGEN);
  else l.centrado(CHICA, "Tocá para cancelar", ALTO - 28, tema::TENUE);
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
  caraEnCirculo(l, c.cara, c.nombre, ANCHO / 2, 98, 52, aro, c.boca);
  std::string sub = !c.subtitulo.empty() ? c.subtitulo : c.estado == L_ESCUCHA ? "Te escucho" : c.estado == L_PIENSA ? "…" : "";
  l.parrafo(MEDIA, sub, MARGEN, 166, ANCHO - 2 * MARGEN, 2, 22, c.subtitulo.empty() ? tema::SUAVE : tema::TEXTO, true);
  const Rect& b = LLAMADA_COLGAR;
  l.rectRedondeado(b.x, b.y, b.w, b.h, 23, tema::PELIGRO);
  l.icono(I_COLGAR, b.x + (b.w - 32) / 2, b.y + (b.h - 14) / 2, tema::TEXTO);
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
