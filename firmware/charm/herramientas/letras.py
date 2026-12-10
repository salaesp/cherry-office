#!/usr/bin/env python3
"""Genera letras.h: la letra Inter (licencia OFL 1.1, ver NOTICE.md) dibujada de antemano en los tamaños que usa el charm, con 16
tonos de gris por punto (4 bits), para que el texto se vea liso en la pantalla.

    python3 herramientas/letras.py [carpeta-de-Inter] > letras.h

Hace falta Python 3 con Pillow (pip install pillow) y los archivos Inter-Regular.otf / Inter-SemiBold.otf (en Debian/Ubuntu:
apt install fonts-inter; si no, https://rsms.me/inter/)."""
import sys
from PIL import ImageFont

CARPETA = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/inter'
TEXTO = [chr(c) for c in range(32, 127)] + list('¡¿áéíóúÁÉÍÓÚñÑüÜ°·«»‹›–—…‘’“”€✓')
DIGITOS = list('0123456789: ')

# nombre, archivo, tamaño en puntos de la pantalla, qué letras
LETRAS = [
    ('GUIA',    'Inter-SemiBold.otf', 12, TEXTO),     # lo que hace cada botón del costado, al lado del botón
    ('CHICA',   'Inter-Regular.otf',  15, TEXTO),     # lo secundario: aclaraciones, «1 de 3»
    ('MEDIA',   'Inter-Regular.otf',  17, TEXTO),     # bajadas y lo tuyo en la charla
    ('CUERPO',  'Inter-Regular.otf',  20, TEXTO),     # el texto para leer
    ('BOTON',   'Inter-SemiBold.otf', 19, TEXTO),     # los botones
    ('TITULO',  'Inter-SemiBold.otf', 24, TEXTO),     # el título de una tarjeta
    ('HORA',    'Inter-SemiBold.otf', 38, DIGITOS),   # la hora en Inicio
    ('ENORME',  'Inter-SemiBold.otf', 64, DIGITOS),   # el número para vincular y la hora del modo mesa
]

def una(nombre, archivo, tam, letras):
    f = ImageFont.truetype(f'{CARPETA}/{archivo}', tam)
    asc, desc = f.getmetrics()
    glifos, datos = [], bytearray()
    for ch in sorted(set(letras), key=ord):
        avance = round(f.getlength(ch))
        caja = f.getbbox(ch)                        # (x0, y0, x1, y1) desde el origen de arriba a la izquierda de la línea
        x0, y0, x1, y1 = caja
        w, h = max(0, x1 - x0), max(0, y1 - y0)
        off = len(datos)
        if w and h:
            m = f.getmask(ch, mode='L')
            mw, mh = m.size
            # getmask recorta a la tinta; su origen coincide con (x0, y0) de getbbox
            px = [[m.getpixel((x, y)) if x < mw and y < mh else 0 for x in range(w)] for y in range(h)]
            nib = []
            for fila in px:
                for v in fila: nib.append((v * 15 + 127) // 255)
            if len(nib) % 2: nib.append(0)
            for i in range(0, len(nib), 2): datos.append((nib[i] << 4) | nib[i + 1])
        glifos.append((ord(ch), w, h, x0, y0, avance, off))
    alto = asc + desc
    out = [f'// {nombre}: {archivo} a {tam} puntos ({len(glifos)} letras, {len(datos)} bytes)']
    out.append(f'static const uint8_t DATOS_{nombre}[] = {{')
    for i in range(0, len(datos), 24): out.append('  ' + ','.join(str(b) for b in datos[i:i + 24]) + ',')
    out.append('};')
    out.append(f'static const Glifo GLIFOS_{nombre}[] = {{')
    for g in glifos: out.append('  {%d,%d,%d,%d,%d,%d,%d},' % g)
    out.append('};')
    out.append(f'static const Letra {nombre} = {{GLIFOS_{nombre}, {len(glifos)}, DATOS_{nombre}, {asc}, {alto}}};')
    return '\n'.join(out)

ICONOS = {}   # código → (ancho, alto, función que dibuja en un lienzo 4 veces más grande)
from PIL import Image, ImageDraw
X = 4
def mic(d, w, h):
    d.rounded_rectangle([6*X, 0, 14*X, 14*X], radius=4*X, fill=255)
    d.arc([2*X, 4*X, 18*X, 19*X], 0, 180, fill=255, width=2*X)
    d.rectangle([9*X, 19*X, 11*X, 23*X], fill=255)
ICONOS[0xE000] = (20, 24, mic)
def colgar(d, w, h):
    d.chord([1*X, 0, 31*X, 22*X], 180, 360, fill=255)
    d.rounded_rectangle([0, 8*X, 9*X, 14*X], radius=2*X, fill=255)
    d.rounded_rectangle([23*X, 8*X, 32*X, 14*X], radius=2*X, fill=255)
    d.chord([7*X, 5*X, 25*X, 17*X], 180, 360, fill=0)
ICONOS[0xE001] = (32, 14, colgar)
def bluetooth(d, w, h):
    p = lambda x, y: (x*X, y*X)
    d.line([p(9, 11), p(25, 25), p(17, 32), p(17, 2), p(25, 9), p(9, 23)], fill=255, width=3*X, joint='curve')
ICONOS[0xE002] = (34, 34, bluetooth)
def parlante(d, w, h):
    d.polygon([(1*X, 7*X), (5*X, 7*X), (11*X, 2*X), (11*X, 18*X), (5*X, 13*X), (1*X, 13*X)], fill=255)
    d.arc([8*X, 5*X, 16*X, 15*X], -50, 50, fill=255, width=2*X)
    d.arc([8*X, 1*X, 20*X, 19*X], -50, 50, fill=255, width=2*X)
ICONOS[0xE003] = (20, 20, parlante)
def tuerca(d, w, h):
    import math
    c = 10*X
    for i in range(8):
        a = i * math.pi / 4
        x, y = c + math.cos(a) * 7.5*X, c + math.sin(a) * 7.5*X
        d.ellipse([x - 2.2*X, y - 2.2*X, x + 2.2*X, y + 2.2*X], fill=255)
    d.ellipse([c - 7*X, c - 7*X, c + 7*X, c + 7*X], fill=255)
    d.ellipse([c - 3*X, c - 3*X, c + 3*X, c + 3*X], fill=0)
ICONOS[0xE004] = (20, 20, tuerca)

def iconos():
    glifos, datos = [], bytearray()
    for cp, (w, h, dib) in sorted(ICONOS.items()):
        im = Image.new('L', (w * X, h * X), 0)
        dib(ImageDraw.Draw(im), w, h)
        im = im.resize((w, h), Image.LANCZOS)
        nib = [(im.getpixel((x, y)) * 15 + 127) // 255 for y in range(h) for x in range(w)]
        if len(nib) % 2: nib.append(0)
        off = len(datos)
        for i in range(0, len(nib), 2): datos.append((nib[i] << 4) | nib[i + 1])
        glifos.append((cp, w, h, 0, 0, w, off))
    out = ['// ICONOS: dibujados en herramientas/letras.py (micrófono, colgar, Bluetooth, parlante, tuerca)']
    out.append('static const uint8_t DATOS_ICONOS[] = {')
    for i in range(0, len(datos), 24): out.append('  ' + ','.join(str(b) for b in datos[i:i + 24]) + ',')
    out.append('};')
    out.append('static const Glifo GLIFOS_ICONOS[] = {')
    for g in glifos: out.append('  {%d,%d,%d,%d,%d,%d,%d},' % g)
    out.append('};')
    out.append(f'static const Letra ICONOS = {{GLIFOS_ICONOS, {len(glifos)}, DATOS_ICONOS, 0, 34}};')
    out.append('static const char32_t I_MIC = 0xE000, I_COLGAR = 0xE001, I_BLUETOOTH = 0xE002, I_PARLANTE = 0xE003, I_TUERCA = 0xE004;')
    return '\n'.join(out)

print('// Generado por herramientas/letras.py: no editar a mano. La letra es Inter (rsms.me/inter, licencia SIL OFL 1.1: NOTICE.md).')
print('#pragma once\n#include <stdint.h>\n\nnamespace charm {\n')
print('/* Una letra: cp = el carácter; w × h = su dibujo; x0, y0 = dónde empieza el dibujo respecto del punto de la línea donde va la')
print('   letra (y desde arriba de la línea); avance = cuánto se corre para la siguiente; off = dónde empieza su dibujo en los datos')
print('   (4 bits por punto, de a filas). */')
print('struct Glifo { uint32_t cp; uint8_t w, h; int8_t x0, y0; uint8_t avance; uint32_t off; };')
print('struct Letra { const Glifo* glifos; int cuantos; const uint8_t* datos; int base; int alto; };\n')
for l in LETRAS: print(una(*l)); print()
print(iconos()); print()
print('}  // namespace charm')
