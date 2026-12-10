#!/usr/bin/env python3
"""Arma logo.h desde el ícono de la app (desktop/build/icono.svg, pixel art de 32 × 32) para la animación de arranque del charm:
   python3 herramientas/logo.py > logo.h
Todas las ventanas del ícono (las iluminadas, #fff3c4 y #f2d67e, y las apagadas, #4a4060) quedan apagadas en el dibujo y se
listan aparte, prendidas, en el orden en que se prenden (de abajo hacia arriba), para que el charm las vaya prendiendo a medida
que arranca. Las que en el ícono están apagadas se prenden como las otras: claras, con la esquina de abajo a la derecha amarilla."""
import os
import re

RAIZ = os.path.join(os.path.dirname(__file__), "..", "..", "..")
svg = open(os.path.join(RAIZ, "desktop", "build", "icono.svg")).read()
LUZ = {"#fff3c4", "#f2d67e", "#4a4060"}
APAGADA = "#4a4060"  # el color de las ventanas apagadas del mismo ícono

g = [[None] * 32 for _ in range(32)]
for x, y, w, h, f in re.findall(r'x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#\w+)"', svg):
    for j in range(int(h)):
        for i in range(int(w)):
            g[int(y) + j][int(x) + i] = f

# las ventanas: grupos de puntos de luz que se tocan
vistos, ventanas = set(), []
for y in range(32):
    for x in range(32):
        if g[y][x] in LUZ and (x, y) not in vistos:
            pila, grupo = [(x, y)], []
            vistos.add((x, y))
            while pila:
                a, b = pila.pop()
                grupo.append((a, b, g[b][a]))
                for c, d in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                    if 0 <= c < 32 and 0 <= d < 32 and (c, d) not in vistos and g[d][c] in LUZ:
                        vistos.add((c, d))
                        pila.append((c, d))
            grupo.sort()
            if any(c == APAGADA for _, _, c in grupo):   # una apagada: se prende clara, con la esquina de abajo a la derecha amarilla
                xm, ym = max(a for a, _, _ in grupo), max(b for _, b, _ in grupo)
                grupo = [(a, b, "#f2d67e" if (a, b) == (xm, ym) else "#fff3c4") for a, b, _ in grupo]
            ventanas.append(grupo)
# de abajo hacia arriba, alternando para que no se prendan en fila
ventanas.sort(key=lambda v: (-max(p[1] for p in v), min(p[0] for p in v)))
orden = []
for i in range(0, len(ventanas), 3):
    fila = ventanas[i:i + 3]
    orden += [fila[k] for k in (0, 2, 1) if k < len(fila)]

colores = []
def indice(c):
    if c not in colores:
        colores.append(c)
    return colores.index(c) + 1  # 0: transparente

puntos = [[0 if g[y][x] is None else indice(APAGADA if g[y][x] in LUZ else g[y][x]) for x in range(32)] for y in range(32)]
for v in orden:
    for p in v:
        indice(p[2])

def h565(c):
    r, gg, b = int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)
    return "0x%04x" % (((r >> 3) << 11) | ((gg >> 2) << 5) | (b >> 3))

print("// El ícono de la oficina en pixel (32 × 32) para la animación de arranque. Generado por herramientas/logo.py desde")
print("// desktop/build/icono.svg: no editar a mano.")
print("#pragma once")
print("#include <stdint.h>")
print("namespace charm {")
print("static const int LOGO_LADO = 32;")
print("static const uint16_t LOGO_COLORES[] = {0x0000, %s};   // RGB565; el 0 es transparente" % ", ".join(h565(c) for c in colores))
print("static const uint8_t LOGO_PUNTOS[LOGO_LADO * LOGO_LADO] = {")
for fila in puntos:
    print("  " + ",".join(str(v) for v in fila) + ",")
print("};")
print("/* Las ventanas, en el orden en que se prenden: cada punto de luz es x, y y su color (índice en LOGO_COLORES). */")
print("struct PuntoLuz { uint8_t x, y, color; };")
todos, inicio = [], []
for v in orden:
    inicio.append(len(todos))
    todos += v
print("static const PuntoLuz LOGO_LUCES[] = {")
for i, v in enumerate(orden):
    print("  " + " ".join("{%d,%d,%d}," % (p[0], p[1], indice(p[2])) for p in v) + "   // ventana %d" % (i + 1))
print("};")
print("static const int LOGO_VENTANAS = %d;" % len(orden))
print("static const uint8_t LOGO_VENTANA_DESDE[LOGO_VENTANAS + 1] = {%s};   // dónde empieza cada ventana en LOGO_LUCES" % ", ".join(str(i) for i in inicio + [len(todos)]))
print("}  // namespace charm")
