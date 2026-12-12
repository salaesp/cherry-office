// La llamada en vivo con Gemini: un WebSocket con la oficina (/api/charm/vivo, backend/src/voz-gemini-puente.ts) que lleva la voz
// de ida y vuelta, a 16 kHz, comprimida en IMA ADPCM (4 bits por muestra). Solo por wifi (por el celu no entra). Lo maneja una tarea propia, que es la única que
// toca el micrófono, el parlante y la conexión mientras dura.
//
// Es medio dúplex: mientras ella habla no se escucha (sin cancelar el eco, el micrófono la oiría a ella). Para interrumpirla se toca la
// pantalla (vivoCallar): deja de sonar lo que falta y vuelve a escuchar.
#pragma once
#include <string>

enum EstadoVivo { VV_CONECTANDO, VV_ESCUCHA, VV_PIENSA, VV_HABLA, VV_TERMINADA };

struct InfoVivo {
  EstadoVivo estado = VV_CONECTANDO;
  std::string subtitulo;   // lo último que dijo ella, o lo que entendió de vos
  std::string error;       // si terminó por un error
  std::string haciendo;    // en qué anda la oficina con lo que le pidió («Mirando la agenda»); vacío si nada
  int nivel = 0;           // el nivel de lo que suena ahora (para la boca) o, escuchando, de lo que oye el micrófono
  bool atendio = false;    // Gemini atendió (antes de eso ya se escucha: la oficina guarda lo que se dice)
  uint32_t msOficina = 0;  // desde que se tocó llamar: cuánto tardó la oficina en atender, y Gemini (0: todavía no)
  uint32_t msGemini = 0;
  uint32_t msLlamando = 0; // cuánto lleva llamando (mientras no atiende Gemini)
  int intentos = 0;        // con la oficina (el segundo, si el primero no llegó)
  int version = 0;         // sube con cada cambio
};

/* Empieza la llamada en su tarea (vuelve enseguida). `sesion`: la charla del charm. */
bool vivoEmpezar(const std::string& sesion);
/* Cuelga (manda «colgar», cierra y espera a que termine la tarea). */
void vivoColgar();
/* Corta lo que está diciendo y vuelve a escuchar. */
void vivoCallar();
/* Cómo va (copia). */
InfoVivo vivoInfo();
bool vivoCorriendo();
