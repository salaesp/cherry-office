// Las pantallas del charm (240 × 284, tema oscuro con los colores de la app). Cada función dibuja la pantalla entera en el lienzo a
// partir de lo que hay que mostrar; el programa decide cuándo mandarla a la pantalla. Sin hardware: test/vista.cpp las dibuja en la
// compu para verlas.
// Las medidas salen de los bocetos del lienzo «Charm: pantallas elegidas» (dibujados al doble: acá van a la mitad).
// Inicio en el medio; desde arriba los Ajustes, desde abajo Hoy, a la izquierda la Charla y a la derecha la Biblioteca. Hablar, los
// avisos y la llamada aparecen encima. Al lado de los dos botones del costado va un ícono con su raya, a la altura del botón (las
// guías); ese costado queda libre de texto.
#pragma once
#include <string>
#include <vector>
#include "cara.h"
#include "dibujo.h"
#include "logo.h"

namespace charm {

static const int ANCHO = 240, ALTO = 284;

/* Los colores del tema oscuro de la app (oficina/ui/estilo.css), y unos pocos de los bocetos. */
namespace tema {
static const uint16_t FONDO = hex565(0x19191b), PANEL = hex565(0x232326), PANEL2 = hex565(0x2e2e32), LINEA = hex565(0x333337);
static const uint16_t LINEA_FUERTE = hex565(0x4a4a50);   // un ícono apagado: se ve que está, pero no llama la atención
static const uint16_t RAYITA = hex565(0x46464b), OSCURO = hex565(0x0e0e0f), NEGRO = 0;
static const uint16_t TEXTO = hex565(0xf1f1f2), SUAVE = hex565(0xa3a3a8), TENUE = hex565(0x75757b);
static const uint16_t OK = hex565(0x6cbf80), SOBRE_OK = hex565(0x0f1f12), OK_OSCURO = hex565(0x1f3324);
static const uint16_t PELIGRO = hex565(0xe0675d), PELIGRO_SUAVE = hex565(0x3a2220);
static const uint16_t AVISO = hex565(0xe0a84a), INFO = hex565(0x7fb0ea), INFO_SUAVE = hex565(0x1f2b3a), SOBRE_INFO = hex565(0x10233a);
static const uint16_t INFO_MEDIO = hex565(0x4a6f99), INFO_OSCURO = hex565(0x2f4660), YO = hex565(0x3a5778);
// el modo mesa: todo más apagado, para la mesa de luz
static const uint16_t MESA_HORA = hex565(0xc9c9cd), MESA_CARGA = hex565(0x6a9a76), MESA_MARCA = hex565(0x5f86b3);
static const uint16_t MESA_TEXTO = hex565(0x8a8a90), MESA_ULTIMO = hex565(0x55555a), MESA_LINEA = hex565(0x1c1c1e);
}

static const int MARGEN = 16;

struct Rect {
  int x = 0, y = 0, w = 0, h = 0;
  bool dentro(int px, int py) const { return w > 0 && px >= x && py >= y && px < x + w && py < y + h; }
  /* Lo mismo con `m` puntos más de cada lado (para que un botón chico sea fácil de tocar). */
  bool cerca(int px, int py, int m = 6) const { return w > 0 && px >= x - m && py >= y - m && px < x + w + m && py < y + h + m; }
};

/* ---------- los botones del costado ---------- */
/* Dónde quedan los dos botones de la placa: de qué lado y si el de hablar va abajo (`bootAbajo`; de fábrica habla BOOT, pero con
   «¿Cuál va arriba? › Apagar» habla PWR). Se cambia en Más ajustes › Botones. */
struct Botonera { bool izquierda = false, bootAbajo = false; };
inline Botonera& botonera() { static Botonera b; return b; }
/* La altura de cada botón en el borde de la pantalla, y la raya que lo marca (más corta que el botón). */
static const Rect BANDA_ARRIBA = {0, 30, 0, 46}, BANDA_ABAJO = {0, 209, 0, 34};
static const int RAYA_ARRIBA = 28, RAYA_ABAJO = 20;
/* Lo que ocupan las guías desde el borde: el texto de las pantallas va entre izq() y der(). El lugar de las guías se deja de los
   dos lados, estén donde estén los botones, para que todo quede centrado (y no corrido para un costado) al cambiarlos de lado o
   dar vuelta la pantalla. */
static const int GUIA_LUGAR = 24;
inline int izq() { return GUIA_LUGAR; }
inline int der() { return ANCHO - GUIA_LUGAR; }
/* El centro de la columna de texto (la cara de la llamada, lo que va centrado). */
inline int centroCol() { return ANCHO / 2; }

/* Qué ícono va al lado de cada botón en esta pantalla (0: ninguno, no se dibuja la guía). `colorBoot`: rojo mientras escucha;
   `colorPwr`: rojo para colgar. */
struct Guias { char32_t boot = 0, pwr = 0; uint16_t colorBoot = 0, colorPwr = 0; };
inline void guias(Lienzo& l, const Guias& g) {
  const Botonera& b = botonera();
  for (int k = 0; k < 2; k++) {
    const char32_t ic = k == 0 ? g.boot : g.pwr;
    if (!ic) continue;
    const bool arriba = (k == 0) != b.bootAbajo;
    const Rect& banda = arriba ? BANDA_ARRIBA : BANDA_ABAJO;
    const int raya = arriba ? RAYA_ARRIBA : RAYA_ABAJO, cy = banda.y + banda.h / 2;
    const uint16_t cRaya = k == 0 ? (g.colorBoot ? g.colorBoot : tema::INFO) : tema::TENUE;
    const uint16_t cIcono = k == 0 ? cRaya : (g.colorPwr ? g.colorPwr : tema::SUAVE);
    l.rectRedondeado(b.izquierda ? 1 : ANCHO - 3, cy - raya / 2, 2, raya, 1, cRaya);
    const int w = anchoIcono(ic);
    l.iconoEn(ic, b.izquierda ? 6 + w / 2 : ANCHO - 6 - w + w / 2, cy, cIcono);
  }
}

/* ---------- piezas que se repiten ---------- */
/* La rayita de arriba: de ahí se bajan los Ajustes. */
inline void rayita(Lienzo& l, uint16_t c = tema::RAYITA) { l.rectRedondeado(ANCHO / 2 - 12, 6, 24, 3, 1, c); }

/* Los puntitos de las tres pantallas de costado (Charla · Inicio · Biblioteca), abajo. */
inline void puntos(Lienzo& l, int cual, int y = ALTO - 16, int cuantos = 3) {
  int total = 0; for (int i = 0; i < cuantos; i++) total += (i == cual ? 16 : 6) + (i ? 6 : 0);
  int x = (ANCHO - total) / 2;
  for (int i = 0; i < cuantos; i++) {
    const int ancho = i == cual ? 16 : 6;
    l.rectRedondeado(x, y, ancho, 6, 3, i == cual ? tema::TEXTO : tema::LINEA);
    x += ancho + 6;
  }
}

/* El título de una pantalla de lista («Charlas», «Estado»). */
inline void encabezado(Lienzo& l, const std::string& t) { l.escribir(ENCAB, cortarConPuntos(ENCAB, u32(t), der() - izq()), izq(), 15, tema::TEXTO); }

/* Un rótulo de sección en mayúsculas chiquitas («TE ESPERA»). */
inline void rotuloSeccion(Lienzo& l, const std::string& t, int x, int y, uint16_t c) {
  int pen = x;
  for (char32_t ch : u32(t)) { l.escribir(MINI, std::u32string(1, ch), pen, y, c); pen += glifoDe(MINI, ch)->avance + 1; }
}

/* Texto centrado verticalmente en una franja de alto `h`. */
inline int yCentrado(const Letra& le, int y, int h) { return y + (h - le.alto) / 2; }

/* La batería: 24 × 12, solo cuando hay algo que decir (baja o cargando). */
inline bool bateriaSiHace(Lienzo& l, int x, int y, int bateria, bool cargando) {
  if (bateria < 0 || (!cargando && bateria >= 20)) return false;
  const uint16_t c = cargando ? tema::OK : tema::PELIGRO;
  l.bateria(x, y, bateria, c, c, tema::FONDO);
  return true;
}

/* Cómo está cada camino a la oficina (el wifi y el Bluetooth con el celu). */
enum Enlace {
  EN_NADA,        // no se muestra (sin wifi configurado)
  EN_NO,          // sin conectar: apagado
  EN_CONECTANDO,  // buscándolo (recién despierto)
  EN_LISTO,       // conectado, pero lo último no fue por ahí
  EN_USO,         // por acá llega a la oficina
};
inline uint16_t colorEnlace(Enlace e) {
  return e == EN_USO ? tema::OK : e == EN_LISTO ? tema::SUAVE : e == EN_CONECTANDO ? tema::TENUE : tema::LINEA_FUERTE;
}
/* Los íconos del wifi y el Bluetooth, chiquitos, desde `x` (centrados en `cy`): verde el que se usa, gris el que está y apagado el que no. */
inline int enlaces(Lienzo& l, int x, int cy, Enlace wifi, Enlace ble) {
  const int x0 = x;
  if (wifi != EN_NADA) { l.iconoEn(I_WIFI_CHICO, x + 6, cy, colorEnlace(wifi)); x += 15; }
  if (ble != EN_NADA) { l.iconoEn(I_BT_CHICO, x + 6, cy, colorEnlace(ble)); x += 15; }
  return x - x0;
}
/* Los mismos íconos arriba a la derecha (la barra de Inicio): el Bluetooth contra el borde y el wifi a su izquierda. */
inline void enlacesArriba(Lienzo& l, Enlace wifi, Enlace ble) {
  int x = der() - 6;
  if (ble != EN_NADA) { l.iconoEn(I_BT_CHICO, x, 10, colorEnlace(ble)); x -= 15; }
  if (wifi != EN_NADA) l.iconoEn(I_WIFI_CHICO, x, 10, colorEnlace(wifi));
}

/* La cara en su círculo, con un aro de color (el estado: rojo escucha, azul piensa, verde habla); sin cara, la inicial del nombre. */
inline void caraEnCirculo(Lienzo& l, const Cara& cara, const std::string& nombre, int cx, int cy, int r, uint16_t aro = 0, int boca = 0, int grosorAro = 4) {
  if (aro) l.anillo(cx, cy, r + 4 + grosorAro, r + 4, aro);
  l.circulo(cx, cy, r, tema::PANEL2);
  if (cara.hay()) {
    int k = (2 * r) / cara.ancho; if (k < 1) k = 1;
    // el busto un poco más abajo del centro: la cabeza queda en el medio y los hombros los corta el círculo
    l.cara(cara, cx - cara.ancho * k / 2, cy - cara.alto * k / 2 + k, k, cx, cy, r, boca);
  } else {
    std::u32string u = u32(nombre.empty() ? std::string("?") : nombre);
    std::u32string ini(1, u.empty() ? U'?' : u[0]);
    const Letra& le = r >= 30 ? TITULO : r >= 14 ? MEDIA : CHICA;
    l.escribir(le, ini, cx - anchoTexto(le, ini) / 2, cy - le.alto / 2, tema::SUAVE);
  }
}

/* Una fila de agenda: la marca a la izquierda («15:00», «Ahora», el temporizador) y el texto. */
struct FilaAgenda {
  std::string marca, texto;
  uint16_t colorMarca = tema::INFO;
  char32_t icono = 0;            // antes de la marca (el reloj del temporizador)
  uint16_t colorTexto = tema::TEXTO;
};
static const int ALTO_FILA = 32;
inline void filaAgenda(Lienzo& l, const FilaAgenda& f, int x, int y, int w, uint16_t linea = tema::PANEL2, int h = ALTO_FILA,
                       const Letra& letra = MEDIA) {
  int mx = x;
  if (f.icono) { l.iconoEn(f.icono, mx + anchoIcono(f.icono) / 2, y + h / 2, f.colorMarca); mx += anchoIcono(f.icono) + 3; }
  if (!f.marca.empty()) l.escribir(GUIA, cortarConPuntos(GUIA, u32(f.marca), x + 42 - mx), mx, yCentrado(GUIA, y, h) + 1, f.colorMarca);
  const int tx = f.marca.empty() && !f.icono ? x : x + 50;
  l.escribir(letra, cortarConPuntos(letra, u32(f.texto), x + w - tx), tx, yCentrado(letra, y, h), f.colorTexto);
  if (linea) l.rect(x, y + h - 1, w, 1, linea);
}

/* ---------- botones ---------- */
struct Boton {
  std::string texto;
  bool fuerte = false;          // el verde (la acción principal)
  bool azul = false;            // el azul («Dale», «Actualizar», «Mandar al celu»)
  char32_t icono = 0;
};
static const int ALTO_BOTON = 44;   // unos 5,5 mm: cómodo para el dedo (la zona de toque es un poco más grande)
inline void boton(Lienzo& l, const Boton& b, const Rect& r) {
  const uint16_t fondo = b.fuerte ? tema::OK : b.azul ? tema::INFO : tema::PANEL2;
  const uint16_t c = b.fuerte ? tema::SOBRE_OK : b.azul ? tema::SOBRE_INFO : tema::TEXTO;
  l.rectRedondeado(r.x, r.y, r.w, r.h, r.h / 2, fondo);
  const int wi = b.icono ? anchoIcono(b.icono) + 5 : 0;
  if (r.h >= 40 && anchoTexto(BOTON, u32(b.texto)) > r.w - 20 - wi) {   // no entra: en dos renglones, antes que cortarlo
    auto rs = envolver(GUIA, u32(b.texto), r.w - 20);
    if (rs.size() > 2) { rs.resize(2); rs.back() = cortarConPuntos(GUIA, rs.back() + U" …", r.w - 20); }
    const int y0 = r.y + (r.h - (int)rs.size() * 15) / 2;
    for (size_t i = 0; i < rs.size(); i++) l.escribir(GUIA, rs[i], r.x + (r.w - anchoTexto(GUIA, rs[i])) / 2, y0 + (int)i * 15, c);
    return;
  }
  std::u32string t = cortarConPuntos(BOTON, u32(b.texto), r.w - 16 - wi);
  int x = r.x + (r.w - anchoTexto(BOTON, t) - wi) / 2;
  if (b.icono) { l.iconoEn(b.icono, x + anchoIcono(b.icono) / 2, r.y + r.h / 2, c); x += wi; }
  l.escribir(BOTON, t, x, yCentrado(BOTON, r.y, r.h), c);
}
/* Dos botones (o uno) centrados en la fila `y`, de `w` cada uno. */
inline Rect rectPar(int n, int i, int y, int w = 85) {
  if (n <= 1) return {(ANCHO - w) / 2, y, w, ALTO_BOTON};
  const int x0 = (ANCHO - 2 * w - 8) / 2;
  return {x0 + i * (w + 8), y, w, ALTO_BOTON};
}

/* Un cartelito abajo, encima de lo que haya («Cancelado», «✓ Permitir»), con un botón opcional a la derecha («Deshacer»).
   Devuelve dónde quedó el botón. */
inline Rect cartel(Lienzo& l, const std::string& texto, const std::string& accion = "", uint16_t color = tema::TEXTO, int y = -1) {
  if (y < 0) y = ALTO - 12 - 36;
  l.rect(0, y - 4, ANCHO, 44, tema::FONDO);   // tapa lo que hubiera ahí (los botones de abajo)
  l.rectRedondeado(10, y, ANCHO - 20, 36, 18, tema::PANEL2);
  Rect r;
  if (!accion.empty()) {
    const int w = anchoTexto(BOTON, u32(accion)) + 24;
    r = {ANCHO - 10 - w, y, w, 36};
    l.escribir(BOTON, accion, r.x + 12, yCentrado(BOTON, y, 36), tema::INFO);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(texto), r.x - 22), 22, yCentrado(MEDIA, y, 36), color);
  } else {
    l.centrado(MEDIA, texto, yCentrado(MEDIA, y, 36), color, 22, ANCHO - 22);
  }
  return r;
}

/* ---------- lo que se mueve solo: la cara y su globo ---------- */
/* Cada pantalla con la cara anota acá cómo la dibujó; el programa la vuelve a dibujar cuando la pose o el globo cambian (no en
   cada vuelta: la pantalla queda quieta entre un cambio y otro). */
struct Animado {
  bool hay = false;
  GestoCara gesto = GE_QUIETA; int k = 1, habla = 0;
  GloboCara globo = GL_NADA;
  uint32_t cero = 0;             // el reloj de los gestos es millis() - cero (la llamada cuenta desde que empezó)
};
inline Animado& animado() { static Animado a; return a; }
/* Qué cuadro del globo se ve (lo que cambia de un cuadro a otro, como lo anima la oficina). */
inline int cuadroGlobo(GloboCara g, uint32_t t) {
  int c = globoSalta(g) ? (int)((t >> 2) % 2) * 16 : 0;
  switch (g) {
    case GL_PENSANDO: c += (t >> 1) % 3; break;
    case GL_ESCRIBIENDO: c += t % 8; break;
    case GL_HABLANDO: case GL_CAFE: c += (t >> 1) % 2; break;
    case GL_REUNION: case GL_AGENDA: case GL_MENSAJE: c += (t >> 2) % 2; break;
    case GL_TELEFONO: case GL_PLATA: c += (t >> 1) % 2; break;
    case GL_TEMPORIZADOR: c += t % 8; break;
    case GL_ALCELU: c += t % 4 < 3 ? t % 4 : 3; break;
    default: break;
  }
  return c;
}
/* Lo que se ve a los `ms`: si cambia, hay que dibujar de nuevo. */
inline uint32_t claveAnimado(const Animado& a, uint32_t ms) {
  if (!a.hay) return 0;
  const PoseCara p = poseDe(a.gesto, ms, a.habla);
  uint32_t c = (uint32_t)p.ojos | (uint32_t)p.boca << 3 | (uint32_t)p.rubor << 6;
  c = c * 131 + (uint32_t)(lroundf(p.dy * a.k) + 64);
  c = c * 131 + (uint32_t)(lroundf(p.cabX * a.k) + 64);
  c = c * 131 + (uint32_t)(lroundf(p.cabY * a.k) + 64);
  c = c * 131 + (uint32_t)cuadroGlobo(a.globo, ms / GLOBO_CUADRO_MS);
  return c;
}
/* La cara grande con su globo arriba a la derecha de la cabeza, y anotada para animarla. */
inline void caraConGlobo(Lienzo& l, const Cara& c, int x, int y, int k, GestoCara g, uint32_t ms, int habla, GloboCara gl, int num, int kGlobo,
                         int gx, int gy, int apagar = 0) {
  caraFina(l, c, x, y, k, poseDe(g, ms, habla), apagar);
  globo(l, gx, gy, gl, ms / GLOBO_CUADRO_MS, num, kGlobo, apagar);
  Animado& a = animado(); a.hay = true; a.gesto = g; a.k = k; a.habla = habla; a.globo = gl;
}
/* Sin cara (todavía no llegó, o la oficina es vieja): la inicial en un círculo, en el lugar de la cabeza. */
inline void sinCara(Lienzo& l, const std::string& nombre, int cx, int cy, int r) { caraEnCirculo(l, Cara(), nombre, cx, cy, r); }

/* ---------- la tarjeta de «lo de ahora»: abajo en Inicio (con su rayita: se sube a Hoy) y arriba de todo en Hoy ---------- */
struct TarjetaAhora {
  std::string rotulo;           // arriba, en color: «En 10 minutos», «Te espera · y 2 más», «Ahora · Juli»
  std::string numero;           // grande, en números: lo que le falta al temporizador («7:42»)
  std::string titulo;           // en letra de título, hasta dos renglones
  std::string detalle;          // chiquito, en gris (un renglón si hay botones; si no, dos)
  std::string pie;              // abajo, en azul: «Contestale» (con el micrófono)
  uint16_t colorRotulo = tema::AVISO, colorPie = tema::INFO;
  uint16_t borde = 0;           // un aviso que recién llega: el borde ámbar
  char32_t iconoPie = 0;
  float progreso = -1;          // la barrita (la reunión que se acerca, el temporizador); <0: no hay
  std::vector<Boton> botones;   // 0 a 2: un aviso que pide decidir (en Hoy, también lo que te espera)
  bool asa = false;             // la rayita de arriba (Inicio)
  bool compacta = false;        // Inicio: una tira de dos renglones (lo que es y cuándo), que no le tape la cara; abierta, en Hoy
  bool fila = false;            // Hoy: sin caja, una raya de color al costado; el texto a todo lo ancho y los botones debajo
};
static const int AHORA_PAD = 12, AHORA_BOTON = 40;
inline bool hayAhora(const TarjetaAhora& t) { return !t.rotulo.empty() || !t.titulo.empty() || !t.numero.empty(); }
inline int renglonesAhora(const Letra& l, const std::string& t, int ancho, int max) {
  return t.empty() ? 0 : std::min(max, std::max(1, (int)envolver(l, u32(t), ancho).size()));
}
inline int detalleMaxAhora(const TarjetaAhora& t) { return t.botones.empty() ? 2 : 1; }
/* El alto de la tarjeta de ancho `w` (lo que se dibuja, de arriba abajo). */
static const int AHORA_COMPACTA = 60;
/* La fila de Hoy: el texto arranca después de la raya; los botones, debajo, del ancho de lo que dicen. */
static const int FILA_TEXTO = 14, FILA_BOTON = 44;
inline int altoFila(const TarjetaAhora& t, int w) {
  const int ancho = w - FILA_TEXTO;
  int y = 18;
  if (!t.numero.empty()) y += 42;
  if (!t.titulo.empty()) y += renglonesAhora(ENCAB, t.titulo, ancho, 2) * 22 + 2;
  y += renglonesAhora(CHICA, t.detalle, ancho, 2) * 17;
  if (t.progreso >= 0) y += 12;
  if (!t.pie.empty()) y += 24;
  if (!t.botones.empty()) y += 10 + FILA_BOTON;
  return y + 2;
}
inline int anchoBotonFila(const Boton& b) {
  return std::max(92, anchoTexto(BOTON, u32(b.texto)) + (b.icono ? anchoIcono(b.icono) + 5 : 0) + 36);
}
inline int altoAhora(const TarjetaAhora& t, int w) {
  if (t.compacta) return AHORA_COMPACTA;
  if (t.fila) return altoFila(t, w);
  const int ancho = w - 2 * AHORA_PAD;
  int y = 10 + (t.asa ? 6 : 0) + 21;
  if (!t.numero.empty()) y += 42;
  if (!t.titulo.empty()) y += renglonesAhora(ENCAB, t.titulo, ancho, 2) * 22 + 3;
  if (t.progreso >= 0) y += 16;
  y += renglonesAhora(CHICA, t.detalle, ancho, detalleMaxAhora(t)) * 17;
  if (!t.pie.empty()) y += 24;
  if (!t.botones.empty()) y += 8 + AHORA_BOTON;
  return y + 12;
}
/* Sus botones, en la tarjeta dibujada en `r`. */
inline Rect rectBotonAhora(const TarjetaAhora& t, const Rect& r, int i) {
  const int n = std::min(2, (int)t.botones.size());
  if (i < 0 || i >= n) return Rect();
  if (t.fila) {
    int x = r.x + FILA_TEXTO;
    for (int j = 0; j < i; j++) x += anchoBotonFila(t.botones[j]) + 8;
    return {x, r.y + r.h - 2 - FILA_BOTON, std::min(anchoBotonFila(t.botones[i]), r.x + r.w - x), FILA_BOTON};
  }
  const int x = r.x + AHORA_PAD, w = r.w - 2 * AHORA_PAD, bw = (w - 8 * (n - 1)) / n;
  return {x + i * (bw + 8), r.y + r.h - 12 - AHORA_BOTON, bw, AHORA_BOTON};
}
inline void filaAhora(Lienzo& l, const Rect& r, const TarjetaAhora& t) {
  l.rectRedondeado(r.x, r.y, 4, r.h, 2, t.colorRotulo);
  const int x = r.x + FILA_TEXTO, ancho = r.w - FILA_TEXTO;
  int y = r.y;
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.rotulo), ancho), x, y, t.colorRotulo); y += 18;
  if (!t.numero.empty()) { l.escribir(HORA, t.numero, x - 1, y, tema::TEXTO); y += 42; }
  if (!t.titulo.empty()) y += l.parrafo(ENCAB, t.titulo, x, y, ancho, 2, 22, tema::TEXTO) + 2;
  if (!t.detalle.empty()) y += l.parrafo(CHICA, t.detalle, x, y, ancho, 2, 17, tema::SUAVE);
  if (t.progreso >= 0) {
    const float p = std::min(1.f, t.progreso);
    l.rectRedondeado(x, y + 5, ancho, 4, 2, tema::PANEL2);
    l.rectRedondeado(x, y + 5, std::max(4, (int)(ancho * p)), 4, 2, t.colorRotulo);
    y += 12;
  }
  if (!t.pie.empty()) {
    int xp = x;
    if (t.iconoPie) { l.iconoEn(t.iconoPie, xp + anchoIcono(t.iconoPie) / 2, y + 4 + CHICA.alto / 2, t.colorPie); xp += anchoIcono(t.iconoPie) + 4; }
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.pie), x + ancho - xp), xp, y + 4, t.colorPie);
  }
  for (int i = 0; i < (int)t.botones.size() && i < 2; i++) boton(l, t.botones[i], rectBotonAhora(t, r, i));
}
inline void tarjetaAhora(Lienzo& l, const Rect& r, const TarjetaAhora& t) {
  if (t.fila) { filaAhora(l, r, t); return; }
  if (t.borde) l.rectRedondeado(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 18, t.borde);
  l.rectRedondeado(r.x, r.y, r.w, r.h, 16, tema::PANEL);
  const int x = r.x + AHORA_PAD, ancho = r.w - 2 * AHORA_PAD;
  if (t.compacta) {
    // arriba lo que es (en color) y, a la derecha, el número (lo que falta, la hora); abajo el título en un renglón
    const int wn = t.numero.empty() ? 0 : anchoTexto(MEDIA, u32(t.numero));
    if (wn) l.escribir(MEDIA, t.numero, x + ancho - wn, r.y + 9 + CHICA.base - MEDIA.base, tema::TEXTO);
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.rotulo), ancho - wn - (wn ? 8 : 0)), x, r.y + 9, t.colorRotulo);
    const std::string ti = t.titulo.empty() ? t.detalle : t.titulo;
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(ti), ancho - 14), x, r.y + 31, tema::TEXTO);
    l.iconoEn(I_ARRIBA, x + ancho - 4, r.y + 31 + MEDIA.alto / 2, tema::TENUE);   // abierta, en Hoy
    if (t.progreso >= 0) {
      const float p = std::min(1.f, t.progreso);
      l.rect(r.x + 16, r.y + r.h - 3, r.w - 32, 2, tema::PANEL2);
      l.rect(r.x + 16, r.y + r.h - 3, std::max(4, (int)((r.w - 32) * p)), 2, t.colorRotulo);
    }
    return;
  }
  int y = r.y + 10;
  if (t.asa) { l.rectRedondeado(r.x + r.w / 2 - 12, r.y + 6, 24, 3, 1, tema::RAYITA); y += 6; }
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.rotulo), ancho), x, y, t.colorRotulo); y += 21;
  if (!t.numero.empty()) { l.escribir(HORA, t.numero, x - 1, y, tema::TEXTO); y += 42; }
  if (!t.titulo.empty()) y += l.parrafo(ENCAB, t.titulo, x, y, ancho, 2, 22, tema::TEXTO) + 3;
  if (t.progreso >= 0) {
    const float p = std::min(1.f, t.progreso);
    l.rectRedondeado(x, y + 2, ancho, 6, 3, tema::PANEL2);
    l.rectRedondeado(x, y + 2, std::max(6, (int)(ancho * p)), 6, 3, t.colorRotulo);
    y += 16;
  }
  if (!t.detalle.empty()) y += l.parrafo(CHICA, t.detalle, x, y, ancho, detalleMaxAhora(t), 17, tema::SUAVE);
  if (!t.pie.empty()) {
    int xp = x;
    if (t.iconoPie) { l.iconoEn(t.iconoPie, xp + anchoIcono(t.iconoPie) / 2, y + 4 + CHICA.alto / 2, t.colorPie); xp += anchoIcono(t.iconoPie) + 4; }
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.pie), x + ancho - xp), xp, y + 4, t.colorPie);
  }
  for (int i = 0; i < (int)t.botones.size() && i < 2; i++) boton(l, t.botones[i], rectBotonAhora(t, r, i));
}

/* ---------- Inicio: ella sola y, si hay, lo de ahora en una tarjeta abajo. La hora, al tocarla (o al prender la pantalla) ---------- */
struct Inicio {
  std::string hora;             // «10:42»; vacío si todavía no se sabe (se muestra el nombre)
  std::string fecha;            // «mié 10»
  std::string nombre; Cara cara;
  GestoCara gesto = GE_QUIETA;
  GloboCara globo = GL_NADA;    // como en la oficina: el café si está libre, lo que está haciendo, la bandeja si algo te espera…
  int globoNum = 0;             // el numerito de la bandeja
  uint32_t ms = 0;              // el reloj de los gestos
  bool verHora = false;         // un rato: la hora, la fecha, los caminos a la oficina, la batería (y «Hoy», si no hay tarjeta)
  TarjetaAhora ahora;           // lo de ahora (vacía: ella sola); se ve un rato, con la hora, y después queda la flechita
  uint16_t marca = 0;           // escondida la tarjeta: el puntito de su color al lado de «Hoy» (0: no hay nada)
  int bateria = -1; bool cargando = false;
  Enlace wifi = EN_NADA, ble = EN_NADA;
};
static const int INICIO_CARA_K = 6, INICIO_CARA_Y = 40;
inline int caraInicioX(int k) { return centroCol() - FINA * k / 2; }
/* La tarjeta de abajo (w = 0 si no hay). */
inline Rect rectAhoraInicio(const Inicio& v) {
  if (!hayAhora(v.ahora)) return Rect();
  TarjetaAhora t = v.ahora; t.asa = !t.compacta;
  const int w = der() - izq() + 8, h = altoAhora(t, w);
  return {izq() - 4, ALTO - 8 - h, w, h};
}
/* Sin tarjeta y con la hora a la vista: «Hoy», abajo. */
static const Rect INICIO_SOLAPA = {0, 236, ANCHO, ALTO - 236};

inline void pantallaInicio(Lienzo& l, const Inicio& v) {
  l.llenar(tema::FONDO);
  const Rect r = rectAhoraInicio(v);
  const bool tira = r.w > 0 && v.ahora.compacta;
  const bool tarjeta = r.w > 0 && !tira;
  // ella: siempre del mismo tamaño y en el mismo lugar; la tarjeta, cuando se ve (un rato), va encima
  const int k = INICIO_CARA_K, x = caraInicioX(k), y = INICIO_CARA_Y;
  const int gx = x + 28 * k, gy = std::max(2, y - 12);
  if (v.cara.hay()) caraConGlobo(l, v.cara, x, y, k, v.gesto, v.ms, 0, v.globo, v.globoNum, 2, gx, gy);
  else sinCara(l, v.nombre, centroCol(), 130, 40);
  if (tarjeta) {
    l.desvanecer(r.y - 6, r.y + 12, tema::FONDO, false);   // poquito: que se le vean los ojos
    l.rect(0, r.y + 12, ANCHO, ALTO - r.y - 12, tema::FONDO);
    TarjetaAhora t = v.ahora; t.asa = true;
    tarjetaAhora(l, r, t);
  } else if (tira) {
    l.desvanecer(r.y - 12, r.y, tema::FONDO, false);
    l.rect(0, r.y, ANCHO, ALTO - r.y, tema::FONDO);
    tarjetaAhora(l, r, v.ahora);
  } else l.desvanecer(266, ALTO, tema::FONDO, false);   // apenas: ella se ve entera y clara hasta abajo
  if (!tarjeta && !tira) {      // abajo, una pastillita «^ Hoy» (con el puntito si hay algo esperando ahí)
    const int wh = anchoTexto(MEDIA, u32("Hoy")), wi = anchoIcono(I_ARRIBA);
    const int w = (v.marca ? 12 : 0) + wi + 2 + wh + 24, x = (ANCHO - w) / 2, py = ALTO - 34;
    l.rectRedondeado(x, py, w, 28, 14, tema::FONDO);
    int px = x + 12;
    if (v.marca) { l.circulo(px + 3.5f, py + 14.f, 3.5f, v.marca); px += 12; }
    l.iconoEn(I_ARRIBA, px + wi / 2, py + 14, tema::SUAVE); px += wi + 2;
    l.escribir(MEDIA, std::string("Hoy"), px, yCentrado(MEDIA, py, 28), tema::SUAVE);
  }
  if (!v.verHora) return;
  // la hora: grande, con la fecha abajo (sin la hora todavía, el nombre en un renglón)
  const std::u32string hora = v.hora.empty() ? cortarConPuntos(TITULO, u32(v.nombre), der() - izq() - 40) : u32(v.hora);
  if (!v.hora.empty()) {
    l.rect(0, 0, ANCHO, 60, tema::FONDO); l.desvanecer(60, 92, tema::FONDO, true);
    l.escribir(HORA, hora, izq(), 10, tema::TEXTO);
    const int wf = v.fecha.empty() ? 0 : l.escribir(CHICA, v.fecha, izq() + 2, 50, tema::SUAVE);
    bateriaSiHace(l, izq() + 2 + wf + (wf ? 8 : 0), 53, v.bateria, v.cargando);
  } else {
    l.rect(0, 0, ANCHO, 42, tema::FONDO); l.desvanecer(42, 62, tema::FONDO, true);
    l.escribir(TITULO, hora, izq(), 12, tema::TEXTO);
    const int xf = izq() + anchoTexto(TITULO, hora) + 8;
    const int wf = v.fecha.empty() || v.hora.empty() ? 0 : l.escribir(CHICA, v.fecha, xf, 12 + TITULO.base - CHICA.base, tema::SUAVE);
    bateriaSiHace(l, xf + wf + (wf ? 8 : 0), 22, v.bateria, v.cargando);
  }
  enlacesArriba(l, v.wifi, v.ble);
  if (v.cara.hay()) globo(l, gx, gy, v.globo, v.ms / GLOBO_CUADRO_MS, v.globoNum, 2);   // el globo, encima de lo tapado
}


/* ---------- Hoy (desde abajo): lo de ahora abierto, lo que te espera y la agenda del día ---------- */
struct Hoy {
  std::string fecha;                    // «mié 10»
  TarjetaAhora ahora;                   // arriba de todo, con sus botones (vacía: no hay)
  std::vector<std::string> teEspera;    // lo que espera una respuesta tuya (lo que era Para vos)
  int recordar = 0;                     // cuántas cosas propone guardar la oficina en la memoria («Para recordar»)
  std::vector<FilaAgenda> agenda;       // el día por hora
  std::string mensaje;                  // si no hay datos: por qué («Sin conexión»)
  bool actualizando = false;            // lo que se ve es de la última vez: todavía no contestó la oficina
  int desplazado = 0;
};
enum TipoItemHoy { IH_AHORA, IH_ESPERA, IH_RECORDAR, IH_AGENDA, IH_ROTULO, IH_VACIO };
struct ItemHoy { TipoItemHoy tipo; int indice; int y; int h; };
static const int HOY_ARRIBA = 46, HOY_VENTANA = ALTO - HOY_ARRIBA;
inline int anchoAhoraHoy() { return der() - izq() + 8; }
/* Dónde va cada cosa de Hoy (desde arriba de la lista, sin desplazar). Devuelve el alto de todo. */
inline int armarHoy(const Hoy& h, std::vector<ItemHoy>& items) {
  items.clear();
  int y = 6;
  const bool ahora = hayAhora(h.ahora);
  if (ahora) { const int a = altoAhora(h.ahora, anchoAhoraHoy()); items.push_back({IH_AHORA, 0, y, a}); y += a + 16; }
  if (!ahora || !h.teEspera.empty() || h.recordar > 0) {   // con lo de ahora arriba, «Te espera» solo si hay algo más
    items.push_back({IH_ROTULO, 0, y, 13}); y += 13;
    for (size_t i = 0; i < h.teEspera.size(); i++) { items.push_back({IH_ESPERA, (int)i, y, ALTO_FILA}); y += ALTO_FILA; }
    if (h.recordar > 0) { items.push_back({IH_RECORDAR, 0, y, ALTO_FILA}); y += ALTO_FILA; }
    if (h.teEspera.empty() && h.recordar <= 0) { items.push_back({IH_VACIO, 0, y, ALTO_FILA}); y += ALTO_FILA; }
    y += 14;
  }
  items.push_back({IH_ROTULO, 1, y, 13}); y += 13;
  for (size_t i = 0; i < h.agenda.size(); i++) { items.push_back({IH_AGENDA, (int)i, y, ALTO_FILA}); y += ALTO_FILA; }
  if (h.agenda.empty()) { items.push_back({IH_VACIO, 1, y, ALTO_FILA}); y += ALTO_FILA; }
  return y + 30;
}
/* Qué hay a la altura `py` de la pantalla (-1: nada que se toque). */
inline int itemHoyEn(const std::vector<ItemHoy>& items, int desplazado, int py) {
  if (py < HOY_ARRIBA) return -1;
  const int y = py - HOY_ARRIBA + desplazado;
  for (size_t i = 0; i < items.size(); i++)
    if (y >= items[i].y && y < items[i].y + items[i].h && items[i].tipo != IH_ROTULO && items[i].tipo != IH_VACIO) return (int)i;
  return -1;
}
/* Lo de ahora en la pantalla (va primero en la lista; w = 0 si no hay). */
inline Rect rectAhoraHoy(const Hoy& h) {
  if (!hayAhora(h.ahora)) return Rect();
  return {izq() - 4, HOY_ARRIBA + 6 - h.desplazado, anchoAhoraHoy(), altoAhora(h.ahora, anchoAhoraHoy())};
}

inline void pantallaHoy(Lienzo& l, const Hoy& h) {
  l.llenar(tema::FONDO);
  rayita(l);
  const int wh = l.escribir(ENCAB, std::string("Hoy"), izq(), 15, tema::TEXTO);
  const int wf = h.fecha.empty() ? 0 : l.escribir(CHICA, h.fecha, izq() + wh + 6, 15 + ENCAB.base - CHICA.base, tema::SUAVE);   // sobre la misma línea
  if (h.actualizando) l.escribir(CHICA, std::string("· actualizando…"), izq() + wh + 6 + wf + (wf ? 5 : 0), 15 + ENCAB.base - CHICA.base, tema::TENUE);
  std::vector<ItemHoy> items;
  armarHoy(h, items);
  const int x = izq(), w = der() - izq();
  l.recortar(0, HOY_ARRIBA, ANCHO, ALTO);
  for (const ItemHoy& it : items) {
    const int y = HOY_ARRIBA + it.y - h.desplazado;
    if (y >= ALTO || y + it.h <= HOY_ARRIBA) continue;
    switch (it.tipo) {
      case IH_AHORA: tarjetaAhora(l, {izq() - 4, y, anchoAhoraHoy(), it.h}, h.ahora); break;
      case IH_ROTULO:
        rotuloSeccion(l, it.indice == 0 ? "TE ESPERA" : "AGENDA", x, y, it.indice == 0 ? tema::AVISO : tema::INFO);
        break;
      case IH_ESPERA:
        l.circulo(x + 3.5f, y + ALTO_FILA / 2.f, 3.5f, tema::AVISO);
        l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(h.teEspera[it.indice]), w - 15), x + 15, yCentrado(MEDIA, y, ALTO_FILA), tema::TEXTO);
        l.rect(x, y + ALTO_FILA - 1, w, 1, tema::PANEL2);
        break;
      case IH_RECORDAR: {
        l.anillo(x + 3.5f, y + ALTO_FILA / 2.f, 3.5f, 2, tema::SUAVE);
        const int wr = l.escribir(MEDIA, std::string("Para recordar"), x + 15, yCentrado(MEDIA, y, ALTO_FILA), tema::TEXTO);
        l.escribir(MEDIA, " · " + std::to_string(h.recordar), x + 15 + wr, yCentrado(MEDIA, y, ALTO_FILA), tema::SUAVE);
        l.rect(x, y + ALTO_FILA - 1, w, 1, tema::PANEL2);
        break;
      }
      case IH_AGENDA: filaAgenda(l, h.agenda[it.indice], x, y, w); break;
      case IH_VACIO: {
        std::string t = it.indice == 0 ? (!h.mensaje.empty() ? h.mensaje : h.actualizando ? "Buscando…" : "Nada te espera") : "Nada más en la agenda";
        l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(t), w), x, yCentrado(MEDIA, y, ALTO_FILA), it.indice == 0 && !h.mensaje.empty() ? tema::PELIGRO : tema::TENUE);
        break;
      }
    }
  }
  l.desvanecer(ALTO - 40, ALTO, tema::FONDO, false);
  l.sinRecorte();
}

/* ---------- una tarjeta encima: algo de Hoy que se contesta con un toque, una pregunta para recordar, el temporizador ---------- */
struct Tarjeta {
  std::string rotulo;           // arriba: «Te necesita · Beto», «Para recordar»
  std::string indice;           // arriba a la derecha: «1 de 3»
  std::string titulo;           // grande; vacío: el texto va en letra de leer
  std::string detalle;
  std::vector<Boton> botones;   // 0 a 2
  uint16_t colorRotulo = tema::SUAVE;
  uint16_t marco = 0;           // un borde de color (el temporizador que sonó)
  char32_t icono = 0;           // antes del rótulo
  std::string pie;              // abajo, en azul, con el micrófono: «Contestale hablando»
};
static const int TARJETA_BOTONES_Y = 230;
inline Rect rectBotonTarjeta(const Tarjeta& t, int i) {   // uno: todo el ancho; dos: mitad cada uno
  const int n = (int)t.botones.size(), w = n <= 1 ? der() - izq() : (der() - izq() - 8) / 2;
  return {izq() + i * (w + 8), TARJETA_BOTONES_Y, w, ALTO_BOTON};
}

inline void pantallaTarjeta(Lienzo& l, const Tarjeta& t) {
  l.llenar(tema::FONDO);
  if (t.marco) l.marco(3, t.marco);
  int x = MARGEN;
  if (t.icono) { l.iconoEn(t.icono, x + anchoIcono(t.icono) / 2, 16 + GUIA.alto / 2, t.colorRotulo); x += anchoIcono(t.icono) + 5; }
  const int wi = t.indice.empty() ? 0 : anchoTexto(CHICA, u32(t.indice));
  l.escribir(GUIA, cortarConPuntos(GUIA, u32(t.rotulo), ANCHO - MARGEN - x - wi - 8), x, 16, t.colorRotulo);
  if (wi) l.escribir(CHICA, t.indice, ANCHO - MARGEN - wi, 16, tema::TENUE);
  int abajo = t.botones.empty() ? ALTO - 16 : TARJETA_BOTONES_Y - 10;
  if (!t.pie.empty()) {
    abajo -= 24;
    const int xp = izq() + anchoIcono(I_MIC) + 5;
    l.iconoEn(I_MIC, izq() + anchoIcono(I_MIC) / 2, abajo + 6 + CHICA.alto / 2, tema::INFO);
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(t.pie), der() - xp), xp, abajo + 6, tema::INFO);
  }
  int y = 40;
  if (!t.titulo.empty()) {
    y += l.parrafo(TITULO, t.titulo, izq(), y, der() - izq(), t.detalle.empty() ? 6 : 3, 23, tema::TEXTO) + 8;
    const int cabe = (abajo - y) / 17;
    if (cabe > 0 && !t.detalle.empty()) l.parrafo(CHICA, t.detalle, izq(), y, der() - izq() - 16, cabe, 17, tema::SUAVE);
  } else {
    const int cabe = (abajo - y) / 22;
    if (cabe > 0) l.parrafo(CUERPO, t.detalle, izq(), y, der() - izq(), cabe, 22, tema::TEXTO);
  }
  for (size_t i = 0; i < t.botones.size() && i < 2; i++) boton(l, t.botones[i], rectBotonTarjeta(t, (int)i));
}

/* ---------- un aviso con la pantalla apagada: en negro, la hora y quién te necesita ---------- */
struct AvisoApagado { std::string hora, quien; };
inline void pantallaAvisoApagado(Lienzo& l, const AvisoApagado& a) {
  l.llenar(tema::NEGRO);
  const int c0 = GUIA_LUGAR, c1 = ANCHO - GUIA_LUGAR;
  if (!a.hora.empty()) l.centrado(HORA, a.hora, 58, tema::TENUE, c0, c1);
  std::u32string q = cortarConPuntos(BOTON, u32(a.quien), c1 - c0 - 30);
  const int w = anchoIcono(I_CAMPANA) + 6 + anchoTexto(BOTON, q), x = c0 + (c1 - c0 - w) / 2;
  l.iconoEn(I_CAMPANA, x + anchoIcono(I_CAMPANA) / 2, 118 + BOTON.alto / 2, tema::AVISO);
  l.escribir(BOTON, q, x + anchoIcono(I_CAMPANA) + 6, 118, tema::TEXTO);
  l.centrado(CHICA, "Tocá para ver", 144, tema::TENUE, c0, c1);
}

/* ---------- la charla: arriba de qué es, lo tuyo en burbuja, lo de ella para leer y una barra fija abajo ---------- */
struct Intercambio { std::string tuyo, respuesta; };
/* Un renglón ya armado de la charla (se arma una vez y se desplaza). */
struct RenglonCharla { int item; bool tuyo; std::u32string texto; int y; bool grande = false; };
/* Cómo está la charla: como siempre, escuchándote (la barra roja), pensando o escribiendo la respuesta. */
enum ModoCharla { MC_NORMAL, MC_ESCUCHA, MC_PIENSA, MC_ESCRIBE };
struct Charla {
  std::string titulo;           // de qué es la charla (lo primero que dijiste); vacío: una charla nueva
  std::vector<RenglonCharla> renglones;
  std::vector<int> yItem;       // dónde empieza cada intercambio
  int alto = 0;                 // de todo
  int yPuntos = -1;             // dónde van los tres puntitos (pensando), o -1
  int yOpciones = -1;           // dónde empiezan las opciones de la última pregunta, o -1
  int desplazado = 0;
  bool sinBarra = false;        // la respuesta no entra con la barra de abajo: se esconde (armarCharla lo decide)
  bool barraVuelta = false;     // tocó abajo para traerla de vuelta
  int tocando = -1;             // el intercambio cuya respuesta se está escuchando
  // lo que se está hablando ahora
  ModoCharla modo = MC_NORMAL;
  int desdeNuevo = 1 << 30;     // los intercambios antes de este, atenuados (mientras se habla)
  int niveles[9] = {0};         // lo último que se oyó (0 a 100), el más nuevo al final: las barras de «Te escucho»
  std::string haciendo;         // qué está haciendo ella («Mirando la agenda»)
  std::string arriba;           // en vez del título («Contestando a Beto»)
  std::string sobre;            // la charla es sobre un archivo de la Biblioteca: va en una píldora en vez del título
  bool sino = false;            // la última respuesta es una pregunta de sí o no: la barra cambia a No / Sí
  std::vector<std::string> opciones;   // la última respuesta tiene opciones: van debajo, una por renglón
  uint32_t ms = 0;              // para la animación de los puntitos (y la de ella, en una charla vacía)
  Cara cara;                    // ella, en una charla vacía (sin cara: la inicial)
  std::string nombre;
  GloboCara globo = GL_NADA;
};
static const int CHARLA_ARRIBA = 32, CHARLA_BARRA = 224, CHARLA_BARRA_ESCUCHA = 224;
static const int CHARLA_INTER_TUYO = 16, CHARLA_INTER = 22, CHARLA_OPCION = 40, MAX_OPCIONES = 4;
static const int CHARLA_INTER_GRANDE = 27, CHARLA_MAX_GRANDE = 5;   // la última respuesta, si es corta: en letra grande
inline int charlaAbajo(const Charla& c) { return c.sinBarra ? ALTO - 4 : c.modo == MC_ESCUCHA ? CHARLA_BARRA_ESCUCHA : CHARLA_BARRA; }
inline int charlaVentana(const Charla& c) { return charlaAbajo(c) - CHARLA_ARRIBA; }

inline void armarCharla(Charla& c, const std::vector<Intercambio>& items) {
  c.renglones.clear(); c.yItem.clear(); c.yPuntos = -1; c.yOpciones = -1;
  int y = 8;
  const int anchoTuyo = std::min(150, der() - izq() - 24) - 18;
  for (size_t i = 0; i < items.size(); i++) {
    c.yItem.push_back(y);
    if (!items[i].tuyo.empty()) {
      auto r = envolver(CHICA, u32(items[i].tuyo), anchoTuyo);
      if (r.size() > 6) { r.resize(6); r.back() = cortarConPuntos(CHICA, r.back() + U" …", anchoTuyo); }
      for (auto& t : r) { c.renglones.push_back({(int)i, true, t, y}); y += CHARLA_INTER_TUYO; }
      y += 10 + 10;
    }
    if (items[i].respuesta.empty()) {
      if (i + 1 == items.size()) { c.yPuntos = y; y += 22; }
    } else {
      auto r = envolver(CUERPO, u32(items[i].respuesta), der() - izq());
      if (i + 1 == items.size() && c.modo == MC_NORMAL) {   // la última, ya escrita: si es corta, grande
        auto g = envolver(TITULO, u32(items[i].respuesta), der() - izq());
        if ((int)g.size() <= CHARLA_MAX_GRANDE) {
          for (auto& t : g) { c.renglones.push_back({(int)i, false, t, y, true}); y += CHARLA_INTER_GRANDE; }
          r.clear();
        }
      }
      for (auto& t : r) { c.renglones.push_back({(int)i, false, t, y}); y += CHARLA_INTER; }
    }
    y += 14;
  }
  if (!c.opciones.empty()) {
    c.yOpciones = y - 6;
    y += (int)std::min<size_t>(c.opciones.size(), MAX_OPCIONES) * (CHARLA_OPCION + 5) + 4;
  }
  c.alto = y;
  c.sinBarra = !c.barraVuelta && c.modo == MC_NORMAL && !c.sino && c.opciones.empty() && !c.yItem.empty() &&
               c.alto - std::max(0, c.yItem.back() - 26) > CHARLA_BARRA - CHARLA_ARRIBA;   // lo último no entra con la barra
}

/* Cuánto bajar para que se vea lo último: el último intercambio arriba (con un poquito del anterior), o el final si no entra. */
inline int desplazamientoAlUltimo(const Charla& c) {
  const int v = charlaVentana(c);
  if (c.yItem.empty()) return 0;
  const int ultimo = c.yItem.back() > 0 ? std::max(0, c.yItem.back() - 26) : 0;
  return c.alto - ultimo > v ? c.alto - v : ultimo;
}
/* Hasta dónde se puede bajar (más allá del final, si lo último quedó arriba). */
inline int maxDesplazamiento(const Charla& c) { return std::max(c.alto - charlaVentana(c), desplazamientoAlUltimo(c)); }

/* ¿Qué intercambio hay a la altura `py` de la pantalla? -1 si ninguno. */
inline int itemEn(const Charla& c, int py) {
  if (py < CHARLA_ARRIBA || py >= charlaAbajo(c)) return -1;
  int y = py - CHARLA_ARRIBA + c.desplazado, item = -1;
  for (size_t i = 0; i < c.yItem.size(); i++) if (c.yItem[i] <= y) item = (int)i;
  return item;
}
/* La opción i en la pantalla (para tocarla). */
inline Rect rectOpcion(const Charla& c, int i) {
  if (c.yOpciones < 0) return Rect();
  return {izq(), CHARLA_ARRIBA + c.yOpciones + i * (CHARLA_OPCION + 5) - c.desplazado, der() - izq(), CHARLA_OPCION};
}
/* Arriba: el título (abre la lista de charlas). Abajo: Nueva y Llamar, o No y Sí. */
static const Rect CHARLA_TITULO = {0, 0, ANCHO - 40, CHARLA_ARRIBA};
inline bool charlaVacia(const Charla& c) { return c.renglones.empty() && c.yPuntos < 0; }
/* Abajo, como en el teléfono: «Nueva» y «Llamar», redondos de 48 con el nombre debajo; en una charla vacía, solo «Llamar».
   Lo que se toca es el círculo y su nombre. */
static const int CHARLA_BOTON_Y = 228, CHARLA_BOTON_H = 48;        // No / Sí
static const int CHARLA_REDONDO_Y = 238, CHARLA_REDONDO_R = 24;    // el centro de los redondos
inline int xCharlaNueva() { return centroCol() - 44; }
inline int xCharlaLlamar(const Charla& c) { return charlaVacia(c) ? centroCol() : centroCol() + 44; }
inline Rect rectRedondoCharla(int cx) { return {cx - 32, CHARLA_REDONDO_Y - CHARLA_REDONDO_R - 4, 64, ALTO - (CHARLA_REDONDO_Y - CHARLA_REDONDO_R - 4)}; }
inline Rect rectCharlaNueva(const Charla& c) { return charlaVacia(c) ? Rect() : rectRedondoCharla(xCharlaNueva()); }
inline Rect rectCharlaLlamar(const Charla& c) { return rectRedondoCharla(xCharlaLlamar(c)); }
inline void redondoCharla(Lienzo& l, int cx, char32_t icono, const std::string& t, uint16_t fondo, uint16_t color) {
  l.circulo(cx, CHARLA_REDONDO_Y, CHARLA_REDONDO_R, fondo);
  l.iconoEn(icono, cx, CHARLA_REDONDO_Y, color);
  l.centrado(MINI, t, CHARLA_REDONDO_Y + CHARLA_REDONDO_R + 2, tema::SUAVE, cx - 40, cx + 40);
}
/* Con la barra escondida, tocar esta franja de abajo la trae de vuelta. */
static const Rect CHARLA_TRAER_BARRA = {0, ALTO - 36, ANCHO, 36};
static const Rect CHARLA_NO = {24, CHARLA_BOTON_Y, 92, CHARLA_BOTON_H}, CHARLA_SI = {124, CHARLA_BOTON_Y, 92, CHARLA_BOTON_H};

inline void pantallaCharla(Lienzo& l, const Charla& c) {
  l.llenar(tema::FONDO);
  rayita(l);
  const int abajo = charlaAbajo(c);
  // lo que se habló
  l.recortar(0, CHARLA_ARRIBA, ANCHO, abajo);
  const bool hablando = c.modo != MC_NORMAL;
  for (size_t i = 0; i < c.renglones.size();) {   // las burbujas de lo tuyo: una por intercambio, del ancho de su renglón más largo
    if (!c.renglones[i].tuyo) { i++; continue; }
    size_t j = i; int ancho = 0;
    while (j < c.renglones.size() && c.renglones[j].tuyo && c.renglones[j].item == c.renglones[i].item) { ancho = std::max(ancho, anchoTexto(CHICA, c.renglones[j].texto)); j++; }
    const int y0 = CHARLA_ARRIBA + c.renglones[i].y - c.desplazado, alto = (int)(j - i) * CHARLA_INTER_TUYO + 10;
    if (y0 < abajo && y0 + alto > CHARLA_ARRIBA) {
      const bool viejo = hablando && c.renglones[i].item < c.desdeNuevo;
      const int x = der() - ancho - 18;
      l.rectRedondeado(x, y0, ancho + 18, alto, 11, viejo ? tema::PANEL2 : tema::YO);
      for (size_t k = i; k < j; k++) l.escribir(CHICA, c.renglones[k].texto, x + 9, y0 + 4 + (int)(k - i) * CHARLA_INTER_TUYO, viejo ? tema::TENUE : tema::TEXTO);
    }
    i = j;
  }
  const RenglonCharla* ultimo = nullptr;
  for (const auto& r : c.renglones) {
    if (r.tuyo) continue;
    ultimo = &r;
    const int y = CHARLA_ARRIBA + r.y - c.desplazado;
    if (y >= abajo || y + CHARLA_INTER_GRANDE < CHARLA_ARRIBA) continue;
    const bool viejo = hablando && r.item < c.desdeNuevo;
    l.escribir(r.grande ? TITULO : CUERPO, r.texto, izq(), y, r.item == c.tocando ? tema::OK : viejo ? tema::TENUE : tema::TEXTO);
  }
  if (c.modo == MC_ESCRIBE && ultimo && ultimo->item >= c.desdeNuevo) {   // el cursor: sigue escribiendo
    const int y = CHARLA_ARRIBA + ultimo->y - c.desplazado;
    l.rect(izq() + anchoTexto(CUERPO, ultimo->texto) + 2, y + 3, 2, 16, tema::INFO);
  }
  if (c.yPuntos >= 0 && c.modo == MC_PIENSA) {
    const int fase = (int)(c.ms / 250) % 3, y = CHARLA_ARRIBA + c.yPuntos - c.desplazado + 6;
    const uint16_t tonos[3] = {tema::INFO, tema::INFO_MEDIO, tema::INFO_OSCURO};
    for (int i = 0; i < 3; i++) l.circulo(izq() + 3 + i * 10, y + 3, 3, tonos[(i - fase + 3) % 3]);
  }
  for (int i = 0; i < (int)c.opciones.size() && i < MAX_OPCIONES; i++) {
    const Rect r = rectOpcion(c, i);
    l.rectRedondeado(r.x, r.y, r.w, r.h, r.h / 2, tema::YO);
    l.rectRedondeado(r.x + 1, r.y + 1, r.w - 2, r.h - 2, r.h / 2 - 1, tema::FONDO);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(c.opciones[i]), r.w - 22), r.x + 11, yCentrado(MEDIA, r.y, r.h), tema::TEXTO);
  }
  l.desvanecer(CHARLA_ARRIBA, CHARLA_ARRIBA + 20, tema::FONDO, true);
  l.desvanecer(abajo - 24, abajo, tema::FONDO, false);
  l.sinRecorte();
  if (charlaVacia(c) && (c.modo == MC_NORMAL || c.modo == MC_ESCUCHA)) {
    // una charla vacía: ella, esperando (o escuchándote, con las barras de lo que oye debajo)
    const bool escucha = c.modo == MC_ESCUCHA;
    const int k = 3, x = centroCol() - FINA * k / 2, y = 40;
    if (c.cara.hay()) caraConGlobo(l, c.cara, x, y, k, escucha ? GE_ESCUCHA : GE_QUIETA, c.ms, 0, escucha ? GL_NADA : c.globo, 0, 2, x + 28 * k, y - 10);
    else sinCara(l, c.nombre, centroCol(), y + 50, 36);
    l.desvanecer(y + 84, y + 116, tema::FONDO, false); l.rect(0, y + 116, ANCHO, 214 - (y + 116), tema::FONDO);
    if (escucha) {
      for (int i = 0; i < 9; i++) {
        const int h = 6 + c.niveles[i] * 22 / 100, bx = centroCol() - 2 + (i - 4) * 9;
        l.rectRedondeado(bx, y + 134 - h / 2, 4, h, 2, tema::PELIGRO);
      }
      l.centrado(ENCAB, "Te escucho", y + 154, tema::PELIGRO);
      l.centrado(CHICA, "lo mando cuando termines", y + 182, tema::SUAVE);
    } else {
      l.centrado(ENCAB, "Hablame", y + 110, tema::TEXTO);
      l.centrado(CHICA, "apretá el micrófono cuando quieras", y + 136, tema::SUAVE);
    }
  }
  // arriba: de qué es la charla
  if (!c.sobre.empty() && c.arriba.empty()) {
    std::u32string u = cortarConPuntos(CHICA, u32("Sobre: " + c.sobre), der() - izq() - 16);
    const int w = anchoTexto(CHICA, u) + 16;
    l.rectRedondeado(izq(), 13, w, 22, 11, tema::PANEL);
    l.escribir(CHICA, u, izq() + 8, yCentrado(CHICA, 13, 22), tema::SUAVE);
  } else {
    const std::string t = !c.arriba.empty() ? c.arriba : c.titulo.empty() ? std::string("Charla nueva") : c.titulo;
    std::u32string u = cortarConPuntos(CHICA, u32(t), der() - izq() - 16);
    const int w = l.escribir(CHICA, u, izq(), 14, c.arriba.empty() ? tema::SUAVE : tema::PELIGRO);
    if (c.arriba.empty()) l.iconoEn(I_ABAJO, izq() + w + 9, 14 + CHICA.alto / 2 + 1, tema::SUAVE);
  }
  if (c.alto > charlaVentana(c)) {   // la barrita de desplazar, del lado sin guías
    const int v = charlaVentana(c), h = std::max(20, v * v / c.alto);
    const int y = CHARLA_ARRIBA + (v - h) * std::min(c.desplazado, c.alto - v) / std::max(1, c.alto - v);
    l.rectRedondeado(botonera().izquierda ? ANCHO - 5 : 2, y, 3, h, 1, tema::LINEA);
  }
  // la barra de abajo: sin raya, para que no choque con la guía del botón de abajo
  const int cy = abajo + (ALTO - abajo) / 2;
  switch (c.modo) {
    case MC_ESCUCHA: {
      if (charlaVacia(c)) break;                    // ya está en el medio, grande
      l.circulo(izq() + 4, cy, 4, tema::PELIGRO);
      l.escribir(BOTON, std::string("Te escucho"), izq() + 15, yCentrado(BOTON, cy - 15, 30), tema::PELIGRO);
      const int x1 = der() - 14;
      for (int i = 0; i < 9; i++) {
        const int h = 7 + c.niveles[i] * 21 / 100, x = x1 - (9 - i) * 6;
        l.rectRedondeado(x, cy - h / 2, 3, h, 1, tema::PELIGRO);
      }
      break;
    }
    case MC_PIENSA: case MC_ESCRIBE: {
      int x = izq();
      if (!c.haciendo.empty()) { l.iconoEn(I_CALENDARIO, x + 6, cy, tema::INFO); x += 19; }
      const std::string t = !c.haciendo.empty() ? c.haciendo : c.modo == MC_PIENSA ? "Pensando…" : "Escribiendo…";
      l.escribir(CHICA, cortarConPuntos(CHICA, u32(t), der() - x), x, yCentrado(CHICA, cy - 15, 30), tema::SUAVE);
      break;
    }
    default:
      if (c.sinBarra) break;
      if (c.sino) {
        boton(l, {"No"}, CHARLA_NO);
        boton(l, {"Sí", true}, CHARLA_SI);
      } else {
        if (!charlaVacia(c)) redondoCharla(l, xCharlaNueva(), I_MAS, "Nueva", tema::PANEL2, tema::TEXTO);
        redondoCharla(l, xCharlaLlamar(c), I_TELEFONO, "Llamar", tema::OK, tema::SOBRE_OK);
      }
  }
}

/* ---------- las charlas: las últimas con la secretaría (también las de la web), para seguir una ---------- */
struct ItemCharla { std::string titulo, cuando; bool actual = false; };
struct Charlas {
  std::vector<ItemCharla> items;          // hasta 4
  std::string estado;                     // «Buscando…» o lo que salió mal; vacío: la lista
};
static const int MAX_ITEMS_CHARLAS = 4;
inline Rect rectItemCharla(int i) { return {izq() - 6, 52 + i * 42, der() - izq() + 6, 38}; }
inline Rect rectNuevaCharlaLista() { return {izq(), 228, anchoTexto(CHICA, u32("Nueva charla")) + 12 + anchoIcono(I_MAS) + 5 + 16, ALTO_BOTON}; }
inline void pantallaCharlas(Lienzo& l, const Charlas& c) {
  l.llenar(tema::FONDO);
  rayita(l);
  encabezado(l, "Charlas");
  if (!c.estado.empty() || c.items.empty())
    l.parrafo(MEDIA, c.estado.empty() ? std::string("Todavía no hay charlas.") : c.estado, izq(), 96, der() - izq(), 4, 20, tema::SUAVE, true);
  for (int i = 0; i < (int)c.items.size() && i < MAX_ITEMS_CHARLAS && c.estado.empty(); i++) {
    const Rect r = rectItemCharla(i);
    if (c.items[i].actual) { l.rectRedondeado(r.x, r.y, r.w, r.h, 10, tema::PANEL); l.circulo(r.x + 11, r.y + r.h / 2.f, 3, tema::INFO); }
    const int wc = anchoTexto(CHICA, u32(c.items[i].cuando));
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(c.items[i].titulo), r.w - 22 - wc - 14), r.x + 22, yCentrado(MEDIA, r.y, r.h), tema::TEXTO);
    l.escribir(CHICA, c.items[i].cuando, r.x + r.w - 8 - wc, yCentrado(CHICA, r.y, r.h), tema::TENUE);
  }
  const Rect n = rectNuevaCharlaLista();
  l.rectRedondeado(n.x, n.y, n.w, n.h, n.h / 2, tema::PANEL2);
  l.iconoEn(I_MAS, n.x + 12 + anchoIcono(I_MAS) / 2, n.y + n.h / 2, tema::TEXTO);
  l.escribir(CHICA, std::string("Nueva charla"), n.x + 12 + anchoIcono(I_MAS) + 5, yCentrado(CHICA, n.y, n.h), tema::TEXTO);
}

/* ---------- la llamada: la cara, lo que dice y lo que va haciendo ---------- */
enum EstadoLlamada { L_ESCUCHA, L_PIENSA, L_HABLA };
/* Algo que hizo durante la llamada: una pastillita arriba con «Deshacer», que se va sola (queda en la charla). */
struct HechoLlamada { std::string texto; bool deshecho = false; };
static const uint32_t PASTILLA_MS = 8000;
struct Llamada {
  std::string nombre; Cara cara;
  EstadoLlamada estado = L_ESCUCHA;
  std::string subtitulo;                  // lo que dice ella (o lo que entendió de vos)
  std::string haciendo;                   // lo que está haciendo ahora («Mirando la agenda de Juli»)
  GloboCara globo = GL_NADA;              // y su globo, si la herramienta tiene uno (la agenda, un mensaje…); si no, el lápiz
  std::vector<HechoLlamada> hechos;       // lo que ya hizo: se ve el último
  uint32_t hechoMs = 0;                   // cuándo llegó el último (en `ms`): la pastillita se ve PASTILLA_MS
  uint32_t ms = 0;                        // lo que lleva
  int boca = 0;
  int niveles[9] = {0};                   // escuchando: lo último que oyó el micrófono (0 a 100), el más nuevo al final
};
/* Como una videollamada: ella ocupa la pantalla y el estado es el borde (rojo escucha, azul piensa, verde habla). */
static const int LLAMADA_CARA_K = 5, LLAMADA_CARA_Y = 50, PASTILLA_Y = 32, PASTILLA_ALTO = 24;
inline bool pastillaVisible(const Llamada& c) { return !c.hechos.empty() && c.ms - c.hechoMs < PASTILLA_MS; }
inline Rect rectPastilla() {
  const int c0 = GUIA_LUGAR, c1 = ANCHO - GUIA_LUGAR;
  (void)c0; (void)c1; return {14, 9, ANCHO - 28, PASTILLA_ALTO};
}
inline Rect rectDeshacerLlamada(const Llamada& c) {
  if (!pastillaVisible(c) || c.hechos.back().deshecho) return Rect();
  const Rect p = rectPastilla();
  return {p.x + p.w - 76, p.y - 6, 76, p.h + 12};
}
inline uint16_t colorLlamada(EstadoLlamada e) { return e == L_ESCUCHA ? tema::PELIGRO : e == L_PIENSA ? tema::INFO : tema::OK; }
/* El borde de la pantalla del color del estado, con un brillo que se apaga hacia adentro. */
inline void bordeBrillante(Lienzo& l, uint16_t c) {
  for (int d = 3; d < 16; d++) {
    const int a = (16 - d) * 80 / 13;
    for (int x = d; x < ANCHO - d; x++) { l.mezclar(x, d, c, a); l.mezclar(x, ALTO - 1 - d, c, a); }
    for (int y = d + 1; y < ALTO - 1 - d; y++) { l.mezclar(d, y, c, a); l.mezclar(ANCHO - 1 - d, y, c, a); }
  }
  l.marco(3, c);
}
inline void pantallaLlamada(Lienzo& l, const Llamada& c) {
  l.llenar(tema::FONDO);
  const int c0 = GUIA_LUGAR, c1 = ANCHO - GUIA_LUGAR, cx = centroCol();
  const uint16_t col = colorLlamada(c.estado);
  // ella, grande: escucha, piensa (o hace algo, con su globo) o habla con la boca de la voz
  const int x = cx - FINA * LLAMADA_CARA_K / 2, y = LLAMADA_CARA_Y;
  const GestoCara g = c.estado == L_ESCUCHA ? GE_ESCUCHA : c.estado == L_HABLA ? GE_HABLA : c.haciendo.empty() ? GE_PIENSA : GE_TRABAJANDO;
  const GloboCara gl = c.estado != L_PIENSA ? GL_NADA : c.haciendo.empty() ? GL_PENSANDO : c.globo != GL_NADA ? c.globo : GL_ESCRIBIENDO;
  if (c.cara.hay()) caraConGlobo(l, c.cara, x, y, LLAMADA_CARA_K, g, c.ms, c.boca, gl, 0, 2, x + 29 * LLAMADA_CARA_K, y + 4);
  else sinCara(l, c.nombre, cx, 128, 44);
  // abajo se oscurece y encima va lo que dice
  l.desvanecer(180, 236, tema::FONDO, false);
  for (int yy = 236; yy < ALTO; yy++) for (int xx = 0; xx < ANCHO; xx++) l.mezclar(xx, yy, tema::FONDO, 240);
  const int ancho = c1 - c0 - 24;
  auto subtitulo = [&](const std::string& t, uint16_t color, int abajo, int maxR) {
    std::vector<std::u32string> r = envolver(MEDIA, u32(t), ancho);
    const int n = std::min<int>(maxR, (int)r.size());
    l.parrafo(MEDIA, t, cx - ancho / 2, abajo - n * 19, ancho, maxR, 19, color, true);
  };
  if (c.estado == L_ESCUCHA) {
    // lo que entendió de vos (si ya hay) y las barras, que se mueven con lo que oye el micrófono
    if (!c.subtitulo.empty()) subtitulo(c.subtitulo, tema::SUAVE, 236, 2);
    else l.centrado(CHICA, "Te escucho", 220, tema::PELIGRO, c0, c1);
    for (int i = 0; i < 9; i++) {
      const int h = 4 + c.niveles[i] * 18 / 100, xb = cx - 4 * 8 - 2 + i * 8;
      l.rectRedondeado(xb, 254 - h / 2, 4, h, 2, tema::PELIGRO);
    }
  } else {
    const std::string sub = !c.subtitulo.empty() ? c.subtitulo : c.estado == L_PIENSA && !c.cara.hay() ? "…" : "";
    const bool conHaciendo = c.estado == L_PIENSA && !c.haciendo.empty();
    subtitulo(sub, tema::TEXTO, conHaciendo ? 244 : 264, 3);
    if (conHaciendo) l.centrado(CHICA, c.haciendo + "…", 248, tema::SUAVE, c0 + 12, c1 - 12);
  }
  // arriba: con quién y cuánto lleva; abajo, lo último que hizo (se va solo)
  if (!pastillaVisible(c)) l.centrado(GUIA, (c.nombre.empty() ? std::string("Llamada") : c.nombre) + " · " + minSeg(c.ms), 12, col, c0, c1);
  if (pastillaVisible(c)) {
    const HechoLlamada& h = c.hechos.back();
    const Rect p = rectPastilla();
    l.rectRedondeado(p.x, p.y, p.w, p.h, p.h / 2, tema::PANEL);
    l.iconoEn(h.deshecho ? I_CRUZ : I_TILDE, p.x + 13, p.y + p.h / 2, h.deshecho ? tema::TENUE : tema::OK);
    const int wd = h.deshecho ? 0 : anchoTexto(GUIA, u32("Deshacer")) + 10;
    l.escribir(GUIA, cortarConPuntos(GUIA, u32(h.deshecho ? "Deshecho: " + h.texto : h.texto), p.w - 24 - wd - 4), p.x + 24, yCentrado(GUIA, p.y, p.h), h.deshecho ? tema::TENUE : tema::TEXTO);
    if (wd) l.escribir(GUIA, std::string("Deshacer"), p.x + p.w - wd + 1, yCentrado(GUIA, p.y, p.h), tema::INFO);
  }
  bordeBrillante(l, col);
}

/* ---------- Ajustes (desde arriba): conexión, batería, brillo, volumen, No molestar y cuándo se apaga ---------- */
struct Ajustes {
  int brillo = 4, volumen = 3;            // 1 a 5
  int apaga = 1;                          // 0: 30 s · 1: 1 min · 2: 5 min
  int botones = 0;                        // 0 derecha, arriba · 1 derecha, abajo · 2 izquierda, arriba · 3 izquierda, abajo
  bool mesa = true;                       // enchufado, en vez de apagarse queda de reloj
  bool levantar = false;                  // levantarlo con la pantalla apagada la prende un ratito
  bool girar = false;                     // la pantalla dada vuelta (180°): `botones` sigue diciendo dónde están sin darla vuelta
  bool noMolestar = false; std::string noMolestarHasta;   // «hasta 11:42»
  std::string conexion = "Sin conexión"; bool conexionOk = false;   // «Casa · anda»
  Enlace wifi = EN_NADA, ble = EN_NADA;
  int bateria = -1; bool cargando = false;
};
static const char* const APAGA_TEXTO[3] = {"30 s", "1 min", "5 min"};
static const int AJUSTES_ALTO = ALTO;   // el panel ocupa toda la pantalla
/* Todo va entre izq() y der(), sin pisar las guías de ningún lado. Arriba la conexión y la batería; las dos barras con sus cinco
   escalones; y filas a todo el ancho, como en Más ajustes: No molestar, cuándo se apaga y el modo mesa. */
static const int AJ_FILA_Y = 138, AJ_FILA = 36;
inline Rect AJ_CONEXION() { return {izq() - 4, 4, der() - izq() - 40, 30}; }
inline Rect AJ_BRILLO() { return {izq(), 38, der() - izq(), 40}; }
inline Rect AJ_VOLUMEN() { return {izq(), 86, der() - izq(), 40}; }
inline Rect AJ_NO_MOLESTAR() { return {izq(), AJ_FILA_Y, der() - izq(), AJ_FILA}; }
inline Rect AJ_APAGA() { return {izq(), AJ_FILA_Y + AJ_FILA, der() - izq(), AJ_FILA}; }
inline Rect AJ_MESA() { return {izq(), AJ_FILA_Y + 2 * AJ_FILA, der() - izq(), AJ_FILA}; }
inline Rect AJ_MAS() { return {izq(), AJ_FILA_Y + 3 * AJ_FILA + 4, 160, 30}; }
/* El escalón (1 a 5) que corresponde a tocar en `x` una barra. */
inline int escalonEn(const Rect& r, int x) { int v = (x - r.x) * 5 / r.w + 1; return v < 1 ? 1 : v > 5 ? 5 : v; }
inline void barraAjuste(Lienzo& l, const Rect& r, int nivel, char32_t icono) {
  l.rectRedondeado(r.x, r.y, r.w, r.h, r.h / 2, tema::PANEL2);
  l.rectRedondeado(r.x, r.y, std::max(r.h, r.w * nivel / 5), r.h, r.h / 2, tema::YO);
  for (int i = 1; i < 5; i++) if (i >= nivel) l.circulo(r.x + r.w * i / 5, r.y + r.h / 2, 2, tema::LINEA_FUERTE);   // los escalones que faltan
  l.iconoEn(icono, r.x + 12 + 7, r.y + r.h / 2, tema::TEXTO);
}
inline void interruptor(Lienzo& l, int x, int cy, bool si);
/* Una fila de los Ajustes: el ícono (azul si está prendido), el nombre y, a la derecha, el interruptor (`interr` 0 o 1) o el valor. */
inline void filaAjuste(Lienzo& l, const Rect& r, char32_t icono, const std::string& nombre, int interr, const std::string& valor = "") {
  const int cy = r.y + r.h / 2;
  l.iconoEn(icono, r.x + 7, cy, interr == 1 ? tema::INFO : tema::SUAVE);
  const int xv = interr >= 0 ? r.x + r.w - 40 : r.x + r.w;
  const int wv = valor.empty() ? 0 : anchoTexto(CHICA, u32(valor));
  l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(nombre), xv - wv - 8 - (r.x + 22)), r.x + 22, yCentrado(MEDIA, r.y, r.h), tema::TEXTO);
  if (wv) l.escribir(CHICA, valor, xv - wv, yCentrado(CHICA, r.y, r.h), tema::SUAVE);
  if (interr >= 0) interruptor(l, r.x + r.w - 32, cy, interr == 1);
  l.rect(r.x, r.y + r.h - 1, r.w, 1, tema::PANEL2);
}
inline void pantallaAjustes(Lienzo& l, const Ajustes& a) {
  l.llenar(tema::PANEL);
  const int cy = 19;
  int xc = izq() + enlaces(l, izq(), cy, a.wifi, a.ble);
  if (xc == izq()) { l.iconoEn(I_WIFI, izq() + 7, cy, tema::PELIGRO); xc = izq() + 17; }
  int xb = der();
  if (a.bateria >= 0) {
    const std::string b = std::to_string(a.bateria) + " %";
    xb -= anchoTexto(CHICA, u32(b));
    l.escribir(CHICA, b, xb, cy - CHICA.alto / 2, a.cargando ? tema::OK : tema::SUAVE);
    if (a.cargando) { l.iconoEn(I_RAYO, xb - 8, cy, tema::OK); xb -= 14; }
  }
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(a.conexion + " ›"), xb - 8 - (xc + 2)), xc + 2, cy - CHICA.alto / 2, a.conexionOk ? tema::SUAVE : tema::PELIGRO);
  barraAjuste(l, AJ_BRILLO(), a.brillo, I_SOL);
  barraAjuste(l, AJ_VOLUMEN(), a.volumen, I_PARLANTE);
  // prendido, «No molestar» deja el lugar a hasta cuándo: el interruptor y la luna azul ya dicen qué es
  filaAjuste(l, AJ_NO_MOLESTAR(), I_LUNA, a.noMolestar && !a.noMolestarHasta.empty() ? "No molestar " + a.noMolestarHasta : "No molestar", a.noMolestar ? 1 : 0);
  filaAjuste(l, AJ_APAGA(), I_RELOJ, "Se apaga", -1, APAGA_TEXTO[a.apaga % 3]);
  filaAjuste(l, AJ_MESA(), I_RAYO, "Modo mesa", a.mesa ? 1 : 0);
  l.escribir(CHICA, std::string("Más ajustes ›"), izq(), AJ_MAS().y + 6, tema::SUAVE);
  l.rectRedondeado(ANCHO / 2 - 12, ALTO - 8, 24, 3, 1, tema::RAYITA);
}

/* Un interruptor de 32 × 18 con su borde izquierdo en x, centrado en cy: verde y la bolita a la derecha si está prendido. */
inline void interruptor(Lienzo& l, int x, int cy, bool si) {
  l.rectRedondeado(x, cy - 9, 32, 18, 9, si ? tema::OK : tema::PANEL2);
  l.circulo(si ? x + 23 : x + 9, cy, 7, si ? tema::SOBRE_OK : tema::TENUE);
}

/* ---------- Más ajustes: Estado, Botones, Modo mesa, Levantarlo y Este charm ---------- */
struct MasAjustes {
  std::string estado = "Todo anda"; bool estadoOk = true;
  std::string botones = "Derecha";
  bool mesa = true, levantar = false;
  std::string version;
};
enum FilaMas { FM_ESTADO, FM_BOTONES, FM_MESA, FM_LEVANTAR, FM_ESTE_CHARM, FM_CUANTAS };
inline Rect rectFilaMas(int i) { return {izq() - 6, 50 + i * 38, der() - izq() + 6, 38}; }
inline void pantallaMasAjustes(Lienzo& l, const MasAjustes& m) {
  l.llenar(tema::FONDO);
  encabezado(l, "Más ajustes");
  const char32_t iconos[FM_CUANTAS] = {I_PULSO, I_BOTONES, I_RELOJ, I_SUBIR, I_INFO};
  const char* nombres[FM_CUANTAS] = {"Estado", "Botones", "Modo mesa", "Al levantarlo", "Este charm"};
  for (int i = 0; i < FM_CUANTAS; i++) {
    const Rect r = rectFilaMas(i);
    const int cy = r.y + r.h / 2;
    l.iconoEn(iconos[i], r.x + 6 + 7, cy, tema::SUAVE);
    l.escribir(MEDIA, std::string(nombres[i]), r.x + 6 + 14 + 8, yCentrado(MEDIA, r.y, r.h), tema::TEXTO);
    l.rect(r.x, r.y + r.h - 1, r.w, 1, tema::PANEL2);
    if (i == FM_MESA || i == FM_LEVANTAR) { interruptor(l, r.x + r.w - 32, cy, i == FM_MESA ? m.mesa : m.levantar); continue; }
    l.iconoEn(I_DERECHA, r.x + r.w - 6, cy, tema::TENUE);
    const std::string v = i == FM_ESTADO ? m.estado : i == FM_BOTONES ? m.botones : m.version;
    std::u32string u = cortarConPuntos(CHICA, u32(v), 80);
    const int w = anchoTexto(CHICA, u), x = r.x + r.w - 16 - w;
    l.escribir(CHICA, u, x, yCentrado(CHICA, r.y, r.h), tema::SUAVE);
    if (i == FM_ESTADO) l.circulo(x - 7, cy, 3, m.estadoOk ? tema::OK : tema::PELIGRO);
  }
}

/* ---------- Estado: si todo anda, el charm y la oficina ---------- */
struct FilaEstado { char32_t icono = 0; std::string nombre, valor; uint16_t color = tema::SUAVE; };
struct Estado {
  bool anda = false;
  std::string resumen = "Sin conexión";   // «Todo anda», «Sin conexión», «La oficina no contesta»
  FilaEstado charm;                       // la conexión del charm
  FilaEstado llamadas;                    // la última llamada (se toca para ver las de antes)
  std::vector<FilaEstado> oficina;        // la compu, WhatsApp, cuánto queda de Claude (lo que mande la oficina)
  std::string version;                    // si hay una más nueva: «Hay versión 3.1 · Actualizar ›»
};
static const int ESTADO_FILA = 34;
inline Rect rectFilaCharmEstado() { return {izq() - 2, 85, der() - izq() + 2, ESTADO_FILA}; }
inline Rect rectFilaLlamadasEstado() { return {izq() - 2, 85 + ESTADO_FILA, der() - izq() + 2, ESTADO_FILA}; }
inline Rect rectVersionEstado() { return {0, 244, ANCHO - GUIA_LUGAR, 32}; }
inline void filaEstado(Lienzo& l, const FilaEstado& f, const Rect& r) {
  l.iconoEn(f.icono ? f.icono : I_INFO, r.x + 7, r.y + r.h / 2, tema::SUAVE);
  const int wv = anchoTexto(CHICA, u32(f.valor));
  const int wmax = std::min(wv, r.w - 90);
  l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(f.nombre), r.w - 22 - wmax - 8), r.x + 22, yCentrado(MEDIA, r.y, r.h), tema::TEXTO);
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(f.valor), wmax), r.x + r.w - wmax, yCentrado(CHICA, r.y, r.h), f.color);
  l.rect(r.x, r.y + r.h - 1, r.w, 1, tema::PANEL2);
}
inline void pantallaEstado(Lienzo& l, const Estado& e) {
  l.llenar(tema::FONDO);
  encabezado(l, "Estado");
  const uint16_t c = e.anda ? tema::OK : tema::PELIGRO;
  l.circulo(izq() + 4, 46 + BOTON.alto / 2, 4, c);
  l.escribir(BOTON, cortarConPuntos(BOTON, u32(e.resumen), der() - izq() - 14), izq() + 14, 46, c);
  rotuloSeccion(l, "ESTE CHARM", izq(), 74, tema::TENUE);
  filaEstado(l, e.charm, rectFilaCharmEstado());
  filaEstado(l, e.llamadas, rectFilaLlamadasEstado());
  rotuloSeccion(l, "LA OFICINA", izq(), 163, tema::TENUE);
  const size_t filas = e.version.empty() ? 2 : 1;   // abajo va el aviso de la versión nueva
  for (size_t i = 0; i < e.oficina.size() && i < filas; i++) filaEstado(l, e.oficina[i], {izq() - 2, 174 + (int)i * ESTADO_FILA, der() - izq() + 2, ESTADO_FILA});
  if (!e.version.empty()) l.escribir(CHICA, cortarConPuntos(CHICA, u32(e.version), der() - izq()), izq(), 250, tema::INFO);
}

/* ---------- Llamadas (desde Estado): las últimas, si fueron en vivo, cuánto tardaron y, si no, por qué ---------- */
struct FilaLlamada { std::string titulo, cuando, detalle; uint16_t color = tema::SUAVE; };
inline void pantallaLlamadas(Lienzo& l, const std::vector<FilaLlamada>& filas) {
  l.llenar(tema::FONDO);
  encabezado(l, "Llamadas");
  if (filas.empty()) { l.parrafo(MEDIA, "Todavía no hubo llamadas desde que se prendió.", izq(), 56, der() - izq(), 3, 20, tema::SUAVE); return; }
  int y = 50;
  for (size_t i = 0; i < filas.size() && y + 40 <= ALTO - 8; i++) {
    const FilaLlamada& f = filas[i];
    const int wc = anchoTexto(CHICA, u32(f.cuando));
    l.circulo(izq() + 4, y + 9, 3, f.color);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(f.titulo), der() - izq() - 14 - wc - 6), izq() + 14, y, tema::TEXTO);
    l.escribir(CHICA, f.cuando, der() - wc, y + 2, tema::TENUE);
    const int alto = l.parrafo(CHICA, f.detalle, izq() + 14, y + 22, der() - izq() - 14, 2, 16, f.color == tema::OK ? tema::SUAVE : f.color);
    y += 22 + std::max(alto, 16) + 10;
    l.rect(izq(), y - 6, der() - izq(), 1, tema::PANEL2);
  }
}

/* ---------- Conexión (desde Estado): por qué dice «Sin conexión», por dónde intentó y cuándo anduvo ---------- */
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
inline Rect rectProbarConexion() { const int w = anchoTexto(CHICA, u32("Probando…")) + 24; return {ANCHO - MARGEN - w, 12, w, 28}; }
inline void pantallaConexion(Lienzo& l, const Conexion& c) {
  l.llenar(tema::FONDO);
  encabezado(l, "Conexión");
  const Rect p = rectProbarConexion();
  l.rectRedondeado(p.x, p.y, p.w, p.h, 14, c.probando ? tema::PANEL : tema::PANEL2);
  l.centrado(CHICA, c.probando ? "Probando…" : "Probar", yCentrado(CHICA, p.y, p.h), c.probando ? tema::TENUE : tema::TEXTO, p.x, p.x + p.w);
  const uint16_t ce = c.anda ? tema::OK : tema::PELIGRO;
  l.circulo(izq() + 4, 48 + BOTON.alto / 2, 4, ce);
  l.escribir(BOTON, c.anda ? std::string("Anda") : std::string("Sin conexión"), izq() + 14, 48, ce);
  // los datos: rótulo chico y el valor al lado (la dirección puede ocupar dos renglones)
  int y = 76;
  const char* rotulos[4] = {"Camino", "Oficina", "Anduvo", "Durmió"};
  const std::string* valores[4] = {&c.camino, &c.oficina, &c.anduvo, &c.durmio};
  const int x0 = izq(), x1 = x0 + 56, x2 = der();
  for (int i = 0; i < 4; i++) {
    if (i == 3 && c.durmio.empty()) break;
    const bool dos = i == 1 || i == 3;      // la dirección y por qué no se duerme pueden ocupar dos renglones
    l.escribir(CHICA, std::string(rotulos[i]), x0, y, tema::TENUE);
    y += dos ? l.parrafo(CHICA, *valores[i], x1, y, x2 - x1, 2, 16, tema::TEXTO) + 5 : (l.escribir(CHICA, cortarConPuntos(CHICA, u32(*valores[i]), x2 - x1), x1, y, tema::TEXTO), 21);
  }
  y += 6;
  l.parrafo(CHICA, c.mensaje, x0, y, x2 - x0, (ALTO - 12 - y) / 16, 16, c.colorMensaje);
}

/* ---------- Botones: de qué lado están y cuál va arriba ---------- */
inline Rect rectSegmento(int fila, int i) { return {izq() + 2 + i * 88, (fila == 0 ? 104 : 178) + 2, 88, 36}; }
inline void segmentos(Lienzo& l, int fila, const char* a, const char* b, int elegido) {
  const Rect r0 = rectSegmento(fila, 0);
  l.rectRedondeado(r0.x - 2, r0.y - 2, 180, 40, 20, tema::PANEL2);
  for (int i = 0; i < 2; i++) {
    const Rect r = rectSegmento(fila, i);
    if (i == elegido) l.rectRedondeado(r.x, r.y, r.w, r.h, 18, tema::YO);
    l.centrado(i == elegido ? GUIA : CHICA, i == 0 ? a : b, yCentrado(CHICA, r.y, r.h), i == elegido ? tema::TEXTO : tema::SUAVE, r.x, r.x + r.w);
  }
}
/* «Pantalla dada vuelta»: gira la imagen y el táctil 180°; cada botón sigue haciendo lo mismo y los íconos se van con él. */
inline Rect rectGirarBotones() { return {izq() - 6, 228, der() - izq() + 6, 40}; }
inline void pantallaBotones(Lienzo& l, int botones, bool girada = false) {
  l.llenar(tema::FONDO);
  encabezado(l, "Botones");
  l.parrafo(CHICA, "Elegí dónde están y qué hace el de arriba.", izq(), 46, 180, 2, 16, tema::SUAVE);
  l.escribir(CHICA, std::string("¿De qué lado están?"), izq(), 88, tema::SUAVE);
  segmentos(l, 0, "Izquierda", "Derecha", botones >= 2 ? 0 : 1);
  l.escribir(CHICA, std::string("¿Cuál va arriba?"), izq(), 160, tema::SUAVE);
  segmentos(l, 1, "Hablar", "Apagar", (botones & 1) ? 1 : 0);
  const Rect r = rectGirarBotones();
  const int cy = r.y + r.h / 2;
  l.rect(r.x, r.y, r.w, 1, tema::PANEL2);
  l.escribir(CHICA, std::string("Pantalla dada vuelta"), r.x + 6, yCentrado(CHICA, r.y, r.h), tema::TEXTO);   // entra con el margen de los dos lados
  interruptor(l, r.x + r.w - 32, cy, girada);
}

/* ---------- Este charm: el nombre, la versión, actualizar y desvincular ---------- */
struct EsteCharm {
  std::string nombre, version;
  std::string nueva;                      // la versión nueva que tiene la oficina (vacío: está al día)
  bool confirmar = false;                 // tocó «Desvincular» una vez: pide el segundo toque
};
inline Rect rectActualizarEste() { return {izq() + 5, 121, 90, 30}; }
inline Rect rectRecorridoEste(const EsteCharm& e) { return {0, e.nueva.empty() ? 128 : 172, ANCHO - GUIA_LUGAR, 30}; }
inline Rect rectDesvincularEste() { return {0, 204, ANCHO - GUIA_LUGAR, 30}; }
inline void pantallaEsteCharm(Lienzo& l, const EsteCharm& e) {
  l.llenar(tema::FONDO);
  encabezado(l, "Este charm");
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(e.nombre + " · versión " + e.version), der() - izq()), izq(), 49, tema::SUAVE);
  const int x = izq() - 6, w = der() - izq() - 2;
  if (!e.nueva.empty()) {
    l.rectRedondeado(x, 75, w, 84, 12, tema::PANEL);
    l.parrafo(BOTON, "Hay una versión nueva: " + e.nueva, x + 11, 84, w - 22, 2, 18, tema::TEXTO);
    boton(l, {"Actualizar", false, true}, rectActualizarEste());
  } else {
    l.rectRedondeado(x, 75, w, 40, 12, tema::PANEL);
    l.escribir(MEDIA, std::string("Está al día"), x + 11, yCentrado(MEDIA, 75, 40), tema::SUAVE);
  }
  const Rect rr = rectRecorridoEste(e);
  l.escribir(CHICA, std::string("Ver cómo se usa ›"), izq(), yCentrado(CHICA, rr.y, rr.h), tema::SUAVE);
  const Rect rd = rectDesvincularEste();
  l.escribir(CHICA, e.confirmar ? std::string("Tocá de nuevo para desvincular") : std::string("Desvincular de la oficina"), izq(), yCentrado(CHICA, rd.y, rd.h), tema::PELIGRO);
}

/* ---------- modo mesa: enchufado, de reloj; ella abajo, apagadita, durmiendo ---------- */
struct Mesa {
  std::string hora, fecha;
  std::vector<FilaAgenda> filas;          // lo que queda del día: se ve lo próximo
  int bateria = -1; bool cargando = false;
  Cara cara; uint32_t ms = 0;
  bool noche = true;                      // de noche duerme (con las zetas); de día queda quieta
};
static const int MESA_CARA_K = 3, MESA_APAGAR = 110;
inline void pantallaMesa(Lienzo& l, const Mesa& m) {
  l.llenar(tema::NEGRO);
  const int c0 = GUIA_LUGAR, c1 = ANCHO - GUIA_LUGAR;
  if (m.bateria >= 0) {
    const std::string b = std::to_string(m.bateria) + " %";
    const int w = anchoTexto(CHICA, u32(b));
    l.escribir(CHICA, b, ANCHO - 18 - w, 13, tema::MESA_CARGA);
    if (m.cargando) l.iconoEn(I_RAYO, ANCHO - 18 - w - 9, 13 + CHICA.alto / 2, tema::MESA_CARGA);
  }
  const int wh = anchoTexto(ENORME, u32(m.hora));
  l.escribir(ENORME, m.hora, centroCol() - wh / 2, 30, tema::MESA_HORA);
  if (m.filas.empty()) l.centrado(MEDIA, m.fecha, 98, tema::MESA_TEXTO, c0 + 8, c1 - 8);
  else {
    l.centrado(CHICA, m.filas[0].marca, 96, tema::MESA_MARCA, 12, ANCHO - 12);
    l.parrafo(CUERPO, m.filas[0].texto, 16, 116, ANCHO - 32, 2, 22, tema::MESA_TEXTO, true);
  }
  if (m.cara.hay()) {
    const int x = centroCol() - FINA * MESA_CARA_K / 2, y = 162;
    caraConGlobo(l, m.cara, x, y, MESA_CARA_K, m.noche ? GE_DUERME : GE_QUIETA, m.ms, 0, m.noche ? GL_DORMIR : GL_NADA, 0, 2,
                 x + 27 * MESA_CARA_K, y - 8, MESA_APAGAR);
  }
}

/* ---------- vincular con el celu (Bluetooth) ---------- */
enum PasoVincular { V_HOLA, V_NUMERO, V_CONECTANDO, V_LISTO, V_ERROR };
struct Vincular {
  PasoVincular paso = V_HOLA;
  std::string numero;           // «482 193»
  std::string red;              // el wifi al que se conecta (vacío: va por el celu)
  int etapa = 0;                // conectando: 0 el wifi, 1 la oficina
  std::string nombre; Cara cara;
  std::string nombreBle;        // «Charm-3F2A», como aparece en el celu
  std::string error;            // en qué etapa falló lo dice `etapa`
  uint32_t ms = 0;
};
inline Rect rectBotonVincular(int i) { return rectPar(2, i, 220); }
inline void pantallaVincular(Lienzo& l, const Vincular& v) {
  l.llenar(tema::FONDO);
  switch (v.paso) {
    case V_HOLA:
      l.circulo(ANCHO / 2, 68, 24, tema::INFO_SUAVE);
      l.iconoEn(I_BLUETOOTH, ANCHO / 2, 68, tema::INFO);
      l.centrado(TITULO, "Hola", 111, tema::TEXTO);
      l.parrafo(MEDIA, "En el celu, abrí la oficina y tocá Ajustes › Dispositivos › Sumar charm.", 20, 148, ANCHO - 40, 4, 18, tema::SUAVE, true);
      if (!v.nombreBle.empty()) l.centrado(CHICA, v.nombreBle, 250, tema::TENUE);
      break;
    case V_NUMERO:
      l.parrafo(MEDIA, "¿Ves el mismo número en el celu?", 20, 32, ANCHO - 40, 2, 18, tema::SUAVE, true);
      l.centrado(NUMERO, v.numero, 96, tema::TEXTO);
      boton(l, {"No"}, rectBotonVincular(0));
      boton(l, {"Sí", true}, rectBotonVincular(1));
      break;
    case V_CONECTANDO: case V_ERROR: {
      l.escribir(ENCAB, std::string("Conectando"), 24, 32, tema::TEXTO);
      // los pasos: el celu (ya está), el wifi (si hay) y la oficina
      std::vector<std::string> pasos = {"Vinculado con el celu"};
      if (!v.red.empty()) pasos.push_back("Al wifi «" + v.red + "»");
      pasos.push_back("Con la oficina");
      const int actual = 1 + (v.red.empty() ? 0 : std::min(v.etapa, 1));
      const int fase = (int)(v.ms / 120) % 8;
      int y = 80;
      for (int i = 0; i < (int)pasos.size(); i++) {
        const int cx = 24 + 8, cy = y + 8;
        const bool hecho = i < actual, ahora = i == actual, fallo = ahora && v.paso == V_ERROR;
        if (hecho) { l.circulo(cx, cy, 8, tema::OK); l.iconoEn(I_TILDE, cx, cy, tema::SOBRE_OK); }
        else if (fallo) { l.anillo(cx, cy, 8, 6, tema::PELIGRO); l.iconoEn(I_CRUZ, cx, cy, tema::PELIGRO); }
        else if (ahora) {
          l.anillo(cx, cy, 8, 6, tema::PANEL2);
          for (int k = 0; k < 5; k++) {   // la parte azul da vueltas
            const float a = (fase + k) * 0.785f;
            l.circulo(cx + 7 * cosf(a), cy + 7 * sinf(a), 1.3f, tema::INFO);
          }
        } else l.anillo(cx, cy, 8, 6.5f, tema::RAYITA);
        l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(pasos[i]), ANCHO - 49 - 16), 49, yCentrado(MEDIA, y, 16), hecho ? tema::SUAVE : ahora ? (fallo ? tema::PELIGRO : tema::TEXTO) : tema::TENUE);
        y += 40;
        if (fallo && !v.error.empty()) y += l.parrafo(CHICA, v.error, 49, y - 18, ANCHO - 49 - 16, 4, 16, tema::PELIGRO) - 10;
      }
      if (v.paso == V_ERROR) l.centrado(CHICA, "Probá de nuevo desde el celu", ALTO - 30, tema::TENUE);
      break;
    }
    case V_LISTO:
      caraEnCirculo(l, v.cara, v.nombre, ANCHO / 2, 72, 40);
      l.centrado(TITULO, "Hola, soy " + (v.nombre.empty() ? std::string("tu secretaria") : v.nombre), 126, tema::TEXTO, 12, ANCHO - 12);
      l.centrado(MEDIA, "¿Te muestro cómo se usa?", 156, tema::SUAVE);
      boton(l, {"Después"}, rectBotonVincular(0));
      boton(l, {"Dale", false, true}, rectBotonVincular(1));
      break;
  }
}

/* ---------- el recorrido: el botón de hablar y los dos gestos ---------- */
inline void pantallaRecorrido(Lienzo& l, int paso) {
  l.llenar(tema::FONDO);
  if (paso == 0) {
    const bool izqB = botonera().izquierda;
    const Rect& banda = botonera().bootAbajo ? BANDA_ABAJO : BANDA_ARRIBA;
    const int cy = banda.y + banda.h / 2;
    // el botón de hablar, iluminado
    for (int x = 0; x < 38; x++)
      for (int y = -19; y < 19; y++) {
        const int dx = 19 - x, d2 = dx * dx + y * y;
        if (x >= 19 || d2 <= 19 * 19) l.mezclar(izqB ? x : ANCHO - 38 + (37 - x), cy + y, tema::INFO, 46);
      }
    l.parrafo(ENCAB, "Para hablarme, tocá este botón y hablá", izqB ? 64 : 18, 54, 140, 4, 20, tema::TEXTO);
    const int ax = izqB ? 36 : 166;
    l.icono(izqB ? I_FLECHA_IZQ : I_FLECHA, ax, cy - 8, tema::INFO);
    l.parrafo(MEDIA, "Probalo: decime «hola».", izqB ? 64 : 18, cy > 150 ? 142 : 170, 150, 2, 19, tema::SUAVE);
  } else {
    rayita(l, tema::INFO);
    const int xi = izq() + 12, xt = izq() + 38;      // sin pisar las guías de los botones
    l.iconoEn(I_BAJAR, xi, 34, tema::INFO);
    l.escribir(BOTON, std::string("Desde arriba:"), xt, 24, tema::TEXTO);
    l.parrafo(MEDIA, "brillo, volumen y ajustes", xt, 42, der() - xt, 2, 18, tema::SUAVE);
    l.iconoEn(I_SUBIR, xi, 204, tema::INFO);
    l.escribir(BOTON, std::string("Desde abajo:"), xt, 194, tema::TEXTO);
    l.parrafo(MEDIA, "tu día y lo que te espera", xt, 212, der() - xt, 2, 18, tema::SUAVE);
  }
  puntos(l, paso, ALTO - 17, 2);
}

/* ---------- la Biblioteca (a la derecha): los archivos de la oficina con su ficha ---------- */
struct ItemArchivo { std::string titulo, cuando, linea; };
struct Biblioteca {
  std::vector<ItemArchivo> items;
  std::string estado;                     // «Buscando…» o lo que salió mal; vacío: la lista
  int desplazado = 0;
};
static const int BIBLIOTECA_ARRIBA = 46, BIBLIOTECA_FILA = 48, BIBLIOTECA_ABAJO = ALTO - 4;
inline Rect rectArchivo(const Biblioteca& b, int i) { return {izq() - 2, BIBLIOTECA_ARRIBA + i * BIBLIOTECA_FILA - b.desplazado, der() - izq() + 2, BIBLIOTECA_FILA}; }
inline int altoBiblioteca(const Biblioteca& b) { return (int)b.items.size() * BIBLIOTECA_FILA; }
inline void pantallaBiblioteca(Lienzo& l, const Biblioteca& b) {
  l.llenar(tema::FONDO);
  rayita(l);
  encabezado(l, "Biblioteca");
  if (!b.estado.empty() || b.items.empty()) {
    l.parrafo(MEDIA, b.estado.empty() ? std::string("Todavía no hay archivos en la biblioteca.") : b.estado, izq(), 100, der() - izq(), 5, 20, tema::SUAVE, true);
  } else {
    l.recortar(0, BIBLIOTECA_ARRIBA, ANCHO, BIBLIOTECA_ABAJO);
    for (int i = 0; i < (int)b.items.size(); i++) {
      const Rect r = rectArchivo(b, i);
      if (r.y >= BIBLIOTECA_ABAJO || r.y + r.h <= BIBLIOTECA_ARRIBA) continue;
      const int x = r.x + 2, wc = anchoTexto(CHICA, u32(b.items[i].cuando));
      l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(b.items[i].titulo), r.x + r.w - x - wc - 6), x, r.y + 6, tema::TEXTO);
      l.escribir(CHICA, b.items[i].cuando, r.x + r.w - wc, r.y + 8, tema::TENUE);
      l.escribir(CHICA, cortarConPuntos(CHICA, u32(b.items[i].linea), r.x + r.w - x), x, r.y + 25, tema::SUAVE);
      l.rect(r.x, r.y + r.h - 1, r.w, 1, tema::PANEL2);
    }
    l.desvanecer(BIBLIOTECA_ABAJO - 20, BIBLIOTECA_ABAJO, tema::FONDO, false);
    l.sinRecorte();
  }
}

/* ---------- un archivo de la Biblioteca: su ficha ---------- */
struct DatoArchivo { std::string nombre, valor; };
struct Archivo {
  std::string tipo;                       // «PDF · subido hoy»
  std::string titulo, resumen;
  std::vector<DatoArchivo> datos;         // los datos clave (vence, monto): hasta tres
  std::string estado;                     // «Buscando…»; vacío: la ficha
  std::string boton = "Mandar al celu";   // o «Mandando…», «Mandado ✓»
};
static const Rect ARCHIVO_MANDAR = {36, 234, 168, ALTO_BOTON};
inline void pantallaArchivo(Lienzo& l, const Archivo& a) {
  l.llenar(tema::FONDO);
  rayita(l);
  if (!a.estado.empty()) { l.parrafo(MEDIA, a.estado, izq(), 100, der() - izq(), 5, 20, tema::SUAVE, true); return; }
  l.escribir(CHICA, cortarConPuntos(CHICA, u32(a.tipo), der() - izq()), izq(), 15, tema::TENUE);
  int y = 30;
  y += l.parrafo(ENCAB, a.titulo, izq(), y, der() - izq(), 2, 20, tema::TEXTO) + 6;
  y += l.parrafo(CHICA, a.resumen, izq(), y, der() - izq(), 4, 17, tema::SUAVE) + 8;
  for (size_t i = 0; i < a.datos.size() && i < 3 && y + 28 <= 224; i++, y += 28) {
    l.escribir(CHICA, cortarConPuntos(CHICA, u32(a.datos[i].nombre), 56), izq(), yCentrado(CHICA, y, 28), tema::TENUE);
    l.escribir(MEDIA, cortarConPuntos(MEDIA, u32(a.datos[i].valor), der() - izq() - 60), izq() + 60, yCentrado(MEDIA, y, 28), tema::TEXTO);
    l.rect(izq(), y + 27, der() - izq(), 1, tema::PANEL2);
  }
  l.rect(0, 226, ANCHO, ALTO - 226, tema::FONDO);
  boton(l, {a.boton, false, true, I_CELU}, ARCHIVO_MANDAR);
}

/* ---------- un mensaje: errores, conectando, actualizando ---------- */
struct Mensaje {
  std::string titulo, cuerpo, pie;
  uint16_t color = tema::TEXTO;
  int progreso = -1;            // 0 a 100: una barra (actualizando); -1 sin barra
};
inline void pantallaMensaje(Lienzo& l, const Mensaje& m) {
  l.llenar(tema::FONDO);
  int y = 70;
  y += l.parrafo(TITULO, m.titulo, MARGEN, y, ANCHO - 2 * MARGEN, 2, 24, m.color, true) + 12;
  if (!m.cuerpo.empty()) y += l.parrafo(MEDIA, m.cuerpo, MARGEN, y, ANCHO - 2 * MARGEN, 5, 19, tema::SUAVE, true) + 12;
  if (m.progreso >= 0) {
    l.rectRedondeado(MARGEN + 10, y + 8, ANCHO - 2 * MARGEN - 20, 8, 4, tema::PANEL2);
    l.rectRedondeado(MARGEN + 10, y + 8, std::max(8, (ANCHO - 2 * MARGEN - 20) * std::min(m.progreso, 100) / 100), 8, 4, tema::INFO);
  }
  if (!m.pie.empty()) l.centrado(CHICA, m.pie, ALTO - 30, tema::TENUE);
}

/* ---------- el arranque ---------- */
/* La oficina en pixel (el ícono de la app, ×3) con las ventanas que van prendiendo, la barra de cuadritos (uno por ventana) y en
   qué está. Al llegar, la barra se pone verde y dice «Listo». */
struct PantallaArranque {
  int luces = 0; PasoArranque paso = PA_PRENDIENDO;
  bool sinWifi = false;         // no tiene wifi guardado: busca el celu
  std::string version;
};
static_assert(LOGO_VENTANAS == ARRANQUE_VENTANAS, "una ventana por cuadrito de la barra (logo.h y logica.h)");
static const int LOGO_ESCALA = 3, ARRANQUE_LOGO_X = (ANCHO - LOGO_LADO * LOGO_ESCALA) / 2, ARRANQUE_LOGO_Y = 52;
static const int ARRANQUE_BARRA_Y = 172, ARRANQUE_CUADRITO = 9, ARRANQUE_CUADRITO_PASO = 12;
inline void pantallaArranque(Lienzo& l, const PantallaArranque& a) {
  l.llenar(tema::FONDO);
  for (int y = 0; y < LOGO_LADO; y++)
    for (int x = 0; x < LOGO_LADO; x++)
      if (int c = LOGO_PUNTOS[y * LOGO_LADO + x])
        l.rect(ARRANQUE_LOGO_X + x * LOGO_ESCALA, ARRANQUE_LOGO_Y + y * LOGO_ESCALA, LOGO_ESCALA, LOGO_ESCALA, LOGO_COLORES[c]);
  const int luces = std::max(0, std::min(a.luces, LOGO_VENTANAS));
  for (int i = LOGO_VENTANA_DESDE[0]; i < LOGO_VENTANA_DESDE[luces]; i++) {
    const PuntoLuz& p = LOGO_LUCES[i];
    l.rect(ARRANQUE_LOGO_X + p.x * LOGO_ESCALA, ARRANQUE_LOGO_Y + p.y * LOGO_ESCALA, LOGO_ESCALA, LOGO_ESCALA, LOGO_COLORES[p.color]);
  }
  const bool listo = a.paso == PA_LISTO && luces >= LOGO_VENTANAS;
  const int ancho = LOGO_VENTANAS * ARRANQUE_CUADRITO_PASO - (ARRANQUE_CUADRITO_PASO - ARRANQUE_CUADRITO), x0 = (ANCHO - ancho) / 2;
  for (int i = 0; i < LOGO_VENTANAS; i++)
    l.rect(x0 + i * ARRANQUE_CUADRITO_PASO, ARRANQUE_BARRA_Y, ARRANQUE_CUADRITO, 6, listo ? tema::OK : i < luces ? tema::INFO : tema::PANEL2);
  const char* texto = listo ? "Listo" : a.paso == PA_PRENDIENDO ? "Prendiendo…" : a.paso == PA_CAMINO ? (a.sinWifi ? "Buscando el celu…" : "Buscando el wifi…")
                    : "Llegando a la oficina…";
  l.centrado(CHICA, texto, ARRANQUE_BARRA_Y + 22, listo ? tema::OK : tema::SUAVE);
  if (!a.version.empty()) l.centrado(MINI, "charm " + a.version, ALTO - 28, tema::SUAVE);
}

}  // namespace charm
