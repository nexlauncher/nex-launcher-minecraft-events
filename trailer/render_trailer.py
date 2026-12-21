#!/usr/bin/env python3
"""Trailer del logo: las serpientes giran alrededor de la estrella hasta llegar
al medio y se van cada una por un lado.

Uso:
    python3 render_trailer.py logo-original.png trailer-serpientes.mp4
    python3 render_trailer.py logo-original.png prueba --preview 30,150,215   (PNG sueltos)

La imagen es el logo sobre fondo negro (estrella en el centro y las dos
serpientes formando un anillo). Si trae trazos de color dibujados encima, se
borran. El script separa la estrella y cada serpiente, las anima y genera un
MP4 1920x1080 a 60 fps con desenfoque de movimiento.
Necesita Python 3, Pillow, NumPy y ffmpeg.
"""
import argparse
import math
import subprocess
import sys

import numpy as np
from PIL import Image, ImageFile

ImageFile.LOAD_TRUNCATED_IMAGES = True

# ───────────────────────── Ajustes ─────────────────────────
W, H = 1920, 1080
FPS = 60
DUR = 8.0             # duración total (s)
S = 2.0               # escala de la imagen original en el vídeo
GAMMA = 2.2

T_FADE_IN = 0.6       # aparición desde negro
T_ORBIT0 = 0.9        # empiezan a girar
T_ORBIT = 2.6         # duración del giro (acelerando)
TURNS = 1             # vueltas completas antes de llegar al medio
EXIT_ANGLE = 90       # desde el medio siguen girando estos grados mientras se abren hacia su lado
T_FADE_OUT = 0.8      # fundido a negro final
SHUTTER = 0.6         # fracción del fotograma con desenfoque de movimiento
SHARPEN = 0.6         # nitidez extra al ampliar (0 = nada)

T_RELEASE = T_ORBIT0 + T_ORBIT          # llegan al medio y se sueltan


# ───────────────────────── Utilidades ─────────────────────────
def clamp01(x):
    return max(0.0, min(1.0, x))


def smoothstep(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)


def ease_out_cubic(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def mat_t(x, y):
    return np.array([[1, 0, x], [0, 1, y], [0, 0, 1]], float)


def mat_s(s):
    return np.array([[s, 0, 0], [0, s, 0], [0, 0, 1]], float)


def mat_r(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], float)


def gaussian_blur(img, sigma):
    """Desenfoque gaussiano separable (img float 2D)."""
    r = int(sigma * 3) + 1
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda v: np.convolve(v, k, mode="same"), 1, img)
    out = np.apply_along_axis(lambda v: np.convolve(v, k, mode="same"), 0, out)
    return out


def dilate(mask, n=1):
    m = mask.copy()
    for _ in range(n):
        p = np.pad(m, 1)
        m = (p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:])
    return m


def components(mask):
    """Etiqueta las zonas conectadas (4-vecinos) de una máscara."""
    h, w = mask.shape
    lab = np.where(mask, np.arange(1, h * w + 1).reshape(h, w), 0)
    big = h * w + 1
    while True:
        p = np.pad(np.where(lab > 0, lab, big), 1, constant_values=big)
        m = np.minimum.reduce([p[1:-1, 1:-1], p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]])
        new = np.where(mask, m, 0)
        if np.array_equal(new, lab):
            break
        lab = new
    ids = np.unique(lab[lab > 0])
    out = np.zeros_like(lab)
    for i, v in enumerate(ids, 1):
        out[lab == v] = i
    return out, len(ids)


# ───────────────────────── Piezas ─────────────────────────
class Sprite:
    """Una pieza recortada, ampliada a la escala S y en luz lineal."""

    def __init__(self, gray, x0, y0):
        self.x0, self.y0 = x0, y0
        h, w = gray.shape
        big = Image.fromarray(gray.astype(np.float32), "F").resize(
            (round(w * S), round(h * S)), Image.LANCZOS)
        b = np.asarray(big).astype(np.float64)
        if SHARPEN:
            b = b + SHARPEN * (b - gaussian_blur(b, 1.1 * S / 2))
        lin = np.clip(b, 0, 1) ** GAMMA
        self.lin = lin.astype(np.float32)
        self.img = Image.fromarray(self.lin, "F")
        g = np.clip(gray, 0, 1) ** GAMMA
        ys, xs = np.mgrid[0:h, 0:w]
        m = g.sum()
        self.cx = x0 + (g * xs).sum() / m
        self.cy = y0 + (g * ys).sum() / m
        on = gray > 0.05
        self.radius = float(np.sqrt(((xs[on] + x0 - self.cx) ** 2 +
                                     (ys[on] + y0 - self.cy) ** 2).max()))

    def draw(self, canvas, forward, gain=1.0):
        """forward: matriz 3x3 de coordenadas originales → pantalla."""
        f = forward @ mat_t(self.x0, self.y0) @ mat_s(1 / S)
        inv = np.linalg.inv(f)
        out = self.img.transform((W, H), Image.AFFINE, tuple(inv[0]) + tuple(inv[1]),
                                 resample=Image.BICUBIC)
        a = np.asarray(out)
        if gain != 1.0:
            a = a * gain
        np.maximum(canvas, a, out=canvas)


def load_pieces(path):
    rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float64) / 255.0
    g = rgb.mean(2)

    # Si es una captura, quedarse con la zona negra del logo.
    dark = g < 0.12
    rows = np.where(dark.mean(1) > 0.5)[0]
    if len(rows):
        rgb, g = rgb[rows[0]:rows[-1] + 1], g[rows[0]:rows[-1] + 1]
        cols = np.where((g < 0.12).mean(0) > 0.5)[0]
        rgb, g = rgb[:, cols[0]:cols[-1] + 1], g[:, cols[0]:cols[-1] + 1]
    h, w = g.shape

    # Borrar trazos de color dibujados a mano (el logo es gris).
    sat = rgb.max(2) - rgb.min(2)
    stroke = dilate(sat > 0.08, 2)

    # Quitar el degradado del fondo (fila a fila).
    elem = dilate(g > 0.12, 4) | stroke
    bg = np.zeros(h)
    for y in range(h):
        v = g[y][~elem[y]]
        bg[y] = np.median(v) if len(v) > 10 else np.nan
    idx = np.arange(h)
    ok = ~np.isnan(bg)
    bg = np.interp(idx, idx[ok], bg[ok])
    g = np.clip(g - bg[:, None] - 0.01, 0, 1) / (1 - bg[:, None])
    g[stroke] = 0

    # Núcleos de las piezas.
    lab, n = components(g > 0.25)
    areas = np.bincount(lab.ravel(), minlength=n + 1)
    ys, xs = np.mgrid[0:h, 0:w]
    pieces = []
    for i in range(1, n + 1):
        sel = lab == i
        if areas[i] < 40:
            continue
        if xs[sel].min() <= 2 or ys[sel].min() <= 2 or xs[sel].max() >= w - 3 or ys[sel].max() >= h - 3:
            continue  # borde del icono
        pieces.append((i, areas[i], xs[sel].mean(), ys[sel].mean()))
    if not pieces:
        sys.exit("No encontré el logo en la imagen")
    # la estrella es la pieza grande más cercana al centro del conjunto
    allx = np.average([p[2] for p in pieces], weights=[p[1] for p in pieces])
    ally = np.average([p[3] for p in pieces], weights=[p[1] for p in pieces])
    star_id = min((p for p in pieces if p[1] > 300),
                  key=lambda p: math.hypot(p[2] - allx, p[3] - ally))[0]
    st = lab == star_id
    ocx = (xs[st].min() + xs[st].max()) / 2
    ocy = (ys[st].min() + ys[st].max()) / 2

    # Las serpientes: el anillo se corta por los dos huecos entre ellas.
    # Se buscan los dos ángulos (separados ~180°) que no atraviesan ninguna pieza.
    ring = [p for p in pieces if p[0] != star_id and p[1] > 30]
    ang = np.arctan2(ys - ocy, xs - ocx)
    ring_mask = np.isin(lab, [p[0] for p in ring])
    best = None
    for a_deg in np.arange(0, 180, 0.5):
        cost = 0
        for a in (math.radians(a_deg), math.radians(a_deg + 180)):
            d = np.abs((ang - a + np.pi) % (2 * np.pi) - np.pi)
            cost += (ring_mask & (d < math.radians(2.5))).sum()
        if best is None or cost < best[0]:
            best = (cost, math.radians(a_deg))
    seam = best[1]

    def side(px, py):
        a = math.atan2(py - ocy, px - ocx)
        return ((a - seam) % (2 * math.pi)) < math.pi

    group = np.zeros((h, w), np.int8)       # 1 estrella, 2 y 3 serpientes
    group[st] = 1
    for p in ring:
        group[lab == p[0]] = 2 if side(p[2], p[3]) else 3

    # Repartir los bordes suaves y las piezas pequeñas a la pieza más cercana.
    soft = g > 0.015
    for _ in range(14):
        grown = group.copy()
        for k in (1, 2, 3):
            m = dilate(group == k, 1) & soft & (grown == 0)
            grown[m] = k
        group = grown

    def cut(k):
        m = group == k
        yy, xx = np.where(m)
        pad = 140 if k == 1 else 8   # la estrella lleva margen para el resplandor
        x0, x1 = xx.min() - pad, xx.max() + pad + 1
        y0, y1 = yy.min() - pad, yy.max() + pad + 1
        part = np.zeros((y1 - y0, x1 - x0))
        sy0, sx0 = max(0, y0), max(0, x0)
        sy1, sx1 = min(h, y1), min(w, x1)
        part[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = np.where(m, g, 0)[sy0:sy1, sx0:sx1]
        return Sprite(part, x0, y0)

    return cut(1), cut(2), cut(3), (ocx, ocy)


# ───────────────────────── Animación ─────────────────────────
def camera(t):
    """Zoom y temblor de cámara."""
    z = 1 + 0.04 * smoothstep((t - T_ORBIT0) / T_ORBIT)
    d = t - T_RELEASE
    if d > 0:
        z += 0.025 * math.exp(-d / 0.18) * smoothstep(d / 0.05)
        z += 0.12 * smoothstep((d - 0.8) / (DUR - T_RELEASE - 0.8))
    sx = sy = 0.0
    if d > 0:
        amp = 4 * math.exp(-d / 0.15)
        sx = amp * math.sin(d * 97.0)
        sy = amp * math.cos(d * 71.0 + 1.3)
    return z, sx, sy


def star_glow(t):
    """Intensidad del brillo de la estrella y escala del latido."""
    base = 0.45 * smoothstep((t - T_ORBIT0) / T_ORBIT) ** 2
    d = t - T_RELEASE
    flash = 0.0
    if d > 0:
        flash = 1.3 * smoothstep(d / 0.06) * math.exp(-max(0, d - 0.06) / 0.35)
        base = 0.3 + (base - 0.3) * math.exp(-d / 0.5)
    breathe = 0.0
    if d > 1.0:
        breathe = 0.08 * (1 - math.cos((d - 1.0) * 2 * math.pi / 2.2)) * 0.5
    return base + flash + breathe, 1 + 0.1 * (flash / 1.3)


def brightness(t):
    return ease_out_cubic(t / T_FADE_IN) * (1 - smoothstep((t - (DUR - T_FADE_OUT)) / T_FADE_OUT))


class Snake:
    """Gira con la estrella y, al llegar al medio, se abre en espiral hacia su lado."""

    def __init__(self, sp, o, phi1, omega1):
        self.sp = sp
        self.o = o
        self.off = np.array([sp.cx - o[0], sp.cy - o[1]])
        self.d = float(np.hypot(*self.off))
        self.phi1 = phi1
        dphi = math.radians(EXIT_ANGLE)
        # misma velocidad de giro al soltarse que la que llevaban
        self.t_exit = 3 * dphi / omega1
        self.dphi = dphi
        # radio final: la serpiente entera fuera del encuadre (en horizontal)
        a_end = math.atan2(self.off[1], self.off[0]) + phi1 + dphi
        self.r_out = (W / 2 / S + sp.radius + 15) / (self.d * max(0.3, abs(math.cos(a_end))))

    def state(self, t):
        """Ángulo de giro φ y radio relativo r en el instante t."""
        if t <= T_ORBIT0:
            return 0.0, 1.0
        if t <= T_RELEASE:
            u = (t - T_ORBIT0) / T_ORBIT
            return self.phi1 * u * u, 1.0
        u = min(1.0, (t - T_RELEASE) / self.t_exit)
        phi = self.phi1 + self.dphi * (1 - (1 - u) ** 3)
        r = 1 + (self.r_out - 1) * u * u
        if t - T_RELEASE > self.t_exit:   # ya fuera: sigue alejándose
            r = self.r_out * (1 + 3 * (t - T_RELEASE - self.t_exit))
        return phi, r

    def matrix(self, t):
        ox, oy = self.o
        phi, r = self.state(t)
        c, s = math.cos(phi), math.sin(phi)
        px = ox + r * (c * self.off[0] - s * self.off[1])
        py = oy + r * (s * self.off[0] + c * self.off[1])
        sp = self.sp
        return mat_t(px, py) @ mat_r(phi) @ mat_t(-sp.cx, -sp.cy)


def render(src, out, preview=None):
    star, a, b, o = load_pieces(src)
    ocx, ocy = o

    # "El medio": la serpiente de la derecha llega abajo del todo (y la otra arriba).
    right = a if a.cx > b.cx else b
    a0 = math.atan2(right.cy - ocy, right.cx - ocx)
    phi1 = (math.pi / 2 - a0) % (2 * math.pi) + TURNS * 2 * math.pi
    omega1 = 2 * phi1 / T_ORBIT
    snakes = [Snake(sp, o, phi1, omega1) for sp in (a, b)]
    print(f"giro total {math.degrees(phi1):.0f}°, velocidad al soltarse {math.degrees(omega1):.0f}°/s")

    glow = gaussian_blur(star.lin, 9 * S) * 0.6 + gaussian_blur(star.lin, 30 * S) * 1.8
    glow_sprite = Sprite.__new__(Sprite)
    glow_sprite.x0, glow_sprite.y0 = star.x0, star.y0
    glow_sprite.img = Image.fromarray(glow.astype(np.float32), "F")

    def world_to_screen(t):
        z, sx, sy = camera(t)
        return mat_t(W / 2 + sx, H / 2 + sy) @ mat_s(S * z) @ mat_t(-ocx, -ocy)

    def on_screen(sn, t):
        m = world_to_screen(t) @ sn.matrix(t)
        x, y, _ = m @ np.array([sn.sp.cx, sn.sp.cy, 1])
        r = sn.sp.radius * S * 1.3
        return -r < x < W + r and -r < y < H + r

    def disp(t0, t1):
        best = 0.0
        for sn in snakes:
            if not on_screen(sn, t0) and not on_screen(sn, t1):
                continue
            m0 = world_to_screen(t0) @ sn.matrix(t0)
            m1 = world_to_screen(t1) @ sn.matrix(t1)
            for an in np.linspace(0, 2 * math.pi, 8, endpoint=False):
                p = np.array([sn.sp.cx + sn.sp.radius * math.cos(an),
                              sn.sp.cy + sn.sp.radius * math.sin(an), 1])
                best = max(best, float(np.hypot(*((m0 @ p) - (m1 @ p))[:2])))
        return best

    gone = next(t for t in np.arange(T_RELEASE, DUR, 0.01)
                if not any(on_screen(sn, t) for sn in snakes))
    print(f"las serpientes salen del encuadre en t={gone:.2f}s")

    frames = int(round(DUR * FPS))
    todo = [int(x) for x in preview.split(",")] if preview else range(frames)
    ff = None
    if not preview:
        ff = subprocess.Popen([
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
            "-i", "-",
            "-c:v", "libx264", "-preset", "slow", "-crf", "15",
            "-pix_fmt", "yuv420p", "-profile:v", "high", "-tune", "film",
            "-movflags", "+faststart", out,
        ], stdin=subprocess.PIPE)
    rng = np.random.default_rng(7)

    for fi in todo:
        t = fi / FPS
        n = int(min(40, max(1, math.ceil(disp(t, t + SHUTTER / FPS) / 2.5))))
        acc = np.zeros((H, W), np.float32)
        for k in range(n):
            ts = t + (k + 0.5) / n * (SHUTTER / FPS) if n > 1 else t
            canvas = np.zeros((H, W), np.float32)
            cam = world_to_screen(ts)
            g, sscale = star_glow(ts)
            star_m = cam @ mat_t(ocx, ocy) @ mat_s(sscale) @ mat_t(-ocx, -ocy)
            star.draw(canvas, star_m)
            for sn in snakes:
                if on_screen(sn, ts):
                    sn.sp.draw(canvas, cam @ sn.matrix(ts))
            if g > 0.002:
                tmp = np.zeros((H, W), np.float32)
                Sprite.draw(glow_sprite, tmp, star_m, gain=g * 0.5)
                canvas += tmp
            acc += canvas
        acc /= n
        acc *= brightness(t)
        acc = acc / (1 + 0.25 * np.maximum(acc - 0.8, 0))
        img = np.clip(acc, 0, 1) ** (1 / GAMMA) * 255
        img += rng.uniform(-0.5, 0.5, img.shape)
        img = np.clip(img + 0.5, 0, 255).astype(np.uint8)
        rgb = np.repeat(img[:, :, None], 3, axis=2)
        if ff:
            ff.stdin.write(rgb.tobytes())
        else:
            Image.fromarray(rgb).save(f"{out}_{fi:04d}.png")
        if fi % 60 == 0:
            print(f"fotograma {fi}/{frames}", flush=True)

    if ff:
        ff.stdin.close()
        ff.wait()
        if ff.returncode:
            sys.exit("ffmpeg falló")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("imagen")
    ap.add_argument("salida", help="archivo .mp4, o prefijo para PNG sueltos con --preview")
    ap.add_argument("--preview", help="fotogramas a sacar como PNG, p. ej. 0,60,120")
    a = ap.parse_args()
    render(a.imagen, a.salida, a.preview)
