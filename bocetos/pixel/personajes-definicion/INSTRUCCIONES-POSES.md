# Instrucciones: poses y animaciones para los personajes de la oficina

Te paso dos archivos de referencia:
- **la imagen de la chica** (una grande y seis variantes): es **el estilo** que hay que respetar;
- **`piezas-tanda1.js`**: la chica **parada de frente**, ya separada en piezas con el formato que necesito (está explicado abajo).

Necesito **todas las demás posiciones que usa la oficina**: sentado, caminando, etc. Lo más importante:

> **Cada cuadro tiene que estar redibujado.** No sirve tomar la pierna parada y correrla, cortarla o inclinarla: queda finita,
> escalonada y se nota que es la misma pieza torcida. Una pierna sentada tiene el muslo acortado por la perspectiva y la rodilla
> doblada; una pierna que camina cambia de forma en cada cuadro (talón apoyado, rodilla doblada, pie despegado, punta empujando).
> Dibujala como la dibujaría un animador de pixel art: forma, volumen, pliegues del pantalón y sombras nuevas en cada posición.

---

## 1. Estilo (igual que la imagen)

- Personaje parado de unos 70 px de alto, 1 letra = 1 pixel, fondo transparente ('.').
- Contorno oscuro, luz desde arriba a la izquierda, sombras frías y luces cálidas, pliegues en la ropa.
- Cara **sin boca y sin nariz**, ojos de 2×2.
- Sin el halo gris de la imagen.

## 2. Formato (el mismo de `piezas-tanda1.js`)

- **Lienzo de 32 × 80** para todo.
- Punto de apoyo: **parado y caminando**, el piso entre los pies cae en **x = 16, y = 76**. **Sentado**, el centro del asiento
  (donde apoya la cola) cae en **x = 16, y = 60**.
- **La silla, el sillón y el escritorio no se dibujan**: los pone la oficina. Sentado, el personaje queda "en el aire", a la altura
  de una silla de oficina. Hay que dibujarlo entero aunque después el escritorio o el respaldo tapen una parte.
- **Una letra por material y por tono**, de más oscuro a más claro, nunca compartidas entre materiales (así se cambian los colores):

| Material | Letras |
|---|---|
| Contorno (común) | `0 1` |
| Piel | `a b c d e` |
| Pelo (y barba, cejas) | `f g h i j k` |
| Ojos | `l m` |
| Prenda de arriba | `n o p q r` |
| Prenda de arriba, color secundario (remera de abajo, puños) | `s t u v` |
| Prenda de abajo | `w x y z A` |
| Calzado | `B C D E` |
| Suela | `F G` |
| Accesorio | `H I J K` |
| Blanco o metal fijo | `L M` |
| Sombra del piso | `N` |

- **Piezas por capas**, que se superponen en este orden (de atrás para adelante):
  sombra · pelo de atrás · brazo lejano + manga lejana · piernas + prenda de abajo · calzado · torso + prenda de arriba ·
  accesorio de cintura · brazo cercano + manga cercana · cabeza · pelo de adelante.
- Nombre de cada pieza: `pose/cuadro/tipo/variante/capa[/cuerpo]`. Por ejemplo `caminar-frente/3/abajo/jean/mujer`.

## 3. Direcciones

La oficina usa dos direcciones; la otra mitad la saca espejando:
- **de frente**: en diagonal, mirando hacia abajo y a un costado (como la chica de la imagen);
- **de espalda**: en diagonal, mirando hacia arriba y al mismo costado (se ve la nuca y la espalda; la cara no se ve).

## 4. Las poses

Ordenadas por prioridad. "Cuadros" es la cantidad de dibujos distintos de la animación.

| # | Pose | Direcciones | Cuadros | Qué se ve |
|---|---|---|---|---|
| 1 | **Sentado tipeando** | frente y espalda | 2 | Sentado en silla de oficina, espalda derecha, antebrazos hacia adelante con las manos sobre un teclado imaginario. Los cuadros alternan qué mano baja. Es lo que más se ve en la oficina. |
| 2 | **Caminando** | frente y espalda | 6 | Ciclo completo: (1) apoyo: pierna de adelante estirada tocando con el talón, la de atrás empujando con la punta; (2) baja: el cuerpo baja 1 px y la pierna de adelante recibe el peso; (3) paso: la de atrás pasa por debajo con la rodilla doblada y el pie levantado, y el cuerpo sube 1 px; (4 a 6) lo mismo con la otra pierna. Los brazos se balancean al revés que las piernas. |
| 3 | **Parado quieto** | frente (ya está) y espalda | 2 | Postura relajada. El segundo cuadro respira: hombros y cabeza 1 px abajo. |
| 4 | **Sentado quieto** | frente y espalda | 1 | Sentado relajado, manos sobre los muslos. |
| 5 | **Sentado pensando** | frente | 2 | Una mano en el mentón, codo apoyado; la otra sobre el escritorio. El segundo cuadro mueve apenas la cabeza. |
| 6 | **Sentado con las manos en la cabeza** (algo salió mal) | frente y espalda | 2 | Las dos manos agarrándose la cabeza. Los cuadros se mueven 1 px de costado (la oficina la sacude). |
| 7 | **Dormido** | frente y espalda | 2 | Sentado, cabeza caída hacia adelante y de costado, brazos sueltos. El segundo cuadro sube y baja la cabeza al respirar. Se usa en silla y en sillón (el sillón es más bajo, pero el apoyo es el mismo). |
| 8 | **Parado hablando** | frente | 4 | Gestos con la mano cercana: sube, se abre, baja. La otra mano queda al costado. |
| 9 | **Sentado hablando** (reunión) | frente y espalda | 4 | Como el 8, pero sentado. |
| 10 | **Parado con tablet** | frente | 2 | Sostiene una tablet con una mano a la altura del pecho y la toca con la otra; el segundo cuadro baja el dedo. |

## 5. Qué hay que redibujar y qué se puede reusar

En cada pose y cada cuadro se entregan **solo las piezas que cambian**; las demás se toman de la pose parado de frente o de espalda:

- **Sentado** (poses 1, 4, 5, 6, 7, 9): piernas, prenda de abajo y calzado **redibujados en posición sentada** (muslos hacia adelante y
  acortados, rodillas dobladas, canillas para abajo, pies apoyados). El torso baja hasta el asiento. Los brazos y las mangas se
  redibujan en cada cuadro. Cabeza y pelo se pueden reusar, salvo en el 7 (dormido) y el 6 (manos en la cabeza), donde el pelo de
  adelante puede cambiar.
- **Caminando** (pose 2): piernas, prenda de abajo, calzado, brazos, mangas y accesorio de cintura **redibujados en cada cuadro**.
  Cabeza, pelo y torso se reusan; indicá por cuadro cuántos pixeles sube o baja esa parte de arriba.
- **De espalda**: todo es nuevo (nuca, pelo de atrás tapando la cabeza, espalda de la prenda, bolsillos del jean, talones).
- La **sombra del piso** cambia en caminar (se estira con el paso) y desaparece sentado.

Si en algún cuadro conviene redibujar una pieza que en teoría se reusa (por ejemplo el torso girando al caminar), redibujala:
manda que se vea bien.

## 6. Cuerpos y piezas

Todo lo anterior hace falta **para los dos cuerpos**: **mujer** (como la chica) y **varón** (hombros más anchos, sin busto, cintura
recta, cuello más grueso, mandíbula más cuadrada).

Para empezar alcanza con estas piezas, que ya existen paradas de frente (y las del varón equivalentes):
- peinados: cola de caballo, suelto;
- arriba: remera, camisa abierta con remera abajo;
- abajo: jean arremangado;
- calzado: zapatillas;
- accesorio: campera atada a la cintura.

Después se suman más (bob, corto, rulos, rodete, rapado; camisa, buzo, campera, saco, vestido; pantalón, calza, pollera, short;
zapatos, botas; anteojos, barba, gorra, auriculares), siempre en todas las poses.

## 7. Entrega

Un archivo JavaScript con el mismo formato de `piezas-tanda1.js`, más una lista de cuánto sube o baja la parte de arriba en las poses
que la reusan:

```js
const PIEZAS = {
  lienzo: { ancho: 32, alto: 80, apoyo: { x: 16, y: 76 }, apoyoSentado: { x: 16, y: 60 } },
  materiales: { /* igual que la tanda 1 */ },
  paleta: { /* igual que la tanda 1 */ },
  subeBaja: { 'caminar-frente': [0, 1, -1, 0, 1, -1], 'caminar-espalda': [0, 1, -1, 0, 1, -1] },
  piezas: {
    'sentado-tipeando-frente/1/cuerpo/mujer/piernas': [ /* 80 filas de 32 */ ],
    'sentado-tipeando-frente/1/abajo/jean/mujer': [ /* ... */ ],
    // ...
  },
};
```

Si es mucho para una sola vez, entregá por partes **en el orden de la tabla**, empezando por las poses 1 y 2 con la mujer.

---

# Tanda 3: de espalda (lo más urgente)

La tanda 2 funciona muy bien en la oficina: caminar y sentado tipeando se ven en movimiento de verdad. Pero en la oficina **la mitad
de los personajes mira hacia el fondo**: los que se sientan del otro lado del escritorio, de espaldas a nosotros, y los que caminan
hacia arriba. Hoy esos no tienen piezas y quedan mal (una persona "sentada de frente" con el respaldo de la silla adelante).

Necesito **las mismas tres poses, vistas de espalda**, para mujer y varón:

| Pose | Cuadros | Nombre |
|---|---|---|
| Parado de espalda | 1 | `parado-espalda/...` |
| Caminando de espalda | 6 | `caminar-espalda/1` a `/6` |
| Sentado tipeando de espalda | 2 | `sentado-tipeando-espalda/1` y `/2` |

**Dirección:** la misma diagonal que las de frente, pero dada vuelta: la figura de frente mira hacia abajo y a la izquierda, así que
la de espalda mira **hacia arriba y a la izquierda**. Se ve la nuca, la espalda y apenas el perfil de la mejilla. La cara no se ve.

**Qué se ve de espalda (todo redibujado, nada espejado de la vista de frente):**
- **Cabeza y pelo:** la nuca. La cola de caballo cae por el centro de la espalda. El suelto tapa la nuca y los hombros. En los cortos se
  ve el corte de la nuca y las orejas desde atrás.
- **Prendas:** la espalda de la remera y del buzo (con la capucha caída). La camisa abierta de espalda es una camisa cerrada, con el
  cuello y el pliegue central. El jean con los bolsillos de atrás y el short igual.
- **Zapatillas:** se ven los talones y la suela de atrás.
- **Caminando:** el mismo ciclo de 6 cuadros (apoyo, baja, paso), con las piernas redibujadas en cada cuadro y el talón que se levanta.
- **Sentado tipeando:** espalda derecha y codos un poco hacia afuera. Las manos quedan adelante y casi no se ven. Las piernas asoman a
  los costados del asiento. Hay que dibujarlo entero aunque después el respaldo de la silla tape la parte de abajo de la espalda.

**Piezas:** las mismas que ya existen de frente:
- peinados: cola, suelto, corto, rapado, pelado con costados;
- arriba: remera, buzo y camisa abierta (solo mujer);
- abajo: jean, pantalón y short;
- calzado: zapatillas;
- accesorio: la campera atada.

Barba y bigote no hacen falta, porque de espalda no se ven.

**Y una corrección de la tanda 2:** la **campera atada en sentado tipeando (de frente)**. Hoy se reusa la de parado y queda flotando
sobre la falda. Hay que redibujarla sentada: las mangas anudadas sobre los muslos y el resto colgando a los costados del asiento.

**Formato:** el mismo de las tandas anteriores. En `armar`, las piezas que se reusan tienen que salir de **`parado-espalda`** cuando la
pose es de espalda; hoy salen siempre de `parado-frente`. Sumá también en `subeBaja` las entradas de `caminar-espalda` y
`sentado-tipeando-espalda`.
