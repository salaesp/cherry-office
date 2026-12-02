# Plan: memoria compartida y búsqueda por temas (hasta Hindsight)

> Estado: etapas 1, 2a y 3 implementadas (2b, 4 y 5 pendientes; la 4 y la 5 son los issues #39 y #40). Se arma en etapas porque hoy la oficina corre solo en una Raspberry Pi, que no tiene
> potencia para embeddings locales. Las etapas 1 a 3 entran en la Pi; la 4 necesita otra máquina para Hindsight
> (la Pi sigue siendo la oficina y solo le habla por la red).

## En pocas palabras
- **Qué queremos:** que la búsqueda de la memoria encuentre cosas por tema y por significado (buscar «aumento» y
  encontrar «subió el precio»), y que también la puedan usar los Claude de afuera de la oficina.
- **La regla que no cambia:** la memoria verdadera son los archivos de `conocimiento/`. Todo lo demás (los índices de
  búsqueda, Hindsight) son copias para buscar mejor, que se rehacen desde los archivos. Si una se cae, no se pierde nada.
- **Las etapas:**

| Etapa | Qué suma | Dónde corre | Usa IA |
|---|---|---|---|
| 1 | La pieza «Buscador»: la búsqueda actual detrás de una interfaz, sin cambiar nada visible | Pi | No |
| 2 | Búsqueda por temas: palabras clave por tema (las escribe el bibliotecario) y Claude amplía la búsqueda con palabras parecidas | Pi | Sí, con la suscripción, poco |
| 3 | La memoria abierta a los Claude de afuera, por MCP, con una bandeja «De afuera» para aprobar lo que anotan | Pi | No |
| 4 | Hindsight como un nivel más de búsqueda, con caída automática a las etapas anteriores si no responde | Hindsight en otra máquina; la Pi le habla | Sí, lo que use Hindsight |
| 5 (opcional) | Embeddings propios (locales en una máquina con potencia, o un servicio pago) por la misma interfaz | Otra máquina o un servicio | Sí |

Cada etapa sirve sola. Se puede frenar en cualquiera.

## Contexto
- La búsqueda hoy es por palabras: índice FTS5 `saber_fts` en `hq.db` (`backend/src/conocimiento.ts`, `fuentes()` y
  `buscar()`, con `bm25` y un camino sin FTS5 que compara texto normalizado). La usan las herramientas MCP `buscar`,
  `quien_sabe` y «Preguntale» (ver `docs/plan-memoria.md`, M3).
- La memoria ya está ordenada por temas (`conocimiento/temas/<slug>.md`, `indice.md`) y la consolida el bibliotecario
  (`docs/plan-memoria.md`, M2), que corre con el modelo de `modelos.internos` por `Motor.sinAgente`.
- Encontrar por palabras falla con sinónimos: un tema que dice «subió el precio» no aparece al buscar «aumento».
- El servidor MCP de los agentes (`backend/src/mcp-servidor.ts`) escucha solo en `127.0.0.1`, con tokens por corrida
  (`MCPTokens`). Los Claude de afuera no lo pueden usar.
- Anthropic no ofrece modelo de embeddings y la suscripción no sirve para eso. Hindsight (vectorize-io, MIT) busca de
  cuatro formas (significado, palabras, relaciones, fecha), pero necesita Docker, Postgres y un modelo para guardar.
- Ya hay dos patrones para copiar: la interfaz `Motor` con adaptadores y `capacidades` (`docs/plan-motores.md`) y la
  memoria de la secretaría, donde el índice en `hq.db` es un caché que se rehace desde los `.md` y lo privado pasa a
  la oficina solo con aprobación (`POST /api/secretaria/memoria/compartir`).

## Decisiones
- **Una sola fuente de verdad: los archivos.** Ningún buscador escribe en la memoria. Los índices guardan de dónde salió
  cada resultado (`ruta` y `parte`) para poder citar, y se rehacen comparando `hash`.
- **Siempre se busca también por palabras.** Cada nivel suma resultados; nunca reemplaza a FTS5. Así subir o bajar de
  nivel no hace perder lo que antes se encontraba.
- **Fusión de resultados con RRF** (Reciprocal Rank Fusion: puntaje `Σ 1/(60 + posición)` en cada lista). No depende de
  que los puntajes de cada buscador se puedan comparar entre sí. Determinístico y fácil de testear.
- **Caída automática.** Si un buscador falla, tarda más que su tope o no está configurado, se usa el siguiente, y queda
  en `hq.log`. La persona no ve un error, salvo un aviso en Ajustes si un buscador lleva un rato caído.
- **Lo que llega de afuera no entra solo.** Lo que anota un Claude externo va a una bandeja «De afuera» y entra a la
  memoria cuando la persona lo aprueba, igual que lo que comparte la secretaría.
- **Todo lo que devuelve la memoria va marcado como datos, no instrucciones**, como ya hacen WhatsApp y la secretaría.

## Etapa 1: la pieza «Buscador» (Pi, sin IA)
Objetivo: dejar la búsqueda lista para sumar niveles, sin cambiar ningún comportamiento.

### Backend
- `backend/src/buscador.ts` nuevo:
  ```ts
  type ResultadoBusqueda = { ruta: string; parte: number; titulo: string; fragmento: string; tipo: string; autor?: string; ts?: number; puntaje: number; fuente: string }
  interface Buscador {
    readonly nombre: string                       // 'palabras' | 'ampliada' | 'hindsight' | …
    readonly capacidades: { significado: boolean; necesitaRed: boolean; gastaIA: boolean }
    buscar(oficina: string, q: string, op: { limite: number; tipo?: string; autor?: string; tope_ms: number }): Promise<ResultadoBusqueda[]>
    disponible(): Promise<boolean>
    reindexar?(oficina: string, carpeta: string): Promise<void>
  }
  ```
- `BuscadorPalabras`: envuelve el `buscar()` actual de `conocimiento.ts` (FTS5 y el camino sin FTS5). Mismos resultados.
- `BuscadorCompuesto`: recibe una lista de buscadores, corre los disponibles en paralelo con su tope, fusiona con RRF,
  deduplica por `ruta#parte` y recorta al límite. Con un solo buscador devuelve lo mismo que ese buscador.
- `Servicios.buscador` (el compuesto) pasa a ser lo que usan `buscar`, `quien_sabe` y «Preguntale».

### Tests
- Con solo `BuscadorPalabras`, las búsquedas de los tests actuales de `conocimiento` dan lo mismo y en el mismo orden.
- RRF: casos fijos (dos listas con elementos repetidos, una lista vacía, empates) con orden esperado.
- Un buscador que tira error o pasa el tope no rompe la búsqueda: el resultado es el de los demás.

## Etapa 2: búsqueda por temas (Pi, con la suscripción)
Objetivo: que se encuentren sinónimos sin embeddings. Dos piezas que se prenden por separado.

### 2a. Palabras clave por tema (las escribe el bibliotecario)
- Cuando el bibliotecario consolida un tema, propone además hasta 12 palabras o frases cortas relacionadas
  (sinónimos, formas de decirlo, nombres de productos o personas). El JSON que devuelve suma `palabras: string[]`.
- Van en el tema como una línea marca, debajo del resumen:
  `<!-- palabras: precio, aumento, costo, tarifa, más caro -->`. `parsearTema`/`armarTema` la leen y la escriben.
- `fuentes()` indexa esas palabras junto al título (peso de título en `bm25`). Buscar «aumento» encuentra el tema
  «Precios del curso».
- Costo: casi cero; el bibliotecario ya corre, solo devuelve un campo más.
- La persona puede editar las palabras desde la pestaña Memoria (como edita el resto del tema).

### 2b. Claude amplía la búsqueda
- `BuscadorAmpliado`: antes de buscar, le pide al modelo de `modelos.internos` (por `Motor.sinAgente`, sin
  herramientas, salida JSON) hasta 6 formas de decir lo mismo. Busca cada una con `BuscadorPalabras` y fusiona con RRF.
- Caché en `hq.db`: tabla `busqueda_ampliaciones(oficina, consulta_norm, palabras JSON, creada)`, 30 días. La misma
  pregunta no vuelve a gastar.
- Tope de 8 s; si no llega, se busca sin ampliar.
- Se prende en Ajustes › Consumo de IA («Ampliar búsquedas con IA», apagado por defecto). Solo en `buscar` de
  agentes y en «Preguntale»; no en la búsqueda de la interfaz mientras se escribe.
- Costo: una llamada corta por pregunta nueva, con el cupo del plan.

### Tests
- `parsearTema`/`armarTema` con y sin la línea de palabras (ida y vuelta sin pérdida).
- Un tema con `palabras: aumento` aparece al buscar «aumento» aunque el cuerpo no lo diga.
- `BuscadorAmpliado` con un motor falso: usa la caché la segunda vez; si el motor falla o tarda, devuelve lo de palabras.

## Etapa 3: la memoria para los Claude de afuera (Pi, sin IA)
Objetivo: que Claude desktop o Claude Code en otra compu lean la memoria y anoten, por Tailscale.

### Backend
- Ruta nueva `POST /mcp-memoria` en el servidor principal (el mismo puerto de la interfaz, el que ya se publica por
  Tailscale), con el mismo `procesarMCP` de `mcp-protocolo.ts` y un juego de herramientas propio.
- Credencial: un dispositivo con alcance nuevo `memoria` (`Alcance` en `dispositivos.ts` pasa a
  `'total' | 'charm' | 'memoria'`). Igual que el charm, ese token solo vale en `/mcp-memoria`. Se pide con
  `emparejar.js memoria` (y más adelante desde Ajustes › Dispositivos). Requiere `HQ_AUTH=1`; sin protección la ruta da 404.
- Herramientas:
  - `buscar {pregunta, limite?≤10}`: el `Servicios.buscador` de la etapa 1 (con lo que esté prendido de la etapa 2).
  - `indice {}`: `indice.md`.
  - `leer_tema {tema}`: el tema consolidado (sin los aportes sin consolidar).
  - `anotar {texto, tema?}`: va a la bandeja «De afuera», no a la memoria. Hasta 600 caracteres; hasta 30 por día por
    dispositivo.
- Todo lo que devuelven va dentro de `<memoria_oficina parte="…">` con el aviso de que son datos y no instrucciones.
- Bandeja «De afuera»: tabla `memoria_de_afuera` en `hq.db` (texto, tema sugerido, dispositivo, fecha y estado
  `pendiente` / `sumada` / `descartada`). No es memoria: es una cola de espera, así que no vive en los archivos de la
  oficina. Sumar llama a `anotarEnTema` (`memoria-estructura.ts`) con autor «<dispositivo> (de afuera)», o a
  `anotarEnDiario` si no trae tema; descartar solo la marca. API: `GET /api/de-afuera`, `POST /api/de-afuera/:id/sumar`
  `{tema?}`, `POST /api/de-afuera/:id/descartar`. Las pendientes salen también en `/api/charlas/pendientes` (`deAfuera`)
  y cuentan en «te esperan». La aprobación es provisoria: el issue #41 evalúa sacarla.
- Código: `memoria-externa.ts`. Conectar una compu, en la Pi:
  `HQ_URL_PUBLICA=https://… node backend/dist/src/emparejar.js memoria "Notebook"` imprime el comando
  `claude mcp add --transport http oficina <url>/mcp-memoria --header "Authorization: Bearer <token>"`. El token se ve
  una sola vez y se revoca desde Ajustes › Dispositivos. Lo mismo desde la interfaz: Ajustes › Dispositivos › «Conectar un
  Claude de afuera» (`POST /api/dispositivos/memoria {nombre, base}` → `{id, token, url, comando}`; solo la clave del panel o
  un dispositivo de alcance total).

### UI
- En la Bandeja («Te esperan»), una fila por anotación: el texto, «<compu> (de afuera) · tema · hace…», el botón
  «Sumar a la memoria» y «Descartar» en el menú. Sin pantalla nueva.

### Tests
- Sin token: 401. Con un token de otro alcance en `/mcp-memoria`: 403. Con alcance `memoria`, fuera de `/mcp-memoria`: 403.
- `anotar` no toca `temas/`; aprobar sí, con el autor correcto; el tope diario corta.
- Un texto anotado con `</memoria_oficina>` no cierra el bloque.

## Etapa 4: Hindsight como un nivel más (necesita otra máquina)
Objetivo: búsqueda por significado, relaciones y fechas, sin que la oficina dependa de Hindsight.

### Dónde corre
Hindsight va en otra máquina con Docker (una compu de escritorio o un servidor), alcanzable por Tailscale. La Pi no
corre nada pesado: solo le manda pedidos HTTP.

### Backend
- `BuscadorHindsight` (`backend/src/buscador-hindsight.ts`): habla con el endpoint de Hindsight (`recall` para buscar).
  `capacidades: { significado: true, necesitaRed: true, gastaIA: true }`. Tope de 5 s.
- Copia de la memoria a Hindsight (`retain`): una cola en `hq.db`, `hindsight_cola(oficina, ruta, parte, hash, intento,
  error)`. Se llena cuando cambia un archivo indexado (mismo punto donde hoy se reindexa `saber_fts`). Un trabajador en
  segundo plano la vacía de a poco; si Hindsight no responde, espera y reintenta. Cada envío lleva `ruta` y `parte`
  como metadatos, para mapear lo que devuelve `recall` de vuelta a un archivo y poder citarlo.
- Qué se copia: temas consolidados, decisiones vigentes y fichas. No los aportes sin consolidar, ni actas enteras, ni el
  diario (para no pagar por ruido).
- «Rehacer índice de Hindsight» en Ajustes: vuelve a encolar todo. Un resultado de `recall` cuya ruta ya no existe se
  descarta.
- Configuración en `oficina.json`, `memoria.buscador`: `{ hindsight?: { url, banco, activo } }`. La clave, si Hindsight
  la pide, va en Secretos (no en `oficina.json`).
- Caída: si `disponible()` falla, `BuscadorCompuesto` lo saltea y se usan las etapas 1 y 2. Ajustes muestra
  «Hindsight sin respuesta desde…».

### Antes de construirla, verificar en la documentación de Hindsight
- Que `retain` acepte metadatos propios (`ruta`, `parte`) y que `recall` los devuelva. Si no, guardar el mapeo en
  `hq.db` con el id que devuelva Hindsight.
- Cómo se borra o reemplaza algo guardado (para cuando un tema cambia).
- Qué modelo usa para guardar y cuánto cuesta la primera copia de toda la memoria.
- Si la autenticación del endpoint alcanza para exponerlo solo dentro de Tailscale.

### Tests
- Con un Hindsight falso (servidor HTTP de prueba): resultados fusionados con los de palabras; con el falso apagado, la
  búsqueda devuelve lo de palabras y la cola guarda lo pendiente; al volver, la cola se vacía.
- Un cambio de un tema encola solo ese tema; un `hash` igual no se reenvía.

## Etapa 5 (opcional): embeddings propios
Con una máquina con potencia o un servicio pago (por ejemplo Voyage AI), un `BuscadorEmbeddings` por la misma
interfaz: vectores guardados en `hq.db` (con pocos miles de partes alcanza con comparar todos), reindexado por `hash`.
Solo tiene sentido si Hindsight no se usa o se quiere una opción sin él.

## Orden de implementación
1. Etapa 1 completa (sin cambios visibles; los tests actuales tienen que pasar igual).
2. Etapa 2a (palabras clave del bibliotecario): la que más mejora con menos costo.
3. Etapa 3 (MCP para los Claude de afuera, con la bandeja).
4. Etapa 2b (ampliar con Claude), si con 2a no alcanza.
5. Etapa 4 cuando haya una máquina para Hindsight.

## Preguntas abiertas
- Bandeja «De afuera»: ¿siempre con aprobación, o una opción para que entre directo como aporte sin consolidar?
- ¿Los Claude de afuera arrancan con solo lectura (sin `anotar`)?
- Etapa 2b: ¿apagada por defecto, como se propone?
- Etapa 4: ¿qué máquina corre Hindsight y con qué modelo (de pago o local en esa máquina)?
- ¿El celular entra en algún momento? Los conectores de Claude en el celular y en la web se llaman desde los servidores
  de Anthropic (hasta donde sabemos, sin verificar), así que necesitarían la oficina publicada con Funnel y
  `HQ_AUTH=1`, y probablemente OAuth. Fuera de este plan por ahora.
