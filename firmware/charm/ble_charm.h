// El Bluetooth del charm (NimBLE): para vincularlo desde el celu y para usar el celu de puente cuando no hay wifi.
// Un servicio con seis características, todas con cifrado y vínculo autenticado (el número que se compara en las dos pantallas):
//   INFO      (leer)            {nombre, version, vinculado, red}: qué charm es
//   REDES     (leer)            {listo, redes: [{ssid, rssi, clave}]}: los wifi que ve (listo: false mientras busca)
//   CONFIG    (escribir)        {ssid, clave, bases: [...], codigo}: con qué wifi y a qué oficina conectarse, y el código para vincularse
//   ESTADO    (leer, avisar)    {paso: "esperando" | "conectando" | "listo" | "error", error?, nombre?}: cómo va eso
//   SALIDA    (avisar)          los pedidos del charm a la oficina, cuando va por el celu (el puente)
//   ENTRADA   (escribir sin respuesta) lo que contesta la oficina, de vuelta por el celu
// El puente parte cada mensaje en pedazos: el primer byte dice si es el primero (bit 0) y el último (bit 1). El pedido es una cabecera
// JSON {m, r, t, a} (método, ruta, tipo y Authorization), un salto de línea y el cuerpo; la respuesta, {s, t}, un salto y el cuerpo.
// Los vínculos se guardan en la memoria del charm (Preferences «vinculos»): el celu no vuelve a pedir el número.
// docs/charm.md tiene los UUID y cómo lo usa la app (oficina/ui/dispositivos.js).
#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define BC_UUID_BASE "-6b1d-4f3e-9a52-3c7e1d0f8b21"   /* c4a7000N + esto: 1 el servicio, 2 INFO … 7 ENTRADA */

void bc_iniciar(const char* nombre);       /* arranca el Bluetooth y empieza a anunciarse (una sola vez: después no hace nada) */
void bc_anuncio_rapido(int si);            /* anunciarse seguido (al despertar a buscar el puente: el celu lo encuentra antes) o poco */
void bc_cortar(void);                      /* corta la conexión con el celu, si hay (antes de dormir: el celu se entera enseguida) */
void bc_info(const char* json);            /* lo que devuelve INFO */
void bc_redes(const char* json);           /* lo que devuelve REDES */
void bc_estado(const char* json);          /* ESTADO: lo guarda y avisa al celu */

int  bc_numero(uint32_t* n);               /* 1 si el celu pide comparar un número (y cuál); se contesta con bc_confirmar */
void bc_confirmar(int si);
int  bc_config(char* salida, size_t max);  /* 1 si llegó una CONFIG nueva (la copia, terminada en 0) */
int  bc_conectado(void);                   /* hay un celu conectado (cifrado o no) */
int  bc_pidio_redes(void);                 /* 1 una vez cada vez que un celu se conectó: hay que buscar los wifi */
int  bc_puente_listo(void);                /* hay un celu vinculado escuchando SALIDA: se puede usar de puente */

/* Un pedido por el puente: manda `pedido` (cabecera, salto y cuerpo) y espera la respuesta entera en `resp` (hasta `max` bytes).
   Devuelve 1 si llegó; 0 si no hay puente, se cortó, no entraba o pasó `espera_ms`. De a uno por vez (los demás esperan). */
int  bc_pedir(const uint8_t* pedido, size_t n, uint8_t* resp, size_t max, size_t* largo, uint32_t espera_ms);

#ifdef __cplusplus
}
#endif
