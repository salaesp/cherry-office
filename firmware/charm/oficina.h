// Hablar con la oficina: por wifi si hay, si no por el celu (el puente Bluetooth, ble_charm.h). Lo usan todas las tareas a la vez.
#pragma once
#include <functional>
#include <string>
#include <stdint.h>

struct Config { std::string ssid, clave, base, token, sesion; };
extern Config cfg;

struct Resp {
  int status = -1;              // -1: no llegó
  std::string cuerpo, tipo, error;
  bool porPuente = false;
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
bool conectarWifi(int ms);                     // si no está conectado, prueba hasta `ms`
bool hayWifi();
bool porPuente();                              // ¿el próximo pedido iría por el celu? (sin wifi y con el celu escuchando)
bool hayCamino();                              // wifi o puente

/* Un pedido con la respuesta entera en memoria (hasta 64 KB, o `maxResp` por el celu). */
Resp pedir(const Pedido& p);
/* Un pedido por wifi cuya respuesta va llegando de a pedazos a `recibir(datos, n, total)` (total: -1 si no se sabe). Si recibir
   devuelve false, se corta. */
Resp bajar(const Pedido& p, const std::function<bool(const uint8_t*, size_t, int)>& recibir);

/* Lo que se le muestra a la persona según lo que contestó la oficina. */
std::string motivo(const Resp& r);
