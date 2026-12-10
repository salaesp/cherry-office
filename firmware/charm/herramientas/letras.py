#!/usr/bin/env python3
"""Genera letras.h: la letra Inter (licencia OFL 1.1, ver NOTICE.md) dibujada de antemano en los tamaños que usa el charm, con 16
tonos de gris por punto (4 bits), para que el texto se vea liso en la pantalla.

    python3 herramientas/letras.py [carpeta-de-Inter] > letras.h

Hace falta Python 3 con Pillow (pip install pillow) y los archivos Inter-Regular.otf / Inter-SemiBold.otf (en Debian/Ubuntu:
apt install fonts-inter; si no, https://rsms.me/inter/)."""
import re
import sys
from PIL import ImageFont

CARPETA = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/inter'
TEXTO = [chr(c) for c in range(32, 127)] + list('¡¿áéíóúÁÉÍÓÚñÑüÜ°·«»‹›–—…‘’“”€✓●')
DIGITOS = list('0123456789: ')

# nombre, archivo, tamaño en puntos de la pantalla, qué letras, cuánto se juntan las letras (en puntos; los relojes grandes, apretados)
LETRAS = [
    ('MINI',    'Inter-SemiBold.otf', 11, TEXTO, 0),   # los rótulos de sección en mayúsculas («TE ESPERA», «AGENDA»)
    ('GUIA',    'Inter-SemiBold.otf', 13, TEXTO, 0),   # las horas de la agenda, «Ahora», quién te necesita
    ('CHICA',   'Inter-Regular.otf',  14, TEXTO, 0),   # lo secundario: «hace 3 días», «Tocá para ver», lo tuyo en la charla
    ('MEDIA',   'Inter-Regular.otf',  15, TEXTO, 0),   # las filas de las listas y los subtítulos
    ('CUERPO',  'Inter-Regular.otf',  16, TEXTO, 0),   # el texto para leer (la charla)
    ('BOTON',   'Inter-SemiBold.otf', 15, TEXTO, 0),   # los botones
    ('ENCAB',   'Inter-SemiBold.otf', 17, TEXTO, 0),   # el título de cada pantalla («Charlas», «Estado»)
    ('TITULO',  'Inter-SemiBold.otf', 20, TEXTO, 0),   # el título de una tarjeta y los saludos
    ('HORA',    'Inter-SemiBold.otf', 32, DIGITOS, 1), # la hora con la pantalla casi apagada (un aviso)
    ('NUMERO',  'Inter-SemiBold.otf', 42, DIGITOS, 0), # el número para vincular
    ('RELOJ',   'Inter-SemiBold.otf', 48, DIGITOS, 2), # la hora en Inicio
    ('ENORME',  'Inter-SemiBold.otf', 52, DIGITOS, 2), # la hora del modo mesa
]

def una(nombre, archivo, tam, letras, junta):
    f = ImageFont.truetype(f'{CARPETA}/{archivo}', tam)
    asc, desc = f.getmetrics()
    glifos, datos = [], bytearray()
    for ch in sorted(set(letras), key=ord):
        avance = round(f.getlength(ch)) - (junta if ch != ' ' else 0)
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

# Los íconos: los mismos trazos que los bocetos (SVG de 24 × 24, como los de Lucide), dibujados acá con Pillow. Cada uno es una
# «letra» más de ICONOS, que se pinta del color que se quiera. Se dibujan 8 veces más grandes y se achican, para que queden lisos.
import math
from PIL import Image, ImageDraw
X = 8

def numeros(s):
    return [float(n) for n in re.findall(r'-?(?:\d+\.?\d*|\.\d+)', s)]

def trazos(d):
    """Un `d` de SVG → lista de polilíneas (listas de puntos) y si cada una se cierra. Entiende M L H V A C Z (y en minúscula)."""
    fichas = re.findall(r'[MmLlHhVvAaCcZz]|-?(?:\d+\.?\d*|\.\d+)', d)
    k, cmd, x, y, sx, sy = 0, None, 0.0, 0.0, 0.0, 0.0
    salida, actual = [], []
    def num():
        nonlocal k
        v = float(fichas[k]); k += 1; return v
    while k < len(fichas):
        if re.match(r'[A-Za-z]', fichas[k]): cmd = fichas[k]; k += 1
        rel = cmd.islower(); c = cmd.upper()
        if c == 'Z':
            if actual: salida.append((actual, True)); actual = []
            x, y = sx, sy
            continue
        if c == 'M':
            if actual: salida.append((actual, False))
            nx, ny = num(), num()
            x, y = (x + nx, y + ny) if rel else (nx, ny)
            sx, sy = x, y; actual = [(x, y)]
            cmd = 'l' if rel else 'L'                    # lo que sigue sin letra son líneas
        elif c == 'L':
            nx, ny = num(), num(); x, y = (x + nx, y + ny) if rel else (nx, ny); actual.append((x, y))
        elif c == 'H':
            n = num(); x = x + n if rel else n; actual.append((x, y))
        elif c == 'V':
            n = num(); y = y + n if rel else n; actual.append((x, y))
        elif c == 'C':
            p = [num() for _ in range(6)]
            if rel: p = [p[0] + x, p[1] + y, p[2] + x, p[3] + y, p[4] + x, p[5] + y]
            x0, y0 = x, y
            for t in [i / 16 for i in range(1, 17)]:
                u = 1 - t
                actual.append((u**3 * x0 + 3 * u * u * t * p[0] + 3 * u * t * t * p[2] + t**3 * p[4],
                               u**3 * y0 + 3 * u * u * t * p[1] + 3 * u * t * t * p[3] + t**3 * p[5]))
            x, y = p[4], p[5]
        elif c == 'A':
            rx, ry, rot, grande, barrido, nx, ny = [num() for _ in range(7)]
            if rel: nx, ny = x + nx, y + ny
            actual += arco(x, y, rx, ry, rot, grande, barrido, nx, ny)
            x, y = nx, ny
    if actual: salida.append((actual, False))
    return salida

def arco(x1, y1, rx, ry, rot, grande, barrido, x2, y2):
    """Un arco de SVG (de punto a punto) en puntos sueltos (la cuenta de la especificación de SVG, apéndice F.6)."""
    if rx == 0 or ry == 0: return [(x2, y2)]
    f = math.radians(rot); cf, sf = math.cos(f), math.sin(f)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cf * dx + sf * dy, -sf * dx + cf * dy
    rx, ry = abs(rx), abs(ry)
    l = x1p**2 / rx**2 + y1p**2 / ry**2
    if l > 1: rx, ry = rx * math.sqrt(l), ry * math.sqrt(l)
    num_ = rx**2 * ry**2 - rx**2 * y1p**2 - ry**2 * x1p**2
    co = math.sqrt(max(0, num_ / (rx**2 * y1p**2 + ry**2 * x1p**2)))
    if grande == barrido: co = -co
    cxp, cyp = co * rx * y1p / ry, -co * ry * x1p / rx
    cx, cy = cf * cxp - sf * cyp + (x1 + x2) / 2, sf * cxp + cf * cyp + (y1 + y2) / 2
    ang = lambda ux, uy: math.atan2(uy, ux)
    t1 = ang((x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((-x1p - cxp) / rx, (-y1p - cyp) / ry) - t1
    if barrido and dt < 0: dt += 2 * math.pi
    if not barrido and dt > 0: dt -= 2 * math.pi
    n = max(4, int(abs(dt) * 10))
    return [(cf * rx * math.cos(t1 + dt * i / n) - sf * ry * math.sin(t1 + dt * i / n) + cx,
             sf * rx * math.cos(t1 + dt * i / n) + cf * ry * math.sin(t1 + dt * i / n) + cy) for i in range(1, n + 1)]

def dibujar(d, elementos, tam, grosor):
    """Pinta los elementos ('path', d) · ('circle', cx, cy, r) · ('rect', x, y, w, h, rx), cada uno con 'trazo' o 'lleno', en un
    lienzo de tam × tam (el 24 del SVG pasa a tam puntos)."""
    e = tam * X / 24
    g = grosor * e
    for el in elementos:
        tipo, modo = el[0], el[-1]
        if tipo == 'circle':
            cx, cy, r = [v * e for v in el[1:4]]
            if modo == 'lleno': d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
            else: d.ellipse([cx - r - g / 2, cy - r - g / 2, cx + r + g / 2, cy + r + g / 2], outline=255, width=round(g))
        elif tipo == 'rect':
            x, y, w, h, rx = [v * e for v in el[1:6]]
            if modo == 'lleno': d.rounded_rectangle([x, y, x + w, y + h], radius=rx, fill=255)
            else: d.rounded_rectangle([x - g / 2, y - g / 2, x + w + g / 2, y + h + g / 2], radius=rx + g / 2, outline=255, width=round(g))
        else:
            for pts, cerrado in trazos(el[1]):
                p = [(px * e, py * e) for px, py in pts]
                if modo == 'lleno': d.polygon(p, fill=255); continue
                if cerrado: p = p + [p[0], p[1] if len(p) > 1 else p[0]]
                if len(p) > 1: d.line(p, fill=255, width=round(g), joint='curve')
                for q in (p[0], p[-1]): d.ellipse([q[0] - g / 2, q[1] - g / 2, q[0] + g / 2, q[1] + g / 2], fill=255)   # puntas redondas

def P(dd, modo='trazo'): return ('path', dd, modo)
def C(cx, cy, r, modo='trazo'): return ('circle', cx, cy, r, modo)
def R(x, y, w, h, rx, modo='trazo'): return ('rect', x, y, w, h, rx, modo)

# nombre, tamaño en puntos (cuadrado; o ancho × alto), grosor del trazo (en el 24 del SVG), elementos
LISTA = [
    ('MIC',        15, 2.2, [R(9, 3, 6, 11, 3), P('M5 11a7 7 0 0 0 14 0M12 18v3')]),
    ('APAGAR',     14, 2.2, [P('M12 3v8'), P('M6.3 6.8a8 8 0 1 0 11.4 0')]),
    ('VOLVER',     14, 2.2, [P('M9 7L4 12l5 5'), P('M4 12h11a5 5 0 0 1 0 10h-2')]),
    ('CRUZ',       14, 2.4, [P('M6 6l12 12M18 6L6 18')]),
    ('MANO',       15, 2.2, [P('M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3 15a1.5 1.5 0 0 1 2.5-1.6L8 16')]),
    ('COLGAR',     14, 0,   [P('M3 15.5c5-5 13-5 18 0l-2.5 2.5-3.5-1.5V14c-2.5-.8-4.5-.8-7 0v2.5L4.5 18z', 'lleno')]),
    ('TELEFONO',   13, 2,   [P('M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2')]),
    ('MAS',        13, 2.4, [P('M12 5v14M5 12h14')]),
    ('ABAJO',      10, 2.5, [P('M6 9l6 6 6-6')]),
    ('ARRIBA',     11, 2.5, [P('M6 15l6-6 6 6')]),
    ('DERECHA',    11, 2.5, [P('M9 6l6 6-6 6')]),
    ('WIFI',       12, 2.2, [P('M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0'), C(12, 19.5, 1.4, 'lleno')]),
    ('SOL',        15, 2,   [C(12, 12, 4), P('M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M5 19l1.4-1.4M17.6 6.4L19 5')]),
    ('PARLANTE',   15, 2,   [P('M4 9h4l5-4v14l-5-4H4z'), P('M16.5 8.5a5 5 0 0 1 0 7')]),
    ('LUNA',       14, 2,   [P('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z')]),
    ('CAMPANA',    13, 2,   [P('M6 16V11a6 6 0 0 1 12 0v5l2 2H4z'), P('M10 20a2 2 0 0 0 4 0')]),
    ('ARCHIVO',    14, 2,   [P('M6 3h8l4 4v14H6z'), P('M14 3v4h4')]),
    ('CELU',       13, 2.2, [R(7, 2, 10, 20, 2), P('M12 18h0')]),
    ('CALENDARIO', 13, 2,   [R(3, 5, 18, 16, 2), P('M3 10h18M8 3v4M16 3v4')]),
    ('TEMPORIZ',   11, 2.4, [C(12, 13, 8), P('M12 9v4l2 2M9 2h6')]),
    ('PULSO',      13, 2,   [P('M3 12h4l3-7 4 14 3-7h4')]),
    ('BOTONES',    14, 2,   [R(6, 3, 12, 18, 3), P('M20 8v3M20 14v2')]),
    ('RELOJ',      14, 2,   [C(12, 12, 8), P('M12 8v4l3 2')]),
    ('INFO',       14, 2,   [C(12, 12, 9), P('M12 11v5M12 8h0')]),
    ('COMPU',      13, 2,   [R(3, 4, 18, 12, 2), P('M8 20h8M12 16v4')]),
    ('CHAT',       13, 2,   [P('M4 20l1.5-4A8 8 0 1 1 8 18.5z')]),
    ('CLAUDE',     13, 2,   [C(12, 12, 9), P('M12 7v5l3 2')]),
    ('BLUETOOTH',  24, 2,   [P('M7 7l10 10-5 4V3l5 4L7 17')]),
    ('BAJAR',      20, 2.5, [P('M12 4v15M6 13l6 6 6-6')]),
    ('SUBIR',      20, 2.5, [P('M12 20V5M6 11l6-6 6 6')]),
    ('RAYO',       11, 0,   [P('M13 2L4 14h7l-1 8 9-12h-7z', 'lleno')]),
    ('TILDE',      10, 3,   [P('M5 12l5 5 9-10')]),
    ('FLECHA',     (39, 16), 4, [P('M4 20h84M72 6l16 14-16 14')]),   # la del recorrido: su dibujo es de 96 × 40
    ('FLECHA_IZQ', (39, 16), 4, [P('M92 20H8M24 6L8 20l16 14')]),    # la misma, para los botones a la izquierda
    # los de la barra de arriba de Inicio: chiquitos y del mismo alto los dos (el dibujo ocupa casi todo el cuadro)
    ('WIFI_CHICO', 12, 2.6, [P('M1.5 9a15.5 15.5 0 0 1 21 0M5 13a10.5 10.5 0 0 1 14 0M8.6 17a5 5 0 0 1 6.8 0'), C(12, 20.6, 1.9, 'lleno')]),
    ('BT_CHICO',   12, 2.3, [P('M6 7.5l11.5 9.5-5.5 4.5V2.5l5.5 4.5L6 16.5')]),
]

def iconos():
    glifos, datos, nombres = [], bytearray(), []
    for i, (nombre, tam, grosor, elementos) in enumerate(LISTA):
        cp = 0xE000 + i
        if isinstance(tam, tuple):
            w, h = tam
            im = Image.new('L', (96 * X, 40 * X), 0)
            dibujar(ImageDraw.Draw(im), elementos, 24, grosor)   # su dibujo, punto por punto (sin agrandar el 24 del SVG)
            im = im.resize((w, h), Image.LANCZOS)
        else:
            w = h = tam
            im = Image.new('L', (w * X, h * X), 0)
            dibujar(ImageDraw.Draw(im), elementos, tam, grosor)
            im = im.resize((w, h), Image.LANCZOS)
        nib = [(im.getpixel((x, y)) * 15 + 127) // 255 for y in range(h) for x in range(w)]
        if len(nib) % 2: nib.append(0)
        off = len(datos)
        for k in range(0, len(nib), 2): datos.append((nib[k] << 4) | nib[k + 1])
        glifos.append((cp, w, h, 0, 0, w, off))
        nombres.append(f'I_{nombre} = 0x{cp:X}')
    out = ['// ICONOS: los trazos de los bocetos, dibujados en herramientas/letras.py']
    out.append('static const uint8_t DATOS_ICONOS[] = {')
    for k in range(0, len(datos), 24): out.append('  ' + ','.join(str(b) for b in datos[k:k + 24]) + ',')
    out.append('};')
    out.append('static const Glifo GLIFOS_ICONOS[] = {')
    for g in glifos: out.append('  {%d,%d,%d,%d,%d,%d,%d},' % g)
    out.append('};')
    out.append(f'static const Letra ICONOS = {{GLIFOS_ICONOS, {len(glifos)}, DATOS_ICONOS, 0, 24}};')
    for k in range(0, len(nombres), 6): out.append('static const char32_t ' + ', '.join(nombres[k:k + 6]) + ';')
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
