// Dibuja las pantallas del charm en la compu, para verlas sin la placa: deja un .ppm por pantalla (240 × 284, agrandado ×2).
//   g++ -std=c++17 -O2 -I.. test/vista.cpp -o /tmp/vista && /tmp/vista [cara.json] [carpeta]
// cara.json: lo que responde GET /api/charm/cara?color=1 (sin él, la pantalla muestra la inicial del nombre).
#include <cstdio>
#include <fstream>
#include <sstream>
#include "../pantallas.h"
using namespace charm;

static uint16_t fb[ANCHO * ALTO];
static std::string dir = ".";

static void guardar(const std::string& nombre) {
  std::string ruta = dir + "/" + nombre + ".ppm";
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
  if (argc > 2) dir = argv[2];
  Lienzo l(fb, ANCHO, ALTO);

  Vincular v; v.nombre = "Ana"; v.cara = cara;
  pantallaVincular(l, v); guardar("01-hola");
  v.paso = V_NUMERO; v.numero = seisCifras(482193); pantallaVincular(l, v); guardar("02-numero");
  v.paso = V_CONECTANDO; v.red = "Casa"; pantallaVincular(l, v); guardar("03-conectando");
  v.paso = V_LISTO; pantallaVincular(l, v); guardar("04-listo");

  Inicio i; i.hora = "10:42"; i.nombre = "Ana"; i.cara = cara; i.linea = "3 para vos"; i.colorPunto = tema::AVISO;
  pantallaInicio(l, i); guardar("10-inicio");
  i.linea = "15:00 · Reunión con Juli"; i.colorPunto = 0; i.bateria = 12;
  pantallaInicio(l, i); guardar("11-inicio-agenda");

  Tarjeta t; t.rotulo = "Finanzas"; t.indice = "1 de 3"; t.titulo = "Pagar la luz"; t.detalle = "$ 48.300\nVence el jueves";
  t.botones = {{"No"}, {"Aprobar", true}}; t.pagina = P_PARA_VOS;
  pantallaTarjeta(l, t); guardar("20-para-vos");
  cartel(l, "Aprobado", "Deshacer", tema::TEXTO, filaBotones(t)); guardar("21-deshacer");
  Tarjeta q; q.rotulo = "Juli"; q.indice = "2 de 3"; q.detalle = "¿Podés el martes a las 10 en vez del lunes?"; q.botones = {{"Contestar", false, I_MIC}}; q.pagina = P_PARA_VOS;
  pantallaTarjeta(l, q); guardar("22-contestar");
  Tarjeta largo = t; largo.titulo = "Beto quiere usar Bash para correr los tests del proyecto nuevo"; largo.detalle = "npm test -- --run --reporter=verbose en la carpeta del proyecto";
  largo.botones = {{"No"}, {"Permitir", true}}; largo.rotulo = "Beto";
  pantallaTarjeta(l, largo); guardar("23-largo");
  pantallaNadaParaVos(l); guardar("24-nada");

  Charla c; c.nombre = "Ana"; c.cara = cara;
  armarCharla(c, {{"¿Qué tengo para hoy?", "A las 15, la reunión con Juli. Y mandarle las fotos del local a Beto."},
                  {"Recordame lo de Beto a las 17", "Listo, te aviso a las 17."}});
  pantallaCharla(l, c); guardar("30-charla");
  c.tocando = 0; c.desplazado = 40; pantallaCharla(l, c); guardar("31-charla-escuchando");
  Charla vacia; vacia.nombre = "Ana"; vacia.cara = cara; pantallaCharla(l, vacia); guardar("32-charla-vacia");

  Escuchando e; e.nombre = "Ana"; e.cara = cara; int nv[9] = {10, 30, 70, 40, 90, 50, 20, 60, 15}; for (int k = 0; k < 9; k++) e.niveles[k] = nv[k];
  pantallaEscuchando(l, e); guardar("40-escuchando");
  e.cancelaria = true; pantallaEscuchando(l, e); guardar("41-cancela");
  Pensando p; p.nombre = "Ana"; p.cara = cara; p.entendido = "¿Qué tengo para hoy?"; p.ms = 300;
  pantallaPensando(l, p); guardar("42-pensando");
  p.haciendo = "Mirando la agenda"; pantallaPensando(l, p); guardar("42b-pensando-haciendo");
  p.parcial = "Dale, me fijo en la agenda.\n\nHoy tenés la reunión con Juli a las 15 y a las 17 el dentista. Las dos se pueden mover, pero el dentista avisó que";
  pantallaPensando(l, p); guardar("42c-escribiendo");
  Tarjeta sino; sino.rotulo = "Ana"; sino.conCara = true; sino.cara = cara; sino.detalle = "La reunión con Juli se pisa con el dentista. ¿La paso a las 16?";
  sino.botones = {{"No"}, {"Sí", true}};
  pantallaTarjeta(l, sino); guardar("43-si-no");

  Llamada ll; ll.nombre = "Ana"; ll.cara = cara; ll.estado = L_HABLA; ll.subtitulo = "…y la reunión la pasé para las 16."; ll.ms = 133000; ll.boca = 2;
  pantallaLlamada(l, ll); guardar("50-llamada");
  Tarjeta av; av.rotulo = "Te necesita · Beto"; av.colorRotulo = tema::AVISO; av.marco = tema::AVISO; av.titulo = "Beto quiere usar Bash";
  av.detalle = "npm test"; av.botones = {{"No"}, {"Permitir", true}};
  pantallaTarjeta(l, av); guardar("51-aviso");
  Mesa m; m.hora = "10:42"; m.fecha = fechaTexto(1765374120, -180); m.nombre = "Ana"; m.cara = cara; m.proximoHora = "15:00"; m.proximoTexto = "Reunión con Juli";
  pantallaMesa(l, m); guardar("52-mesa");
  Mensaje u; u.titulo = "Actualizando"; u.cuerpo = "Versión 2.0.1. No lo apagues."; u.progreso = 40;
  pantallaMensaje(l, u); guardar("60-actualizando");
  printf("listo\n");
  return 0;
}
