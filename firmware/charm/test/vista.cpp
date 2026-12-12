// Dibuja las pantallas del charm en la compu, para verlas sin la placa: deja un .ppm por pantalla (240 × 284, agrandado ×2).
//   g++ -std=c++17 -O2 -I.. test/vista.cpp -o /tmp/vista && /tmp/vista [cara.json] [carpeta] [escala]
// cara.json: lo que responde GET /api/charm/cara?color=1 (sin él, una cara de muestra). Los datos son los de los bocetos del lienzo
// «Charm: pantallas elegidas», con los mismos nombres de archivo, para ponerlos lado a lado. escala: 1 o 2 (de fábrica, 2).
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include "../pantallas.h"
using namespace charm;

static uint16_t fb[ANCHO * ALTO];
static std::string dir = ".";
static int escala = 2;

static void guardar(const std::string& nombre) {
  std::string ruta = dir + "/" + nombre + ".ppm";
  FILE* f = fopen(ruta.c_str(), "wb");
  if (!f) { perror(ruta.c_str()); return; }
  fprintf(f, "P6\n%d %d\n255\n", ANCHO * escala, ALTO * escala);
  for (int y = 0; y < ALTO * escala; y++)
    for (int x = 0; x < ANCHO * escala; x++) {
      uint16_t c = fb[(y / escala) * ANCHO + x / escala];
      unsigned char p[3] = {(unsigned char)((c >> 11) << 3), (unsigned char)(((c >> 5) & 63) << 2), (unsigned char)((c & 31) << 3)};
      fwrite(p, 1, 3, f);
    }
  fclose(f);
}

/* La cara de muestra de los bocetos (20 × 20). */
static Cara caraDeMuestra() {
  Cara c; c.ancho = 20; c.alto = 20; c.color.assign(400, 0); c.opaco.assign(400, 0);
  auto r = [&](int x, int y, int w, int h, uint32_t col) {
    for (int j = y; j < y + h; j++) for (int i = x; i < x + w; i++) { c.color[j * 20 + i] = hex565(col); c.opaco[j * 20 + i] = 1; }
  };
  r(5, 3, 10, 3, 0x4a2f22); r(4, 5, 2, 6, 0x4a2f22); r(14, 5, 2, 6, 0x4a2f22); r(6, 6, 8, 7, 0xe9b48f);
  r(8, 9, 1, 1, 0x2a1d18); r(11, 9, 1, 1, 0x2a1d18); r(9, 11, 2, 1, 0xb56b5a); r(8, 13, 4, 2, 0xd9a07c);
  r(4, 15, 12, 5, 0x3f6fa8); r(8, 15, 4, 1, 0xe9e9e9);
  c.bocaX = 9; c.bocaY = 11; c.bocaAncho = 2;
  return c;
}

int main(int argc, char** argv) {
  Cara cara = caraDeMuestra();
  if (argc > 1 && std::string(argv[1]) != "-") {
    std::ifstream in(argv[1]); std::stringstream ss; ss << in.rdbuf();
    if (!caraDeJson(ss.str(), cara, tema::TEXTO)) fprintf(stderr, "no entendí la cara de %s\n", argv[1]);
  }
  if (argc > 2) dir = argv[2];
  if (argc > 3) escala = atoi(argv[3]) == 1 ? 1 : 2;
  Lienzo l(fb, ANCHO, ALTO);
  const Guias hablarApagar{I_MIC, I_APAGAR}, hablarVolver{I_MIC, I_VOLVER}, hablarCruz{I_MIC, I_CRUZ};

  // Inicio: ella sola; tocarla muestra la hora; abajo, lo de ahora en una tarjeta
  Inicio in; in.hora = "10:42"; in.fecha = "mié 10"; in.nombre = "Ana"; in.cara = cara; in.globo = GL_CAFE;
  in.wifi = EN_USO; in.ble = EN_LISTO; in.ms = 1000;
  pantallaInicio(l, in); guias(l, hablarApagar); guardar("Inicio");
  Inicio ih = in; ih.verHora = true;
  pantallaInicio(l, ih); guias(l, hablarApagar); guardar("InicioHora");
  // los íconos de conexión (con la hora a la vista): por el celu (sin wifi), recién despierto conectando, y con la batería baja al lado
  { Inicio e = ih; e.wifi = EN_NO; e.ble = EN_USO; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioPorCelu"); }
  { Inicio e = ih; e.wifi = EN_CONECTANDO; e.ble = EN_CONECTANDO; e.globo = GL_NADA; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioConectando"); }
  { Inicio e = ih; e.bateria = 12; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioBateriaBaja"); }
  { Inicio e = in; e.globo = GL_ESCRIBIENDO; e.gesto = GE_TRABAJANDO; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioTrabajando"); }
  { Inicio e = in; e.cara = Cara(); pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioSinCara"); }
  // lo de ahora, en el orden en que se elige (logica.h, queAhora)
  TarjetaAhora tPermiso; tPermiso.rotulo = "Te necesita · Beto"; tPermiso.borde = tema::AVISO; tPermiso.titulo = "¿Le dejo usar Bash?";
  tPermiso.detalle = "Para correr las pruebas"; tPermiso.botones = {{"No"}, {"Dale", true}};
  { Inicio e = in; e.ahora = tPermiso; e.gesto = GE_AVISO; e.globo = GL_AVISO; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioAvisoBotones"); }
  TarjetaAhora tMsj; tMsj.rotulo = "Juli · WhatsApp"; tMsj.borde = tema::AVISO; tMsj.titulo = "¿Mañana a las 10 te queda bien?";
  tMsj.pie = "Contestale"; tMsj.iconoPie = I_MIC;
  { Inicio e = in; e.ahora = tMsj; e.gesto = GE_AVISO; e.globo = GL_AVISO; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioAviso"); }
  { Inicio e = in; e.ahora = tMsj; e.ahora.borde = 0; e.ahora.rotulo += " · hace 4 min"; e.globo = GL_AVISO; e.verHora = true;
    pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioAvisoVisto"); }
  TarjetaAhora tReu; tReu.rotulo = "En 10 minutos"; tReu.colorRotulo = tema::INFO; tReu.titulo = "Reunión con Juli"; tReu.progreso = 2 / 3.f; tReu.detalle = "A las 15:00";
  // en Inicio, todo lo que no es un aviso va en la tira chica (como en charm.ino, armarAhora)
  auto tira = [](TarjetaAhora t) { t.compacta = true; t.botones.clear(); t.pie.clear(); return t; };
  { TarjetaAhora t = tira(tReu); t.numero = "15:00"; Inicio e = in; e.ahora = t; e.globo = GL_AGENDA; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioReunion"); }
  TarjetaAhora tTemp; tTemp.rotulo = "Temporizador · Pasta"; tTemp.numero = "7:42"; tTemp.progreso = 0.35f;
  { TarjetaAhora t = tira(tTemp); t.rotulo = "Temporizador"; t.titulo = "Pasta"; Inicio e = in; e.ahora = t; e.globo = GL_TEMPORIZADOR; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioTemporizador"); }
  TarjetaAhora tSin; tSin.rotulo = "Sin conexión"; tSin.colorRotulo = tema::PELIGRO; tSin.titulo = "No llego a la oficina"; tSin.detalle = "Tocá para ver por qué";
  { Inicio e = in; e.ahora = tira(tSin); e.globo = GL_DORMIR; e.gesto = GE_DUERME; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioSinConexion"); }
  TarjetaAhora tEsp; tEsp.rotulo = "Te espera · y 2 más"; tEsp.titulo = "Pagar la luz"; tEsp.detalle = "Vence hoy · $ 48.300";
  { Inicio e = in; e.ahora = tira(tEsp); e.globo = GL_BANDEJA; e.globoNum = 3; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioTeEspera"); }
  TarjetaAhora tRes; tRes.rotulo = "Buen día · hoy"; tRes.colorRotulo = tema::INFO; tRes.titulo = "3 cosas en la agenda"; tRes.detalle = "La primera, a las 15:00: Reunión con Juli";
  { TarjetaAhora t = tira(tRes); t.rotulo = "3 cosas hoy"; t.titulo = "Reunión con Juli"; t.numero = "15:00";
    Inicio e = in; e.ahora = t; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioResumen"); }
  { Inicio e = in; e.globo = GL_PENSANDO; e.hora = ""; e.fecha = ""; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioRecienPrendido"); }
  // pasado el rato, la tarjeta se esconde: ella entera y la flechita a Hoy con el puntito del color de lo que hay
  { Inicio e = in; e.marca = tema::AVISO; e.globo = GL_AVISO; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioEscondida"); }
  { Inicio e = in; e.marca = tema::INFO; e.globo = GL_AGENDA; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioEscondidaReunion"); }
  { Inicio e = in; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioNada"); }
  { Inicio e = in; e.ahora = tMsj; e.gesto = GE_AVISO; e.globo = GL_AVISO; e.verHora = true; pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioAvisoAlPrender"); }
  { TarjetaAhora t = tira(tReu); t.numero = "15:00"; Inicio e = in; e.ahora = t; e.globo = GL_AGENDA; e.verHora = true;
    pantallaInicio(l, e); guias(l, hablarApagar); guardar("InicioReunionHora"); }

  // los gestos de la cara, uno por cuadro: Gesto-<nombre>-<n>.ppm
  {
    const char* nombres[] = {"quieta", "escucha", "piensa", "habla", "entendio", "trabajando", "listo", "nopudo", "duerme", "aviso"};
    for (int g = 0; g <= GE_AVISO; g++)
      for (int i = 0; i < 6; i++) {
        l.llenar(tema::FONDO);
        caraFina(l, cara, 20, 20, 5, poseDe((GestoCara)g, (uint32_t)i * 430, i % 3));
        guardar(std::string("Gesto-") + nombres[g] + "-" + std::to_string(i));
      }
  }

  // todos los globos, a dos cuadros: Globos-<n>.ppm (para compararlos con los de la oficina)
  for (int c = 0; c < 2; c++) {
    l.llenar(tema::FONDO);
    for (int g = GL_PENSANDO; g <= GL_ALCELU; g++) {
      const int i = g - GL_PENSANDO;
      globo(l, 4 + (i % 4) * 59, 14 + (i / 4) * 54, (GloboCara)g, (uint32_t)c * 6, g == GL_BANDEJA ? 3 : 0, 2);
    }
    guardar("Globos-" + std::to_string(c));
  }

  // Hoy
  Hoy h; h.fecha = "mié 10"; h.teEspera = {"Pagar la luz", "Beto quiere usar Bash"}; h.recordar = 2;
  h.agenda = {{"15:00", "Reunión con Juli"}, {"17:00", "Dentista"}, {"18:30", "Comprar regalo"}};
  pantallaHoy(l, h); guias(l, hablarVolver); guardar("HoySinAhora");
  { Hoy ha = h; ha.ahora = tEsp; ha.ahora.rotulo = "Te espera"; ha.ahora.botones = {{"Después"}, {"Hecho", true}}; ha.ahora.fila = true; ha.teEspera = {"Beto quiere usar Bash"};
    pantallaHoy(l, ha); guias(l, hablarVolver); guardar("Hoy"); }
  { Hoy hv = h; hv.teEspera.clear(); hv.recordar = 0; hv.actualizando = true; pantallaHoy(l, hv); guias(l, hablarVolver); guardar("HoyActualizando"); }
  { Hoy hr = h; hr.ahora = tReu; hr.ahora.fila = true; hr.teEspera = {"Pagar la luz"}; pantallaHoy(l, hr); guias(l, hablarVolver); guardar("HoyReunion"); }
  { Hoy hm = h; hm.ahora = tMsj; hm.ahora.borde = 0; hm.ahora.botones = {{"Listo"}}; hm.ahora.fila = true; pantallaHoy(l, hm); guias(l, hablarVolver); guardar("HoyAviso"); }
  { Hoy ha = h; ha.ahora = tTemp; ha.ahora.botones = {{"Cancelar"}}; ha.ahora.fila = true; ha.teEspera.clear(); ha.recordar = 0;
    pantallaHoy(l, ha); guias(l, hablarVolver); guardar("HoyTemporizador"); }

  // Ajustes y lo que cuelga de ahí
  Ajustes a; a.brillo = 4; a.volumen = 3; a.conexion = "Casa · anda"; a.conexionOk = true; a.bateria = 80; a.wifi = EN_USO; a.ble = EN_LISTO;
  pantallaAjustes(l, a); guias(l, hablarVolver); guardar("Ajustes");
  botonera().izquierda = true;   // la pantalla dada vuelta: las guías quedan a la izquierda
  pantallaAjustes(l, a); guias(l, hablarVolver); guardar("AjustesGirada");
  botonera().izquierda = false;
  MasAjustes ma; ma.version = "3.0.0"; pantallaMasAjustes(l, ma); guias(l, hablarVolver); guardar("MasAjustes");
  Estado e; e.anda = true; e.resumen = "Todo anda"; e.charm = {I_WIFI, "Conexión", "wifi «Casa»", tema::OK};
  e.oficina = {{I_COMPU, "Compu", "hace 3 días"}, {I_CHAT, "WhatsApp", "conectado", tema::OK}, {I_CLAUDE, "Claude", "queda 62 %"}};
  e.version = "Hay versión 3.1.0 · Actualizar ›";
  e.llamadas = {I_TELEFONO, "Llamadas", "por turnos", tema::AVISO};
  pantallaEstado(l, e); guias(l, hablarVolver); guardar("Estado");
  { RegistroLlamadas rl{}; const uint32_t t0 = 1765000000;
    rl.anotar(t0 - 3600, RL_VIVO, "", 1400, 2900, 1);
    rl.anotar(t0 - 1800, RL_COLGASTE, "", 0, 0, 2, 9400);
    rl.anotar(t0 - 600, RL_VIVO, "", 2100, 3300, 2);
    rl.anotar(t0 - 240, RL_TURNOS, "No llegué a la oficina para la llamada en vivo.", 0, 0, 2);
    std::vector<FilaLlamada> fl; const char* cuando[4] = {"hace 4 min", "hace 10 min", "hace 30 min", "hace 1 h"};
    for (int i = 0; i < rl.cuantas(); i++) { const RegLlamada& x = rl.de(i); fl.push_back({tituloLlamada(x), cuando[i], detalleLlamada(x), x.resultado == RL_VIVO ? tema::OK : tema::AVISO}); }
    pantallaLlamadas(l, fl); guias(l, hablarVolver); guardar("Llamadas");
    pantallaLlamadas(l, {}); guias(l, hablarVolver); guardar("LlamadasVacia"); }
  pantallaBotones(l, 0); guias(l, hablarVolver); guardar("Botones");
  pantallaBotones(l, 3, true); guias(l, hablarVolver); guardar("BotonesGirada");
  EsteCharm ec; ec.nombre = "Charm-3F2A"; ec.version = "3.0.0"; ec.nueva = "3.1.0";
  pantallaEsteCharm(l, ec); guias(l, hablarVolver); guardar("EsteCharm");
  Conexion cx; cx.anda = false; cx.camino = "Wifi «Casa»"; cx.oficina = "oficina.tu-red.ts.net"; cx.anduvo = "hace 3 min";
  cx.durmio = "6 h 20 min"; cx.mensaje = "La dirección es de Tailscale y desde este wifi no se ve: publicá la oficina o usá el puente del celu."; cx.colorMensaje = tema::PELIGRO;
  pantallaConexion(l, cx); guias(l, hablarVolver); guardar("Conexion");

  // la charla
  std::vector<Intercambio> items = {{"¿Qué tengo hoy?", "A las 15, la reunión con Juli. Y a las 17 mandarle las fotos del local a Beto."},
                                    {"¿Y lo de Beto?", "Le mando las fotos a las 17. ¿Le aviso que llegás tarde?"}};
  auto charla = [&](const std::vector<Intercambio>& its, ModoCharla modo = MC_NORMAL) {   // el modo, antes de armarla: como en el charm
    Charla c; c.titulo = "Lo de hoy"; c.modo = modo; c.desdeNuevo = modo == MC_NORMAL ? 1 << 30 : 1; armarCharla(c, its);
    c.desplazado = desplazamientoAlUltimo(c); return c;
  };
  Charla c = charla(items); pantallaCharla(l, c); guias(l, hablarVolver); guardar("Charla");
  { Charla g = charla({{"¿Qué tengo hoy?", "A las 15, la reunión con Juli."}, {"¿Y qué dice el contrato del aumento?", "Ajusta por ICL cada seis meses. Si sigue como ahora, en marzo pasa a unos $ 552.000, un 15 % más. El aviso tiene que llegar con un mes de anticipación, así que lo esperamos en febrero. ¿Querés que te lo recuerde?"}});
    pantallaCharla(l, g); guias(l, hablarVolver); guardar("CharlaLarga"); }
  c.sino = true; c.sinBarra = false; pantallaCharla(l, c); guias(l, hablarVolver); guardar("CharlaSiNo");
  {
    Charla o; o.titulo = "Lo de hoy"; o.opciones = {"A las 17", "A las 18", "Mañana a la mañana"};
    armarCharla(o, {{"¿Y lo de Beto?", "¿A qué hora le digo que pasás?"}}); pantallaCharla(l, o); guias(l, hablarVolver); guardar("CharlaOpciones");
  }
  {
    Charla e1 = charla({items[0]}, MC_ESCUCHA);
    int nv[9] = {20, 50, 80, 35, 90, 55, 25, 65, 100}; for (int i = 0; i < 9; i++) e1.niveles[i] = nv[i];
    e1.desplazado = desplazamientoAlUltimo(e1);
    pantallaCharla(l, e1); guias(l, {I_MIC, I_CRUZ, tema::PELIGRO}); guardar("Hablar1");
    Charla e2 = charla({items[0], {"¿Y lo de Beto?", ""}}, MC_PIENSA);
    pantallaCharla(l, e2); guias(l, hablarCruz); guardar("Hablar2");
    Charla e3 = charla({items[0], {"¿Y lo de Beto?", "Le mando las fotos a las 17. ¿Le aviso"}}, MC_ESCRIBE);
    e3.haciendo = "Mirando la agenda";
    pantallaCharla(l, e3); guias(l, hablarCruz); guardar("Hablar3");
    Charla v; v.cara = cara; v.nombre = "Ana"; v.globo = GL_CAFE; v.ms = 1000; armarCharla(v, {}); pantallaCharla(l, v); guias(l, hablarVolver); guardar("CharlaVacia");
    { Charla v2; v2.modo = MC_ESCUCHA; v2.cara = cara; v2.ms = 1000; armarCharla(v2, {}); int nv[9] = {20, 50, 80, 35, 90, 55, 25, 65, 100};
      for (int i = 0; i < 9; i++) v2.niveles[i] = nv[i];
      pantallaCharla(l, v2); guias(l, hablarCruz); guardar("CharlaVaciaEscucha"); }
  }
  Charlas cs; cs.items = {{"Lo de hoy", "ahora", true}, {"El presupuesto", "9:15"}, {"Lo del gas", "ayer"}, {"La lista del súper", "lun"}};
  pantallaCharlas(l, cs); guias(l, hablarVolver); guardar("Charlas");

  // la Biblioteca
  Biblioteca b; b.items = {{"Contrato de alquiler", "hoy", "Vence en marzo de 2027"}, {"Presupuesto web", "ayer", "Tres opciones; la B, la más barata"},
                           {"Garantía heladera", "lun", "Hasta junio, en Frávega"}, {"Factura de la luz", "3 dic", "Vence el 20; $ 48.300"}, {"Pasaje a Córdoba", "1 dic", "Sale el viernes 18 a las 7:40"}};
  pantallaBiblioteca(l, b); guias(l, hablarVolver); guardar("Biblioteca");
  Archivo ar; ar.tipo = "PDF · subido hoy"; ar.titulo = "Contrato de alquiler";
  ar.resumen = "El depto de la calle Gorriti con Inmobiliaria Sur. Dos años, con ajuste por ICL.";
  ar.datos = {{"Vence", "marzo de 2027"}, {"Ajuste", "cada 6 meses"}, {"Monto", "$ 480.000"}};
  pantallaArchivo(l, ar); guias(l, hablarVolver); guardar("BibliotecaArchivo");
  {
    Charla p; p.sobre = "Contrato de alquiler";
    armarCharla(p, {{"¿Cuánto aumenta en marzo?", "Ajusta por ICL: si sigue como ahora, unos $ 552.000 (15 % más). Te aviso el mes anterior."}});
    pantallaCharla(l, p); guias(l, hablarVolver); guardar("BibliotecaPregunta");
  }

  // la llamada, los avisos y el modo mesa
  Llamada ll; ll.nombre = "Ana"; ll.cara = cara; ll.estado = L_HABLA; ll.ms = 133000; ll.subtitulo = "…se pisa con el dentista. La paso a las 16.";
  ll.hechos = {{"Reunión con Juli: 16:00"}}; ll.hechoMs = 130000; ll.boca = 2;
  pantallaLlamada(l, ll); guias(l, {I_MANO, I_COLGAR, 0, tema::PELIGRO}); guardar("Llamada");
  { Llamada lp = ll; lp.estado = L_PIENSA; lp.subtitulo = ""; lp.haciendo = "Mirando la agenda de Juli"; lp.globo = GL_AGENDA; lp.ms = 150000;
    pantallaLlamada(l, lp); guias(l, {I_MANO, I_COLGAR, 0, tema::PELIGRO}); guardar("LlamadaHaciendo"); }
  Llamada le = ll; le.estado = L_ESCUCHA; le.ms = 141000; le.subtitulo = "Dale, y avisale a Juli…"; { const int nv[9] = {4, 10, 35, 60, 48, 70, 30, 55, 20}; for (int i = 0; i < 9; i++) le.niveles[i] = nv[i]; }
  pantallaLlamada(l, le); guias(l, {I_MANO, I_COLGAR, 0, tema::PELIGRO}); guardar("LlamadaEscucha");
  Tarjeta av; av.rotulo = "Te necesita · Beto"; av.icono = I_CAMPANA; av.colorRotulo = tema::AVISO; av.marco = tema::AVISO;
  av.titulo = "Beto quiere usar Bash"; av.detalle = "npm test en la carpeta del proyecto"; av.botones = {{"No"}, {"Permitir", true}};
  pantallaTarjeta(l, av); guias(l, hablarCruz); guardar("Aviso");
  { Tarjeta ac; ac.rotulo = "Juli · WhatsApp"; ac.titulo = "¿Mañana a las 10 te queda bien?"; ac.detalle = "Me dijo que si no, el jueves.";
    ac.pie = "Contestale hablando"; ac.indice = "2 de 3";
    pantallaTarjeta(l, ac); guias(l, hablarCruz); guardar("TarjetaContestar"); }
  Tarjeta pr; pr.rotulo = "Para recordar · Casa"; pr.indice = "1 de 2"; pr.detalle = "El gas vence el 20 de cada mes; se paga desde la cuenta del Galicia.\n\nDe la charla con Clara.";
  pr.botones = {{"Descartar"}, {"Sumar", true}};
  pantallaTarjeta(l, pr); guias(l, hablarCruz); guardar("ParaRecordar");
  Tarjeta tm; tm.rotulo = "Temporizador"; tm.icono = I_TEMPORIZ; tm.colorRotulo = tema::AVISO; tm.titulo = "Pasta";
  tm.detalle = "Suena en " + duracionTexto(462) + "."; tm.botones = {{"Cancelar"}, {"Seguir", true}};
  pantallaTarjeta(l, tm); guias(l, hablarCruz); guardar("TemporizadorCancelar");
  Tarjeta tl = tm; tl.marco = tema::AVISO; tl.detalle = "Terminó el tiempo: ¡listo!"; tl.botones = {{"Listo", true}};
  pantallaTarjeta(l, tl); guias(l, hablarCruz); guardar("TemporizadorListo");
  pantallaAvisoApagado(l, {"10:42", "Beto te necesita"}); guias(l, hablarApagar); guardar("AvisoApagado");
  Mesa m; m.hora = "23:48"; m.fecha = "miércoles 10"; m.bateria = 80; m.cargando = true; m.cara = cara;
  m.filas = {{"Mañana 9:00", "Dentista con Juli"}};
  pantallaMesa(l, m); guias(l, hablarApagar); guardar("Mesa");
  cartel(l, "✓ Permitir", "Deshacer"); guardar("Cartel");

  // vincular y el recorrido
  {  // el arranque: prendiendo, buscando el wifi, llegando a la oficina y listo
    PantallaArranque a; a.version = "3.0.12";
    a.luces = 2; pantallaArranque(l, a); guardar("ArranquePrendiendo");
    a.paso = PA_CAMINO; a.luces = 5; pantallaArranque(l, a); guardar("ArranqueWifi");
    a.paso = PA_OFICINA; a.luces = 9; pantallaArranque(l, a); guardar("ArranqueOficina");
    a.paso = PA_LISTO; a.luces = 12; pantallaArranque(l, a); guardar("ArranqueListo");
  }
  Vincular v; v.nombre = "Ana"; v.cara = cara; v.nombreBle = "Charm-3F2A";
  pantallaVincular(l, v); guardar("VincularHola");
  v.paso = V_NUMERO; v.numero = seisCifras(482193); pantallaVincular(l, v); guardar("VincularNumero");
  v.paso = V_CONECTANDO; v.red = "Casa"; v.etapa = 0; pantallaVincular(l, v); guardar("VincularConectando");
  v.paso = V_ERROR; v.etapa = 1; v.error = "Estoy en el wifi pero no llego a la oficina desde acá."; pantallaVincular(l, v); guardar("VincularError");
  v.paso = V_LISTO; pantallaVincular(l, v); guardar("VincularListo");
  pantallaRecorrido(l, 0); guias(l, hablarApagar); guardar("RecorridoBoton");
  pantallaRecorrido(l, 1); guias(l, hablarApagar); guardar("RecorridoGestos");

  Mensaje ms; ms.titulo = "Actualizando"; ms.cuerpo = "La versión 3.1.0. No lo apagues."; ms.progreso = 40;
  pantallaMensaje(l, ms); guardar("Actualizando");

  // con los botones a la izquierda y PWR arriba
  botonera().izquierda = true; botonera().bootAbajo = true;
  pantallaInicio(l, ih); guias(l, hablarApagar); guardar("zIzquierdaInicio");
  { Inicio e = in; e.ahora = tPermiso; pantallaInicio(l, e); guias(l, hablarApagar); guardar("zIzquierdaInicioAviso"); }
  pantallaCharla(l, c); guias(l, hablarVolver); guardar("zIzquierdaCharla");
  pantallaRecorrido(l, 0); guias(l, hablarApagar); guardar("zIzquierdaRecorrido");
  pantallaRecorrido(l, 1); guias(l, hablarApagar); guardar("zIzquierdaGestos");
  pantallaMesa(l, m); guias(l, hablarApagar); guardar("zIzquierdaMesa");
  return 0;
}
