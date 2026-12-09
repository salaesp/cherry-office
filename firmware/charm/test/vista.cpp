// Dibuja las pantallas del charm en la compu, para verlas sin la placa: deja un .ppm por pantalla (240 × 284, agrandado ×2).
//   g++ -std=c++17 -I.. test/vista.cpp -o /tmp/vista && /tmp/vista [cara.json] [carpeta]
// cara.json: lo que responde GET /api/charm/cara?color=1 (sin él, la pantalla muestra la inicial del nombre).
#include <cstdio>
#include <fstream>
#include <sstream>
#include "../pantallas.h"
using namespace charm;

static uint16_t fb[ANCHO * ALTO];

static void guardar(const std::string& ruta) {
  FILE* f = fopen(ruta.c_str(), "wb");
  if (!f) { perror(ruta.c_str()); return; }
  fprintf(f, "P6\n%d %d\n255\n", ANCHO * 2, ALTO * 2);
  for (int y = 0; y < ALTO * 2; y++)
    for (int x = 0; x < ANCHO * 2; x++) {
      uint16_t c = fb[(y / 2) * ANCHO + x / 2];
      unsigned char p[3] = {(unsigned char)((c >> 11) << 3), (unsigned char)(((c >> 5) & 63) << 2), (unsigned char)((c & 31) << 3)};
      fwrite(p, 1, 3, f);
    }
  fclose(f);
}

int main(int argc, char** argv) {
  Cara cara;
  if (argc > 1) {
    std::ifstream in(argv[1]); std::stringstream ss; ss << in.rdbuf();
    if (!caraDeJson(ss.str(), cara, tema::TEXTO)) fprintf(stderr, "no entendí la cara de %s\n", argv[1]);
  }
  std::string dir = argc > 2 ? argv[2] : ".";
  Lienzo l(fb, ANCHO, ALTO);
  Cabecera cab{"Ana", tema::TEXTO, 72, false};

  Menu m; m.cab = cab; m.cara = cara; m.estado = "charla nueva";
  pantallaMenu(l, m); guardar(dir + "/1-menu.ppm");
  m.estado = "charla en curso: 2"; m.cab.cargando = true;
  pantallaMenu(l, m); guardar(dir + "/1b-menu-charla.ppm");

  Grabando g; g.cab = {"Escuchando", tema::PELIGRO, 72, false}; g.ms = 7300; g.nivel = 70;
  pantallaGrabando(l, g); guardar(dir + "/2-grabando.ppm");
  g.cancelaria = true; pantallaGrabando(l, g); guardar(dir + "/2b-grabando-cancela.ppm");

  Pensando p; p.cab = cab; p.cara = cara; p.ms = 700;
  pantallaPensando(l, p); guardar(dir + "/3-pensando.ppm");

  Respuesta r; r.cab = cab;
  r.lineas = renglones("¿Qué tengo para hoy?", "Tenés dos cosas: a las 15 la reunión con Juli por el presupuesto, y antes de las 18 mandarle a Beto las fotos del local. Además quedó pendiente pagar la luz, que vence el jueves. ¿Querés que te lo recuerde a la tarde?");
  pantallaRespuesta(l, r); guardar(dir + "/4-respuesta.ppm");
  r.desplazado = altoRenglones(r.lineas) - ALTO_VENTANA; pantallaRespuesta(l, r); guardar(dir + "/4b-respuesta-abajo.ppm");

  Mensaje e; e.cab = {"Ups", tema::PELIGRO, 72, false}; e.cuerpo = "No llegué a la oficina. Revisá que la compu esté prendida."; e.pie = "Tocá para volver";
  pantallaMensaje(l, e); guardar(dir + "/5-error.ppm");
  Mensaje c; c.cab = {"Configurar", tema::TEXTO, -1, false}; c.cuerpo = "Conectate al wifi\nCharm-3FA2\n\ny abrí\n192.168.4.1"; c.pie = "desde el celu";
  pantallaMensaje(l, c); guardar(dir + "/6-configurar.ppm");
  printf("listo\n");
  return 0;
}
