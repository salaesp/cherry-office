// El charm: le habla a la secretaría de la oficina y muestra lo que te espera (docs/charm.md). Waveshare ESP32-S3-Touch-LCD-1.83.
//   Inicio en el medio: ella grande, sola, con el globo de la oficina; tocarla (o prender la pantalla) muestra la hora un rato. Abajo,
//                  si hay, lo de ahora en una tarjeta: un aviso, la reunión que se acerca, el temporizador, lo que te espera… (con
//                  sus botones si es un aviso que pide decidir; si se puede contestar, BOOT contesta hablando). Deslizar hacia abajo
//                  baja los Ajustes; hacia arriba (o tocar la tarjeta) sube Hoy. Deslizar de costado: a la izquierda queda la Charla
//                  y a la derecha la Biblioteca. Al lado de los dos botones
//                  del costado va un ícono que dice qué hace cada uno (en Más ajustes › Botones se elige de qué lado están
//                  y cuál va arriba, que es el que habla; dar vuelta la pantalla no cambia qué hace cada botón).
//   Hablarle:      tocá BOOT y hablá; cuando dejás de hablar, lo manda solo (otro toque lo manda antes; PWR cancela). Con
//                  «¿Cuál va arriba? › Apagar» se intercambian: PWR habla (igual, de un toque) y BOOT vuelve. Pasa en la Charla: lo tuyo arriba en una
//                  burbuja, los puntitos mientras piensa y la respuesta a medida que la escribe (corta, queda en letra grande). Si termina con una pregunta de sí o
//                  no, la barra de abajo cambia a No / Sí; si trae opciones, van debajo para tocarlas.
//   Charla:        la charla de ahora (también lo que se siguió desde la web: la trae de la oficina). Tocar una respuesta la dice en
//                  voz alta; «+» empieza otra; el teléfono verde llama; tocar el título abre las últimas para elegir.
//   Hoy:           arriba, lo de ahora abierto con sus botones; después lo demás que te espera (tocarlo abre la tarjeta: los botones
//                  hacen lo mismo que en el celular, con 4 segundos para deshacer; si se puede contestar, BOOT contesta hablando) y
//                  la agenda del día.
//   Ajustes:       la conexión (tocarla dice por dónde intentó y por qué no anda), brillo, volumen, No molestar (una hora) y cuándo
//                  se apaga. Más ajustes: Estado, Botones, Modo mesa, «Al levantarlo» y Este charm (versión, actualizar, desvincular).
//   Avisos:        cuando la oficina avisa algo, suena dos veces y lo trae ella: la tarjeta de Inicio, con borde ámbar; con la pantalla
//                  apagada, primero en negro y bajito (tocarlo lo abre). Con No molestar no suena ni prende la pantalla.
//   La luz baja a la mitad del tiempo elegido en Ajustes y se apaga al cumplirlo (1 minuto de fábrica); enchufado y con el modo mesa,
//   en vez de apagarse queda de reloj. Con batería, a los 10 minutos apagado duerme del todo (aunque el celu esté de puente) y se
//   despierta cada 15 minutos a ver si hay avisos: por wifi o, si lo último anduvo por el celu, prendiendo el Bluetooth un ratito para
//   que el celu se conecte. Con la pantalla apagada el táctil duerme: la prende un botón (dormido del todo, BOOT). Levantarlo (si está
//   prendido en Más ajustes; viene apagado) la prende un ratito (un vistazo): eso no vuelve a contar los 10 minutos, así en la mochila
//   igual se duerme. Cada sensor está prendido solo mientras se usa: el acelerómetro con «Al levantarlo» y la pantalla apagada, el
//   micrófono mientras escucha y el parlante mientras suena (en la llamada, de punta a punta). El giroscopio no se usa.
//   PWR: vuelve (cierra lo que esté encima, o apaga la pantalla en Inicio).
//   BOOT apretado 5 segundos al encender: borra la configuración.
// Vincular: la primera vez se suma desde el celu (Android, Chrome): Ajustes › Dispositivos › Sumar charm, por Bluetooth. Después
// ofrece un recorrido corto (el botón de hablar y los dos gestos). En la calle, sin wifi, la oficina abierta en el celu hace de puente
// (Ajustes › Dispositivos › Puente).
#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include <algorithm>
#include <atomic>
#include <functional>
#include <string>
#include <sys/time.h>
#include <vector>
#include "esp_heap_caps.h"
#include "esp_ota_ops.h"
#include "esp_random.h"

#include "ble_charm.h"
#include "oficina.h"
#include "placa.h"
#include "pantallas.h"
#include "vivo.h"

using namespace charm;

#define VERSION_CHARM "3.1.5"
/* La oficina lee la versión de acá adentro cuando se sube el firmware (charm.ts, versionDeFirmware). */
__attribute__((used)) static const char MARCA_VERSION[] = "@@charm-version:" VERSION_CHARM "@@";

// ---- ajustes ----
static const uint32_t FRECUENCIA = 16000;
static const uint32_t MAX_SEGUNDOS = 60;
static const uint32_t MIN_MS = 600;
static const int ESPERA_RESPUESTA_MS = 170000;      // la secretaría es un agente: puede tardar un par de minutos
static const time_t CHARLA_VENCE_S = 6 * 3600;      // sin hablar tanto tiempo, lo próximo empieza otra charla
static const size_t MAX_CHARLA = 20;
static const int BRILLOS[5] = {15, 30, 50, 80, 100}, VOLUMENES[5] = {30, 45, 60, 72, 85};   // los 5 escalones de Ajustes
static const uint32_t APAGA_MS[3] = {30000, 60000, 300000};
static const int BRILLO_BAJO = 12, BRILLO_MESA = 6;
static const uint32_t DORMIR_MS = 10UL * 60 * 1000;
static const uint32_t CHARLA_CADA_MS = 10000;       // mirando la charla, cada cuánto se fija si se siguió en otro lado
static const uint32_t DESPERTAR_S = 15 * 60;        // dormido, cada cuánto se fija si hay avisos
static const int INTENTOS_PUENTE = 4;               // despierto solo, cuántas veces seguidas busca al celu de puente sin encontrarlo (1 h)
static const uint32_t ESPERA_PUENTE_MS = 20000;     // despierto solo, cuánto espera a que el celu se conecte
static const uint32_t VISTAZO_MS = 15000;           // levantarlo o tocar la pantalla apagada: la prende este rato
static const int MAX_VISTAZOS = 3;                  // seguidos sin usarlo: después levantarlo ya no la prende (hasta que se use)
static const uint32_t SONDEO_MS = 60000, SONDEO_ENCHUFADO_MS = 20000;
static const uint32_t PREVIA_MS = 3UL * 60 * 1000;          // usándolo, cada cuánto trae de antemano las charlas y la Biblioteca
static const uint32_t MUESTRA_BAT_MS = 5UL * 60 * 1000;    // despierto, cada cuánto anota la batería (docs/charm.md, «Batería»)
static const uint32_t MANDAR_BAT_MS = 10UL * 60 * 1000;    // despierto, cada cuánto le manda a la oficina lo anotado
static const int MANDAR_BAT_DORMIDO = 4;                   // despierto solo, lo manda recién cuando juntó tantas (~1 h)
static const uint32_t DESHACER_MS = 4000;
static const uint32_t HECHO_MS = 10000;
static const int TOQUE_EXTRA = 8;                   // los botones responden un poco más afuera de lo que se ve             // lo que hizo la secretaría: cuánto se puede deshacer desde el cartel
static const time_t NO_MOLESTAR_S = 3600;           // No molestar dura una hora
static const int GESTO_PX = 40;                     // deslizar en vertical: lo mínimo para que cuente (abrir Ajustes u Hoy)
static const int BORDE_ARRIBA = 28;                 // tirar desde acá baja los Ajustes (en las pantallas que se desplazan)
static const size_t TANDA = 320;                    // 20 ms de audio
static const size_t MAX_VOZ = 1024 * 1024;          // la respuesta en voz: ~32 s
static const char* ID_OTA = "__ota__";

// ---- tipos (antes de la primera función: el Arduino escribe los prototipos arriba) ----
enum Vista {
  VI_INICIO, VI_HOY, VI_CHARLA, VI_BIBLIOTECA,                       // las de siempre: Inicio en el medio y las que se deslizan
  VI_AJUSTES, VI_MAS_AJUSTES, VI_ESTADO, VI_CONEXION, VI_LLAMADAS, VI_BOTONES, VI_ESTE_CHARM, VI_CHARLAS,
  VI_TARJETA, VI_AVISO_APAGADO, VI_LLAMADA, VI_MESA, VI_VINCULAR, VI_RECORRIDO, VI_ARCHIVO
};
enum Luz { LUZ_ALTA, LUZ_BAJA, LUZ_APAGADA };
struct BotonOf { std::string id, titulo; bool fuerte = false; };
struct TarjetaOf { std::string id, rotulo, titulo, detalle, contestar; std::vector<BotonOf> botones; };
struct AvisoOf { int n = 0; std::string titulo, texto, tarjeta; };
struct AgendaOf { std::string hora, texto; };
/* Un aviso que llegó, para la tarjeta de Inicio: el último manda. Se cierra al decidirlo, con «Listo» en Hoy o solo a los 15 minutos. */
struct AvisoInicio {
  AvisoOf a; uint32_t llego = 0;
  bool cerrado = false;
  bool nuevo = true;            // el borde ámbar, hasta que se toque Inicio o se apague la pantalla
  bool tarjetaVista = false;    // su tarjeta llegó entre las que esperan (si no, se muestra como un aviso suelto)
};
struct DatosInicio {
  int status = -1; std::string error;
  bool haySecretaria = false; std::string secretaria;
  long long ahora = 0; int zona = 0;
  std::vector<AgendaOf> agenda;      // lo que queda del día (las versiones de antes de la oficina mandan solo lo próximo)
  int recordar = 0;                  // cuántas cosas propone guardar en la memoria
  std::vector<TarjetaOf> tarjetas; std::vector<AvisoOf> avisos; int ultimo = 0;
  std::string firmware;
  bool vivo = false;                 // la oficina tiene la llamada en vivo con Gemini
  std::string haciendo;              // qué está haciendo ella en la oficina («escribiendo», «leyendo»…; vacío: nada)
};
/* Una pregunta en camino: transcribir (si es audio) y preguntar, en su propia tarea. La comparten la tarea y el programa: el último
   que la suelta la borra (y libera el audio). */
struct HechoOf { int id = 0; std::string texto; };
struct Pregunta {
  int buffer = -1; size_t muestras = 0;
  std::string texto;                 // si ya viene el texto (un «Sí»), no hay audio
  std::string sesion, tarjeta;
  bool voz = true, conVoz = false;   // conVoz: además trae la respuesta hablada (la llamada)
  std::atomic<int> fase{0};          // 0 transcribiendo · 1 ya entendió (preguntando) · 2 listo · 3 error
  std::atomic<int> duenos{2};
  std::string entendido, reply, error; bool sino = false, hecho = false;
  std::vector<std::string> opciones;
  std::string archivo;               // la pregunta es sobre un archivo de la Biblioteca (su id)
  int tempS = 0; std::string tempTexto;   // pidió un temporizador: en cuántos segundos y para qué
  std::vector<HechoOf> hechos;       // lo que hizo mientras contestaba (se puede deshacer)
  int16_t* audio = nullptr; size_t audioN = 0;
  // la respuesta en vivo: lo que lleva escrito y qué está haciendo (con `cambio`, que sube con cada novedad; bajo `mutex`)
  std::string parcial, haciendo, globo; std::atomic<int> cambio{0};   // globo: el de la herramienta («agenda»…), si tiene
};
struct CharlaOf { std::string sesion, titulo; long long cuando = 0; };
struct RecordarOf { int id = 0; std::string tema, hecho, de; };
struct ArchivoOf { std::string id, titulo, linea; long long cuando = 0; };
struct Cartelito { std::string texto, accion; uint16_t color = tema::TEXTO; uint32_t hasta = 0; };
struct Pendiente { bool hay = false; std::string tarjeta, boton; uint32_t hasta = 0; };

// ---- lo que sobrevive al dormir profundo ----
RTC_DATA_ATTR static int rtcUltimo = -1;            // el último aviso visto (-1: todavía no se preguntó)
RTC_DATA_ATTR static int rtcZona = 0;
RTC_DATA_ATTR static time_t rtcUltimaCharla = 0;
RTC_DATA_ATTR static time_t rtcDormidoDesde = 0;    // cuándo se durmió (para sumar cuánto durmió)
RTC_DATA_ATTR static uint32_t rtcDurmioS = 0;       // cuánto durmió del todo desde la última vez que se usó
RTC_DATA_ATTR static int rtcPuente = 0;             // despierto solo, cuántas veces más buscar al celu de puente (0: no buscarlo)
RTC_DATA_ATTR static bool rtcPorCelu = false;       // lo último anduvo por el celu: despierto solo, primero por ahí
RTC_DATA_ATTR static time_t rtcNoMolestarHasta = 0; // No molestar: hasta cuándo (segundos desde 1970)
RTC_DATA_ATTR static time_t rtcTempFin = 0;          // el temporizador: cuándo suena (segundos desde 1970; 0: ninguno)
RTC_DATA_ATTR static char rtcTempTexto[96] = "";     // para qué es («Pasta»)
RTC_DATA_ATTR static uint32_t rtcTempTotal = 0;      // cuánto duraba (la barrita de la tarjeta de Inicio)
RTC_DATA_ATTR static RegistroBat rtcBat;              // el registro de batería (logica.h): lo que todavía no llegó a la oficina
RTC_DATA_ATTR static RegistroEv rtcEv;               // los eventos de la batería (logica.h): ídem
RTC_DATA_ATTR static RegistroLlamadas rtcLlamadas;   // las últimas llamadas (Estado › Llamadas)
// la cara de la secretaría: al despertar se dibuja enseguida y no se vuelve a pedir (cambia muy de vez en cuando)
static const int CARA_MAX = 24;
RTC_DATA_ATTR static uint8_t rtcCaraAncho = 0, rtcCaraAlto = 0;
RTC_DATA_ATTR static int8_t rtcCaraBoca[3] = {-1, -1, 0};
RTC_DATA_ATTR static uint16_t rtcCaraColor[CARA_MAX * CARA_MAX];
RTC_DATA_ATTR static uint8_t rtcCaraOpaco[CARA_MAX * CARA_MAX];
RTC_DATA_ATTR static char rtcCaraDe[64] = "";      // de quién es

static Preferences prefs;
static Lienzo* lienzo = nullptr;
static int hay = 0;
static SemaphoreHandle_t mutex;                     // lo que traen las tareas

// ---- estado ----
static Vista vista = VI_INICIO;
static bool redibujar = true;
static Cara cara; static std::string secretaria;
static int bateria = -1; static bool cargando = false;
static DatosInicio datos; static bool hayDatos = false;
static bool datosViejos = false;   // lo de `datos` es lo guardado de la última vez: todavía no contestó la oficina (se ve «actualizando»)
static std::vector<std::string> ocultas;            // tarjetas resueltas acá (hasta que la oficina deje de mandarlas)
static bool otaDespues = false;
static std::vector<Intercambio> charla; static Charla vistaCharla; static Desplazamiento desplaz;
static time_t ultimaCharla = 0;
static std::string charlaTitulo;                    // de qué es la charla de ahora (vacío: nueva)
static bool charlaSino = false; static std::vector<std::string> charlaOpciones;   // lo que ofrece la última respuesta
static Ajustes ajustes;
static Charlas listaCharlas; static std::vector<CharlaOf> charlasOf;
static Hoy vistaHoy; static Desplazamiento desplazHoy; static std::vector<ItemHoy> itemsHoy;
static Biblioteca vistaBib; static Desplazamiento desplazBib;
static Vista antesDeAjustes = VI_INICIO, antesDeConexion = VI_AJUSTES, antesDeTarjeta = VI_INICIO, antesDeHablar = VI_INICIO;
static bool probando = false; static uint32_t probandoDesde = 0, probandoMarca = 0;
static Cartelito cartelito; static Pendiente pendiente;
static Tarjeta encima; static std::string encimaTarjeta;   // la tarjeta encima (un aviso o algo de Hoy) y su id en la oficina
static AvisoApagado avisoApagado;
static EsteCharm esteCharm;
static Vincular vinc;
static Vista antesDeVincular = VI_INICIO;
static int pasoRecorrido = 0;
static bool enRecordar = false;                    // la tarjeta encima es de «Para recordar»
static bool enTemporizador = false;                // la tarjeta encima es del temporizador
static std::string sobreId, sobreTitulo, sobreSesion;   // la charla `sobreSesion` es sobre un archivo de la Biblioteca
static int accionCartel = 0;                       // el cartel de abajo deshace esta acción de la oficina (0: ninguna)
static bool arrancoApagado = false;               // despertó solo con avisos: arranca con la pantalla apagada (el aviso en negro)
// Inicio: lo de ahora (la tarjeta de abajo) y la hora, que se ve un rato al tocarla
static std::vector<AvisoInicio> avisosInicio;      // los últimos avisos que llegaron
static const size_t MAX_AVISOS_INICIO = 8;
static Ahora ahoraVisto;                           // qué es lo de ahora (lo arman armarInicio y armarVistaHoy, al dibujar)
static std::string ahoraTarjeta;                   // su tarjeta en la oficina (vacío: ninguna)
static int ahoraAviso = -1;                        // su aviso en avisosInicio (-1: ninguno)
static std::vector<int> esperaHoy;                 // las filas de «Te espera» en Hoy: cuál de paraVos() es cada una
static uint32_t verHoraHasta = 0;
static const uint32_t VER_AVISO_MS = 10000;          // un aviso que llega con la pantalla prendida: la tarjeta, un rato más                  // hasta cuándo se ve la hora en Inicio
static const uint32_t VER_HORA_MS = 6000;

// entrada
static Tactil tactil;
static bool tragar = false;
static bool bootAntes = false; static uint32_t bootCambio = 0;
static bool arrastrando = false; static float desplazAlEmpezar = 0;   // un arrastre en curso y dónde estaba la lista al empezar

// luz
static Luz luz = LUZ_ALTA; static uint32_t ultimaUi = 0, apagadaDesde = 0, ultimoMovim = 0;
static bool apagoAMano = false;                     // la apagaron con PWR: enchufado, no pasa sola al modo mesa hasta desenchufarlo
static bool suelto = false;                         // la pantalla está prendida por un vistazo (levantarlo, un toque), no porque se use
static int vistazos = 0;                            // vistazos seguidos sin usarlo
static bool huboUso = false;                        // se usó desde que arrancó (al dormirse, «Durmió» vuelve a contar de cero)
static Levantar levantar;
static uint32_t durmioAntes = 0;                    // cuánto durmió antes de este despertar (la pantalla Conexión)
static Freno frenoVisto = FRENO_NADA;               // lo último que no lo dejó dormir
static uint32_t celuDesde = 0;                      // desde cuándo hay un celu conectado
static uint32_t durmioEsta = 0;                     // cuánto durmió del todo antes de este despertar (para el registro de batería)

// el registro de batería: lo que hizo desde la muestra anterior
static uint32_t batPrendidaMs = 0, batHablandoMs = 0, batUltimoMs = 0;
static uint32_t charlaDesde = 0, charlaUltimo = 0;   // la charla de ahora (para el evento): cuándo empezó y la última vez que se habló

// tareas
static TaskHandle_t tareaSondeo = nullptr;
static volatile bool hayNuevo = false; static DatosInicio nuevo; static Cara caraNueva; static volatile bool hayCaraNueva = false;

// ---------------- configuración ----------------
/* Las direcciones de la oficina se guardan una por renglón en «bases»; «base» es la que anduvo (las versiones de antes solo tenían esa). */
static void guardarConfig() {
  const std::string base = baseActual();
  std::string bases;
  for (auto& b : cfg.bases) bases += (bases.empty() ? "" : "\n") + b;
  prefs.putString("ssid", cfg.ssid.c_str()); prefs.putString("clave", cfg.clave.c_str());
  prefs.putString("base", base.c_str()); prefs.putString("bases", bases.c_str());
  prefs.putString("token", cfg.token.c_str()); prefs.putString("sesion", cfg.sesion.c_str());
}
static void cargarConfig() {
  cfg.ssid = prefs.getString("ssid", "").c_str(); cfg.clave = prefs.getString("clave", "").c_str();
  cfg.token = prefs.getString("token", "").c_str(); cfg.sesion = prefs.getString("sesion", "").c_str();
  std::vector<std::string> bases;
  std::string todas = prefs.getString("bases", "").c_str();
  for (size_t i = 0; i < todas.size();) { size_t f = todas.find('\n', i); if (f == std::string::npos) f = todas.size(); if (f > i) bases.push_back(todas.substr(i, f - i)); i = f + 1; }
  ponerBases(prefs.getString("base", "").c_str(), bases);
}
static bool configurado() { return !cfg.token.empty() && !baseActual().empty(); }

static int acotar(int v, int a, int b) { return v < a ? a : v > b ? b : v; }
static int brilloAhora() { return BRILLOS[acotar(ajustes.brillo, 1, 5) - 1]; }
/* Dónde se ven los botones: con la pantalla dada vuelta quedan del otro lado y al revés (cada uno sigue haciendo lo mismo). */
static int botonesVistos() { return ajustes.botones ^ (ajustes.girar ? 3 : 0); }
/* «¿Cuál va arriba? › Apagar» (guardado sin dar vuelta la pantalla): PWR habla y BOOT vuelve. */
static bool botonesCruzados() { return (ajustes.botones & 1) != 0; }
static void aplicarAjustes() {
  const int b = botonesVistos();
  botonera().izquierda = b >= 2; botonera().bootAbajo = (b & 1) != 0;
  placa_girar(ajustes.girar);
  placa_volumen(VOLUMENES[acotar(ajustes.volumen, 1, 5) - 1]);
}
static void cargarAjustes() {
  ajustes.brillo = acotar(prefs.getInt("brillo", 3), 1, 5); ajustes.volumen = acotar(prefs.getInt("volumen", 3), 1, 5);
  ajustes.apaga = acotar(prefs.getInt("apaga", 1), 0, 2); ajustes.botones = acotar(prefs.getInt("botones", 0), 0, 3);
  ajustes.mesa = prefs.getBool("mesa", true); ajustes.levantar = prefs.getBool("levantar", false);
  ajustes.girar = prefs.getBool("girar", false);
  // la 3.0.13 bajó el brillo de fábrica de 80 % a 50 % (es lo que más gasta): el 80 % que quedó guardado de antes también baja, una vez
  if (!prefs.getBool("brillo50", false)) {
    if (ajustes.brillo == 4) { ajustes.brillo = 3; prefs.putInt("brillo", 3); }
    prefs.putBool("brillo50", true);
  }
}
static void guardarAjustes() {
  prefs.putInt("brillo", ajustes.brillo); prefs.putInt("volumen", ajustes.volumen);
  prefs.putInt("apaga", ajustes.apaga); prefs.putInt("botones", ajustes.botones);
  prefs.putBool("mesa", ajustes.mesa); prefs.putBool("levantar", ajustes.levantar);
  prefs.putBool("girar", ajustes.girar);
}

static void nuevaSesion() {
  uint8_t r[16]; esp_fill_random(r, sizeof r);
  cfg.sesion = uuidV4(r);
  prefs.putString("sesion", cfg.sesion.c_str());
}

static std::string nombre() { return secretaria.empty() ? std::string("Charm") : secretaria; }

static void mostrarCartel(const std::string& t, const std::string& accion = "", uint16_t color = tema::TEXTO, uint32_t ms = 2200) {
  cartelito.texto = t; cartelito.accion = accion; cartelito.color = color; cartelito.hasta = millis() + ms;
  redibujar = true;
}

/* Actualizando el firmware: no se pregunta nada más a la oficina. Cada pedido arma una conexión segura, que es puro cálculo en el
   núcleo 0; con la memoria flash escribiéndose a la vez se estira tanto que el chip cree que se trabó y se reinicia (pasó con la
   3.0.17). `ocupadas` cuenta lo que está pidiendo en segundo plano, para esperar a que termine antes de empezar. */
static std::atomic<bool> actualizando{false};
static std::atomic<int> ocupadas{0};

/* Algo en segundo plano (mandar un botón, vincularse): una tarea que hace `f` y termina. */
static void enSegundoPlano(std::function<void()> f, uint32_t pila = 12288) {
  auto* copia = new std::function<void()>(std::move(f));
  auto correr = [](void* a) { auto* g = (std::function<void()>*)a; (*g)(); delete g; ocupadas--; vTaskDelete(nullptr); };
  ocupadas++;
  if (xTaskCreatePinnedToCore(correr, "fondo", pila, copia, 4, nullptr, 0) != pdPASS) { delete copia; ocupadas--; }
}

// ---------------- lo que trae la oficina (la tarea de sondeo) ----------------
static bool leerInicio(const std::string& cuerpo, DatosInicio& d) {
  Json j;
  if (!leerJson(cuerpo, j)) return false;
  d.haySecretaria = j["secretaria"].hay(); d.secretaria = j["secretaria"].texto();
  d.ahora = j["ahora"].entero(); d.zona = (int)j["zona"].entero();
  for (size_t i = 0; i < j["agenda"].size(); i++) {
    AgendaOf a; a.hora = j["agenda"][i]["hora"].texto(); a.texto = j["agenda"][i]["texto"].texto();
    if (!a.texto.empty()) d.agenda.push_back(a);
  }
  if (!j["agenda"].hay() && !j["proximo"]["texto"].texto().empty()) d.agenda.push_back({j["proximo"]["hora"].texto(), j["proximo"]["texto"].texto()});
  d.recordar = (int)j["recordar"].entero();
  for (size_t i = 0; i < j["tarjetas"].size(); i++) {
    const Json& t = j["tarjetas"][i];
    TarjetaOf o; o.id = t["id"].texto(); o.rotulo = t["rotulo"].texto(); o.titulo = t["titulo"].texto(); o.detalle = t["detalle"].texto();
    o.contestar = t["contestar"].texto();
    for (size_t k = 0; k < t["botones"].size(); k++) {
      const Json& b = t["botones"][k];
      BotonOf bo; bo.id = b["id"].texto(); bo.titulo = b["titulo"].texto(); bo.fuerte = b["fuerte"].verdad();
      o.botones.push_back(bo);
    }
    if (!o.id.empty()) d.tarjetas.push_back(o);
  }
  for (size_t i = 0; i < j["avisos"].size(); i++) {
    const Json& a = j["avisos"][i];
    AvisoOf av; av.n = (int)a["n"].entero(); av.titulo = a["titulo"].texto(); av.texto = a["texto"].texto(); av.tarjeta = a["tarjeta"].texto();
    d.avisos.push_back(av);
  }
  d.ultimo = (int)j["ultimo"].entero();
  d.firmware = j["firmware"].texto();
  d.vivo = j["vivo"].verdad();
  d.haciendo = j["haciendo"].texto();
  return true;
}

static DatosInicio preguntarInicioPor(int desde, bool soloWifi, bool soloPuente, int esperaMs) {
  Pedido p; p.ruta = "/api/charm/inicio?desde=" + std::to_string(desde); p.esperaMs = esperaMs;
  p.soloWifi = soloWifi; p.soloPuente = soloPuente;
  Resp r = pedir(p);
  DatosInicio d; d.status = r.status;
  if (r.status != 200) d.error = motivo(r);
  else if (!leerInicio(r.cuerpo, d)) { d.status = -1; d.error = "La oficina contestó algo que no entiendo."; }
  return d;
}

static DatosInicio preguntarInicio(int desde) { return preguntarInicioPor(desde, false, false, 12000); }

/* Pregunta a la oficina cada tanto. Una falla suelta no se muestra: se reintenta a los 5 y a los 15 s, y recién a la tercera seguida
   (o si la oficina dice que el charm no está vinculado) pasa a «Sin conexión»; mientras, queda lo último que trajo. */
/* Guarda la cara para el próximo despertar (si entra en la memoria que sobrevive al sueño). */
static void guardarCaraRtc(const Cara& c, const std::string& de) {
  if (c.ancho <= 0 || c.alto <= 0 || c.ancho > CARA_MAX || c.alto > CARA_MAX || de.size() >= sizeof rtcCaraDe) { rtcCaraDe[0] = 0; return; }
  const size_t n = (size_t)c.ancho * c.alto;
  if (c.color.size() < n || c.opaco.size() < n) { rtcCaraDe[0] = 0; return; }
  rtcCaraAncho = c.ancho; rtcCaraAlto = c.alto;
  memcpy(rtcCaraColor, c.color.data(), n * 2); memcpy(rtcCaraOpaco, c.opaco.data(), n);
  rtcCaraBoca[0] = (int8_t)c.bocaX; rtcCaraBoca[1] = (int8_t)c.bocaY; rtcCaraBoca[2] = (int8_t)c.bocaAncho;
  strcpy(rtcCaraDe, de.c_str());
}
/* La cara también queda en la memoria que sobrevive a apagarlo: al prenderlo se dibuja enseguida, sin esperar a la oficina (antes
   se veía la «C» hasta que llegaba, después de varias conexiones seguras). Se escribe solo cuando cambia la secretaria. */
static void guardarCaraFlash(const Cara& c, const std::string& de) {
  if (c.ancho <= 0 || c.alto <= 0 || c.ancho > CARA_MAX || c.alto > CARA_MAX || de.empty() || de.size() >= sizeof rtcCaraDe) return;
  const size_t n = (size_t)c.ancho * c.alto;
  if (c.color.size() < n || c.opaco.size() < n) return;
  std::vector<uint8_t> b(5 + n * 3);
  b[0] = (uint8_t)c.ancho; b[1] = (uint8_t)c.alto; b[2] = (uint8_t)(int8_t)c.bocaX; b[3] = (uint8_t)(int8_t)c.bocaY; b[4] = (uint8_t)(int8_t)c.bocaAncho;
  memcpy(&b[5], c.color.data(), n * 2); memcpy(&b[5 + n * 2], c.opaco.data(), n);
  Preferences f; if (!f.begin("cara", false)) return;
  f.remove("de");                                    // primero sin dueño: si se corta a mitad, no queda una cara a medias como buena
  bool ok = f.putBytes("dibujo", b.data(), b.size()) == b.size();
  if (ok) f.putString("de", de.c_str());
  f.end();
  Serial.printf("[cara] guardada para el próximo arranque (%dx%d): %s\n", c.ancho, c.alto, ok ? "bien" : "no entró");
}
/* La cara guardada en la memoria que sobrevive a apagarlo, si hay (y de quién es). */
static bool caraDeFlash(Cara& c, std::string& de) {
  Preferences f; if (!f.begin("cara", true)) return false;
  de = f.getString("de", "").c_str();
  size_t largo = f.getBytesLength("dibujo");
  std::vector<uint8_t> b(largo);
  bool ok = !de.empty() && largo > 5 && f.getBytes("dibujo", b.data(), largo) == largo;
  f.end();
  if (!ok) return false;
  const int w = b[0], h = b[1];
  const size_t n = (size_t)w * h;
  if (!w || !h || w > CARA_MAX || h > CARA_MAX || largo != 5 + n * 3) return false;
  c.ancho = w; c.alto = h; c.bocaX = (int8_t)b[2]; c.bocaY = (int8_t)b[3]; c.bocaAncho = (int8_t)b[4];
  c.color.resize(n); memcpy(c.color.data(), &b[5], n * 2);
  c.opaco.assign(&b[5 + n * 2], &b[5 + n * 3]);
  return true;
}
static void borrarCaraFlash() { Preferences f; if (f.begin("cara", false)) { f.clear(); f.end(); } }

/* La cara del despertar anterior, si hay (y de quién es). */
static bool caraDeRtc(Cara& c, std::string& de) {
  if (!rtcCaraDe[0] || !rtcCaraAncho || !rtcCaraAlto || rtcCaraAncho > CARA_MAX || rtcCaraAlto > CARA_MAX) return false;
  const size_t n = (size_t)rtcCaraAncho * rtcCaraAlto;
  c.ancho = rtcCaraAncho; c.alto = rtcCaraAlto;
  c.color.assign(rtcCaraColor, rtcCaraColor + n); c.opaco.assign(rtcCaraOpaco, rtcCaraOpaco + n);
  c.bocaX = rtcCaraBoca[0]; c.bocaY = rtcCaraBoca[1]; c.bocaAncho = rtcCaraBoca[2];
  de = rtcCaraDe;
  return true;
}

static void sondear(void*) {
  std::string conCara;   // de quién es la cara que ya está
  const uint32_t t0 = millis();
  // la guardada se compara solo por el nombre: al prenderlo se pide igual una vez (ya dibujada, sin apuro), por si le cambiaron la
  // cara sin cambiarle el nombre; se vuelve a escribir solo si vino distinta
  bool revisar = false; Cara guardada;
  {
    Cara c;
    const bool rtc = caraDeRtc(c, conCara);
    const bool flash = !rtc && caraDeFlash(c, conCara);
    if (flash) { guardarCaraRtc(c, conCara); revisar = true; guardada = c; }
    if (rtc || flash) { xSemaphoreTake(mutex, portMAX_DELAY); caraNueva = c; hayCaraNueva = true; xSemaphoreGive(mutex); }
    Serial.printf("[arranque] la cara: %s\n", rtc ? "la del despertar anterior" : flash ? "la guardada (al prenderlo)" : "no hay guardada, la pido a la oficina");
  }
  bool primera = true, llego = false;
  int fallos = 0;
  for (;;) {
    uint32_t espera = placa_enchufada() ? SONDEO_ENCHUFADO_MS : SONDEO_MS;
    if (fallos == 1) espera = 5000; else if (fallos == 2) espera = 15000;
    if (!primera) ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(espera));
    primera = false;
    if (!configurado() || actualizando) continue;
    struct Ocupada { Ocupada() { ocupadas++; } ~Ocupada() { ocupadas--; } } ocupada;   // hasta la próxima vuelta
    // durante la llamada en vivo no se pregunta: dos conexiones seguras a la vez no le entran (fallaban y quedaba «Sin conexión»
    // después de cortar); al colgar se pregunta enseguida
    if (vivoCorriendo()) continue;
    DatosInicio d;
    d = preguntarInicio(rtcUltimo < 0 ? 0 : rtcUltimo);
    if (d.status != 200) {
      fallos++;
      Serial.printf("sondeo: falló (%d seguidas, %s): %d %s\n", fallos, porPuente() ? "por el celu" : "por wifi", d.status, d.error.c_str());
      if (d.status != 401 && fallos < 3) continue;
    } else fallos = 0;
    // primero lo que trajo (que se vea ya) y enseguida, si cambió, la cara: antes de la batería, las charlas y la Biblioteca, que son
    // una conexión segura cada una (2 o 3 s) y la dejaban para el final
    if (d.status == 200 && !llego) {
      llego = true;
      Serial.printf("[arranque] lo primero de la oficina llegó %u ms después de arrancar (%s)\n", (unsigned)(millis() - t0), porPuente() ? "por el celu" : "por wifi");
    }
    xSemaphoreTake(mutex, portMAX_DELAY);
    nuevo = d; hayNuevo = true;
    xSemaphoreGive(mutex);
    if (d.status == 200 && (d.secretaria != conCara || revisar)) {
      Cara c;
      Pedido p; p.ruta = "/api/charm/cara?color=1";
      Resp r = pedir(p);
      if (r.status == 200 && caraDeJson(r.cuerpo, c, tema::TEXTO)) {
        const bool igual = revisar && d.secretaria == conCara && c.ancho == guardada.ancho && c.alto == guardada.alto && c.color == guardada.color &&
                           c.opaco == guardada.opaco && c.bocaX == guardada.bocaX && c.bocaY == guardada.bocaY && c.bocaAncho == guardada.bocaAncho;
        revisar = false; guardada = Cara();
        conCara = d.secretaria; guardarCaraRtc(c, conCara);
        if (!igual) guardarCaraFlash(c, conCara);
        xSemaphoreTake(mutex, portMAX_DELAY); caraNueva = c; hayCaraNueva = true; xSemaphoreGive(mutex);
        Serial.printf("[arranque] la cara de la oficina llegó %u ms después de arrancar\n", (unsigned)(millis() - t0));
      }
    }
    static uint32_t batMandada = 0;
    if (d.status == 200 && (rtcBat.pendientes() > 0 || rtcEv.pendientes() > 0) && (!batMandada || millis() - batMandada > MANDAR_BAT_MS || rtcBat.pendientes() >= RegistroBat::N / 2 || rtcEv.pendientes() >= RegistroEv::N / 2)) {
      batMandada = millis();
      mandarBateria(false);
    }
    // mientras se usa (la pantalla prendida), la lista de charlas y la Biblioteca se traen cada tanto: al abrirlas ya están (cada
    // pedido arma una conexión segura nueva, que tarda 2 o 3 segundos); la primera vez, enseguida
    static uint32_t previa = 0;
    if (d.status == 200 && luz != LUZ_APAGADA && vista != VI_MESA && (!previa || millis() - previa > PREVIA_MS)) {
      previa = millis();
      traerCharlas();
      if (!vivoCorriendo()) traerBiblioteca();
    }
  }
}
static void sondearYa() { if (tareaSondeo) xTaskNotifyGive(tareaSondeo); }

/* Lo que te espera (en Hoy): la tarjeta de la versión nueva (si hay) y las de la oficina que no se resolvieron acá. */
static std::vector<TarjetaOf> paraVos() {
  std::vector<TarjetaOf> v;
  if (!datos.firmware.empty() && versionMayor(datos.firmware, VERSION_CHARM) && !otaDespues) {
    TarjetaOf t; t.id = ID_OTA; t.rotulo = "Charm"; t.titulo = "Hay una versión nueva";
    t.detalle = "La " + datos.firmware + ". Tarda un par de minutos.";
    BotonOf despues; despues.id = "despues"; despues.titulo = "Después";
    BotonOf act; act.id = "actualizar"; act.titulo = "Actualizar"; act.fuerte = true;
    t.botones = {despues, act};
    v.push_back(t);
  }
  for (auto& t : datos.tarjetas) if (std::find(ocultas.begin(), ocultas.end(), t.id) == ocultas.end()) v.push_back(t);
  return v;
}

static const TarjetaOf* buscarTarjeta(const std::string& id) {
  for (auto& t : datos.tarjetas) if (t.id == id) return &t;
  return nullptr;
}

static void pitidoAviso() { placa_pitido(1500, 70); delay(90); placa_pitido(1900, 90); }

static void prenderPantalla();
static void dibujar();
static void mandarPendiente();
static void usado();

/* El temporizador que pidió la respuesta (en `segundos`, para `texto`): queda en la memoria que sobrevive al dormir. Sin la hora, no. */
static void ponerTemporizador(int segundos, const std::string& texto) {
  const time_t t = time(nullptr);
  if (segundos <= 0 || t < 1600000000) return;
  rtcTempFin = t + segundos; rtcTempTotal = (uint32_t)segundos;
  size_t n = std::min(texto.size(), sizeof rtcTempTexto - 1);
  while (n > 0 && n < texto.size() && ((uint8_t)texto[n] & 0xC0) == 0x80) n--;   // sin cortar una letra por la mitad
  memcpy(rtcTempTexto, texto.data(), n); rtcTempTexto[n] = 0;
}
/* Cuánto le falta al temporizador, en segundos (-1: no hay). */
static long faltaTemporizador() {
  const time_t t = time(nullptr);
  if (!rtcTempFin || t < 1600000000) return -1;
  return rtcTempFin > t ? (long)(rtcTempFin - t) : 0;
}

static bool noMolestar() { const time_t t = time(nullptr); return rtcNoMolestarHasta && t > 1600000000 && t < rtcNoMolestarHasta; }
static std::string horaAhora();
static bool vistaLibre();

/* Llegaron avisos: van a la tarjeta de abajo en Inicio, la trae ella (el borde ámbar y su cara de aviso). Desde otra pantalla vuelve a
   Inicio; con la pantalla apagada (o de reloj), primero en negro y bajito: tocarlo lo abre. Con No molestar no suena ni prende la
   pantalla (queda en Inicio). Hablando o en una llamada, solo queda en Inicio. */
static void llegaronAvisos(const std::vector<AvisoOf>& avisos) {
  for (auto& a : avisos) { AvisoInicio ai; ai.a = a; ai.llego = millis(); avisosInicio.push_back(ai); }
  while (avisosInicio.size() > MAX_AVISOS_INICIO) avisosInicio.erase(avisosInicio.begin());
  redibujar = true;
  if (avisos.empty() || noMolestar()) return;
  if (!(vistaLibre() || vista == VI_MESA || vista == VI_TARJETA || vista == VI_AVISO_APAGADO)) return;
  const bool apagada = luz == LUZ_APAGADA || vista == VI_MESA;
  if (apagada) {
    avisoApagado.hora = horaAhora(); avisoApagado.quien = avisos.back().titulo;
    if (luz == LUZ_APAGADA) placa_pantalla_dormir(false);
    vista = VI_AVISO_APAGADO; luz = LUZ_BAJA; ultimaUi = millis(); suelto = true;
    dibujar(); redibujar = false;
    placa_brillo(BRILLO_BAJO);
  } else {
    if (vista != VI_INICIO) { enRecordar = false; enTemporizador = false; vista = VI_INICIO; }
    suelto = false;                                  // un aviso queda prendido el tiempo de siempre
    prenderPantalla();
    verHoraHasta = millis() + VER_AVISO_MS;          // la tarjeta (y la hora) un rato; después, la flechita
  }
  pitidoAviso();
}

/* Lo último que trajo la oficina (quién atiende y la agenda del día), en la memoria que sobrevive a apagarlo: al prenderlo o al
   despertar se ve eso enseguida, con «actualizando», en vez de quedar vacío hasta que conteste. Se escribe solo si cambió. */
static std::string ultimoTexto(const DatosInicio& d) {
  std::string t;
  for (auto& a : d.agenda) { t += a.hora; t += '\t'; t += a.texto; t += '\n'; }
  return t;
}
static long diaLocal(time_t t, int zona) { return (long)(((long long)t + (long long)zona * 60) / 86400); }
static void guardarUltimo(const DatosInicio& d) {
  static std::string antes; static bool leido = false;
  const std::string ag = ultimoTexto(d);
  const long dia = d.ahora > 0 ? diaLocal((time_t)d.ahora, d.zona) : 0;
  const std::string todo = d.secretaria + '\x1f' + (d.haySecretaria ? "1" : "0") + '\x1f' + std::to_string(dia) + '\x1f' + std::to_string(d.zona) + '\x1f' + ag;
  Preferences f; if (!f.begin("ultimo", false)) return;
  if (!leido) { antes = f.getString("todo", "").c_str(); leido = true; }
  if (todo != antes && todo.size() < 3500) { f.putString("todo", todo.c_str()); antes = todo; }
  f.end();
}
static bool cargarUltimo(DatosInicio& d) {
  Preferences f; if (!f.begin("ultimo", true)) return false;
  const std::string todo = f.getString("todo", "").c_str();
  f.end();
  std::vector<std::string> p; size_t i = 0;
  for (int k = 0; k < 4; k++) { const size_t j = todo.find('\x1f', i); if (j == std::string::npos) return false; p.push_back(todo.substr(i, j - i)); i = j + 1; }
  d = DatosInicio(); d.status = 200;
  d.secretaria = p[0]; d.haySecretaria = p[1] == "1"; d.zona = atoi(p[3].c_str());
  // la agenda es de un día: si ya se sabe la hora (despertó) y es otro, no va
  const time_t t = time(nullptr); const long dia = atol(p[2].c_str());
  const bool otroDia = t > 1600000000 && dia > 0 && diaLocal(t, d.zona) != dia;
  for (size_t a = i; a < todo.size() && !otroDia;) {
    size_t fin = todo.find('\n', a); if (fin == std::string::npos) fin = todo.size();
    const std::string r = todo.substr(a, fin - a); const size_t tab = r.find('\t');
    if (tab != std::string::npos) d.agenda.push_back({r.substr(0, tab), r.substr(tab + 1)});
    a = fin + 1;
  }
  return true;
}

/* Lo que trajo la tarea de sondeo. */
static void recibirDatos() {
  // la cara (guardada) puede llegar antes que lo de la oficina: se pone ya, sin esperarla
  if (hayCaraNueva) {
    xSemaphoreTake(mutex, portMAX_DELAY);
    if (hayCaraNueva) { cara = caraNueva; hayCaraNueva = false; redibujar = true; }
    xSemaphoreGive(mutex);
  }
  if (!hayNuevo) return;
  xSemaphoreTake(mutex, portMAX_DELAY);
  DatosInicio d = nuevo; hayNuevo = false;
  bool cc = hayCaraNueva; Cara c = caraNueva; hayCaraNueva = false;
  xSemaphoreGive(mutex);
  if (cc) { cara = c; redibujar = true; }
  datosViejos = false;
  if (d.status != 200) { datos.status = d.status; datos.error = d.error; hayDatos = true; redibujar = true; return; }
  // la hora de la oficina
  if (d.ahora > 0) { struct timeval tv = {(time_t)d.ahora, 0}; settimeofday(&tv, nullptr); rtcZona = d.zona; }
  secretaria = d.secretaria;
  // las tarjetas que se resolvieron acá y la oficina ya no manda: se olvidan
  std::vector<std::string> quedan;
  for (auto& id : ocultas) for (auto& t : d.tarjetas) if (t.id == id) { quedan.push_back(id); break; }
  if (pendiente.hay && std::find(quedan.begin(), quedan.end(), pendiente.tarjeta) == quedan.end()) quedan.push_back(pendiente.tarjeta);
  ocultas = quedan;
  // avisos nuevos (la primera vez solo se anota hasta dónde hay: lo de antes no suena)
  const bool primera = rtcUltimo < 0;
  rtcUltimo = d.ultimo;
  std::vector<AvisoOf> avisos = d.avisos;
  datos = d; hayDatos = true; redibujar = true;
  guardarUltimo(d);
  if (!primera && !avisos.empty()) llegaronAvisos(avisos);
}

// ---------------- grabar ----------------
static void hablarEnCharla(ModoCharla modo, const std::string& arriba);
static void terminarDeHablar();
static int16_t* wavs[2] = {nullptr, nullptr};       // 44 bytes de cabecera + el audio mono, en la PSRAM
static std::atomic<bool> wavOcupado[2];
static const size_t MAX_MUESTRAS = (size_t)MAX_SEGUNDOS * FRECUENCIA;
static TaskHandle_t tareaGrabar = nullptr;
static volatile bool grabActiva = false, grabParar = false, grabError = false, grabAuto = false;
static volatile size_t grabN = 0;
static volatile int grabNivel = 0;
static int16_t* grabDestino = nullptr;
static int grabBuffer = -1;
static std::string grabTarjeta;
static FinDeHabla finDeHabla;

static void tareaDeGrabar(void*) {
  static int16_t est[TANDA * 2];
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    int descartar = 5;                               // 100 ms: lo que quedó de antes (y el final del pitido)
    if (grabAuto) finDeHabla.empezar();
    while (!grabParar && grabN + TANDA <= MAX_MUESTRAS) {
      if (!placa_audio_leer(est, TANDA)) { grabError = true; break; }
      if (descartar > 0) { descartar--; continue; }
      mezclarEstereo(est, TANDA, grabDestino + grabN);
      grabNivel = nivelVoz(grabDestino + grabN, TANDA);
      grabN = grabN + TANDA;
      if (grabAuto && (finDeHabla.muestra(grabNivel, 20) || finDeHabla.vencio())) break;   // la llamada: terminó de hablar
    }
    placa_mic(false);                                // el micrófono, prendido solo mientras escucha
    grabActiva = false;
  }
}

/* Empieza a escuchar. Siempre igual, sea cual sea el botón de hablar: un toque empieza y termina sola cuando dejás de hablar (otro
   toque lo manda antes). `automatico`: la llamada, sin pitido ni la Charla encima. */
static bool empezarGrabacion(const std::string& tarjeta = "", bool automatico = false) {
  if (!(hay & PLACA_OK_AUDIO)) { mostrarCartel("No anda el micrófono", "", tema::PELIGRO); return false; }
  int b = !wavOcupado[0] ? 0 : !wavOcupado[1] ? 1 : -1;
  if (b < 0) { mostrarCartel("Esperá un momento", "", tema::AVISO); return false; }
  if (!hayCamino() && cfg.ssid.empty()) { mostrarCartel("Sin conexión", "", tema::PELIGRO); return false; }
  if (!placa_mic(true)) { mostrarCartel("No anda el micrófono", "", tema::PELIGRO); return false; }
  wavOcupado[b] = true; grabBuffer = b;
  if (!automatico) placa_pitido(1320, 50);           // el micrófono ya está prendido: el pitido dice que escucha
  grabDestino = wavs[b] + 22;                        // 44 bytes = 22 muestras de cabecera
  grabN = 0; grabNivel = 0; grabParar = false; grabError = false; grabAuto = true; grabActiva = true;
  grabTarjeta = tarjeta;
  xTaskNotifyGive(tareaGrabar);
  if (!automatico) {
    std::string arriba;
    if (!tarjeta.empty()) { const TarjetaOf* t = buscarTarjeta(tarjeta); arriba = "Contestando a " + (t ? t->rotulo : std::string("la tarjeta")); }
    hablarEnCharla(MC_ESCUCHA, arriba);
  }
  return true;
}

static void pararGrabacion() { grabParar = true; while (grabActiva) delay(2); }
static void soltarBuffer(int b) { if (b >= 0) wavOcupado[b] = false; }

// ---------------- preguntar ----------------
static Pregunta* pregunta = nullptr;

static void soltar(Pregunta* p) {
  if (p->duenos.fetch_sub(1) == 1) { soltarBuffer(p->buffer); free(p->audio); delete p; }
}

/* La respuesta en voz → muestras de 16 kHz, en la PSRAM. Por wifi llega en WAV; por el celu, en ADPCM de 8 kHz (8 veces menos). */
static bool bajarVozPorCelu(const std::string& texto, int16_t*& audio, size_t& n) {
  std::string cuerpo = "{\"texto\":\"" + escaparJson(texto) + "\"}";
  Pedido p; p.metodo = "POST"; p.ruta = "/api/charm/hablar?formato=adpcm8"; p.tipo = "application/json";
  p.datos = (const uint8_t*)cuerpo.data(); p.n = cuerpo.size(); p.esperaMs = 90000; p.soloPuente = true;
  p.maxResp = MAX_VOZ / 8;                            // lo mismo que por wifi, en ADPCM de 8 kHz
  Resp r = pedir(p);
  if (r.status != 200 || r.cuerpo.empty()) return false;
  const size_t bytes = r.cuerpo.size();
  int16_t* m = (int16_t*)heap_caps_malloc(bytes * 4 * sizeof(int16_t), MALLOC_CAP_SPIRAM);
  if (!m) return false;
  adpcm8A16k((const uint8_t*)r.cuerpo.data(), bytes, m);
  audio = m; n = bytes * 4;
  return true;
}

static bool bajarVoz(const std::string& texto, int16_t*& audio, size_t& n) {
  if (porPuente()) return bajarVozPorCelu(texto, audio, n);
  uint8_t* buf = (uint8_t*)heap_caps_malloc(MAX_VOZ, MALLOC_CAP_SPIRAM);
  if (!buf) return false;
  size_t largo = 0;
  std::string cuerpo = "{\"texto\":\"" + escaparJson(texto) + "\"}";
  Pedido p; p.metodo = "POST"; p.ruta = "/api/charm/hablar"; p.tipo = "application/json";
  p.datos = (const uint8_t*)cuerpo.data(); p.n = cuerpo.size(); p.esperaMs = 60000; p.soloWifi = true;
  Resp r = bajar(p, [&](const uint8_t* d, size_t k, int) {
    if (largo + k > MAX_VOZ) return false;
    memcpy(buf + largo, d, k); largo += k; return true;
  });
  uint32_t fr; uint16_t ca; size_t ini, by;
  if (r.status != 200 || !leerWav(buf, largo, fr, ca, ini, by) || fr != FRECUENCIA || ca != 1) { free(buf); return false; }
  memmove(buf, buf + ini, by);
  audio = (int16_t*)buf; n = by / 2;
  return true;
}

static void fallar(Pregunta* p, const std::string& e) { p->error = e; p->fase = 3; soltar(p); vTaskDelete(nullptr); }

static void tareaDePregunta(void* arg) {
  Pregunta* p = (Pregunta*)arg;
  if (p->texto.empty()) {
    // 1. el audio a texto (por el celu va comprimido: 4 veces menos)
    Resp r;
    uint8_t* wav = (uint8_t*)wavs[p->buffer];
    if (porPuente()) {
      size_t m = p->muestras & ~(size_t)1;
      uint8_t* comp = (uint8_t*)heap_caps_malloc(m / 2 + 1, MALLOC_CAP_SPIRAM);
      if (comp) {
        Adpcm a; a.codificar((const int16_t*)(wav + 44), m, comp);
        Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/transcribir?formato=adpcm"; q.tipo = "application/octet-stream";
        q.datos = comp; q.n = m / 2; q.esperaMs = 60000;
        r = pedir(q);
        free(comp);
      } else r.error = "sin memoria";
    } else {
      Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/transcribir"; q.tipo = "audio/wav";
      q.datos = wav; q.n = 44 + p->muestras * 2; q.esperaMs = 60000;
      r = pedir(q);
    }
    soltarBuffer(p->buffer); p->buffer = -1;          // el audio ya no hace falta: se puede grabar otra cosa
    Json j;
    if (r.status != 200 || !leerJson(r.cuerpo, j)) fallar(p, motivo(r));
    p->entendido = j["texto"].texto();
    if (p->entendido.empty()) fallar(p, "No te entendí.");
  } else p->entendido = p->texto;
  p->fase = 1;
  // 2. preguntar
  std::string cuerpo = "{\"texto\":\"" + escaparJson(p->entendido) + "\",\"sesion\":\"" + p->sesion + "\"" + (p->voz ? "" : ",\"voz\":false");
  if (!p->tarjeta.empty()) cuerpo += ",\"tarjeta\":\"" + escaparJson(p->tarjeta) + "\"";
  if (!p->archivo.empty()) cuerpo += ",\"archivo\":\"" + escaparJson(p->archivo) + "\"";
  cuerpo += "}";
  if (p->tarjeta.empty()) cuerpo.insert(cuerpo.size() - 1, ",\"vivo\":true");   // no espera: se va mirando lo que escribe
  Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/preguntar"; q.tipo = "application/json";
  q.datos = (const uint8_t*)cuerpo.data(); q.n = cuerpo.size(); q.esperaMs = ESPERA_RESPUESTA_MS;
  Resp r = pedir(q);
  Json j;
  if (r.status != 200 || !leerJson(r.cuerpo, j)) fallar(p, motivo(r));
  if (!j["id"].texto().empty()) {
    // la respuesta en vivo: preguntar cada tanto cómo va (por el celu, más espaciado: cada pedido es una ida y vuelta por Bluetooth)
    const std::string ruta = "/api/charm/respuesta?id=" + j["id"].texto();
    const uint32_t desde = millis();
    for (;;) {
      for (uint32_t t = 0; t < (porPuente() ? 1500u : 700u) && p->duenos.load() == 2; t += 50) delay(50);
      if (p->duenos.load() != 2) { soltar(p); vTaskDelete(nullptr); }        // lo cancelaron: no hace falta seguir
      if (millis() - desde > (uint32_t)ESPERA_RESPUESTA_MS) fallar(p, "La secretaría tardó demasiado.");
      Pedido v; v.ruta = ruta; v.esperaMs = 20000;
      Resp rv = pedir(v);
      if (rv.status == 404) fallar(p, "Se perdió la respuesta.");
      if (rv.status != 200 || !leerJson(rv.cuerpo, j)) continue;             // un tropiezo: se vuelve a preguntar
      if (j["listo"].verdad()) break;
      std::string parcial = j["texto"].texto(), haciendo = j["haciendo"].texto(), globo = j["globo"].texto();
      xSemaphoreTake(mutex, portMAX_DELAY);
      if (parcial != p->parcial || haciendo != p->haciendo || globo != p->globo) { p->parcial = parcial; p->haciendo = haciendo; p->globo = globo; p->cambio++; }
      xSemaphoreGive(mutex);
    }
    if (!j["error"].texto().empty()) fallar(p, j["error"].texto());
  }
  p->reply = j["reply"].texto(); p->sino = j["sino"].verdad(); p->hecho = j["hecho"].verdad();
  for (size_t i = 0; i < j["opciones"].size() && i < (size_t)MAX_OPCIONES; i++) if (!j["opciones"][i].texto().empty()) p->opciones.push_back(j["opciones"][i].texto());
  p->tempS = (int)j["temporizador"]["segundos"].entero(); p->tempTexto = j["temporizador"]["texto"].texto();
  for (size_t i = 0; i < j["hechos"].size() && i < 3; i++) {
    HechoOf h; h.id = (int)j["hechos"][i]["id"].entero(); h.texto = j["hechos"][i]["texto"].texto();
    if (h.id > 0 && !h.texto.empty()) p->hechos.push_back(h);
  }
  if (p->reply.empty()) p->reply = "(sin respuesta)";
  // 3. en la llamada, también en voz
  if (p->conVoz && p->duenos.load() == 2) bajarVoz(p->reply, p->audio, p->audioN);
  p->fase = 2;
  soltar(p);
  vTaskDelete(nullptr);
}

/* ¿Pasó tanto desde lo último que se habló que lo próximo empieza otra charla? (sin la hora todavía, no) */
static bool charlaVencida() { time_t t = time(nullptr); return ultimaCharla && t > 1600000000 && t - ultimaCharla > CHARLA_VENCE_S; }
static void olvidarCharla() { charla.clear(); charlaTitulo.clear(); ultimaCharla = 0; rtcUltimaCharla = 0; prefs.putLong64("ultima", 0); }

static bool lanzarPregunta(Pregunta* p) {
  if (charlaVencida()) { nuevaSesion(); olvidarCharla(); }   // pasó mucho: otra charla
  p->sesion = cfg.sesion;
  if (sobreSesion == p->sesion) p->archivo = sobreId;
  charlaSino = false; charlaOpciones.clear();         // lo que ofrecía la respuesta anterior ya no va
  if (xTaskCreatePinnedToCore(tareaDePregunta, "pregunta", 12288, p, 5, nullptr, 0) != pdPASS) {
    soltarBuffer(p->buffer); delete p;
    mostrarCartel("Sin memoria", "", tema::PELIGRO);
    return false;
  }
  pregunta = p;
  return true;
}

static void enviarGrabacion() {
  pararGrabacion();
  size_t n = grabN;
  if (n < (size_t)(MIN_MS * FRECUENCIA / 1000)) {
    soltarBuffer(grabBuffer); terminarDeHablar();
    mostrarCartel("Muy corto: tocá el botón y hablá", "", tema::AVISO, 3000);
    return;
  }
  cabeceraWav((uint8_t*)wavs[grabBuffer], (uint32_t)(n * 2), FRECUENCIA, 1);
  placa_pitido(880, 40);
  Pregunta* p = new Pregunta(); p->buffer = grabBuffer; p->muestras = n; p->tarjeta = grabTarjeta;
  if (!lanzarPregunta(p)) { terminarDeHablar(); return; }
  hablarEnCharla(MC_PIENSA, vistaCharla.arriba);
}

static void cancelarGrabacion() {
  pararGrabacion();
  soltarBuffer(grabBuffer);
  terminarDeHablar(); mostrarCartel("Cancelado", "", tema::TENUE, 1500);
}

/* Lo que se toca en vez de decirlo: «Sí», «No» o una de las opciones. */
static void preguntarTexto(const std::string& texto) {
  Pregunta* p = new Pregunta(); p->texto = texto; p->voz = false;
  if (!lanzarPregunta(p)) return;
  antesDeHablar = VI_CHARLA;
  hablarEnCharla(MC_PIENSA, "");
}

static void cancelarPregunta() {
  if (!pregunta) return;
  soltar(pregunta); pregunta = nullptr;
  terminarDeHablar(); mostrarCartel("Cancelado", "", tema::TENUE, 1500);
}

// ---------------- las charlas de la oficina ----------------
/* La charla de ahora se trae de la oficina al mirarla (y cada tanto mientras se mira), así se ve lo que se siguió en la web. */
static std::atomic<bool> trayendoCharla{false};
static volatile bool hayCharlaTraida = false;
static std::vector<Intercambio> charlaTraida; static std::string charlaTraidaSesion, charlaTraidaTitulo;
static uint32_t charlaPedidaMs = 0;

static void traerCharla() {
  if (!configurado() || trayendoCharla.exchange(true)) return;
  charlaPedidaMs = millis();
  const std::string sesion = cfg.sesion;
  enSegundoPlano([sesion]() {
    Pedido p; p.ruta = "/api/charm/charla?sesion=" + sesion; p.esperaMs = 15000;
    Resp r = pedir(p);
    Json j;
    if (r.status == 200 && leerJson(r.cuerpo, j)) {
      std::vector<Intercambio> v;
      const Json& is = j["intercambios"];
      for (size_t i = 0; i < is.size(); i++) v.push_back({is[i]["tuyo"].texto(), is[i]["respuesta"].texto()});
      xSemaphoreTake(mutex, portMAX_DELAY);
      charlaTraida = v; charlaTraidaSesion = sesion; charlaTraidaTitulo = j["titulo"].texto(); hayCharlaTraida = true;
      xSemaphoreGive(mutex);
    } else Serial.printf("no pude traer la charla: %s\n", motivo(r).c_str());
    trayendoCharla = false;
  }, 16384);
}

/* Arma lo que se ve de la charla: lo que se habló y, mientras se habla, lo que está en camino (lo tuyo y lo que lleva escrito). */
static bool anda();
static void armarVistaCharla(bool alUltimo) {
  const bool estabaAbajo = desplaz.y >= desplaz.max - 4;
  std::vector<Intercambio> v = charla;
  if (vistaCharla.modo == MC_PIENSA || vistaCharla.modo == MC_ESCRIBE) {
    std::string tuyo, parcial;
    if (pregunta) {
      if (pregunta->fase >= 1 || !pregunta->texto.empty()) tuyo = pregunta->texto.empty() ? pregunta->entendido : pregunta->texto;
      xSemaphoreTake(mutex, portMAX_DELAY); parcial = pregunta->parcial; xSemaphoreGive(mutex);
    }
    v.push_back({tuyo, parcial});
  }
  vistaCharla.titulo = charlaTitulo;
  vistaCharla.cara = cara; vistaCharla.nombre = nombre();
  vistaCharla.globo = anda() && datos.haySecretaria ? GL_CAFE : GL_NADA;
  vistaCharla.sobre = sobreSesion == cfg.sesion ? sobreTitulo : std::string();
  vistaCharla.sino = charlaSino && vistaCharla.modo == MC_NORMAL;
  vistaCharla.opciones = vistaCharla.modo == MC_NORMAL ? charlaOpciones : std::vector<std::string>();
  armarCharla(vistaCharla, v);
  const float antes = desplaz.y;
  desplaz.poner(vistaCharla.alto, charlaVentana(vistaCharla));
  desplaz.max = maxDesplazamiento(vistaCharla);
  desplaz.y = alUltimo || estabaAbajo ? desplazamientoAlUltimo(vistaCharla) : std::min(antes, (float)desplaz.max);   // lo último a la vista
}

static void irACharla() {
  vistaCharla.barraVuelta = false;
  vistaCharla.modo = MC_NORMAL; vistaCharla.arriba.clear();
  armarVistaCharla(true);
  vista = VI_CHARLA; redibujar = true;
  if (millis() - charlaPedidaMs > 3000 || charlaPedidaMs == 0) traerCharla();
}

/* Hablar pasa en la charla: escuchando (la barra roja), pensando o escribiendo. Lo de antes queda atenuado. */
static void hablarEnCharla(ModoCharla modo, const std::string& arriba) {
  if (modo == MC_ESCUCHA && vista != VI_CHARLA) antesDeHablar = vistaLibre() || vista == VI_TARJETA ? vista : VI_INICIO;
  else if (modo == MC_ESCUCHA) antesDeHablar = VI_CHARLA;
  if (modo == MC_ESCUCHA) for (int& n : vistaCharla.niveles) n = 0;
  vistaCharla.modo = modo; vistaCharla.arriba = arriba; vistaCharla.desdeNuevo = (int)charla.size(); vistaCharla.haciendo.clear();
  vistaCharla.tocando = -1;
  armarVistaCharla(true);
  vista = VI_CHARLA; redibujar = true;
}

/* Terminó de hablar sin respuesta (cancelado, muy corto, un error): la charla como estaba, o la pantalla de antes. */
static void terminarDeHablar() {
  vistaCharla.modo = MC_NORMAL; vistaCharla.arriba.clear();
  if (antesDeHablar == VI_CHARLA) irACharla();
  else { vista = antesDeHablar; redibujar = true; }
}

/* Lo que trajo traerCharla: si cambió (se siguió en otro lado), reemplaza lo que se ve. */
static void recibirCharla() {
  if (!hayCharlaTraida) return;
  xSemaphoreTake(mutex, portMAX_DELAY);
  std::vector<Intercambio> v = charlaTraida; std::string sesion = charlaTraidaSesion, titulo = charlaTraidaTitulo; hayCharlaTraida = false;
  xSemaphoreGive(mutex);
  if (sesion != cfg.sesion || pregunta || vista == VI_LLAMADA || vistaCharla.modo != MC_NORMAL) return;   // cambió la charla o está por llegar algo: la próxima
  if (v.size() > MAX_CHARLA) v.erase(v.begin(), v.end() - MAX_CHARLA);
  bool igual = v.size() == charla.size();
  for (size_t i = 0; igual && i < v.size(); i++) igual = v[i].tuyo == charla[i].tuyo && v[i].respuesta == charla[i].respuesta;
  const bool otroTitulo = !titulo.empty() && titulo != charlaTitulo;
  if (otroTitulo) charlaTitulo = titulo;
  if (!igual && !(v.empty() && !charla.empty())) {   // vacía en la oficina y no acá: todavía no llegó, se queda lo de acá
    if (v.size() > charla.size()) { ultimaCharla = time(nullptr); rtcUltimaCharla = ultimaCharla; charlaSino = false; charlaOpciones.clear(); }   // se siguió en otro lado
    charla = v;
  } else if (!otroTitulo) return;
  if (vista == VI_CHARLA) { armarVistaCharla(false); redibujar = true; }
}

static void anotarCharla(const std::string& tuyo, const std::string& respuesta) {
  ultimaCharla = time(nullptr); rtcUltimaCharla = ultimaCharla; prefs.putLong64("ultima", (int64_t)ultimaCharla);
  if (charlaTitulo.empty() && !tuyo.empty()) charlaTitulo = tuyo;
  charla.push_back({tuyo, respuesta});
  if (charla.size() > MAX_CHARLA) charla.erase(charla.begin());
}

static void callarSiHabla();
/* «+»: otra charla, vacía. */
static void nuevaCharla() {
  callarSiHabla();
  vistaCharla.tocando = -1; charlaSino = false; charlaOpciones.clear();
  nuevaSesion(); olvidarCharla();
  irACharla();
  mostrarCartel("Charla nueva", "", tema::TENUE, 1500);
}

/* La lista de las últimas charlas con la secretaría (VI_CHARLAS): la trae de la oficina. */
static volatile bool hayCharlas = false;
static std::vector<CharlaOf> charlasTraidas; static std::string charlasError;

static void armarListaCharlas() {
  listaCharlas.items.clear();
  const time_t ahora = time(nullptr);
  for (size_t i = 0; i < charlasOf.size() && (int)i < MAX_ITEMS_CHARLAS; i++) {
    ItemCharla it; it.titulo = charlasOf[i].titulo; it.actual = charlasOf[i].sesion == cfg.sesion;
    if (charlasOf[i].cuando > 0 && ahora > 1600000000) it.cuando = cuandoTexto(charlasOf[i].cuando, ahora, rtcZona);
    listaCharlas.items.push_back(it);
  }
}

/* Trae la lista de la oficina (en la tarea que la llama: al abrirla o, mientras se usa el charm, cada tanto desde el sondeo, así
   al abrirla ya está). recibirCharlas la pone. */
static void traerCharlas() {
    Pedido p; p.ruta = "/api/charm/charlas"; p.esperaMs = 15000;
    Resp r = pedir(p);
    Json j; std::vector<CharlaOf> v; std::string error;
    if (r.status == 200 && leerJson(r.cuerpo, j)) {
      const Json& cs = j["charlas"];
      for (size_t i = 0; i < cs.size(); i++) {
        CharlaOf c; c.sesion = cs[i]["sesion"].texto(); c.titulo = cs[i]["titulo"].texto(); c.cuando = cs[i]["cuando"].entero();
        if (!c.sesion.empty()) v.push_back(c);
      }
    } else error = r.status == 404 ? std::string("La oficina no tiene la lista de charlas: actualizala.") : motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY);
    charlasTraidas = v; charlasError = error; hayCharlas = true;
    xSemaphoreGive(mutex);
}

/* Abre la lista: enseguida con la última que trajo (si hay) y, por detrás, la pide de nuevo. */
static void abrirCharlas() {
  callarSiHabla();
  listaCharlas = Charlas();
  if (charlasOf.empty()) listaCharlas.estado = "Buscando…"; else armarListaCharlas();
  vista = VI_CHARLAS; redibujar = true;
  enSegundoPlano(traerCharlas);
}

static void recibirCharlas() {
  if (!hayCharlas) return;
  xSemaphoreTake(mutex, portMAX_DELAY);
  std::vector<CharlaOf> v = charlasTraidas; std::string error = charlasError; hayCharlas = false;
  xSemaphoreGive(mutex);
  if (!error.empty() && !charlasOf.empty()) return;   // un tropiezo: queda la de antes
  charlasOf = v; listaCharlas.estado = error;
  armarListaCharlas();
  if (vista == VI_CHARLAS) redibujar = true;
}

/* Tocó una charla de la lista: se sigue esa (lo próximo que se diga va ahí). */
static void elegirCharla(int i) {
  if (i < 0 || i >= (int)charlasOf.size()) return;
  const CharlaOf c = charlasOf[i];
  if (c.sesion != cfg.sesion) {
    cfg.sesion = c.sesion; prefs.putString("sesion", cfg.sesion.c_str());
    charla.clear(); charlaTitulo = c.titulo; charlaSino = false; charlaOpciones.clear();
  }
  ultimaCharla = time(nullptr); rtcUltimaCharla = ultimaCharla; prefs.putLong64("ultima", (int64_t)ultimaCharla);
  charlaPedidaMs = 0;
  irACharla();
}

static void abrirHoy();
/* Llegó la respuesta (o el error). */
static void verRespuesta() {
  Pregunta* p = pregunta; pregunta = nullptr;
  if (p->fase == 3) {
    const std::string e = p->error; soltar(p);
    vistaCharla.modo = MC_NORMAL; vistaCharla.arriba.clear(); irACharla();
    mostrarCartel(e, "", tema::PELIGRO, 4000);
    return;
  }
  if (p->hecho) {                                    // contestó una tarjeta: vuelve a Inicio (o a Hoy)
    ocultas.push_back(p->tarjeta);
    const std::string r = p->reply; soltar(p);
    vistaCharla.modo = MC_NORMAL; vistaCharla.arriba.clear();
    if (antesDeHablar == VI_INICIO) { vista = VI_INICIO; redibujar = true; } else abrirHoy();
    mostrarCartel(r.empty() ? std::string("✓ Le contesté") : r, "", tema::OK, 2500);
    sondearYa(); return;
  }
  anotarCharla(p->texto.empty() ? p->entendido : p->texto, p->reply);
  charlaSino = p->sino; charlaOpciones = p->opciones;
  ponerTemporizador(p->tempS, p->tempTexto);
  const std::vector<HechoOf> hechos = p->hechos;
  soltar(p);
  irACharla();
  if (!hechos.empty()) {                             // lo que hizo: se puede deshacer un rato desde el cartel de abajo
    mandarPendiente(); accionCartel = hechos.back().id;
    mostrarCartel("✓ " + hechos.back().texto, "Deshacer", tema::TEXTO, HECHO_MS);
  }
  sondearYa();
}

// ---------------- la voz ----------------
static TaskHandle_t tareaTocar = nullptr;
static volatile bool tocando = false, pararVoz = false, vozError = false;
static volatile int nivelHabla = 0;
static int16_t* vozAudio = nullptr; static size_t vozN = 0;
static std::string vozTexto;

/* Toca `vozAudio` (o primero lo baja con `vozTexto`) en su tarea, con el nivel para mover la boca. */
static void tareaDeTocar(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    vozError = false;
    if (!vozAudio && !vozTexto.empty() && !bajarVoz(vozTexto, vozAudio, vozN)) vozError = true;
    for (size_t i = 0; vozAudio && i < vozN && !pararVoz; i += TANDA) {
      size_t k = std::min(TANDA, vozN - i);
      nivelHabla = nivelVoz(vozAudio + i, k);
      placa_audio_tocar(vozAudio + i, k);
    }
    free(vozAudio); vozAudio = nullptr; vozN = 0; nivelHabla = 0;
    tocando = false;
  }
}

static void decir(const std::string& texto, int16_t* audio = nullptr, size_t n = 0) {
  if (tocando) { free(audio); return; }
  vozTexto = texto; vozAudio = audio; vozN = n; pararVoz = false; tocando = true;
  xTaskNotifyGive(tareaTocar);
}
static void callar() { if (tocando) { pararVoz = true; while (tocando) delay(5); } }
static void callarSiHabla() { callar(); }
static int bocaSegun(int nivel) { return nivel > 28 ? 2 : nivel > 8 ? 1 : 0; }

// ---------------- la llamada ----------------
static Llamada llamada; static uint32_t llamadaDesde = 0; static int silencios = 0;
static std::vector<int> hechosLlamada;              // el id en la oficina de cada `llamada.hechos` (para deshacerlo)
static bool llamadaVivo = false, vivoAtendio = false; static int vivoVisto = -1;   // en vivo (Gemini) o por turnos

static void irACharla();
/* Las barras de «Te escucho»: lo que oye el micrófono, de a un cuadro cada 60 ms. */
static void nivelLlamada(int n) {
  static uint32_t ultimo = 0;
  if (millis() - ultimo < 60) return;
  ultimo = millis();
  for (int i = 0; i < 8; i++) llamada.niveles[i] = llamada.niveles[i + 1];
  llamada.niveles[8] = std::min(100, std::max(0, n));
  redibujar = true;
}

static void escucharEnLlamada() {
  llamada.estado = L_ESCUCHA; llamada.boca = 0;
  for (int& n : llamada.niveles) n = 0;
  if (!empezarGrabacion("", true)) { irACharla(); return; }
  redibujar = true;
}

/* Anota cómo salió la llamada (Estado › Llamadas) y lo dice por el monitor serie. */
static void anotarLlamada(uint8_t resultado, const std::string& motivo, const InfoVivo* v = nullptr) {
  const time_t t = time(nullptr);
  rtcLlamadas.anotar(t > 1600000000 ? (uint32_t)t : 0, resultado, motivo, v ? v->msOficina : 0, v ? v->msGemini : 0, v ? (uint8_t)v->intentos : 0, v ? v->msLlamando : 0);
  Serial.printf("[llamada] %s: %s\n", tituloLlamada(rtcLlamadas.de(0)).c_str(), detalleLlamada(rtcLlamadas.de(0)).c_str());
}

static uint32_t esperaConexionHasta = 0;             // llamando apenas despierto: hasta cuándo esperar al wifi
static bool cortarLlamadaLuego = false;               // no hay cómo: se muestra el porqué un momento y se corta

/* En vivo o por turnos. En vivo si hay wifi (por el celu no entra) y la oficina la tiene, o si todavía no se sabe (lo primero de la
   oficina no llegó: la «C» en vez de la cara). Si la oficina no la tiene, rechaza la conexión y sigue por turnos con el porqué. */
static void decidirLlamada() {
  const bool sabe = hayDatos && datos.status == 200;
  llamadaVivo = (!sabe || datos.vivo) && !porPuente() && hayWifi();
  std::string porque;                                 // por qué va por turnos (para el registro)
  if (llamadaVivo) {
    if (charlaVencida()) { nuevaSesion(); olvidarCharla(); }
    vivoAtendio = false; vivoVisto = -1;
    llamada.estado = L_PIENSA; llamada.subtitulo = "Llamando…";
    if (vivoEmpezar(cfg.sesion)) { redibujar = true; return; }
    llamadaVivo = false;
    porque = "No se pudo empezar la llamada en vivo (sin memoria).";
  } else if (porPuente()) porque = "Vas por el celu: en vivo hace falta el wifi.";
  else if (!hayWifi()) porque = "Sin wifi.";
  else porque = "La llamada en vivo no está puesta en Gemini (Ajustes › Voz).";
  sondearYa();                                        // por turnos: de paso, que traiga lo de la oficina
  if (!hayCamino()) {
    anotarLlamada(RL_SIN_CONEXION, "Sin wifi ni celu.");
    llamada.estado = L_PIENSA; llamada.subtitulo = "Sin conexión con la oficina."; cortarLlamadaLuego = true; redibujar = true; return;
  }
  anotarLlamada(RL_TURNOS, porque);
  if (porPuente()) llamada.subtitulo = "Por turnos: vas por el celu, y en vivo hace falta el wifi.";
  escucharEnLlamada();
}

static void empezarLlamada() {
  llamada = Llamada(); llamada.nombre = nombre(); llamada.cara = cara; hechosLlamada.clear();
  llamadaDesde = millis(); silencios = 0; cortarLlamadaLuego = false; llamadaVivo = false;
  vista = VI_LLAMADA;
  placa_pitido(1100, 60); delay(70); placa_pitido(1500, 60);
  // en vivo no se sondea al llamar: ese pedido armaba su conexión segura a la vez que la llamada, y la llamada no conectaba
  if (!hayWifi() && !cfg.ssid.empty() && !porPuente()) {   // el wifi todavía se está conectando: se lo espera un poco
    sondearYa();
    llamada.estado = L_PIENSA; llamada.subtitulo = "Conectando…";
    esperaConexionHasta = millis() + 10000; redibujar = true;
    return;
  }
  decidirLlamada();
}

/* La llamada en vivo: lo que dice la tarea de vivo.cpp, en la pantalla. */
static void pasoLlamadaVivo() {
  InfoVivo v = vivoInfo();
  int b = v.estado == VV_HABLA ? bocaSegun(v.nivel) : 0;
  if (b != llamada.boca) { llamada.boca = b; redibujar = true; }
  if (llamada.estado == L_ESCUCHA) nivelLlamada(v.nivel);
  if (v.version == vivoVisto) return;
  vivoVisto = v.version;
  if (v.estado == VV_TERMINADA) {
    llamadaVivo = false;
    sondearYa();                                      // lo de la oficina, que durante la llamada no se preguntó
    if (!vivoAtendio) {                               // no llegó a atender: sigue por turnos, y el porqué queda a la vista
      anotarLlamada(RL_TURNOS, v.error.empty() ? std::string("En vivo no anduvo.") : v.error, &v);
      llamada.subtitulo = "Por turnos: " + (v.error.empty() ? std::string("en vivo no anduvo.") : v.error);
      escucharEnLlamada();
      return;
    }
    anotarLlamada(v.error.empty() ? RL_VIVO : RL_VIVO_CORTADA, v.error, &v);
    placa_pitido(900, 80);
    if (!v.error.empty()) mostrarCartel(v.error, "", tema::PELIGRO, 3000);
    irACharla();
    return;
  }
  if (v.atendio) vivoAtendio = true;                  // antes de eso ya se escucha, pero si Gemini no atiende sigue por turnos
  llamada.estado = v.estado == VV_ESCUCHA ? L_ESCUCHA : v.estado == VV_HABLA ? L_HABLA : L_PIENSA;
  llamada.subtitulo = v.estado == VV_CONECTANDO ? std::string("Llamando…") : v.subtitulo;
  llamada.haciendo = v.haciendo; llamada.globo = GL_NADA;
  redibujar = true;
}

static void cortarLlamada() {
  esperaConexionHasta = 0; cortarLlamadaLuego = false;
  if (llamadaVivo) {
    const InfoVivo v = vivoInfo();                    // antes de colgar: cuánto llevaba llamando
    vivoColgar(); llamadaVivo = false;
    if (vivoAtendio) anotarLlamada(RL_VIVO, "", &v); else anotarLlamada(RL_COLGASTE, "", &v);
    placa_pitido(900, 80); sondearYa(); irACharla(); return;
  }
  if (grabActiva) pararGrabacion();
  if (llamada.estado == L_ESCUCHA) soltarBuffer(grabBuffer);
  if (pregunta) { soltar(pregunta); pregunta = nullptr; }
  callar();
  placa_pitido(900, 80);
  irACharla();
}

static void pasoLlamada() {
  llamada.ms = millis() - llamadaDesde;
  if (esperaConexionHasta) {                          // esperando al wifi
    if (hayWifi() || porPuente() || (int32_t)(millis() - esperaConexionHasta) >= 0) { esperaConexionHasta = 0; decidirLlamada(); }
    else { static uint32_t segC = 0; if (millis() / 1000 != segC) { segC = millis() / 1000; redibujar = true; } return; }
  }
  if (cortarLlamadaLuego) {
    if (millis() - llamadaDesde > 3000) { cortarLlamadaLuego = false; placa_pitido(900, 80); irACharla(); }
    return;
  }
  if (llamadaVivo) {
    pasoLlamadaVivo();
    static uint32_t segV = 0;
    if (millis() / 1000 != segV) { segV = millis() / 1000; redibujar = true; }
    return;
  }
  if (llamada.estado == L_ESCUCHA && grabActiva) nivelLlamada(grabNivel);
  if (llamada.estado == L_ESCUCHA && !grabActiva) {
    if (grabError) { soltarBuffer(grabBuffer); cortarLlamada(); return; }
    if (!finDeHabla.hablo()) {                       // no dijo nada: tres veces seguidas (~25 s) y se corta
      soltarBuffer(grabBuffer);
      if (++silencios >= 3) { cortarLlamada(); return; }
      escucharEnLlamada(); return;
    }
    silencios = 0;
    cabeceraWav((uint8_t*)wavs[grabBuffer], (uint32_t)(grabN * 2), FRECUENCIA, 1);
    Pregunta* p = new Pregunta(); p->buffer = grabBuffer; p->muestras = grabN; p->conVoz = true;
    if (!lanzarPregunta(p)) { irACharla(); return; }
    llamada.estado = L_PIENSA; llamada.subtitulo.clear(); redibujar = true;
  } else if (llamada.estado == L_PIENSA && pregunta) {
    if (pregunta->fase >= 1 && llamada.subtitulo.empty()) { llamada.subtitulo = pregunta->entendido; redibujar = true; }
    static int vistoLl = 0;
    if (pregunta->fase == 1 && pregunta->cambio.load() != vistoLl) {
      xSemaphoreTake(mutex, portMAX_DELAY);
      vistoLl = pregunta->cambio.load();
      llamada.haciendo = pregunta->haciendo; llamada.globo = globoDeEstado(pregunta->globo);
      xSemaphoreGive(mutex);
      redibujar = true;
    }
    if (pregunta->fase >= 2) {
      Pregunta* p = pregunta; pregunta = nullptr;
      if (p->fase == 3) { llamada.subtitulo = p->error; soltar(p); escucharEnLlamada(); return; }
      anotarCharla(p->entendido, p->reply);
      ponerTemporizador(p->tempS, p->tempTexto);
      for (auto& h : p->hechos) { llamada.hechos.push_back({h.texto}); hechosLlamada.push_back(h.id); llamada.hechoMs = millis() - llamadaDesde; }
      llamada.estado = L_HABLA; llamada.subtitulo = p->reply; llamada.haciendo.clear(); llamada.globo = GL_NADA;
      int16_t* a = p->audio; size_t n = p->audioN; p->audio = nullptr;
      const std::string dicho = p->reply;
      soltar(p);
      if (a) decir(dicho, a, n); else { mostrarCartel("No pude traer la voz", "", tema::AVISO); escucharEnLlamada(); return; }
      redibujar = true;
    }
  } else if (llamada.estado == L_HABLA) {
    int b = bocaSegun(nivelHabla);
    if (b != llamada.boca) { llamada.boca = b; redibujar = true; }
    if (!tocando) escucharEnLlamada();
  }
  static uint32_t seg = 0;
  if (millis() / 1000 != seg) { seg = millis() / 1000; redibujar = true; }
}

// ---------------- botones de las tarjetas ----------------
static void mandarPendiente() {
  if (!pendiente.hay) return;
  Pendiente p = pendiente; pendiente.hay = false;
  enSegundoPlano([p]() {
    std::string cuerpo = "{\"id\":\"" + escaparJson(p.tarjeta) + "\",\"accion\":\"" + escaparJson(p.boton) + "\"}";
    Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/tarjeta"; q.tipo = "application/json";
    q.datos = (const uint8_t*)cuerpo.data(); q.n = cuerpo.size();
    Resp r = pedir(q);
    if (r.status != 200) Serial.printf("no se mandó el botón: %s\n", motivo(r).c_str());
    sondearYa();
  });
}

static void actualizar();

static void apretarBoton(const TarjetaOf& t, const BotonOf& b) {
  if (t.id == ID_OTA) {
    if (b.id == "actualizar") actualizar();
    else { otaDespues = true; redibujar = true; }
    return;
  }
  mandarPendiente();                                 // el anterior ya no se puede deshacer
  accionCartel = 0;
  pendiente.hay = true; pendiente.tarjeta = t.id; pendiente.boton = b.id; pendiente.hasta = millis() + DESHACER_MS;
  ocultas.push_back(t.id);
  mostrarCartel("✓ " + b.titulo, "Deshacer", tema::TEXTO, DESHACER_MS);
}

/* Deshace en la oficina una acción que hizo la secretaría (POST /api/charm/deshacer); si no se pudo, lo dice el cartel. */
static volatile bool hayDeshacerError = false; static std::string deshacerError;
static void deshacerAccion(int id) {
  enSegundoPlano([id]() {
    std::string cuerpo = "{\"id\":" + std::to_string(id) + "}";
    Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/deshacer"; q.tipo = "application/json";
    q.datos = (const uint8_t*)cuerpo.data(); q.n = cuerpo.size(); q.esperaMs = 20000;
    Resp r = pedir(q);
    if (r.status == 200) return;
    Json j; std::string e = r.status >= 400 && leerJson(r.cuerpo, j) && !j["error"].texto().empty() ? j["error"].texto() : motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY); deshacerError = "No se pudo deshacer: " + e; hayDeshacerError = true; xSemaphoreGive(mutex);
  });
}

static void deshacer() {
  if (cartelito.accion.empty()) return;              // el cartel de ahora no deshace nada
  if (!pendiente.hay && accionCartel) {
    deshacerAccion(accionCartel); accionCartel = 0;
    mostrarCartel("Deshaciendo…", "", tema::SUAVE, 2500);
    return;
  }
  if (!pendiente.hay) return;
  ocultas.erase(std::remove(ocultas.begin(), ocultas.end(), pendiente.tarjeta), ocultas.end());
  pendiente.hay = false; cartelito.hasta = 0; redibujar = true;
}

static Tarjeta armarTarjeta(const TarjetaOf& t, int i, int total) {
  Tarjeta v; v.rotulo = t.rotulo; v.titulo = t.titulo; v.detalle = t.detalle;
  if (total > 1) v.indice = std::to_string(i + 1) + " de " + std::to_string(total);
  for (auto& b : t.botones) v.botones.push_back({b.titulo, b.fuerte, t.id == ID_OTA && b.fuerte});   // contestar hablando: con BOOT
  if (t.id == ID_OTA) for (auto& b : v.botones) b.fuerte = false;   // «Actualizar» va en azul
  if (!t.contestar.empty()) v.pie = "Contestale hablando";
  return v;
}

// ---------------- actualizar el firmware ----------------
static void pantallaYa(const Mensaje& m) { if (lienzo) { pantallaMensaje(*lienzo, m); placa_mostrar(); } }

static void actualizar() {
  if (porPuente() || !conectarWifi(8000)) { mostrarCartel("Para actualizar hace falta wifi", "", tema::AVISO, 3000); return; }
  Mensaje m; m.titulo = "Actualizando"; m.cuerpo = "La versión " + datos.firmware + ". No lo apagues."; m.progreso = 0;
  pantallaYa(m);
  // que no haya otra conexión con la oficina mientras baja (ver `actualizando`): se espera a que termine lo que estaba pidiendo
  actualizando = true;
  for (const uint32_t t0 = millis(); ocupadas > 0 && millis() - t0 < 20000;) delay(50);
  const esp_partition_t* destino = esp_ota_get_next_update_partition(nullptr);
  esp_ota_handle_t ota = 0;
  // borrando de a poco, a medida que escribe (no todo el lugar de una al empezar)
  if (!destino || esp_ota_begin(destino, OTA_WITH_SEQUENTIAL_WRITES, &ota) != ESP_OK) {
    actualizando = false; mostrarCartel("No pude empezar a actualizar", "", tema::PELIGRO, 3000); return;
  }
  size_t escrito = 0; int ultimoPct = -1; bool malo = false;
  Pedido p; p.ruta = "/api/charm/firmware"; p.esperaMs = 30000; p.soloWifi = true;
  Resp r = bajar(p, [&](const uint8_t* d, size_t n, int total) {
    if (esp_ota_write(ota, d, n) != ESP_OK) { malo = true; return false; }
    escrito += n;
    int pct = total > 0 ? (int)(escrito * 100 / total) : (int)std::min<size_t>(99, escrito / 30000);
    if (pct != ultimoPct) { ultimoPct = pct; m.progreso = pct; pantallaYa(m); }
    return true;
  });
  bool ok = r.status == 200 && !malo && r.error.empty();
  const char* falla = nullptr;
  if (!ok) { esp_ota_abort(ota); if (r.status == 200) falla = malo ? "No pude guardar el firmware" : "Se cortó la descarga: probá de nuevo"; }
  else {
    esp_err_t e = esp_ota_end(ota);   // comprueba la imagen
    if (e != ESP_OK) { Serial.printf("[ota] esp_ota_end: %s (%u bytes)\n", esp_err_to_name(e), (unsigned)escrito); falla = "El firmware nuevo vino roto"; }
    else if ((e = esp_ota_set_boot_partition(destino)) != ESP_OK) { Serial.printf("[ota] set_boot: %s\n", esp_err_to_name(e)); falla = "No pude dejar el firmware nuevo"; }
    ok = !falla;
  }
  if (!ok) { actualizando = false; sondearYa(); mostrarCartel(falla ? falla : motivo(r), "", tema::PELIGRO, 4000); redibujar = true; return; }
  m.titulo = "Listo"; m.cuerpo = "Arranco con la versión nueva."; m.progreso = 100; pantallaYa(m);
  delay(1200);
  ESP.restart();
}

// ---------------- vincular (Bluetooth) ----------------
static volatile int vincResultado = 0;               // 0 en curso, 1 listo, 2 error
static volatile int vincEtapa = 0;                   // conectando: 0 el wifi, 1 la oficina
static std::string vincError, vincNombre;

static void buscarRedes() {
  if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA);
  bc_redes("{\"listo\":false,\"redes\":[]}");
  WiFi.scanNetworks(true);
}
static void redesListas() {
  int n = WiFi.scanComplete();
  if (n < 0) return;
  std::vector<Red> todas;
  for (int i = 0; i < n; i++) todas.push_back({WiFi.SSID(i).c_str(), WiFi.RSSI(i)});
  std::vector<bool> abiertas; for (int i = 0; i < n; i++) abiertas.push_back(WiFi.encryptionType(i) == WIFI_AUTH_OPEN);
  std::vector<Red> unicas = redesUnicas(todas, 8);
  std::string j = "{\"listo\":true,\"redes\":[";
  for (size_t i = 0; i < unicas.size(); i++) {
    bool abierta = false;
    for (int k = 0; k < n; k++) if (todas[k].ssid == unicas[i].ssid) { abierta = abiertas[k]; break; }
    std::string s = escaparJson(unicas[i].ssid);
    if (j.size() + s.size() + 40 > 600) break;
    j += (i ? "," : "") + std::string("{\"ssid\":\"") + s + "\",\"rssi\":" + std::to_string(unicas[i].rssi) + (abierta ? ",\"clave\":false}" : "}");
  }
  j += "]}";
  bc_redes(j.c_str());
  WiFi.scanDelete();
}

static void infoBle() {
  std::string j = "{\"nombre\":\"Charm\",\"version\":\"" VERSION_CHARM "\",\"vinculado\":" + std::string(configurado() ? "true" : "false") +
                  ",\"red\":\"" + escaparJson(cfg.ssid) + "\"}";
  bc_info(j.c_str());
}

static void estadoBle(const char* paso, const std::string& extra = "") {
  std::string j = std::string("{\"paso\":\"") + paso + "\"" + extra + "}";
  bc_estado(j.c_str());
}

/* La configuración que mandó el celu: conectarse al wifi, encontrar la oficina y canjear el código (en su tarea). */
static void vincularCon(std::string json) {
  enSegundoPlano([json]() {
    Json j; leerJson(json, j);
    std::string ssid = j["ssid"].texto(), clave = j["clave"].texto(), codigo = j["codigo"].texto();
    std::vector<std::string> bases;
    for (size_t i = 0; i < j["bases"].size(); i++) { std::string b = normalizarBase(j["bases"][i].texto()); if (!b.empty()) bases.push_back(b); }
    auto mal = [&](const std::string& e) { vincError = e; estadoBle("error", ",\"error\":\"" + escaparJson(e) + "\""); vincResultado = 2; };
    vincEtapa = 0;
    if (codigo.empty() || bases.empty()) return mal("Faltan datos: volvé a probar desde el celu.");
    estadoBle("conectando");
    Config viejo = cfg;
    if (!ssid.empty()) {
      cfg.ssid = ssid; cfg.clave = clave;
      WiFi.disconnect(false); delay(100);
      if (!conectarWifi(20000)) { cfg = viejo; WiFi.disconnect(false); return mal("No pude conectarme al wifi «" + ssid + "». Revisá la clave."); }
    }
    vincEtapa = 1;
    // la primera dirección que contesta desde acá (401 también: la oficina está, falta el token)
    std::string base; bool celu = false;
    if (hayWifi()) for (auto& b : bases) {
      Pedido p; p.ruta = "/api/charm/estado"; p.base = b; p.sinToken = true; p.esperaMs = 5000; p.soloWifi = true;
      Resp r = pedir(p);
      if (r.status == 200 || r.status == 401) { base = b; break; }
    }
    // por el celu (sin wifi, o la oficina no se ve desde el wifi): la dirección da igual para el puente; queda la primera y por wifi
    // se van a probar todas cada tanto (oficina.cpp)
    const bool wifiNoLlega = base.empty() && hayWifi();
    if (base.empty() && bc_puente_listo()) { base = bases[0]; celu = true; }
    if (base.empty()) { cfg = viejo; return mal(ssid.empty() ? "No llego a la oficina." : "Estoy en el wifi pero no llego a la oficina desde acá."); }
    std::string cuerpo = "{\"codigo\":\"" + escaparJson(codigo) + "\",\"nombre\":\"Charm\"}";
    Pedido p; p.metodo = "POST"; p.ruta = "/api/dispositivos/canjear"; p.tipo = "application/json"; p.base = base; p.sinToken = true;
    p.datos = (const uint8_t*)cuerpo.data(); p.n = cuerpo.size(); p.esperaMs = 20000; p.soloPuente = celu; p.soloWifi = !celu;
    Resp r = pedir(p);
    Json t;
    if (r.status != 200 || !leerJson(r.cuerpo, t) || t["token"].texto().empty()) { cfg = viejo; return mal(motivo(r)); }
    ponerBases(base, bases); cfg.token = t["token"].texto();
    nuevaSesion(); guardarConfig();
    Pedido e; e.ruta = "/api/charm/estado"; e.soloPuente = celu;
    Resp er = pedir(e);
    Json ej; std::string nom;
    if (er.status == 200 && leerJson(er.cuerpo, ej)) nom = ej["secretaria"].texto();
    vincNombre = nom;
    std::string extra = nom.empty() ? "" : ",\"nombre\":\"" + escaparJson(nom) + "\"";
    if (wifiNoLlega) extra += ",\"soloCelu\":true,\"base\":\"" + escaparJson(bases[0]) + "\"";   // el celu lo explica
    estadoBle("listo", extra);
    infoBle();
    vincResultado = 1;
  });
}


// ---------------- lo que se ve ----------------
static std::string nombreBle() {
  uint8_t mac[6]; WiFi.macAddress(mac);
  char nom[16]; snprintf(nom, sizeof nom, "Charm-%02X%02X", mac[4], mac[5]);
  return nom;
}

static std::string aTexto(const std::u32string& u) { std::string s; for (char32_t c : u) s += aUtf8(c); return s; }
static std::string horaAhora() { time_t t = time(nullptr); return t > 1600000000 ? horaTexto(t, rtcZona) : ""; }
/* «Miércoles 10» (o «mié 10», `corta`); vacío si todavía no se sabe la hora. */
static std::string fechaAhora(bool corta) {
  const time_t t = time(nullptr);
  if (t <= 1600000000) return "";
  std::u32string f = u32(fechaTexto(t, rtcZona));
  const size_t esp = f.find(U' ');
  if (corta && esp != std::u32string::npos && esp > 3) f = f.substr(0, 3) + f.substr(esp);
  else if (!corta && !f.empty() && f[0] >= U'a' && f[0] <= U'z') f[0] -= 32;
  return aTexto(f);
}
/* Cuándo, cortito para una lista: «hoy», «ayer», «lun» o «9/12». */
static std::string cuandoCorto(long long t) {
  const time_t a = time(nullptr);
  if (a <= 1600000000 || t <= 0) return "";
  const std::string c = cuandoTexto(t, a, rtcZona);
  if (c.find(':') != std::string::npos && c.find(' ') == std::string::npos) return "hoy";
  if (c.rfind("ayer", 0) == 0) return "ayer";
  if (c.find('/') == std::string::npos) { std::u32string u = u32(c); return aTexto(u.substr(0, 3)); }
  return c;
}

static bool hayVersionNueva() { return hayDatos && !datos.firmware.empty() && versionMayor(datos.firmware, VERSION_CHARM); }
static bool anda() { return hayDatos && datos.status == 200; }

/* Cómo está cada camino a la oficina, para los íconos de Inicio y Ajustes. */
static void enlacesAhora(Enlace& wifi, Enlace& ble) {
  const EstadoConexion e = conexion();
  const bool ok = anda();
  if (cfg.ssid.empty()) wifi = EN_NADA;
  else if (!hayWifi()) wifi = wifiConectando() ? EN_CONECTANDO : EN_NO;
  else wifi = ok && e.camino == CAMINO_WIFI ? EN_USO : EN_LISTO;
  if (!bc_puente_listo()) ble = bc_conectado() || esperandoCelu() ? EN_CONECTANDO : EN_NO;
  else ble = ok && e.camino == CAMINO_CELU ? EN_USO : EN_LISTO;
}

/* Las pantallas de siempre (no algo encima ni hablando): de ahí se puede hablar, y ahí se vuelve después. */
static bool vistaLibre() {
  switch (vista) {
    case VI_INICIO: case VI_HOY: case VI_BIBLIOTECA: case VI_AJUSTES: case VI_MAS_AJUSTES: case VI_ESTADO: case VI_CONEXION:
    case VI_LLAMADAS: case VI_BOTONES: case VI_ESTE_CHARM: case VI_CHARLAS: case VI_ARCHIVO: return true;
    case VI_CHARLA: return vistaCharla.modo == MC_NORMAL;
    default: return false;
  }
}

// ---------------- lo de ahora: la tarjeta de abajo en Inicio (y arriba en Hoy) ----------------
/* El aviso a la vista: el más nuevo sin cerrar que pide decidir (su tarjeta sigue esperando: queda hasta que se decida) o que es
   suelto y de los últimos 15 minutos. Uno con tarjeta que ya no espera se decidió (acá o en otro lado). -1 si ninguno. */
static int avisoParaInicio(const std::vector<TarjetaOf>& pv, bool& conBotones) {
  auto espera = [&](const std::string& id) { for (auto& t : pv) if (t.id == id) return true; return false; };
  conBotones = false;
  for (int i = (int)avisosInicio.size() - 1; i >= 0; i--) {
    AvisoInicio& a = avisosInicio[i];
    if (a.cerrado) continue;
    if (!a.a.tarjeta.empty() && espera(a.a.tarjeta)) { a.tarjetaVista = true; conBotones = true; return i; }
    if ((a.a.tarjeta.empty() || !a.tarjetaVista) && millis() - a.llego < (uint32_t)AVISO_RECIENTE_S * 1000) return i;
  }
  return -1;
}
/* Los minutos del día, en la hora de la oficina (-1: todavía no se sabe la hora). */
static int minutoAhora() {
  const time_t t = time(nullptr);
  if (t <= 1600000000) return -1;
  return (int)((((long long)t + (long long)rtcZona * 60) % 86400 + 86400) % 86400 / 60);
}
/* El temporizador en números grandes (HORA solo tiene cifras y «:»): «7:42» o «1:05:00». */
static std::string numeroTemporizador(long s) {
  char b[16];
  if (s >= 3600) snprintf(b, sizeof b, "%ld:%02ld:%02ld", s / 3600, s % 3600 / 60, s % 60);
  else snprintf(b, sizeof b, "%ld:%02ld", s / 60, s % 60);
  return b;
}
/* Los botones de una tarjeta de la oficina, como se dibujan («Actualizar» en azul). */
static std::vector<Boton> botonesDe(const TarjetaOf& t) {
  std::vector<Boton> v;
  for (auto& b : t.botones) { Boton x{b.titulo, b.fuerte}; if (t.id == ID_OTA) { x.azul = b.fuerte; x.fuerte = false; } v.push_back(x); }
  return v;
}

/* Arma lo de ahora (queAhora, en logica.h, elige qué) y anota qué es, para los botones y para contestar hablando. `enHoy`: arriba en
   Hoy, abierta (con sus botones; el resumen de la mañana no va, porque la agenda está abajo). */
static TarjetaAhora armarAhora(bool enHoy) {
  TarjetaAhora t;
  ahoraVisto = Ahora(); ahoraTarjeta.clear(); ahoraAviso = -1;
  if (!configurado()) return t;
  const std::vector<TarjetaOf> pv = paraVos();
  QueAhora q;
  q.anda = !hayDatos || (datos.status == 200 && datos.haySecretaria);   // sin datos todavía: nada que decir
  bool conBotones = false;
  const int ia = avisoParaInicio(pv, conBotones);
  q.avisoConBotones = conBotones;
  if (ia >= 0 && !conBotones) q.avisoHace = (long)((millis() - avisosInicio[ia].llego) / 1000);
  q.minuto = minutoAhora();
  if (anda()) for (auto& a : datos.agenda) q.horas.push_back(a.hora);
  q.temporizador = faltaTemporizador();
  q.esperan = anda() ? (int)pv.size() : 0;
  ahoraVisto = queAhora(q);
  switch (ahoraVisto.tipo) {
    case AH_AVISO: {
      const AvisoInicio& av = avisosInicio[ia];
      ahoraAviso = ia;
      const TarjetaOf* tj = av.a.tarjeta.empty() ? nullptr : buscarTarjeta(av.a.tarjeta);
      if (tj) ahoraTarjeta = tj->id;
      const uint32_t hace = (millis() - av.llego) / 1000;
      t.rotulo = tj && !tj->rotulo.empty() ? tj->rotulo : std::string("Aviso");
      if (hace >= 60) t.rotulo += " · " + haceTexto(hace);
      t.colorRotulo = tema::AVISO;
      if (av.nuevo && !enHoy) t.borde = tema::AVISO;
      t.titulo = av.a.titulo.empty() ? av.a.texto : av.a.titulo;
      if (!av.a.titulo.empty()) t.detalle = av.a.texto;
      if (tj) t.botones = botonesDe(*tj);
      else if (enHoy) t.botones = {{"Listo"}};
      if (tj && !tj->contestar.empty()) { t.pie = "Contestale"; t.iconoPie = I_MIC; }
      break;
    }
    case AH_REUNION: {
      const AgendaOf& a = datos.agenda[ahoraVisto.indice];
      const int f = ahoraVisto.falta;
      t.rotulo = f > 1 ? "En " + std::to_string(f) + " minutos" : f == 1 ? std::string("En un minuto") : f == 0 ? std::string("Ahora")
               : "Empezó hace " + std::to_string(-f) + " min";
      t.colorRotulo = tema::INFO;
      t.titulo = a.texto;
      t.progreso = f <= 0 ? 1.f : 1.f - (float)f / REUNION_ANTES_MIN;
      t.detalle = "A las " + a.hora;
      if (!enHoy) t.numero = a.hora;          // la tira de Inicio: la hora a la derecha
      break;
    }
    case AH_TEMPORIZADOR: {
      const long falta = q.temporizador;
      t.rotulo = rtcTempTexto[0] ? "Temporizador · " + std::string(rtcTempTexto) : std::string("Temporizador");
      t.numero = numeroTemporizador(falta);
      if (rtcTempTotal > 0) t.progreso = 1.f - (float)falta / (float)rtcTempTotal;
      if (enHoy) t.botones = {{"Cancelar"}};
      else { t.rotulo = "Temporizador"; t.titulo = rtcTempTexto[0] ? std::string(rtcTempTexto) : std::string("Suena en un rato"); }
      break;
    }
    case AH_PROBLEMA:
      t.colorRotulo = tema::PELIGRO;
      if (datos.status == 401) { t.rotulo = "Desvinculado"; t.titulo = "Sumalo de nuevo desde el celu"; }
      else if (datos.status != 200) {
        t.rotulo = "Sin conexión"; t.titulo = "No llego a la oficina"; t.detalle = "Tocá para ver por qué";
        if (enHoy) { t.detalle.clear(); t.botones = {{"Ver por qué"}}; }
      } else { t.rotulo = "La oficina"; t.colorRotulo = tema::SUAVE; t.titulo = "Nadie atiende ahora"; }
      break;
    case AH_ESPERA: {
      const TarjetaOf& tj = pv[0];
      ahoraTarjeta = tj.id;
      t.rotulo = tj.rotulo.empty() ? std::string("Te espera") : tj.rotulo;
      if (!enHoy && pv.size() > 1) t.rotulo += " · y " + std::to_string(pv.size() - 1) + " más";
      t.titulo = tj.titulo; t.detalle = tj.detalle;
      if (enHoy) t.botones = botonesDe(tj);
      if (!tj.contestar.empty()) { t.pie = "Contestale"; t.iconoPie = I_MIC; }
      break;
    }
    case AH_RESUMEN: {
      if (enHoy) break;
      const auto& ag = datos.agenda;
      t.rotulo = "Buen día · hoy"; t.colorRotulo = tema::INFO;
      if (ag.size() == 1) { t.titulo = ag[0].texto; if (minutosDeHora(ag[0].hora) >= 0) t.detalle = "A las " + ag[0].hora; }
      else {
        t.titulo = std::to_string(ag.size()) + " cosas en la agenda";
        for (auto& a : ag) if (minutosDeHora(a.hora) >= q.minuto) { t.detalle = "La primera, a las " + a.hora + ": " + a.texto; break; }
        if (t.detalle.empty()) t.detalle = ag[0].texto;
      }
      // la tira: cuántas cosas arriba y la próxima abajo, con su hora a la derecha
      t.rotulo = ag.size() == 1 ? std::string("Una cosa hoy") : std::to_string(ag.size()) + " cosas hoy";
      t.titulo = ag[0].texto; t.numero = minutosDeHora(ag[0].hora) >= 0 ? ag[0].hora : "";
      for (auto& a : ag) if (minutosDeHora(a.hora) >= q.minuto) { t.titulo = a.texto; t.numero = a.hora; break; }
      break;
    }
    default: break;
  }
  // en Inicio, salvo un aviso (que trae qué dice), es una tira chica: ella sigue grande, lo abierto está en Hoy
  if (!enHoy && ahoraVisto.tipo != AH_AVISO) { t.compacta = true; t.botones.clear(); t.pie.clear(); }
  if (enHoy) t.fila = true;               // en Hoy, sin caja: una raya de color al costado y los botones debajo

  return t;
}

/* Inicio: ella sola y, abajo, lo de ahora. El globo dice lo que está haciendo (como en la oficina) o de qué es la tarjeta. */
static Inicio armarInicio() {
  Inicio v; v.hora = horaAhora(); v.fecha = fechaAhora(true); v.nombre = nombre(); v.cara = cara; v.ms = millis();
  v.bateria = bateria; v.cargando = cargando;
  v.verHora = millis() < verHoraHasta;
  if (configurado()) enlacesAhora(v.wifi, v.ble);
  v.ahora = armarAhora(false);
  // la tarjeta se ve un rato (al prender la pantalla, al llegar algo, al tocarla) y después se esconde: queda ella entera y,
  // abajo, la flechita a Hoy con el puntito del color de lo que hay
  if (!v.verHora && hayAhora(v.ahora)) { v.marca = v.ahora.colorRotulo; v.ahora = TarjetaAhora(); }
  const bool atiende = anda() && datos.haySecretaria;
  switch (ahoraVisto.tipo) {
    case AH_AVISO: v.globo = ahoraTarjeta.empty() ? GL_MENSAJE : GL_AVISO; if (avisosInicio[ahoraAviso].nuevo) v.gesto = GE_AVISO; break;
    case AH_REUNION: v.globo = GL_AGENDA; break;
    case AH_TEMPORIZADOR: v.globo = GL_TEMPORIZADOR; break;
    case AH_PROBLEMA: if (hayDatos && datos.status != 200) { v.gesto = GE_DUERME; v.globo = GL_DORMIR; } break;
    case AH_ESPERA: v.globo = GL_BANDEJA; v.globoNum = (int)paraVos().size(); break;
    default: v.globo = atiende ? GL_CAFE : GL_NADA; break;
  }
  if (datosViejos && v.gesto != GE_AVISO) v.globo = GL_PENSANDO;   // poniéndose al día con la oficina
  if (atiende && !datosViejos && v.gesto != GE_AVISO) {
    const GloboCara haciendo = globoDeEstado(datos.haciendo);
    if (haciendo != GL_NADA) { v.globo = haciendo; v.gesto = haciendo == GL_PENSANDO ? GE_PIENSA : GE_TRABAJANDO; }
  }
  return v;
}

/* Hoy: arma lo que se ve (y el alto, para desplazar) sin mover lo desplazado. Lo de ahora va arriba, abierto; «Te espera», lo demás. */
static void armarVistaHoy() {
  Hoy h; h.fecha = fechaAhora(true);
  h.ahora = armarAhora(true);
  const auto pv = paraVos();
  esperaHoy.clear();
  for (size_t i = 0; i < pv.size(); i++) {
    if (hayAhora(h.ahora) && pv[i].id == ahoraTarjeta) continue;
    h.teEspera.push_back(pv[i].titulo); esperaHoy.push_back((int)i);
  }
  if (anda()) h.recordar = datos.recordar;
  if (hayDatos) for (auto& a : datos.agenda) h.agenda.push_back({a.hora, a.texto});
  if (hayDatos && datos.status != 200) h.mensaje = datos.status == 401 ? "Desvinculado" : "Sin conexión";
  h.actualizando = datosViejos;
  const int alto = armarHoy(h, itemsHoy);
  desplazHoy.max = std::max(0, alto - HOY_VENTANA); desplazHoy.acotar();
  h.desplazado = (int)desplazHoy.y;
  vistaHoy = h;
}
static void abrirHoy() { desplazHoy = Desplazamiento(); vista = VI_HOY; armarVistaHoy(); redibujar = true; }

/* Una tarjeta de lo que te espera, encima. */
static void abrirTarjeta(int i) {
  const auto v = paraVos();
  if (i < 0 || i >= (int)v.size()) return;
  encima = armarTarjeta(v[i], i, (int)v.size()); encimaTarjeta = v[i].id; enRecordar = false; enTemporizador = false;
  antesDeTarjeta = vistaLibre() ? vista : VI_INICIO;
  vista = VI_TARJETA; redibujar = true;
}

static void armarAjustes() {
  ajustes.bateria = bateria; ajustes.cargando = cargando;
  enlacesAhora(ajustes.wifi, ajustes.ble);
  const EstadoConexion e = conexion();
  const std::string camino = e.camino == CAMINO_CELU ? std::string("Celu") : !cfg.ssid.empty() ? cfg.ssid : std::string("Sin wifi");
  ajustes.conexionOk = anda();
  ajustes.conexion = camino + (ajustes.conexionOk ? " · anda" : " · sin conexión");
  ajustes.noMolestar = noMolestar();
  ajustes.noMolestarHasta = ajustes.noMolestar ? "hasta " + horaTexto(rtcNoMolestarHasta, rtcZona) : "";
}
static MasAjustes armarMasAjustes() {
  MasAjustes m;
  m.estadoOk = anda() && datos.haySecretaria;
  m.estado = m.estadoOk ? "Todo anda" : !hayDatos ? "…" : datos.status == 200 ? "Nadie atiende" : "Sin conexión";
  m.botones = (botonesVistos() >= 2 ? std::string("Izquierda") : std::string("Derecha"));
  m.mesa = ajustes.mesa; m.levantar = ajustes.levantar; m.version = VERSION_CHARM;
  return m;
}
static uint16_t colorLlamadaReg(const RegLlamada& x) { return x.resultado == RL_VIVO ? tema::OK : x.resultado == RL_SIN_CONEXION ? tema::PELIGRO : tema::AVISO; }
static std::vector<FilaLlamada> armarLlamadas() {
  std::vector<FilaLlamada> v;
  const time_t t = time(nullptr);
  for (int i = 0; i < rtcLlamadas.cuantas() && i < 4; i++) {
    const RegLlamada& x = rtcLlamadas.de(i);
    v.push_back({tituloLlamada(x), x.t && t >= (time_t)x.t ? haceTexto((uint32_t)(t - x.t)) : std::string(), detalleLlamada(x), colorLlamadaReg(x)});
  }
  return v;
}

static Estado armarEstado() {
  Estado e;
  const bool ok = anda();
  e.anda = ok && datos.haySecretaria;
  e.resumen = !hayDatos ? "Todavía no sé" : datos.status == 401 ? "Desvinculado" : !ok ? "Sin conexión" : !datos.haySecretaria ? "Nadie atiende" : "Todo anda";
  const EstadoConexion c = conexion();
  const std::string valor = c.camino == CAMINO_CELU ? std::string("por el celu") : c.camino == CAMINO_WIFI ? "wifi «" + cfg.ssid + "»" : std::string("ninguna");
  e.charm = {c.camino == CAMINO_CELU ? I_CELU : I_WIFI, "Conexión", valor, ok ? tema::OK : tema::PELIGRO};
  if (rtcLlamadas.cuantas() > 0) {
    const RegLlamada& x = rtcLlamadas.de(0);   // la última, corta (la lista dice cuándo)
    const std::string v = x.resultado == RL_VIVO || x.resultado == RL_VIVO_CORTADA ? "en vivo" : x.resultado == RL_COLGASTE ? "colgaste" : x.resultado == RL_SIN_CONEXION ? "sin conexión" : "por turnos";
    e.llamadas = {I_TELEFONO, "Llamadas", v, colorLlamadaReg(x)};
  } else e.llamadas = {I_TELEFONO, "Llamadas", "ninguna todavía", tema::SUAVE};
  if (ok) e.oficina.push_back({I_CLAUDE, "Secretaría", datos.haySecretaria ? secretaria : std::string("nadie"), datos.haySecretaria ? tema::SUAVE : tema::AVISO});
  if (hayVersionNueva()) e.version = "Hay versión " + datos.firmware + " · Actualizar ›";
  return e;
}
static void armarEsteCharm() { esteCharm.nombre = nombreBle(); esteCharm.version = VERSION_CHARM; esteCharm.nueva = hayVersionNueva() ? datos.firmware : ""; }
static Mesa armarMesa() {
  Mesa m; m.hora = horaAhora(); m.fecha = fechaAhora(false);
  if (!m.fecha.empty()) m.fecha[0] = (char)tolower(m.fecha[0]);
  m.bateria = bateria; m.cargando = cargando;
  if (anda()) for (size_t i = 0; i < datos.agenda.size() && i < 3; i++) m.filas.push_back({datos.agenda[i].hora, datos.agenda[i].texto});
  m.cara = cara; m.ms = millis();
  const time_t t = time(nullptr);
  if (t > 1600000000) { const int h = (int)(((t + (time_t)rtcZona * 60) / 3600) % 24); m.noche = h >= 22 || h < 8; }
  return m;
}

/* La pantalla Conexión, con lo que anotó oficina.cpp. */
static Conexion armarConexion() {
  Conexion c;
  EstadoConexion e = conexion();
  c.anda = e.huboExito && e.fallos == 0 && (!hayDatos || datos.status == 200);
  const std::string red = cfg.ssid.empty() ? std::string() : "«" + cfg.ssid + "»";
  if (e.camino == CAMINO_CELU || e.wifiNoLlega) c.camino = e.wifiNoLlega ? "Celu (el wifi no llega)" : "Puente del celu";
  else if (e.camino == CAMINO_WIFI) c.camino = "Wifi " + red;
  else c.camino = red.empty() ? std::string("Ninguno (sin wifi ni celu)") : "Ninguno (wifi " + red + (hayWifi() ? ")" : " sin conectar)");
  const std::string base = baseActual();
  c.oficina = hostDe(base).empty() ? std::string("Sin configurar") : hostDe(base);
  c.anduvo = e.huboExito ? haceTexto((millis() - e.exitoMs) / 1000) : std::string("Todavía no");
  if (e.fallos > 0 && e.ultima.hay) { c.mensaje = explicar(e.ultima); c.colorMensaje = tema::PELIGRO; }
  else if (e.wifiNoLlega && e.wifi.hay) { c.mensaje = explicar(e.wifi); c.colorMensaje = tema::AVISO; }   // «Camino» ya dice que el wifi no llega
  else if (!e.huboExito && !e.ultima.hay) c.mensaje = "Todavía no probé.";
  else c.mensaje = "Anda bien.";
  // si se reinició solo hace poco (se colgó o le faltó batería), que se vea: al despertar suena igual (un «clic») y se prende
  const time_t cuando = (time_t)prefs.getLong64("reinicioT", 0);
  if (cuando > 1600000000 && time(nullptr) >= cuando && time(nullptr) - cuando < 3 * 86400)
    c.mensaje += " Se reinició solo " + haceTexto((uint32_t)(time(nullptr) - cuando)) + " (" + prefs.getString("reinicio", "").c_str() + ").";
  if (frenoVisto != FRENO_NADA) c.durmio = std::string("No: ") + textoFreno(frenoVisto);
  else if (durmioAntes >= 60) c.durmio = duracionTexto(durmioAntes);
  c.probando = probando;
  return c;
}

static void probarConexion() {
  EstadoConexion e = conexion();
  probando = true; probandoDesde = millis(); probandoMarca = e.exitoMs ^ e.ultima.ms;
  sondearYa(); redibujar = true;
}

static void abrirConexion(Vista desde) {
  antesDeConexion = desde;
  vista = VI_CONEXION; redibujar = true;
  probarConexion();
}

static void abrirAjustes() { antesDeAjustes = vistaLibre() && vista != VI_AJUSTES ? vista : VI_INICIO; vista = VI_AJUSTES; redibujar = true; }

// ---------------- la Biblioteca ----------------
static std::vector<ArchivoOf> archivosOf;
static volatile bool hayBiblioteca = false;
static std::vector<ArchivoOf> archivosTraidos; static std::string bibError;

static void abrirBiblioteca() {
  vista = VI_BIBLIOTECA; redibujar = true;
  if (archivosOf.empty()) { vistaBib.estado = "Buscando…"; desplazBib = Desplazamiento(); }
  enSegundoPlano(traerBiblioteca);
}

/* Trae la Biblioteca (en la tarea que la llama: al abrirla o cada tanto desde el sondeo). recibirBiblioteca la pone. */
static void traerBiblioteca() {
    Pedido p; p.ruta = "/api/charm/biblioteca"; p.esperaMs = 15000;
    Resp r = pedir(p);
    Json j; std::vector<ArchivoOf> v; std::string error;
    if (r.status == 200 && leerJson(r.cuerpo, j)) {
      const Json& as = j["archivos"];
      for (size_t i = 0; i < as.size(); i++) {
        ArchivoOf a; a.id = as[i]["id"].texto(); a.titulo = as[i]["titulo"].texto(); a.linea = as[i]["linea"].texto(); a.cuando = as[i]["cuando"].entero();
        if (!a.id.empty()) v.push_back(a);
      }
    } else error = r.status == 404 ? std::string("La oficina todavía no tiene la biblioteca: actualizala.") : motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY);
    archivosTraidos = v; bibError = error; hayBiblioteca = true;
    xSemaphoreGive(mutex);
}

static void recibirBiblioteca() {
  if (!hayBiblioteca) return;
  xSemaphoreTake(mutex, portMAX_DELAY);
  std::vector<ArchivoOf> v = archivosTraidos; std::string error = bibError; hayBiblioteca = false;
  xSemaphoreGive(mutex);
  if (!error.empty() && !archivosOf.empty()) return;   // un tropiezo: queda lo de antes
  archivosOf = v; vistaBib.estado = error; vistaBib.items.clear();
  for (auto& a : archivosOf) vistaBib.items.push_back({a.titulo, cuandoCorto(a.cuando), a.linea});
  const float y = desplazBib.y;
  desplazBib.poner(altoBiblioteca(vistaBib), BIBLIOTECA_ABAJO - BIBLIOTECA_ARRIBA);
  desplazBib.y = std::min(y, (float)desplazBib.max);
  if (vista == VI_BIBLIOTECA) redibujar = true;
}

// ---------------- un archivo de la Biblioteca ----------------
/* Tocar un archivo abre su ficha (GET /api/charm/archivo); ahí BOOT pregunta sobre él (una charla nueva con «Sobre: …») y el botón lo
   manda al celu (POST /api/charm/mandar: un aviso que lo abre en la oficina). */
static Archivo vistaArchivo; static std::string archivoId;
static volatile bool hayArchivo = false; static Archivo archivoTraido; static std::string archivoTraidoId;
static volatile int mandado = 0; static std::string mandadoError;   // 1 llegó, -1 no (con `mandadoError`)

static void abrirArchivo(int i) {
  if (i < 0 || i >= (int)archivosOf.size()) return;
  archivoId = archivosOf[i].id;
  vistaArchivo = Archivo(); vistaArchivo.titulo = archivosOf[i].titulo; vistaArchivo.estado = "Buscando…";
  vista = VI_ARCHIVO; redibujar = true;
  const std::string id = archivoId;
  enSegundoPlano([id]() {
    Pedido p; p.ruta = "/api/charm/archivo?id=" + id; p.esperaMs = 15000;
    Resp r = pedir(p);
    Json j; Archivo a; a.titulo.clear();
    if (r.status == 200 && leerJson(r.cuerpo, j)) {
      a.tipo = j["tipo"].texto();
      const long long c = j["cuando"].entero();
      if (c > 0) a.tipo += (a.tipo.empty() ? "" : " · ") + cuandoCorto(c);
      a.titulo = j["titulo"].texto(); a.resumen = j["resumen"].texto();
      for (size_t i = 0; i < j["datos"].size() && i < 3; i++) a.datos.push_back({j["datos"][i]["nombre"].texto(), j["datos"][i]["valor"].texto()});
    } else a.estado = r.status == 404 ? std::string("Ese archivo ya no está en la biblioteca.") : motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY);
    archivoTraido = a; archivoTraidoId = id; hayArchivo = true;
    xSemaphoreGive(mutex);
  });
}

static void recibirArchivo() {
  if (hayArchivo) {
    xSemaphoreTake(mutex, portMAX_DELAY);
    Archivo a = archivoTraido; std::string id = archivoTraidoId; hayArchivo = false;
    xSemaphoreGive(mutex);
    if (id == archivoId) { vistaArchivo = a; if (vista == VI_ARCHIVO) redibujar = true; }
  }
  if (mandado) {
    xSemaphoreTake(mutex, portMAX_DELAY);
    const bool bien = mandado > 0; std::string e = mandadoError; mandado = 0;
    xSemaphoreGive(mutex);
    vistaArchivo.boton = bien ? "Mandado ✓" : "Mandar al celu";
    if (!bien) mostrarCartel(e, "", tema::PELIGRO, 4000);
    if (vista == VI_ARCHIVO) redibujar = true;
  }
}

static void mandarArchivo() {
  if (vistaArchivo.boton != "Mandar al celu" || !vistaArchivo.estado.empty()) return;
  vistaArchivo.boton = "Mandando…"; redibujar = true;
  const std::string id = archivoId;
  enSegundoPlano([id]() {
    std::string cuerpo = "{\"id\":\"" + escaparJson(id) + "\"}";
    Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/mandar"; q.tipo = "application/json";
    q.datos = (const uint8_t*)cuerpo.data(); q.n = cuerpo.size(); q.esperaMs = 20000;
    Resp r = pedir(q);
    Json j; std::string e;
    if (r.status != 200) e = r.status >= 400 && leerJson(r.cuerpo, j) && !j["error"].texto().empty() ? j["error"].texto() : motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY); mandadoError = e; mandado = e.empty() ? 1 : -1; xSemaphoreGive(mutex);
  });
}

/* BOOT en la ficha: una charla nueva sobre el archivo (cada pregunta de esa charla lleva el archivo). */
static void charlarSobreArchivo() {
  if (!vistaArchivo.estado.empty()) return;
  nuevaSesion(); olvidarCharla();
  sobreId = archivoId; sobreTitulo = vistaArchivo.titulo; sobreSesion = cfg.sesion;
}

// ---------------- el temporizador ----------------
/* Llegó la hora: prende la pantalla, suena (aunque esté en No molestar: lo pediste vos) y queda la tarjeta «Listo». */
static void sonarTemporizador() {
  const std::string para = rtcTempTexto;
  rtcTempFin = 0; rtcTempTexto[0] = 0;
  encima = Tarjeta(); encima.rotulo = "Temporizador"; encima.icono = I_TEMPORIZ; encima.colorRotulo = tema::AVISO; encima.marco = tema::AVISO;
  encima.titulo = para.empty() ? std::string("¡Listo!") : para;
  encima.detalle = para.empty() ? std::string("Terminó el tiempo.") : std::string("Terminó el tiempo: ¡listo!");
  encima.botones = {{"Listo", true}};
  encimaTarjeta.clear(); enRecordar = false; enTemporizador = true;
  antesDeTarjeta = vistaLibre() ? vista : VI_INICIO;
  vista = VI_TARJETA; redibujar = true;
  prenderPantalla(); usado();
  for (int i = 0; i < 3; i++) { placa_pitido(1500, 120); delay(60); placa_pitido(1900, 160); delay(260); }
}

// ---------------- «Para recordar» ----------------
/* Lo que se propone sumar a la memoria: se trae al tocarlo en Hoy y se decide de a uno, en una tarjeta (Descartar / Sumar). */
static std::vector<RecordarOf> recordarOf; static size_t recordarI = 0;
static volatile bool hayRecordar = false; static std::vector<RecordarOf> recordarTraido; static std::string recordarError;

static void mostrarRecordar() {
  encima = Tarjeta(); encimaTarjeta.clear();
  encima.rotulo = "Para recordar";
  if (recordarI >= recordarOf.size()) { encima.detalle = "Nada más para recordar."; return; }
  const RecordarOf& r = recordarOf[recordarI];
  if (!r.tema.empty()) encima.rotulo += " · " + r.tema;
  if (recordarOf.size() > 1) encima.indice = std::to_string(recordarI + 1) + " de " + std::to_string(recordarOf.size());
  encima.detalle = r.hecho + (r.de.empty() ? std::string() : "\n\nDe la charla con " + r.de + ".");
  encima.botones = {{"Descartar"}, {"Sumar", true}};
}

static void abrirRecordar() {
  enRecordar = true; recordarOf.clear(); recordarI = 0;
  encima = Tarjeta(); encimaTarjeta.clear(); encima.rotulo = "Para recordar"; encima.detalle = "Buscando…";
  antesDeTarjeta = vistaLibre() ? vista : VI_INICIO; vista = VI_TARJETA; redibujar = true;
  enSegundoPlano([]() {
    Pedido p; p.ruta = "/api/charm/recordar"; p.esperaMs = 15000;
    Resp r = pedir(p);
    Json j; std::vector<RecordarOf> v; std::string error;
    if (r.status == 200 && leerJson(r.cuerpo, j)) {
      for (size_t i = 0; i < j["items"].size(); i++) {
        const Json& it = j["items"][i];
        RecordarOf o; o.id = (int)it["id"].entero(); o.tema = it["tema"].texto(); o.hecho = it["hecho"].texto(); o.de = it["de"].texto();
        if (o.id > 0) v.push_back(o);
      }
    } else error = motivo(r);
    xSemaphoreTake(mutex, portMAX_DELAY);
    recordarTraido = v; recordarError = error; hayRecordar = true;
    xSemaphoreGive(mutex);
  });
}

static void recibirRecordar() {
  if (!hayRecordar) return;
  xSemaphoreTake(mutex, portMAX_DELAY);
  std::vector<RecordarOf> v = recordarTraido; std::string error = recordarError; hayRecordar = false;
  xSemaphoreGive(mutex);
  if (!enRecordar || vista != VI_TARJETA) return;
  recordarOf = v; recordarI = 0;
  mostrarRecordar();
  if (!error.empty()) encima.detalle = error;
  redibujar = true;
}

/* Sumar o descartar el de ahora (se manda enseguida) y pasar al siguiente; después del último, vuelve. */
static void decidirRecordar(bool sumar) {
  if (recordarI >= recordarOf.size()) return;
  const int id = recordarOf[recordarI].id;
  enSegundoPlano([id, sumar]() {
    std::string cuerpo = "{\"id\":" + std::to_string(id) + ",\"accion\":\"" + (sumar ? "sumar" : "descartar") + "\"}";
    Pedido q; q.metodo = "POST"; q.ruta = "/api/charm/recordar"; q.tipo = "application/json";
    q.datos = (const uint8_t*)cuerpo.data(); q.n = cuerpo.size();
    Resp r = pedir(q);
    if (r.status != 200) Serial.printf("no se mandó lo de recordar: %s\n", motivo(r).c_str());
    sondearYa();
  });
  if (datos.recordar > 0) datos.recordar--;
  recordarI++;
  mostrarCartel(sumar ? "✓ Sumado a la memoria" : "Descartado", "", sumar ? tema::OK : tema::TENUE, 1500);
  if (recordarI >= recordarOf.size()) { enRecordar = false; vista = antesDeTarjeta; if (vista == VI_HOY) armarVistaHoy(); }
  else mostrarRecordar();
  redibujar = true;
}

// ---------------- los botones del costado ----------------
/* La tarjeta a la vista, si se puede contestar hablando: la de encima, o lo de ahora en Inicio (o arriba en Hoy). */
static std::string tarjetaParaContestar() {
  std::string id;
  if (vista == VI_TARJETA) id = encimaTarjeta;
  else if ((vista == VI_INICIO || vista == VI_HOY) && (ahoraVisto.tipo == AH_AVISO || ahoraVisto.tipo == AH_ESPERA)) id = ahoraTarjeta;
  if (id.empty()) return "";
  const TarjetaOf* t = buscarTarjeta(id);
  return t && !t->contestar.empty() ? t->id : "";
}

/* Qué hace cada botón del costado en lo que se ve ahora (un ícono al lado de cada uno). */
static Guias guiasAhora() {
  switch (vista) {
    case VI_INICIO: case VI_AVISO_APAGADO: case VI_MESA: case VI_RECORRIDO: return {I_MIC, I_APAGAR};
    case VI_CHARLA:
      if (vistaCharla.modo == MC_ESCUCHA) return {I_MIC, I_CRUZ, tema::PELIGRO};   // hablar: lo manda ya; el otro cancela
      if (vistaCharla.modo != MC_NORMAL) return {I_MIC, I_CRUZ};
      return {I_MIC, I_VOLVER};
    case VI_TARJETA: return {I_MIC, I_CRUZ};
    case VI_LLAMADA: return {I_MANO, I_COLGAR, 0, tema::PELIGRO};
    case VI_VINCULAR: return {};
    default: return {I_MIC, I_VOLVER};
  }
}

// ---------------- dibujar ----------------
static Rect rectCartel;
static uint32_t claveDibujada = 0;                 // cómo quedó lo que se mueve solo (la cara) en lo último dibujado
static void dibujar() {
  if (!lienzo) return;
  Lienzo& l = *lienzo;
  rectCartel = Rect();
  animado() = Animado();
  switch (vista) {
    case VI_INICIO: pantallaInicio(l, armarInicio()); break;
    case VI_HOY: armarVistaHoy(); pantallaHoy(l, vistaHoy); break;
    case VI_CHARLA: vistaCharla.desplazado = (int)desplaz.y; vistaCharla.ms = millis(); pantallaCharla(l, vistaCharla); break;
    case VI_BIBLIOTECA: vistaBib.desplazado = (int)desplazBib.y; pantallaBiblioteca(l, vistaBib); break;
    case VI_AJUSTES: armarAjustes(); pantallaAjustes(l, ajustes); break;
    case VI_MAS_AJUSTES: pantallaMasAjustes(l, armarMasAjustes()); break;
    case VI_ESTADO: pantallaEstado(l, armarEstado()); break;
    case VI_CONEXION: pantallaConexion(l, armarConexion()); break;
    case VI_LLAMADAS: pantallaLlamadas(l, armarLlamadas()); break;
    case VI_BOTONES: pantallaBotones(l, botonesVistos(), ajustes.girar); break;
    case VI_ESTE_CHARM: armarEsteCharm(); pantallaEsteCharm(l, esteCharm); break;
    case VI_CHARLAS: pantallaCharlas(l, listaCharlas); break;
    case VI_TARJETA: pantallaTarjeta(l, encima); break;
    case VI_AVISO_APAGADO: pantallaAvisoApagado(l, avisoApagado); break;
    case VI_LLAMADA: llamada.ms = millis() - llamadaDesde; pantallaLlamada(l, llamada); animado().cero = llamadaDesde; break;
    case VI_MESA: pantallaMesa(l, armarMesa()); break;
    case VI_VINCULAR: vinc.ms = millis(); pantallaVincular(l, vinc); break;
    case VI_RECORRIDO: pantallaRecorrido(l, pasoRecorrido); break;
    case VI_ARCHIVO: pantallaArchivo(l, vistaArchivo); break;
  }
  claveDibujada = claveAnimado(animado(), millis() - animado().cero);
  guias(l, guiasAhora());
  const bool conCartel = vista != VI_LLAMADA && vista != VI_VINCULAR && vista != VI_MESA && vista != VI_AVISO_APAGADO && vista != VI_AJUSTES;
  if (millis() < cartelito.hasta && conCartel) rectCartel = cartel(l, cartelito.texto, cartelito.accion, cartelito.color);
  placa_mostrar();
}

// ---------------- el registro de batería ----------------
/* Anota un evento (logica.h, RegistroEv) con la hora de ahora. */
static void anotarEvento(uint8_t tipo, uint8_t dato, uint32_t n) {
  const time_t t = time(nullptr);
  xSemaphoreTake(mutex, portMAX_DELAY); rtcEv.anotar((uint32_t)t, tipo, dato, n); xSemaphoreGive(mutex);
}

/* Suma lo que hizo desde la última vez (se llama en cada vuelta del programa y antes de anotar). */
static void acumularBateria() {
  const uint32_t ahora = millis(), dt = batUltimoMs ? ahora - batUltimoMs : 0;
  batUltimoMs = ahora;
  if (luz != LUZ_APAGADA) batPrendidaMs += dt;
  const bool hablando = grabActiva || tocando || vista == VI_LLAMADA;
  if (hablando) batHablandoMs += dt;
  // la charla, para los eventos: una pregunta y su respuesta, y las que siguen, hasta un minuto sin hablar
  if (hablando) { if (!charlaDesde) charlaDesde = ahora; charlaUltimo = ahora; }
  else if (charlaDesde && ahora - charlaUltimo > 60000) { anotarEvento(EV_CHARLA, 0, (charlaUltimo - charlaDesde) / 1000 + 1); charlaDesde = 0; }
}

/* Anota una muestra: el porcentaje de ahora y lo que hizo desde la anterior (`dormidoS`: cuánto durmió del todo). Sin la hora
   (recién prendido, antes de llegar a la oficina) no se puede ubicar: no anota. */
static void anotarBateria(uint32_t dormidoS) {
  acumularBateria();
  const uint16_t prendida = (uint16_t)std::min<uint32_t>(batPrendidaMs / 1000, 65535), hablando = (uint16_t)std::min<uint32_t>(batHablandoMs / 1000, 65535);
  batPrendidaMs = batHablandoMs = 0;
  if (!(hay & PLACA_OK_BATERIA)) return;
  const time_t t = time(nullptr);
  const int pct = placa_bateria();
  if (t < 1600000000 || pct < 0) return;
  MuestraBat x{};
  x.t = (uint32_t)t; x.pct = (uint8_t)pct; x.brillo = (uint8_t)brilloAhora();
  x.marcas = (placa_cargando() ? BAT_CARGANDO : 0) | (placa_enchufada() ? BAT_ENCHUFADO : 0) | (hayWifi() ? BAT_WIFI : 0)
           | (conexion().camino == CAMINO_CELU ? BAT_CELU : 0);
  x.prendidaS = prendida; x.hablandoS = hablando; x.dormidoS = (uint16_t)std::min<uint32_t>(dormidoS, 65535);
  xSemaphoreTake(mutex, portMAX_DELAY); rtcBat.anotar(x); xSemaphoreGive(mutex);
}

/* Le manda a la oficina lo que falta del registro. Si no llega, queda para la próxima. */
static bool mandarBateria(bool soloPuente) {
  uint32_t hasta = 0; std::string cuerpo;
  xSemaphoreTake(mutex, portMAX_DELAY);
  uint32_t hastaEv = 0;
  const int n = rtcBat.pendientes(), ne = rtcEv.pendientes();
  if (n > 0 || ne > 0) {
    cuerpo = rtcBat.json(nombreBle(), VERSION_CHARM, hasta);
    cuerpo.pop_back(); cuerpo += rtcEv.json(hastaEv) + "}";        // los eventos, en el mismo pedido
  }
  xSemaphoreGive(mutex);
  if (n <= 0 && ne <= 0) return true;
  Pedido p; p.metodo = "POST"; p.ruta = "/api/charm/bateria"; p.tipo = "application/json";
  p.datos = (const uint8_t*)cuerpo.data(); p.n = cuerpo.size(); p.esperaMs = 8000; p.soloPuente = soloPuente;
  Resp r = pedir(p);
  Serial.printf("[bateria] mandé %d muestras y %d eventos: %d\n", n, ne, r.status);
  if (r.status != 200) return false;
  xSemaphoreTake(mutex, portMAX_DELAY); rtcBat.enviadoHasta(hasta); rtcEv.enviadoHasta(hastaEv); xSemaphoreGive(mutex);
  return true;
}

// ---------------- la luz y dormir ----------------
static void prenderPantalla() {
  if (luz == LUZ_APAGADA || vista == VI_MESA || vista == VI_AVISO_APAGADO) verHoraHasta = millis() + VER_HORA_MS;   // al prenderla, la hora un rato
  if (luz == LUZ_APAGADA) placa_pantalla_dormir(false);
  if (vista == VI_MESA) vista = VI_INICIO;
  luz = LUZ_ALTA; ultimaUi = millis();
  dibujar(); redibujar = false;
  placa_brillo(brilloAhora());
}

/* Enchufado y con el modo mesa: de reloj, apagadita (la pantalla y el táctil despiertos: tocarla la prende). */
static void entrarMesa() {
  if (luz == LUZ_APAGADA) placa_pantalla_dormir(false);
  vista = VI_MESA; luz = LUZ_BAJA; ultimaUi = millis();
  dibujar(); redibujar = false;
  placa_brillo(BRILLO_MESA);
}

static void apagarPantalla() {
  if (vista == VI_AVISO_APAGADO || vista == VI_MESA) vista = VI_INICIO;
  for (auto& a : avisosInicio) a.nuevo = false;      // ya pasó: sin el borde
  verHoraHasta = 0;
  placa_pantalla_dormir(true); luz = LUZ_APAGADA;
  if (!suelto) apagadaDesde = millis();               // un vistazo no vuelve a contar los 10 minutos para dormirse
  levantar = Levantar();                             // el acelerómetro se prende ahora (en el loop): cuenta moverlo desde acá
}

static bool ocupado() { return vista == VI_LLAMADA || (vista == VI_CHARLA && vistaCharla.modo != MC_NORMAL) || pregunta || tocando; }

/* Se usó de verdad (un toque con la pantalla prendida, un botón): deja de ser un vistazo. */
static void usado() { suelto = false; vistazos = 0; huboUso = true; }

/* Duerme del todo hasta dentro de 15 minutos (o hasta que lo toquen o aprieten BOOT). No vuelve: al despertar arranca de nuevo. */
static void dormirYa(uint8_t por) {
  anotarEvento(EV_DURMIO, por, millis() / 1000);   // por: 0 sin usarlo, 1 después de fijarse solo si había avisos
  bc_cortar();                                       // el celu de puente se entera enseguida y espera a que vuelva
  rtcDormidoDesde = time(nullptr);
  const long falta = faltaTemporizador();          // con el temporizador andando, se despierta para sonar
  placa_dormir_profundo(falta < 0 ? DESPERTAR_S : (uint32_t)std::max(1L, std::min((long)DESPERTAR_S, falta)));
}

/* Con la pantalla apagada hace 10 minutos: anota por dónde anduvo (para despertarse a fijarse por el mismo camino) y se duerme. */
static void dormir() {
  rtcPorCelu = conexion().camino == CAMINO_CELU;
  rtcPuente = (bc_puente_listo() || rtcPorCelu) ? INTENTOS_PUENTE : 0;
  if (huboUso) rtcDurmioS = 0;                       // «Durmió» cuenta desde la última vez que se usó
  anotarBateria(0);                                  // lo que gastó despierto hasta acá
  rtcUltimaCharla = ultimaCharla;
  oficinaDormir();
  Serial.printf("[dormir] me duermo (%s)\n", rtcPorCelu ? "al despertar me fijo por el celu" : rtcPuente ? "al despertar, wifi y si no el celu" : "al despertar me fijo por wifi");
  Serial.flush();
  dormirYa(0);
}

static EstadoDormir estadoDormir(uint32_t ahora) {
  EstadoDormir e;
  e.bateria = hay & PLACA_OK_BATERIA; e.enchufado = placa_enchufada(); e.configurado = configurado();
  e.pregunta = pregunta != nullptr; e.pendiente = pendiente.hay;
  e.celuConectado = bc_conectado(); e.celuPuente = bc_puente_listo(); e.celuConectadoMs = ahora - celuDesde;
  return e;
}

static void cuidarLuz() {
  const uint32_t ahora = millis();
  static bool celuAntes = false;
  const bool celu = bc_conectado();
  if (celu && !celuAntes) celuDesde = ahora;
  celuAntes = celu;
  if (ocupado()) { if (luz != LUZ_ALTA) prenderPantalla(); ultimaUi = ahora; return; }
  if (vista == VI_MESA) {
    if (!placa_enchufada() || !ajustes.mesa) { prenderPantalla(); return; }
    static uint32_t minuto = 0; if (ahora / 60000 != minuto) { minuto = ahora / 60000; redibujar = true; }
    return;
  }
  const uint32_t apagar = suelto ? VISTAZO_MS : APAGA_MS[acotar(ajustes.apaga, 0, 2)];
  if (luz == LUZ_ALTA && ahora - ultimaUi > apagar / 2) { placa_brillo(std::min(BRILLO_BAJO, brilloAhora())); luz = LUZ_BAJA; }
  if (luz == LUZ_BAJA && ahora - ultimaUi > apagar) {
    if (placa_enchufada() && configurado() && ajustes.mesa && (vistaLibre() || vista == VI_TARJETA || vista == VI_RECORRIDO)) { entrarMesa(); return; }
    apagarPantalla();
  }
  if (luz == LUZ_APAGADA) {
    // con la pantalla apagada el táctil duerme (no se puede tocar para prenderla y que después pase a reloj): si lo enchufan, o
    // estaba enchufado al apagarse solo, el modo mesa entra directo. Si la apagaron a mano (PWR), queda apagada hasta desenchufarlo.
    static uint32_t mirarMesa = 0;
    if (ahora - mirarMesa > 1000) {
      mirarMesa = ahora;
      if (!placa_enchufada()) apagoAMano = false;
      else if (ajustes.mesa && configurado() && !apagoAMano && (vistaLibre() || vista == VI_TARJETA || vista == VI_RECORRIDO)) { entrarMesa(); return; }
    }
    if (ajustes.levantar && (hay & PLACA_OK_MOVIM) && ahora - ultimoMovim > 150) {
      ultimoMovim = ahora;
      if (levantar.muestra(placa_movimiento(), ahora) && vistazos < MAX_VISTAZOS) { vistazos++; suelto = true; prenderPantalla(); return; }
    }
    if (ahora - apagadaDesde > DORMIR_MS) {
      static Freno antes = FRENO_NADA;
      const Freno f = frenoDormir(estadoDormir(ahora));
      if (f == FRENO_NADA) dormir();                 // no vuelve: al despertar arranca de nuevo
      if (f != antes) {
        antes = f; Serial.printf("[dormir] no me duermo: %s\n", textoFreno(f));
        if (f != FRENO_NADA && f != FRENO_ENCHUFADO) anotarEvento(EV_NO_DUERME, (uint8_t)f, 0);   // enchufado ya queda en EV_ENCHUFE
      }
      if (f != FRENO_ENCHUFADO) frenoVisto = f;
    }
  }
}

// ---------------- arranque ----------------
static void mensajeYa(const std::string& titulo, const std::string& cuerpo) { Mensaje m; m.titulo = titulo; m.cuerpo = cuerpo; pantallaYa(m); }

/* Despierto solo: prende el Bluetooth anunciándose seguido y espera a que el celu de puente se conecte. */
static bool esperarPuente(uint32_t ms) {
  bc_anuncio_rapido(1);
  bc_iniciar(nombreBle().c_str());
  const uint32_t t0 = millis();
  while (!bc_puente_listo() && millis() - t0 < ms) delay(100);
  bc_anuncio_rapido(0);
  return bc_puente_listo();
}

/* Despierto solo: pregunta por el celu, si estaba de puente. Si no aparece INTENTOS_PUENTE veces seguidas, deja de buscarlo. */
static DatosInicio inicioPorCelu() {
  DatosInicio d;
  if (rtcPuente <= 0) return d;
  const uint32_t t0 = millis();
  if (!esperarPuente(ESPERA_PUENTE_MS)) { rtcPuente--; Serial.printf("[dormir] el celu no apareció (lo busco %d veces más)\n", rtcPuente); return d; }
  Serial.printf("[dormir] el celu se conectó en %u ms\n", (unsigned)(millis() - t0));
  rtcPuente = INTENTOS_PUENTE;
  d = preguntarInicioPor(rtcUltimo < 0 ? 0 : rtcUltimo, false, true, 15000);
  if (d.status >= 1) rtcPorCelu = true;
  return d;
}

/* Despertó solo (el reloj): se fija si hay avisos sin prender la pantalla, por wifi o por el celu (primero por donde anduvo lo
   último); si no hay (o está en No molestar), vuelve a dormir. */
static void despertarCallado() {
  anotarBateria(durmioEsta);                         // lo que gastó durmiendo
  if (faltaTemporizador() >= 0 && faltaTemporizador() <= 2) return;   // despertó para el temporizador: arranca con la pantalla prendida y suena
  placa_brillo(0); placa_pantalla_dormir(true);
  if (!configurado()) return;                        // sin vincular: arranca normal
  const bool primera = rtcUltimo < 0;                // nunca llegó a la oficina desde que se prendió: solo anota hasta dónde hay
  const uint32_t t0 = millis();
  DatosInicio d;
  const bool celuPrimero = rtcPorCelu && rtcPuente > 0;
  if (celuPrimero) d = inicioPorCelu();
  if (d.status < 1 && conectarWifi(8000)) { d = preguntarInicioPor(rtcUltimo < 0 ? 0 : rtcUltimo, true, false, 8000); if (d.status >= 1) rtcPorCelu = false; }
  if (!celuPrimero && d.status < 1) d = inicioPorCelu();
  Serial.printf("[dormir] me fijé %s: %d, %u avisos (%u ms)\n", d.status < 1 ? "y no llegué" : rtcPorCelu ? "por el celu" : "por wifi",
                d.status, (unsigned)d.avisos.size(), (unsigned)(millis() - t0));
  if (d.status == 200 && d.ahora > 0) { struct timeval tv = {(time_t)d.ahora, 0}; settimeofday(&tv, nullptr); }
  if (d.status == 200 && rtcBat.pendientes() >= MANDAR_BAT_DORMIDO) mandarBateria(rtcPorCelu);   // ya está conectado: de paso
  if (d.status != 200 || primera || d.avisos.empty() || noMolestar()) {
    if (d.status == 200) rtcUltimo = d.ultimo;       // en No molestar (o la primera vez) los avisos no suenan: quedan vistos (están en Hoy)
    // lo enchufaron mientras dormía: no se vuelve a dormir, arranca y queda de reloj (el modo mesa)
    if ((hay & PLACA_OK_BATERIA) && placa_enchufada() && ajustes.mesa) { Serial.println("[dormir] está enchufado: quedo de reloj"); arrancoApagado = true; return; }
    Serial.flush(); dormirYa(1);
  }
  // hay avisos: arranca y los muestra en el primer sondeo (rtcUltimo sigue en el de antes), con la pantalla apagada (en negro)
  arrancoApagado = true;
}

/* Al prenderlo: la oficina en pixel va prendiendo las ventanas mientras arranca (el wifi o el celu, la oficina) y, cuando la oficina
   contesta, «Listo» y a Inicio. No demora nada: el wifi y el primer pedido ya están andando en sus tareas; si la oficina no contesta
   en ARRANQUE_MAX_MS, sigue igual. Tocar la pantalla o un botón la saltea (BOOT sigue apretado: en loop empieza a escuchar). */
static void animarArranque() {
  if (!lienzo) return;
  const uint32_t t0 = millis();
  PasoArranque paso = PA_PRENDIENDO;
  LucesArranque luces;
  PantallaArranque p; p.sinWifi = cfg.ssid.empty(); p.version = VERSION_CHARM;
  uint32_t listoDesde = 0;
  bool dibujado = false;
  for (;;) {
    const uint32_t ms = millis() - t0;
    if (ms >= ARRANQUE_MAX_MS) { Serial.println("[arranque] la oficina no contestó a tiempo: sigo sin esperarla"); break; }
    bool oficina = !configurado();                  // sin vincular no hay oficina que esperar: se llena y va a Vincular
    if (!oficina) { xSemaphoreTake(mutex, portMAX_DELAY); oficina = hayNuevo && nuevo.status == 200; xSemaphoreGive(mutex); }
    const PasoArranque antes = paso;
    paso = pasoArranque(paso, ms, hayWifi() || porPuente(), oficina);
    const bool otra = luces.muestra(paso, ms);
    if (otra || paso != antes || !dibujado) {
      p.luces = luces.luces; p.paso = paso;
      pantallaArranque(*lienzo, p); placa_mostrar(); dibujado = true;
    }
    if (paso == PA_LISTO && luces.llenas()) {
      if (!listoDesde) listoDesde = millis();
      else if (millis() - listoDesde >= ARRANQUE_LISTO_MS) break;
    }
    int x, y;
    if (((hay & PLACA_OK_TACTIL) && placa_tactil(&x, &y)) || placa_boot_abajo()) { tragar = !placa_boot_abajo(); break; }
    // PWR corto la saltea; en el primer segundo no, que puede ser el mismo apretón que la prendió (se descarta)
    if ((hay & PLACA_OK_BATERIA) && placa_pwr_corto() && ms > 1000) break;
    delay(15);
  }
}

void setup() {
  Serial.begin(115200);
  Serial.printf("charm %s\n", MARCA_VERSION);
  esp_ota_mark_app_valid_cancel_rollback();          // arrancó bien: esta versión queda
  prefs.begin("charm", false);
  mutex = xSemaphoreCreateMutex();
  {  // ¿se reinició solo? (no es lo mismo que despertarse: se colgó o se quedó sin batería) — queda anotado para la pantalla Conexión
    const esp_reset_reason_t r = esp_reset_reason();
    const char* por = r == ESP_RST_PANIC ? "se colgó" : r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT ? "se trabó"
                    : r == ESP_RST_BROWNOUT ? "le faltó batería" : nullptr;
    if (por) { Serial.printf("[arranque] me reinicié solo: %s\n", por); prefs.putString("reinicio", por); prefs.putLong64("reinicioT", (int64_t)time(nullptr)); }
    if (por) anotarEvento(EV_REINICIO, r == ESP_RST_PANIC ? 1 : r == ESP_RST_BROWNOUT ? 3 : 2, 0);   // si todavía sabe la hora
  }
  hay = placa_iniciar();
  if (hay & PLACA_OK_PANTALLA) lienzo = new Lienzo(placa_lienzo(), ANCHO, ALTO);
  if (hay & PLACA_OK_BATERIA) { bateria = placa_bateria(); cargando = placa_cargando(); }
  cargarConfig();
  cargarAjustes(); aplicarAjustes();
  const int desperto = placa_desperto_por();
  // cuánto durmió del todo (la hora sigue andando mientras duerme)
  if (desperto == PLACA_DESPERTO_ENCENDIDO) { rtcDurmioS = 0; rtcPuente = 0; rtcPorCelu = false; rtcNoMolestarHasta = 0; }
  else if (rtcDormidoDesde > 1600000000 && time(nullptr) > rtcDormidoDesde) { durmioEsta = (uint32_t)(time(nullptr) - rtcDormidoDesde); rtcDurmioS += durmioEsta; }
  rtcDormidoDesde = 0;
  durmioAntes = rtcDurmioS;
  anotarEvento(EV_DESPERTO, (uint8_t)desperto, durmioEsta);   // sin la hora (recién prendido) no se anota
  oficinaIniciar();
  if (desperto == PLACA_DESPERTO_ENCENDIDO) rtcCaraDe[0] = 0;   // la memoria del sueño no vale después de apagarlo
  if (desperto == PLACA_DESPERTO_TOQUE || desperto == PLACA_DESPERTO_BOTON) { oficinaDespertar(rtcPorCelu); anotarBateria(durmioEsta); }
  if (desperto == PLACA_DESPERTO_RELOJ) {
    despertarCallado();                              // si no hay nada, se vuelve a dormir ahí mismo
    if (placa_audio_iniciar()) { hay |= PLACA_OK_AUDIO; aplicarAjustes(); }   // hay algo: ahora sí el audio (para que suene)
  }
  // lo despertó la pantalla (versiones viejas: ahora el táctil duerme y no despierta): un vistazo que, si no se usa, se vuelve a dormir
  if (desperto == PLACA_DESPERTO_TOQUE) { suelto = true; vistazos = 1; apagadaDesde = millis() - DORMIR_MS - 1; tragar = true; }
  if (desperto == PLACA_DESPERTO_BOTON) usado();
  if (!arrancoApagado) { placa_pantalla_dormir(false); placa_brillo(brilloAhora()); }

  // BOOT apretado 5 s al encender: borrar la configuración (y los vínculos con el celu)
  if (placa_boot_abajo() && desperto == PLACA_DESPERTO_ENCENDIDO) {
    mensajeYa("Charm", "Seguí apretando el botón para borrar la configuración.");
    uint32_t t = millis();
    while (placa_boot_abajo() && millis() - t < 5000) delay(20);
    if (placa_boot_abajo()) {
      prefs.clear();
      Preferences v; v.begin("vinculos", false); v.clear(); v.end();
      borrarCaraFlash();
      { Preferences u; if (u.begin("ultimo", false)) { u.clear(); u.end(); } }
      mensajeYa("Borrado", "Soltá el botón.");
      while (placa_boot_abajo()) delay(20);
      ESP.restart();
    }
  }

  // la charla de antes sigue (aunque se haya apagado): si pasó mucho, la próxima pregunta empieza otra (charlaVencida)
  if (desperto == PLACA_DESPERTO_ENCENDIDO) { rtcUltimo = -1; rtcUltimaCharla = (time_t)prefs.getLong64("ultima", 0); }
  ultimaCharla = rtcUltimaCharla;
  if (cfg.sesion.empty()) nuevaSesion();
  if (configurado() && cargarUltimo(datos)) {        // lo de la última vez, hasta que conteste la oficina
    hayDatos = true; datosViejos = true; secretaria = datos.secretaria; if (!rtcZona) rtcZona = datos.zona;
    Serial.printf("[arranque] lo de la última vez: %s, %d en la agenda\n", secretaria.c_str(), (int)datos.agenda.size());
  }

  for (int i = 0; i < 2; i++) { wavs[i] = (int16_t*)heap_caps_malloc(44 + MAX_MUESTRAS * 2, MALLOC_CAP_SPIRAM); wavOcupado[i] = false; }
  if (!wavs[0] || !wavs[1]) { mensajeYa("Error", "No hay memoria para grabar (PSRAM)."); for (;;) delay(1000); }
  xTaskCreatePinnedToCore(tareaDeGrabar, "grabar", 4096, nullptr, 10, &tareaGrabar, 0);
  xTaskCreatePinnedToCore(tareaDeTocar, "tocar", 12288, nullptr, 9, &tareaTocar, 0);

  infoBle();
  bc_iniciar(nombreBle().c_str());                   // si despertó a buscar el celu, ya está andando
  Serial.printf("[dormir] desperté (%s); durmió %s desde que se usó\n",
                desperto == PLACA_DESPERTO_ENCENDIDO ? "al prenderlo" : desperto == PLACA_DESPERTO_TOQUE ? "la pantalla" : desperto == PLACA_DESPERTO_BOTON ? "BOOT" : "con avisos",
                duracionTexto(durmioAntes).c_str());

  if (!configurado()) { vista = VI_VINCULAR; vinc = Vincular(); vinc.nombreBle = nombreBle(); }
  else vista = VI_INICIO;
  if (arrancoApagado) { placa_pantalla_dormir(true); luz = LUZ_APAGADA; apagadaDesde = millis() - DORMIR_MS + 60000; }   // si no llega el aviso, en un minuto se vuelve a dormir
  xTaskCreatePinnedToCore(sondear, "sondeo", 12288, nullptr, 3, &tareaSondeo, 0);
  if (desperto == PLACA_DESPERTO_ENCENDIDO && !arrancoApagado) animarArranque();   // solo al prenderlo: despierto, directo
  if (botonesCruzados() && placa_boot_abajo()) bootAntes = true;   // BOOT lo despertó pero ahí vuelve: ese apretón no cuenta
  ultimaUi = millis();
  redibujar = true;
}

// ---------------- el programa ----------------
/* BOOT, con un poco de antirrebote: true una vez al apretarlo. */
static bool leerBoot() {
  bool abajo = placa_boot_abajo(), bajo = false;
  if (abajo != bootAntes && millis() - bootCambio > 30) { bootAntes = abajo; bootCambio = millis(); bajo = abajo; }
  return bajo;
}
/* Los dos botones del costado según lo que hacen: `hablar` y `volver`, true una vez por toque. De fábrica BOOT habla y PWR vuelve;
   con «¿Cuál va arriba? › Apagar» (sin dar vuelta la pantalla) se intercambian. Dar vuelta la pantalla no cambia qué hace cada uno. */
static void leerBotones(bool& hablar, bool& volver) {
  const bool boot = leerBoot(), pwr = (hay & PLACA_OK_BATERIA) && placa_pwr_corto();
  hablar = botonesCruzados() ? pwr : boot;
  volver = botonesCruzados() ? boot : pwr;
}

/* Un arrastre sobre una lista que se desplaza. */
static void seguirArrastre(const Gesto& g, Desplazamiento& d) {
  if (g.tipo == G_ARRASTRE) {
    if (!arrastrando) { arrastrando = true; desplazAlEmpezar = d.y; }
    d.arrastrar(g.dy); redibujar = true;
  } else if (g.tipo == G_SOLTAR_ARRASTRE) { arrastrando = false; d.soltar(g.vel); }
}
static void pasoDesplazamiento(Desplazamiento& d, uint32_t ahora) {
  static uint32_t ultimo = 0;
  if (d.paso(ahora - ultimo)) redibujar = true;
  ultimo = ahora;
}
/* Soltó un arrastre que empezó en el borde de arriba, hacia abajo: baja los Ajustes (la lista vuelve a donde estaba). */
static bool tiroDeArriba(const Gesto& g, Desplazamiento& d) {
  if (g.tipo != G_SOLTAR_ARRASTRE || g.y0 >= BORDE_ARRIBA || g.dy <= GESTO_PX) return false;
  d.y = desplazAlEmpezar; d.vel = 0;
  abrirAjustes();
  return true;
}

/* Volver (PWR, o deslizar a la derecha en las de Ajustes): a la de antes; en Inicio, apaga la pantalla. */
static void volver() {
  switch (vista) {
    case VI_INICIO: case VI_AVISO_APAGADO: case VI_MESA: apagoAMano = true; apagarPantalla(); return;
    case VI_HOY: case VI_BIBLIOTECA: case VI_RECORRIDO: vista = VI_INICIO; break;
    case VI_ARCHIVO: vista = VI_BIBLIOTECA; break;
    case VI_CHARLA: callarSiHabla(); vistaCharla.tocando = -1; vista = VI_INICIO; break;
    case VI_AJUSTES: vista = antesDeAjustes; if (vista == VI_HOY) armarVistaHoy(); break;
    case VI_MAS_AJUSTES: vista = VI_AJUSTES; break;
    case VI_ESTADO: case VI_BOTONES: case VI_ESTE_CHARM: esteCharm.confirmar = false; vista = VI_MAS_AJUSTES; break;
    case VI_CONEXION: probando = false; vista = antesDeConexion; break;
    case VI_LLAMADAS: vista = VI_ESTADO; break;
    case VI_CHARLAS: irACharla(); return;
    case VI_TARJETA: enRecordar = false; enTemporizador = false; vista = antesDeTarjeta; if (vista == VI_HOY) armarVistaHoy(); break;
    default: return;
  }
  redibujar = true;
}

/* Desvincular desde Este charm: se olvida del token (la oficina lo sigue listando hasta que lo borres en Ajustes › Dispositivos). */
static void desvincular() {
  cfg.token.clear(); guardarConfig(); infoBle();
  datos = DatosInicio(); hayDatos = false; datosViejos = false; ocultas.clear(); rtcUltimo = -1;
  { Preferences u; if (u.begin("ultimo", false)) { u.clear(); u.end(); } }
  olvidarCharla(); nuevaSesion();
  vinc = Vincular(); vinc.nombreBle = nombreBle(); antesDeVincular = VI_INICIO;
  vista = VI_VINCULAR; redibujar = true;
}

static void salirDeVincular() {
  vinc = Vincular(); vinc.nombreBle = nombreBle();
  if (configurado()) vista = antesDeVincular == VI_VINCULAR ? VI_INICIO : antesDeVincular;
  redibujar = true;
}

/* Un botón de lo de ahora (abajo en Inicio o arriba en Hoy): el de la tarjeta de la oficina (con Deshacer), «Listo» de un aviso,
   cancelar el temporizador o ver por qué no anda. */
static void botonAhora(int i) {
  switch (ahoraVisto.tipo) {
    case AH_AVISO: case AH_ESPERA:
      if (!ahoraTarjeta.empty()) {
        for (auto& t : paraVos()) if (t.id == ahoraTarjeta) { if (i < (int)t.botones.size()) apretarBoton(t, t.botones[i]); break; }
      } else if (ahoraAviso >= 0 && ahoraAviso < (int)avisosInicio.size()) {
        avisosInicio[ahoraAviso].cerrado = true;     // «Listo»
      }
      break;
    case AH_TEMPORIZADOR:
      rtcTempFin = 0; rtcTempTexto[0] = 0;
      mostrarCartel("Temporizador cancelado", "", tema::SUAVE);
      break;
    case AH_PROBLEMA: abrirConexion(vista); return;
    default: return;
  }
  if (vista == VI_HOY) armarVistaHoy();
  redibujar = true;
}

/* Inicio: la tarjeta (sus botones, o tocarla: Hoy, con ella abierta arriba); en cualquier otro lado, la hora un rato (o la saca). */
static void tocarInicio(const Gesto& g) {
  const Inicio v = armarInicio();                    // lo que se ve (y anota qué es lo de ahora)
  for (auto& a : avisosInicio) a.nuevo = false;      // ya lo vio: sin el borde
  redibujar = true;
  const Rect r = rectAhoraInicio(v);
  if (r.w > 0 && r.cerca(g.x, g.y, 4)) {
    TarjetaAhora t = v.ahora; t.asa = true;
    for (int i = 0; i < (int)t.botones.size() && i < 2; i++) if (rectBotonAhora(t, r, i).cerca(g.x, g.y, TOQUE_EXTRA)) { botonAhora(i); return; }
    if (ahoraVisto.tipo == AH_PROBLEMA && hayDatos && datos.status != 200 && datos.status != 401) { abrirConexion(VI_INICIO); return; }
    abrirHoy();
    return;
  }
  if (r.w == 0 && INICIO_SOLAPA.dentro(g.x, g.y)) { abrirHoy(); return; }
  verHoraHasta = millis() < verHoraHasta ? 0 : millis() + VER_HORA_MS;
}

static void tocarHoy(const Gesto& g) {
  const Rect r = rectAhoraHoy(vistaHoy);
  if (r.w > 0 && g.y >= HOY_ARRIBA && r.dentro(g.x, g.y)) {   // lo de ahora: sus botones
    for (int i = 0; i < (int)vistaHoy.ahora.botones.size() && i < 2; i++)
      if (rectBotonAhora(vistaHoy.ahora, r, i).cerca(g.x, g.y, TOQUE_EXTRA)) { botonAhora(i); return; }
    return;
  }
  const int i = itemHoyEn(itemsHoy, (int)desplazHoy.y, g.y);
  if (i < 0) return;
  const ItemHoy& it = itemsHoy[i];
  if (it.tipo == IH_ESPERA) { if (it.indice < (int)esperaHoy.size()) abrirTarjeta(esperaHoy[it.indice]); }
  else if (it.tipo == IH_AGENDA) { /* la agenda solo se mira */ }
  else if (it.tipo == IH_RECORDAR) abrirRecordar();
}

static void tocarCharla(const Gesto& g) {
  vistaCharla.desplazado = (int)desplaz.y;
  if (vistaCharla.sinBarra && CHARLA_TRAER_BARRA.dentro(g.x, g.y)) { vistaCharla.barraVuelta = true; armarVistaCharla(false); redibujar = true; return; }
  if (vistaCharla.sino) {
    if (CHARLA_NO.cerca(g.x, g.y, TOQUE_EXTRA)) { preguntarTexto("No"); return; }
    if (CHARLA_SI.cerca(g.x, g.y, TOQUE_EXTRA)) { preguntarTexto("Sí"); return; }
  } else {
    const Rect nueva = rectCharlaNueva(vistaCharla);
    if (nueva.w && nueva.dentro(g.x, g.y)) { if (!charla.empty()) nuevaCharla(); return; }
    if (rectCharlaLlamar(vistaCharla).dentro(g.x, g.y)) { callarSiHabla(); empezarLlamada(); return; }
  }
  if (g.y >= charlaAbajo(vistaCharla)) return;
  for (int i = 0; i < (int)vistaCharla.opciones.size() && i < MAX_OPCIONES; i++)
    if (rectOpcion(vistaCharla, i).dentro(g.x, g.y)) { preguntarTexto(vistaCharla.opciones[i]); return; }
  if (CHARLA_TITULO.dentro(g.x, g.y)) { abrirCharlas(); return; }
  const int item = itemEn(vistaCharla, g.y);
  if (item < 0 || item >= (int)charla.size() || charla[item].respuesta.empty()) return;
  if (tocando) { callar(); vistaCharla.tocando = -1; redibujar = true; return; }
  vistaCharla.tocando = item; decir(charla[item].respuesta); redibujar = true;
}

static void tocarAjustes(const Gesto& g) {
  if (AJ_CONEXION().dentro(g.x, g.y)) { abrirConexion(VI_AJUSTES); return; }
  if (AJ_BRILLO().cerca(g.x, g.y, TOQUE_EXTRA)) { ajustes.brillo = escalonEn(AJ_BRILLO(), g.x); placa_brillo(brilloAhora()); guardarAjustes(); redibujar = true; return; }
  if (AJ_VOLUMEN().cerca(g.x, g.y, TOQUE_EXTRA)) { ajustes.volumen = escalonEn(AJ_VOLUMEN(), g.x); aplicarAjustes(); placa_pitido(1320, 80); guardarAjustes(); redibujar = true; return; }
  if (AJ_NO_MOLESTAR().dentro(g.x, g.y)) {
    const time_t t = time(nullptr);
    if (noMolestar()) rtcNoMolestarHasta = 0;
    else if (t > 1600000000) rtcNoMolestarHasta = t + NO_MOLESTAR_S;
    else { mostrarCartel("Todavía no sé la hora", "", tema::AVISO); return; }
    redibujar = true; return;
  }
  if (AJ_MESA().dentro(g.x, g.y)) { ajustes.mesa = !ajustes.mesa; guardarAjustes(); redibujar = true; return; }
  if (AJ_APAGA().dentro(g.x, g.y)) { ajustes.apaga = (ajustes.apaga + 1) % 3; guardarAjustes(); redibujar = true; return; }
  if (AJ_MAS().dentro(g.x, g.y)) { vista = VI_MAS_AJUSTES; redibujar = true; }
}

static void tocarMasAjustes(const Gesto& g) {
  for (int i = 0; i < FM_CUANTAS; i++) {
    if (!rectFilaMas(i).dentro(g.x, g.y)) continue;
    if (i == FM_ESTADO) vista = VI_ESTADO;
    else if (i == FM_BOTONES) vista = VI_BOTONES;
    else if (i == FM_MESA) { ajustes.mesa = !ajustes.mesa; guardarAjustes(); }
    else if (i == FM_LEVANTAR) { ajustes.levantar = !ajustes.levantar; guardarAjustes(); }
    else { esteCharm.confirmar = false; vista = VI_ESTE_CHARM; }
    redibujar = true; return;
  }
}

static void tocarBotones(const Gesto& g) {
  if (rectGirarBotones().cerca(g.x, g.y, 4)) { ajustes.girar = !ajustes.girar; aplicarAjustes(); guardarAjustes(); redibujar = true; return; }
  for (int f = 0; f < 2; f++) for (int i = 0; i < 2; i++) {
    if (!rectSegmento(f, i).cerca(g.x, g.y, 4)) continue;
    int b = botonesVistos();                       // se elige lo que se ve; se guarda como queda sin dar vuelta la pantalla
    if (f == 0) b = (b & 1) | (i == 0 ? 2 : 0);
    else b = (b & 2) | (i == 1 ? 1 : 0);
    ajustes.botones = b ^ (ajustes.girar ? 3 : 0);
    aplicarAjustes(); guardarAjustes(); redibujar = true; return;
  }
}

static void tocarEsteCharm(const Gesto& g) {
  armarEsteCharm();
  const bool estaba = esteCharm.confirmar;
  esteCharm.confirmar = false; redibujar = true;
  if (!esteCharm.nueva.empty() && rectActualizarEste().cerca(g.x, g.y)) { actualizar(); return; }
  if (rectRecorridoEste(esteCharm).dentro(g.x, g.y)) { pasoRecorrido = 0; vista = VI_RECORRIDO; return; }
  if (rectDesvincularEste().dentro(g.x, g.y)) { if (estaba) desvincular(); else esteCharm.confirmar = true; }
}

static void tocarTarjeta(const Gesto& g) {
  if (enTemporizador) {
    for (int i = 0; i < (int)encima.botones.size() && i < 2; i++) {
      if (!rectBotonTarjeta(encima, i).cerca(g.x, g.y, TOQUE_EXTRA)) continue;
      const bool cancelar = encima.botones.size() == 2 && i == 0;
      if (cancelar) { rtcTempFin = 0; rtcTempTexto[0] = 0; }
      volver();
      if (cancelar) mostrarCartel("Temporizador cancelado", "", tema::SUAVE);
      return;
    }
    return;
  }
  if (enRecordar) {
    for (int i = 0; i < (int)encima.botones.size() && i < 2; i++) if (rectBotonTarjeta(encima, i).cerca(g.x, g.y, TOQUE_EXTRA)) { decidirRecordar(i == 1); return; }
    if (encima.botones.empty()) volver();
    return;
  }
  for (size_t i = 0; i < encima.botones.size() && i < 2; i++) {
    if (!rectBotonTarjeta(encima, (int)i).cerca(g.x, g.y, TOQUE_EXTRA)) continue;
    const auto v = paraVos();
    vista = antesDeTarjeta; if (vista == VI_HOY) armarVistaHoy();
    redibujar = true;
    for (auto& t : v) if (t.id == encimaTarjeta) { if (i < t.botones.size()) apretarBoton(t, t.botones[i]); break; }
    return;
  }
  if (encima.botones.empty()) volver();              // sin botones: tocarla la cierra
}

/* Lo que hace cada pantalla con lo que pasó (un gesto, los botones) y con el paso del tiempo. */
/* `bootBajo`: tocó el botón de hablar; `pwr`: el de volver. Cuál es cuál lo dice Más ajustes › Botones (ver leerBotones). */
static void manejarVista(const Gesto& g, bool bootBajo, bool pwr, uint32_t ahora) {
  const bool atras = pwr || (g.tipo == G_DESLIZ && g.dx > 0);   // deslizar a la derecha: volver (en las de Ajustes)
  switch (vista) {
    case VI_INICIO: {
      if (pwr) { volver(); break; }
      if (g.tipo == G_DESLIZ) { callarSiHabla(); if (g.dx > 0) irACharla(); else abrirBiblioteca(); break; }
      if (g.tipo == G_SOLTAR_ARRASTRE && g.dy > GESTO_PX) { abrirAjustes(); break; }
      if (g.tipo == G_SOLTAR_ARRASTRE && g.dy < -GESTO_PX) { abrirHoy(); break; }
      if (g.tipo == G_TOQUE) tocarInicio(g);
      static bool horaVista = false;
      if ((millis() < verHoraHasta) != horaVista) { horaVista = !horaVista; redibujar = true; }   // la hora se va sola
      static uint32_t minuto = 0;
      if (ahora / 60000 != minuto) { minuto = ahora / 60000; redibujar = true; }   // la hora
      static long faltaVista = -1;
      const long falta = faltaTemporizador();
      if (falta != faltaVista) { faltaVista = falta; if (falta >= 0) redibujar = true; }   // el temporizador, cada segundo
      break;
    }

    case VI_HOY: {
      if (pwr) { volver(); break; }
      static uint32_t minutoHoy = 0; static long faltaHoy = -1;   // lo de ahora arriba: la reunión que se acerca, el temporizador
      if (ahora / 60000 != minutoHoy) { minutoHoy = ahora / 60000; redibujar = true; }
      const long falta = faltaTemporizador();
      if (falta != faltaHoy) { faltaHoy = falta; if (falta >= 0) redibujar = true; }
      seguirArrastre(g, desplazHoy);
      if (g.tipo == G_SOLTAR_ARRASTRE && g.dy > GESTO_PX && desplazAlEmpezar <= 0.5f) { desplazHoy.vel = 0; volver(); break; }
      if (g.tipo == G_TOQUE) tocarHoy(g);
      pasoDesplazamiento(desplazHoy, ahora);
      break;
    }

    case VI_BIBLIOTECA:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE && vistaBib.estado.empty()) {
        for (int i = 0; i < (int)vistaBib.items.size(); i++) {
          const Rect r = rectArchivo(vistaBib, i);
          if (r.y + r.h > BIBLIOTECA_ARRIBA && r.y < BIBLIOTECA_ABAJO && r.dentro(g.x, g.y)) { abrirArchivo(i); break; }
        }
        if (vista != VI_BIBLIOTECA) break;
      }
      seguirArrastre(g, desplazBib);
      if (tiroDeArriba(g, desplazBib)) break;
      pasoDesplazamiento(desplazBib, ahora);
      break;

    case VI_CHARLA: {
      const ModoCharla m = vistaCharla.modo;
      if (m == MC_ESCUCHA) {
        static uint32_t ultimoCuadro = 0;
        if (pwr) cancelarGrabacion();
        else if (bootBajo) enviarGrabacion();         // otro toque: lo manda sin esperar el silencio
        else if (grabError) { pararGrabacion(); soltarBuffer(grabBuffer); terminarDeHablar(); mostrarCartel("Se cortó el micrófono", "", tema::PELIGRO); }
        else if (!grabActiva && !finDeHabla.hablo()) { soltarBuffer(grabBuffer); terminarDeHablar(); mostrarCartel("No te escuché", "", tema::TENUE, 1500); }
        else if (!grabActiva) enviarGrabacion();     // terminó de hablar (o llegó al máximo): se manda
        else if (ahora - ultimoCuadro > 60) {
          ultimoCuadro = ahora;
          for (int i = 0; i < 8; i++) vistaCharla.niveles[i] = vistaCharla.niveles[i + 1];
          vistaCharla.niveles[8] = std::min(100, (int)grabNivel);
          redibujar = true;
        }
        break;
      }
      if (m != MC_NORMAL) {                          // pensando o escribiendo
        if (pwr) { cancelarPregunta(); break; }      // solo con el botón: un toque sin querer no la corta
        if (bootBajo) {                              // hablar de nuevo: lo que estaba en camino se deja
          if (pregunta) { soltar(pregunta); pregunta = nullptr; }
          vistaCharla.modo = MC_NORMAL;
          empezarGrabacion();
          break;
        }
        if (!pregunta) { terminarDeHablar(); break; }
        if (pregunta->fase >= 2) { verRespuesta(); break; }
        static const Pregunta* de = nullptr; static int faseVista = -1, cambioVisto = -1;
        bool rearmar = false;
        if (pregunta != de) { de = pregunta; faseVista = -1; cambioVisto = -1; }
        if (pregunta->fase.load() != faseVista) { faseVista = pregunta->fase.load(); rearmar = true; }
        if (pregunta->cambio.load() != cambioVisto) {
          xSemaphoreTake(mutex, portMAX_DELAY);
          cambioVisto = pregunta->cambio.load(); vistaCharla.haciendo = pregunta->haciendo;
          if (!pregunta->parcial.empty()) vistaCharla.modo = MC_ESCRIBE;
          xSemaphoreGive(mutex);
          rearmar = true;
        }
        if (rearmar) { armarVistaCharla(true); redibujar = true; }
        static uint32_t puntitos = 0;
        if (vistaCharla.modo == MC_PIENSA && ahora / 250 != puntitos) { puntitos = ahora / 250; redibujar = true; }
        break;
      }
      if (pwr) { volver(); break; }
      if (g.tipo == G_DESLIZ && g.dx < 0) { volver(); break; }
      seguirArrastre(g, desplaz);
      if (tiroDeArriba(g, desplaz)) break;
      if (g.tipo == G_TOQUE) { tocarCharla(g); break; }
      pasoDesplazamiento(desplaz, ahora);
      if (vistaCharla.tocando >= 0 && !tocando) {
        vistaCharla.tocando = -1; redibujar = true;
        if (vozError) mostrarCartel("No pude traer la voz", "", tema::AVISO);
      }
      if (millis() - charlaPedidaMs > CHARLA_CADA_MS) traerCharla();   // ¿se siguió en otro lado?
      break;
    }

    case VI_CHARLAS:
      if (atras) { volver(); break; }
      if (g.tipo != G_TOQUE) break;
      if (rectNuevaCharlaLista().cerca(g.x, g.y, TOQUE_EXTRA)) { nuevaCharla(); break; }
      for (int i = 0; i < (int)listaCharlas.items.size() && listaCharlas.estado.empty(); i++)
        if (rectItemCharla(i).dentro(g.x, g.y)) { elegirCharla(i); break; }
      break;

    case VI_AJUSTES:
      if (pwr || (g.tipo == G_SOLTAR_ARRASTRE && g.dy < -GESTO_PX)) { volver(); break; }
      if (g.tipo == G_TOQUE) tocarAjustes(g);
      break;

    case VI_MAS_AJUSTES:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE) tocarMasAjustes(g);
      break;

    case VI_ESTADO:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE && rectFilaCharmEstado().dentro(g.x, g.y)) { abrirConexion(VI_ESTADO); break; }
      if (g.tipo == G_TOQUE && rectFilaLlamadasEstado().dentro(g.x, g.y)) { vista = VI_LLAMADAS; redibujar = true; break; }
      if (g.tipo == G_TOQUE && hayVersionNueva() && rectVersionEstado().dentro(g.x, g.y)) { esteCharm.confirmar = false; vista = VI_ESTE_CHARM; redibujar = true; }
      break;

    case VI_BOTONES:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE) tocarBotones(g);
      break;

    case VI_ESTE_CHARM:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE) tocarEsteCharm(g);
      break;

    case VI_LLAMADAS:
      if (atras) { volver(); break; }
      break;

    case VI_CONEXION: {
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE && rectProbarConexion().cerca(g.x, g.y) && !probando) { probarConexion(); break; }
      if (probando) {
        EstadoConexion e = conexion();
        if ((e.exitoMs ^ e.ultima.ms) != probandoMarca || millis() - probandoDesde > 20000) { probando = false; redibujar = true; }
      }
      static uint32_t seg = 0;
      if (ahora / 1000 != seg) { seg = ahora / 1000; redibujar = true; }   // «hace 12 s»
      break;
    }

    case VI_TARJETA:
      if (pwr || g.tipo == G_DESLIZ) { volver(); break; }
      if (g.tipo == G_TOQUE) tocarTarjeta(g);
      break;

    case VI_AVISO_APAGADO:
      if (pwr) volver();
      break;

    case VI_ARCHIVO:
      if (atras) { volver(); break; }
      if (g.tipo == G_TOQUE && ARCHIVO_MANDAR.cerca(g.x, g.y, TOQUE_EXTRA)) mandarArchivo();
      break;

    case VI_LLAMADA:
      if (pwr) { cortarLlamada(); break; }
      if (g.tipo == G_TOQUE && !hechosLlamada.empty() && rectDeshacerLlamada(llamada).cerca(g.x, g.y, TOQUE_EXTRA)) {
        deshacerAccion(hechosLlamada.back()); llamada.hechos.back().deshecho = true; llamada.hechoMs = millis() - llamadaDesde; redibujar = true; break;
      }
      if (bootBajo) {                                // la mano: que se calle (o, por turnos, ya terminé de hablar)
        if (llamadaVivo) { if (llamada.estado == L_HABLA) vivoCallar(); }
        else if (llamada.estado == L_HABLA) { callar(); escucharEnLlamada(); }
        else if (llamada.estado == L_ESCUCHA && grabActiva) pararGrabacion();
      }
      if (llamadaVivo && g.tipo == G_TOQUE && llamada.estado == L_HABLA) vivoCallar();   // tocarla también la calla
      pasoLlamada();
      break;

    case VI_MESA: break;

    case VI_RECORRIDO:
      if (pwr) { volver(); break; }
      if (pasoRecorrido == 1 && g.tipo == G_SOLTAR_ARRASTRE && g.dy > GESTO_PX) { vista = VI_INICIO; abrirAjustes(); break; }
      if (pasoRecorrido == 1 && g.tipo == G_SOLTAR_ARRASTRE && g.dy < -GESTO_PX) { abrirHoy(); break; }
      if (g.tipo == G_TOQUE || g.tipo == G_DESLIZ) {
        if (pasoRecorrido == 0) pasoRecorrido = 1; else vista = VI_INICIO;
        redibujar = true;
      }
      break;

    case VI_VINCULAR: {
      static uint32_t ultimoCuadro = 0, desde = 0;
      if (vinc.paso == V_NUMERO) {
        if (g.tipo == G_TOQUE && rectBotonVincular(1).cerca(g.x, g.y)) { bc_confirmar(1); vinc.paso = V_HOLA; if (configurado()) salirDeVincular(); redibujar = true; }
        else if ((g.tipo == G_TOQUE && rectBotonVincular(0).cerca(g.x, g.y)) || pwr) { bc_confirmar(0); salirDeVincular(); }
      } else if (vinc.paso == V_CONECTANDO) {
        if (vinc.etapa != vincEtapa) { vinc.etapa = vincEtapa; redibujar = true; }
        if (vincResultado == 1) {
          vinc.paso = V_LISTO; vinc.nombre = vincNombre; secretaria = vincNombre; desde = ahora; rtcUltimo = -1; antesDeVincular = VI_INICIO;
          sondearYa(); redibujar = true;
        } else if (vincResultado == 2) { vinc.paso = V_ERROR; vinc.error = vincError; vinc.etapa = vincEtapa; desde = ahora; redibujar = true; }
        else if (ahora - ultimoCuadro > 120) { ultimoCuadro = ahora; redibujar = true; }
      } else if (vinc.paso == V_LISTO) {
        if (cara.hay() && !vinc.cara.hay()) { vinc.cara = cara; redibujar = true; }
        if (g.tipo == G_TOQUE && rectBotonVincular(1).cerca(g.x, g.y)) { salirDeVincular(); pasoRecorrido = 0; vista = VI_RECORRIDO; }
        else if ((g.tipo == G_TOQUE && rectBotonVincular(0).cerca(g.x, g.y)) || pwr || ahora - desde > 60000) salirDeVincular();
      } else if (vinc.paso == V_ERROR) {
        if (ahora - desde > 8000 || g.tipo == G_TOQUE || pwr) salirDeVincular();
      } else if (configurado() && (pwr || g.tipo == G_TOQUE)) salirDeVincular();
      break;
    }
  }
}

void loop() {
  const uint32_t ahora = millis();

  // ---- lo que llegó ----
  recibirDatos();
  {  // los íconos del wifi y el Bluetooth (Inicio y Ajustes): redibujar cuando cambia alguno
    static int antes = -1;
    Enlace w, b; enlacesAhora(w, b);
    const int ahoraEn = (int)w * 8 + (int)b;
    if (ahoraEn != antes) { antes = ahoraEn; if (vista == VI_INICIO || vista == VI_AJUSTES) { if (vista == VI_AJUSTES) armarAjustes(); redibujar = true; } }
  }
  if (baseCambio()) guardarConfig();               // por wifi anduvo otra dirección de la oficina: queda esa
  recibirCharla();
  recibirCharlas();
  recibirBiblioteca();
  recibirArchivo();
  if (hayDeshacerError) {
    xSemaphoreTake(mutex, portMAX_DELAY); std::string e = deshacerError; hayDeshacerError = false; xSemaphoreGive(mutex);
    if (vista == VI_LLAMADA && !llamada.hechos.empty()) llamada.hechos.back().deshecho = false;
    mostrarCartel(e, "", tema::PELIGRO, 4000);
  }
  if (faltaTemporizador() == 0 && configurado() && !ocupado()) sonarTemporizador();   // en la llamada o hablando, espera a que termine
  recibirRecordar();
  if (bc_pidio_redes()) { buscarRedes(); infoBle(); }
  redesListas();
  uint32_t num;
  if (bc_numero(&num) && !(vista == VI_VINCULAR && vinc.paso == V_NUMERO)) {
    if (vista == VI_LLAMADA) cortarLlamada();
    if (vista == VI_CHARLA && vistaCharla.modo == MC_ESCUCHA) cancelarGrabacion();
    if (vista != VI_VINCULAR) antesDeVincular = vistaLibre() ? vista : VI_INICIO;
    vinc.paso = V_NUMERO; vinc.numero = seisCifras(num); vista = VI_VINCULAR; prenderPantalla();
  }
  static char config[640];
  if (bc_config(config, sizeof config)) {
    Json j; leerJson(config, j);
    if (vista != VI_VINCULAR) antesDeVincular = VI_INICIO;
    vinc.paso = V_CONECTANDO; vinc.red = j["ssid"].texto(); vinc.etapa = 0; vincEtapa = 0; vincResultado = 0;
    vista = VI_VINCULAR; prenderPantalla();
    vincularCon(config);
  }

  // ---- cada sensor prendido solo si se usa ----
  // el acelerómetro: con la pantalla apagada y «Al levantarlo» (y si no se pasó de vistazos); el parlante se apaga solo al rato de
  // sonar, salvo en la llamada (el micrófono lo abre y lo cierra quien escucha)
  if (hay & PLACA_OK_MOVIM) placa_movimiento_prender(luz == LUZ_APAGADA && ajustes.levantar && vistazos < MAX_VISTAZOS);
  if (hay & PLACA_OK_AUDIO) placa_parlante_reposo(vista == VI_LLAMADA);

  // ---- entrada ----
  int tx = 0, ty = 0;
  const bool dedo = (hay & PLACA_OK_TACTIL) && placa_tactil(&tx, &ty);
  bool bootBajo, pwr;                                // el botón de hablar y el de volver (ya intercambiados si corresponde)
  leerBotones(bootBajo, pwr);
  if (dedo || bootBajo || pwr) {
    if (luz == LUZ_APAGADA || vista == VI_MESA) {   // despertar la pantalla no cuenta como apretar nada (BOOT sí: hablar)
      // con la pantalla apagada el táctil duerme: la prende un botón (el dedo solo llega acá en el modo mesa)
      usado();
      prenderPantalla();
      if (dedo) { tragar = true; tactil.olvidar(); }
      if (!bootBajo) { delay(10); return; }
    }
    if (vista == VI_AVISO_APAGADO && !pwr) {        // el aviso en negro: tocarlo (o BOOT) lo abre, en Inicio
      usado(); verHoraHasta = millis() + VER_AVISO_MS; vista = VI_INICIO; prenderPantalla();
      if (dedo) { tragar = true; tactil.olvidar(); }
      if (!bootBajo) { delay(10); return; }
    }
    if (luz == LUZ_BAJA) prenderPantalla();
    if (!(dedo && tragar)) usado();                  // el dedo que la prendió todavía apoyado no cuenta
    ultimaUi = ahora;
  }
  if (tragar) { if (!dedo) tragar = false; delay(10); return; }
  const Gesto g = tactil.muestra(dedo, tx, ty, ahora);

  // ---- el cartel de abajo (Deshacer) ----
  if (g.tipo == G_TOQUE && ahora < cartelito.hasta && rectCartel.dentro(g.x, g.y)) { deshacer(); return; }
  if (pendiente.hay && ahora >= pendiente.hasta) { mandarPendiente(); redibujar = true; }
  if (cartelito.hasta && ahora >= cartelito.hasta) { cartelito.hasta = 0; redibujar = true; }

  // ---- según la pantalla ----
  if (!configurado() && vista != VI_VINCULAR) { vista = VI_VINCULAR; vinc = Vincular(); vinc.nombreBle = nombreBle(); redibujar = true; }
  const bool puedeHablar = configurado() && (vistaLibre() || vista == VI_TARJETA || vista == VI_RECORRIDO);
  if (bootBajo && puedeHablar) {
    if (tocando) { callar(); vistaCharla.tocando = -1; }
    if (vista == VI_ARCHIVO) charlarSobreArchivo();
    empezarGrabacion(tarjetaParaContestar());
  } else manejarVista(g, bootBajo, pwr, ahora);

  // ---- No molestar se termina solo ----
  static bool nmAntes = false;
  const bool nm = noMolestar();
  if (nm != nmAntes) { nmAntes = nm; if (!nm) rtcNoMolestarHasta = 0; if (vista == VI_AJUSTES) redibujar = true; }

  // ---- la batería, cada 20 s ----
  static uint32_t ultimaBateria = 0;
  if ((hay & PLACA_OK_BATERIA) && ahora - ultimaBateria > 20000) {
    ultimaBateria = ahora;
    int b = placa_bateria(); bool c = placa_cargando();
    if (b != bateria || c != cargando) { bateria = b; cargando = c; redibujar = true; }
    static int enchAntes = -1;
    const int ench = placa_enchufada() ? 1 : 0;
    if (enchAntes >= 0 && ench != enchAntes) anotarEvento(EV_ENCHUFE, (uint8_t)ench, 0);
    enchAntes = ench;
  }
  {  // el wifi, para los eventos: cuándo se cae y cuándo vuelve (estable 10 s; al despertar, solo si no llega en un minuto)
    static int wVisto = -1, wAnotado = -1; static uint32_t wDesde = 0;
    const int w = hayWifi() ? 1 : 0;
    if (w != wVisto) { wVisto = w; wDesde = ahora; }
    else if (wVisto != wAnotado && !cfg.ssid.empty()) {
      if (wAnotado < 0) { if (w == 1) wAnotado = 1; else if (ahora - wDesde > 60000 && !porPuente()) { anotarEvento(EV_WIFI, 0, 0); wAnotado = 0; } }
      else if (ahora - wDesde > 10000) { anotarEvento(EV_WIFI, (uint8_t)w, 0); wAnotado = w; }
    }
  }

  acumularBateria();
  static uint32_t ultimaMuestra = millis();
  if (ahora - ultimaMuestra > MUESTRA_BAT_MS) { ultimaMuestra = ahora; anotarBateria(0); }

  cuidarLuz();
  // la cara se mueve sola: se vuelve a dibujar cuando cambia lo que se ve (un parpadeo, la respiración, el cuadro del globo)
  if (!redibujar && luz != LUZ_APAGADA && animado().hay && claveAnimado(animado(), ahora - animado().cero) != claveDibujada) redibujar = true;
  if (redibujar && luz != LUZ_APAGADA) { redibujar = false; dibujar(); }
  delay(tactil.abajo() ? 4 : 10);
}
