// Hablar con la oficina: por wifi si hay, si no por el celu (el puente Bluetooth, ble_charm.h). Lo usan todas las tareas a la vez.
// La oficina puede tener varias direcciones (la de la red de casa, la pública, la de Tailscale): por wifi se usa la que anduvo la
// última vez; si no contesta, se prueban las otras y queda la que contesta. Si por wifi no se llega a ninguna y el puente del celu
// está abierto, se va por el celu (y por un rato se sigue por ahí). Todo queda anotado para la pantalla «Conexión».
#pragma once
#include <functional>
#include <string>
#include <vector>
#include <stdint.h>
#include "logica.h"

/* `base`: la dirección que anda (desde las tareas, leerla con baseActual()); `bases`: todas las que mandó la oficina al sumarlo. */
struct Config { std::string ssid, clave, base, token, sesion; std::vector<std::string> bases; };
extern Config cfg;

struct Resp {
  int status = -1;              // -1: no llegó
  std::string cuerpo, tipo, error;
  bool porPuente = false;
  charm::CausaFalla causa = charm::CF_NADA;   // por qué no llegó (status < 1)
  bool conecto = false;         // por wifi: llegó a conectarse (si no, el pedido no salió y se puede probar por otro lado)
  std::string base;             // a dónde fue (por wifi)
  std::string tecnico;          // si no conectó: los códigos de error (para la pantalla y el monitor serie)
};

/* Opciones de un pedido. Sin `base` ni `token`, los de la configuración. */
struct Pedido {
  const char* metodo = "GET";
  std::string ruta;
  const char* tipo = nullptr;   // Content-Type del cuerpo
  const uint8_t* datos = nullptr; size_t n = 0;
  int esperaMs = 15000;
  std::string base, token;
  bool sinToken = false;
  bool soloWifi = false;        // lo grande (la voz, el firmware) no va por el puente
  bool soloPuente = false;
  size_t maxResp = 65536;       // por el celu: lo más que puede traer la respuesta (la voz trae más)
};

void oficinaIniciar();                         // arranca el wifi (con la configuración que haya)
void oficinaDespertar(bool porCelu);           // despertó del sueño: lo último anduvo por el celu (primero por ahí)
void oficinaDormir();                          // antes de dormir: anota si por wifi no se llegaba (al despertar, directo por el celu)
bool conectarWifi(int ms);                     // si no está conectado, prueba hasta `ms` (si ya lo está intentando, espera ese intento)
bool hayWifi();
bool wifiConectando();                         // empezó a conectarse hace poco y todavía no
bool esperandoCelu();                          // un pedido está esperando a que el celu se conecte (recién despierto)
bool porPuente();                              // ¿el próximo pedido iría por el celu? (sin wifi o el wifi no llega, y el celu escuchando)
bool hayCamino();                              // wifi o puente
std::string baseActual();                      // la dirección de la oficina que se usa por wifi
void ponerBases(const std::string& base, const std::vector<std::string>& bases);   // al cargar la configuración o al sumarlo
bool baseCambio();                             // ¿cambió la dirección que anda? (dice que sí una vez: hay que guardarla)

/* Un pedido con la respuesta entera en memoria (hasta 64 KB, o `maxResp` por el celu). */
Resp pedir(const Pedido& p);
/* Un pedido por wifi cuya respuesta va llegando de a pedazos a `recibir(datos, n, total)` (total: -1 si no se sabe). Si recibir
   devuelve false, se corta. */
Resp bajar(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>& recibir);

/* La llamada en vivo arma su conexión segura sola: dos a la vez no le entran a la memoria (fallaban sin explicación). `reservarRed(true)`
   frena los pedidos nuevos por wifi (esperan, hasta 15 s) y espera hasta `ms` a que terminen los que están en curso; devuelve si
   quedó libre. `reservarRed(false)` los suelta. */
bool reservarRed(bool reservar, uint32_t ms = 0);

/* Lo que se le muestra a la persona según lo que contestó la oficina. */
std::string motivo(const Resp& r);

/* Cómo viene la conexión con la oficina (la pantalla «Conexión»). Los tiempos son de millis(). */
enum Camino { CAMINO_NINGUNO, CAMINO_WIFI, CAMINO_CELU };
struct FallaConexion {
  bool hay = false;
  charm::CausaFalla causa = charm::CF_NADA; int status = 0;
  std::string base, detalle;        // detalle: el error tal cual (para el monitor serie)
  std::string tecnico;              // los códigos, chiquitos al final del mensaje
  bool porPuente = false; uint32_t ms = 0;
};
struct EstadoConexion {
  Camino camino = CAMINO_NINGUNO;   // por dónde fue el último pedido
  bool huboExito = false; uint32_t exitoMs = 0;
  int fallos = 0;                   // seguidas
  FallaConexion ultima;             // la última falla
  FallaConexion wifi;               // la última vez que por wifi no se llegó (y se fue por el celu)
  bool wifiNoLlega = false;         // por ahora se va directo por el celu
};
EstadoConexion conexion();
std::string explicar(const FallaConexion& f);   // la falla en palabras
