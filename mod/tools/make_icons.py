#!/usr/bin/env python3
"""Genera los iconos del chat de voz (hexágonos) en src/main/resources/assets/nexvoz/textures/icon/.

Uso: python3 tools/make_icons.py   (necesita Pillow)
"""
import json
import math
import os
from PIL import Image, ImageDraw

SIZE = 32          # tamaño final
SS = 8             # supermuestreo para bordes suaves
S = SIZE * SS
OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'main', 'resources', 'assets', 'nexvoz', 'textures', 'icon')


def hexagon(cx, cy, r):
    # Hexágono con un vértice arriba.
    return [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in range(-90, 270, 60)]


def u(v):
    return v * SS


def base(fill, rim, inner_glow=None):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = S / 2
    d.polygon(hexagon(c, c, u(15.6)), fill=(0, 0, 0, 150))          # contorno oscuro (se lee sobre cualquier fondo)
    d.polygon(hexagon(c, c, u(14.4)), fill=rim)                      # borde claro
    d.polygon(hexagon(c, c, u(12.4)), fill=fill)                     # relleno
    if inner_glow:
        d.polygon(hexagon(c, c - u(2.2), u(8.5)), fill=inner_glow)   # brillo superior suave
        d.polygon(hexagon(c, c + u(1.2), u(10.4)), fill=fill)
    return img, d


def bars(d, color, heights=(7, 13, 7)):
    w, gap = u(3), u(2.2)
    total = 3 * w + 2 * gap
    x = S / 2 - total / 2
    for h in heights:
        hh = u(h)
        d.rounded_rectangle([x, S / 2 - hh / 2, x + w, S / 2 + hh / 2], radius=w / 2, fill=color)
        x += w + gap


def mic(d, color):
    c = S / 2
    d.rounded_rectangle([c - u(3), c - u(8.5), c + u(3), c + u(2.5)], radius=u(3), fill=color)
    d.arc([c - u(6), c - u(5), c + u(6), c + u(5.5)], start=0, end=180, fill=color, width=int(u(1.8)))
    d.rectangle([c - u(0.9), c + u(5), c + u(0.9), c + u(8)], fill=color)
    d.rounded_rectangle([c - u(4), c + u(7.2), c + u(4), c + u(8.8)], radius=u(0.8), fill=color)


def headphones(d, color):
    c = S / 2
    d.arc([c - u(7.5), c - u(8), c + u(7.5), c + u(7)], start=180, end=360, fill=color, width=int(u(2)))
    d.rounded_rectangle([c - u(8.2), c - u(1), c - u(4), c + u(7)], radius=u(1.5), fill=color)
    d.rounded_rectangle([c + u(4), c - u(1), c + u(8.2), c + u(7)], radius=u(1.5), fill=color)


def slash(d, color):
    a, b = (u(8.5), u(8.5)), (S - u(8.5), S - u(8.5))
    d.line([a, b], fill=(0, 0, 0, 200), width=int(u(4.2)))
    d.line([a, b], fill=color, width=int(u(2.4)))


def save(img, name):
    os.makedirs(OUT, exist_ok=True)
    img = img.resize((SIZE, SIZE), Image.LANCZOS)
    path = os.path.join(OUT, name + '.png')
    img.save(path)
    with open(path + '.mcmeta', 'w') as f:
        json.dump({'texture': {'blur': True, 'clamp': True}}, f)
    print('ok', path)


# Hablando: hexágono azul con barras de sonido blancas.
img, d = base(fill=(30, 136, 255, 255), rim=(150, 205, 255, 255), inner_glow=(64, 160, 255, 255))
bars(d, (255, 255, 255, 255))
save(img, 'speaking')

# Jugador silenciado por ti: hexágono gris con barras y una raya roja.
img, d = base(fill=(92, 99, 112, 255), rim=(170, 176, 186, 255))
bars(d, (225, 228, 234, 255))
slash(d, (255, 80, 80, 255))
save(img, 'muted')

# Tu micrófono silenciado: hexágono rojo con micrófono tachado.
img, d = base(fill=(214, 52, 62, 255), rim=(255, 150, 155, 255))
mic(d, (255, 255, 255, 255))
slash(d, (255, 255, 255, 255))
save(img, 'mic_off')

# Ensordecido: hexágono rojo oscuro con auriculares tachados.
img, d = base(fill=(150, 36, 52, 255), rim=(240, 120, 130, 255))
headphones(d, (255, 255, 255, 255))
slash(d, (255, 255, 255, 255))
save(img, 'deafened')

# Encima del nick: hexágonos lisos, sin símbolo.
img, d = base(fill=(30, 136, 255, 255), rim=(150, 205, 255, 255), inner_glow=(64, 160, 255, 255))
save(img, 'nametag_speaking')
img, d = base(fill=(92, 99, 112, 255), rim=(170, 176, 186, 255))
save(img, 'nametag_muted')

# Micrófono abierto en silencio (HUD tenue y lista del menú).
img, d = base(fill=(46, 58, 82, 255), rim=(120, 140, 175, 255))
mic(d, (220, 230, 245, 255))
save(img, 'idle')
