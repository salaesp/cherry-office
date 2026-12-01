# Pedido: piezas para armar personajes en el estilo de la chica

Me gusta mucho la hoja de la chica (la grande y las 6 variantes, con paleta indexada y mapas de letras). Necesito
**el mismo estilo, en el mismo formato**, pero separado en **piezas que se combinan**: así un programa arma muchas
personas distintas (cuerpo + peinado + ropa + calzado + accesorios) y cambia los colores de cada parte.

## 1. Reglas de estilo (iguales a la hoja de la chica)

- Mismo tamaño que las variantes chicas: personaje parado de unos 70 px de alto, 1 pixel = 1 letra.
- Contorno oscuro, luz desde arriba a la izquierda, sombras que tiran al frío y luces al cálido, pliegues en la ropa.
- Cara: **sin boca y sin nariz**, ojos de 2x2 como en la hoja.
- **Sin el halo gris** alrededor del personaje. Fondo transparente ('.').
- La sombra del piso va como **pieza aparte**.

## 2. Lienzo y alineación (lo más importante)

- Todas las piezas de una misma pose se dibujan en **el mismo lienzo de 32 de ancho x 80 de alto**.
- Punto de apoyo fijo: parado, el piso entre los pies cae en **x = 16, y = 76**. Sentado, el centro del asiento cae en **x = 16, y = 60**.
- Cada pieza ocupa solo sus pixeles; el resto es '.'. Si se superponen todas las piezas en el orden de la sección 4, tiene que quedar
  el personaje entero sin huecos ni corrimientos.
- Cada pieza trae su propio contorno.

## 3. Colores: una letra por material y por tono (para poder cambiar colores)

En la hoja actual, un mismo color se usa a veces en el pelo y en la camisa, o en el pelo y en la zapatilla; así no se puede
recolorear una parte sin tocar la otra. En las piezas nuevas **cada material tiene sus propias letras, nunca compartidas**:

| Material | Letras (de más oscuro a más claro) |
|---|---|
| Contorno (común a todo) | `0 1` |
| Piel | `a b c d e` |
| Pelo (incluye barba y cejas) | `f g h i j k` |
| Ojos | `l m` |
| Prenda de arriba, color principal | `n o p q r` |
| Prenda de arriba, color secundario (remera de abajo, puños, estampado) | `s t u v` |
| Prenda de abajo | `w x y z A` |
| Calzado | `B C D E` |
| Suela | `F G` |
| Accesorio | `H I J K` |
| Blanco o metal fijo (botones, cordones, brillo) | `L M` |
| Sombra del piso | `N` |

Pintá cada material con su rampa de ejemplo (la de la chica sirve: piel durazno, pelo castaño, camisa amarilla, jean). El programa
después reemplaza cada rampa por otro color manteniendo el tono.

## 4. Capas, en orden de atrás para adelante

1. sombra del piso
2. pelo de atrás (cola, pelo largo)
3. brazo lejano (piel) + manga lejana
4. piernas (piel) + prenda de abajo
5. calzado
6. torso (piel) + prenda de arriba (cuerpo de la prenda)
7. brazo cercano (piel) + manga cercana
8. cabeza (piel y ojos)
9. pelo de adelante, barba
10. accesorios de cabeza (anteojos, gorra, auriculares)

Por eso cada prenda de arriba se entrega en **3 capas**: manga lejana, cuerpo y manga cercana. Cada peinado, en **2 capas**:
atrás y adelante.

## 5. Cuerpos

- **Mujer** (como la chica de la hoja).
- **Varón**: hombros más anchos, sin busto, cintura recta, cuello un poco más grueso, mandíbula más cuadrada.
- (Más adelante: un cuerpo más ancho.)

El cuerpo base es la piel entera: cabeza sin pelo, cuello, torso, brazos y piernas. Las prendas van encima.

## 6. Poses, por etapas

Cada pieza tiene que existir en cada pose. La oficina usa dos direcciones: **de frente** (en diagonal, mirando abajo a la derecha,
como la hoja) y **de espalda** (mirando arriba a la derecha). La izquierda la sacamos espejando.

**Etapa 1 (primero esto):**
- parado de frente
- parado de espalda
- sentado de frente, tipeando (2 cuadros: manos arriba y abajo)
- sentado de espalda, tipeando (2 cuadros)

**Etapa 2:** caminando, 6 cuadros, de frente y de espalda.

**Etapa 3:** sentado pensando (mano en el mentón), sentado con las manos en la cabeza (error), sentado dormido (cabeza caída),
parado hablando (2 a 4 cuadros con gestos), parado mirando una tablet.

## 7. Catálogo de la primera tanda (etapa 1, para los dos cuerpos)

- **Peinados:** cola de caballo, suelto largo, bob, corto, rulos, rodete, rapado, pelado con costados.
- **Arriba:** remera, camisa abierta con remera abajo, camisa, buzo con capucha, campera, saco, vestido.
- **Abajo:** jean arremangado, pantalón, calza, pollera, short.
- **Calzado:** zapatillas, zapatos, botas.
- **Accesorios:** anteojos, barba, bigote, gorra, auriculares, campera atada a la cintura.

## 8. Formato de entrega

El mismo formato de la hoja de la chica, en un archivo JavaScript:

```js
const PIEZAS = {
  paleta: { '0': '#1f151d', '1': '#281312', a: '#...', /* ... una entrada por letra ... */ },
  piezas: {
    // nombre: pose/tipo/variante[/capa]
    'parado-frente/cuerpo/mujer':                 ['................................', /* 80 filas de 32 */],
    'parado-frente/pelo/cola/atras':              [ /* ... */ ],
    'parado-frente/pelo/cola/adelante':           [ /* ... */ ],
    'parado-frente/arriba/remera/manga-lejana':   [ /* ... */ ],
    'parado-frente/arriba/remera/cuerpo':         [ /* ... */ ],
    'parado-frente/arriba/remera/manga-cercana':  [ /* ... */ ],
    'parado-frente/abajo/jean':                   [ /* ... */ ],
    'parado-frente/calzado/zapatillas':           [ /* ... */ ],
    'parado-frente/sombra':                       [ /* ... */ ],
    // ...
  },
};
```

Si una pieza cambia entre mujer y varón (prendas de arriba, sobre todo), entregá las dos con el sufijo `/mujer` o `/varon`.

---

# Tanda 2: caminar (de frente, mujer)

Gracias por la tanda 1: encajan perfecto y el cambio de colores funciona. Ahora necesito **el ciclo de caminar de frente**,
**dibujado cuadro por cuadro** (no se consigue bien corriendo las piezas paradas: las piernas tienen que estar redibujadas en cada
posición, con la rodilla doblada, el pie despegado y los brazos balanceándose).

- **6 cuadros**, mismo lienzo de 32 × 80, mismo apoyo (x = 16, y = 76), mismas letras por material, misma dirección que la tanda 1.
  1. apoyo: la pierna de adelante estirada tocando con el talón, la de atrás estirada empujando con la punta
  2. baja: el cuerpo baja 1 pixel, la pierna de adelante recibe el peso
  3. paso: la pierna de atrás pasa por debajo con la rodilla doblada y el pie levantado; el cuerpo sube 1 pixel
  4 a 6. lo mismo con la otra pierna
- Los brazos se balancean al revés que las piernas.
- Solo hace falta redibujar **lo que cambia**. Para cada cuadro (`caminar-frente/1` a `caminar-frente/6`):
  - `cuerpo/mujer/piernas`, `cuerpo/mujer/brazo-cercano`, `cuerpo/mujer/brazo-lejano`
  - `abajo/jean/mujer`, `calzado/zapatillas`
  - las mangas de cada prenda que haya: `arriba/remera/manga-cercana/mujer`, `arriba/remera/manga-lejana/mujer` y las de `camisa-abierta`
  - `accesorio/campera-atada` (las mangas atadas se mueven con las piernas)
  - `sombra` (si cambia)
- La cabeza, el pelo y el torso con su prenda se reusan de la tanda 1. Indicá por cuadro **cuántos pixeles sube o baja** esa parte
  de arriba, en una lista aparte:

```js
const CAMINAR = {
  subeBaja: [0, 1, -1, 0, 1, -1],   // por cuadro: + baja, - sube (la parte de arriba: torso, cabeza, pelo)
  piezas: {
    'caminar-frente/1/cuerpo/mujer/piernas': [ /* 80 filas de 32 */ ],
    'caminar-frente/1/abajo/jean/mujer': [ /* ... */ ],
    // ...
  },
};
```
