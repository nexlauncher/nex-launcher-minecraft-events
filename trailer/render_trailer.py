#!/usr/bin/env python3
"""Trailer: las serpientes giran alrededor de la estrella y salen por los lados.

Uso:
    python3 render_trailer.py fotograma-original.png trailer-serpientes.mp4
    python3 render_trailer.py fotograma-original.png prueba --preview 36,200,230   (PNG sueltos)

La imagen es el fotograma original (fondo negro, serpiente a la izquierda,
estrella en el centro y serpiente a la derecha). El script recorta las tres
piezas, las anima y genera un MP4 1920x1080 a 60 fps con desenfoque de
movimiento. Necesita Python 3, Pillow, NumPy y ffmpeg.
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
S = 1.4               # escala de la imagen original en el vídeo
GAMMA = 2.2

T_FADE_IN = 0.6       # aparición desde negro
T_ORBIT0 = 0.6        # empiezan a girar
T_ORBIT = 2.8         # duración del giro (acelerando)
T_EXIT = 0.55         # duración de la salida por los lados
TURNS = 2             # vueltas completas alrededor de la estrella
WIND_UP = 0.8         # se acercan a la estrella al empezar a girar (para no salirse por arriba/abajo)
T_FADE_OUT = 0.8      # fundido a negro final
SHUTTER = 0.6         # fracción del fotograma con desenfoque de movimiento

T_RELEASE = T_ORBIT0 + T_ORBIT          # se sueltan
T_GONE = T_RELEASE + T_EXIT             # ya han salido del encuadre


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


# ───────────────────────── Piezas ─────────────────────────
class Sprite:
    """Una pieza recortada, ampliada a la escala S y en luz lineal."""

    def __init__(self, gray, x0, y0, pad=0):
        # gray: recorte en gamma 0..1; (x0, y0): su origen en la imagen original
        if pad:
            gray = np.pad(gray, pad)
            x0 -= pad
            y0 -= pad
        self.x0, self.y0 = x0, y0
        h, w = gray.shape
        big = Image.fromarray(gray.astype(np.float32), "F").resize(
            (round(w * S), round(h * S)), Image.LANCZOS)
        lin = np.clip(np.asarray(big), 0, 1) ** GAMMA
        self.lin = lin.astype(np.float32)
        self.img = Image.fromarray(self.lin, "F")
        # centro de masa (coordenadas de la imagen original)
        g = gray ** GAMMA
        ys, xs = np.mgrid[0:h, 0:w]
        m = g.sum()
        self.cx = x0 + (g * xs).sum() / m
        self.cy = y0 + (g * ys).sum() / m
        # radio máximo desde el centro (para saber cuándo ha salido del encuadre)
        on = gray > 0.03
        self.radius = float(np.sqrt(((xs[on] + x0 - self.cx) ** 2 +
                                     (ys[on] + y0 - self.cy) ** 2).max()))

    def local_to_source(self):
        """Píxel de la pieza ampliada → coordenadas de la imagen original."""
        return mat_t(self.x0, self.y0) @ mat_s(1 / S)

    def draw(self, canvas, forward, gain=1.0):
        """forward: matriz 3x3 de coordenadas originales → pantalla."""
        f = forward @ self.local_to_source()
        inv = np.linalg.inv(f)
        data = tuple(inv[0]) + tuple(inv[1])
        out = self.img.transform((W, H), Image.AFFINE, data, resample=Image.BICUBIC)
        a = np.asarray(out)
        if gain != 1.0:
            a = a * gain
        np.maximum(canvas, a, out=canvas)


def load_pieces(path):
    im = Image.open(path).convert("L")
    g = np.asarray(im).astype(np.float64) / 255.0
    h, w = g.shape

    # Si es una captura (p. ej. de Discord), quedarse solo con la imagen negra.
    dark = g < 0.08
    rows = np.where(dark.mean(1) > 0.5)[0]
    if len(rows):
        g = g[rows[0]:rows[-1] + 1]
        cols = np.where((g < 0.08).mean(0) > 0.5)[0]
        g = g[:, cols[0]:cols[-1] + 1]
    h, w = g.shape

    # Esquinas redondeadas grises de la captura: pasarlas a negro.
    rad = 46
    yy, xx = np.mgrid[0:h, 0:w]
    box = ((xx < rad) | (xx > w - 1 - rad)) & ((yy < rad) | (yy > h - 1 - rad))
    cxn = np.where(xx < w / 2, rad, w - 1 - rad)
    cyn = np.where(yy < h / 2, rad, h - 1 - rad)
    corner = box & ((xx - cxn) ** 2 + (yy - cyn) ** 2 > (rad - 3) ** 2)
    if np.median(g[corner]) > 0.1:
        g = np.where(corner, 0, g)
    # Quitar el ruido del JPEG en el negro.
    g = np.clip((g - 0.02) / 0.98, 0, 1)

    # Separar en tres piezas por columnas vacías.
    occ = g.max(0) > 0.1
    runs, s = [], None
    for x, o in enumerate(occ):
        if o and s is None:
            s = x
        if not o and s is not None:
            runs.append((s, x - 1))
            s = None
    if s is not None:
        runs.append((s, w - 1))
    runs = [r for r in runs if r[1] - r[0] > 20]
    if len(runs) != 3:
        sys.exit(f"Esperaba 3 piezas (serpiente, estrella, serpiente) y encontré {len(runs)}")
    (l0, l1), (s0, s1), (r0, r1) = runs

    def cut(a, b, feather_left=False, feather_right=False):
        a2, b2 = max(0, a - 12), min(w, b + 13)
        part = g[:, a2:b2].copy()
        # suavizar los bordes que toca la imagen original
        f = 10
        ramp = np.clip(np.arange(part.shape[1]) / f, 0, 1)
        if feather_left and a2 == 0:
            part *= smooth_arr(ramp)[None, :]
        if feather_right and b2 == w:
            part *= smooth_arr(ramp[::-1])[None, :]
        rampy = np.clip(np.arange(h) / f, 0, 1)
        part *= smooth_arr(rampy)[:, None] * smooth_arr(rampy[::-1])[:, None]
        return part, a2

    left, lx = cut(l0, l1, feather_left=True)
    star, sx = cut(s0, s1)
    right, rx = cut(r0, r1, feather_right=True)
    return (Sprite(left, lx, 0), Sprite(star, sx, 0, pad=130), Sprite(right, rx, 0),
            star, sx)


def smooth_arr(x):
    return x * x * (3 - 2 * x)


# ───────────────────────── Animación ─────────────────────────
P_EASE = 2.0
PHI_TOTAL = TURNS * 2 * math.pi
PHI1 = PHI_TOTAL / (1 + P_EASE * T_EXIT / (2 * T_ORBIT))   # ángulo al soltarse
OMEGA1 = P_EASE * PHI1 / T_ORBIT                           # velocidad al soltarse


def orbit_state(t):
    """Devuelve (ángulo de órbita φ, giro propio ψ, radio relativo r, fase)."""
    if t <= T_ORBIT0:
        return 0.0, 0.0, 1.0, 0
    if t <= T_RELEASE:
        u = (t - T_ORBIT0) / T_ORBIT
        phi = PHI1 * u ** P_EASE
        r = 1 - (1 - WIND_UP) * smoothstep(u / 0.35)
        return phi, phi, r, 1
    tau = t - T_RELEASE
    tc = min(tau, T_EXIT)
    # la órbita frena hasta quedar horizontal mientras salen disparadas
    phi = PHI1 + OMEGA1 * tc - OMEGA1 * tc * tc / (2 * T_EXIT)
    # y cada serpiente sigue girando sobre sí misma, cada vez más rápido
    psi = PHI1 + OMEGA1 * tau + 0.5 * (OMEGA1 / T_EXIT) * tau * tau
    r = WIND_UP + (R_OUT - WIND_UP) * (tau / T_EXIT) ** 4
    return phi, psi, r, 2


def camera(t):
    """Zoom y temblor de cámara."""
    # se aleja un poco mientras giran y vuelve de golpe al soltarse
    z = 1 - 0.07 * smoothstep((t - T_ORBIT0) / (0.45 * T_ORBIT))
    z += 0.07 * smoothstep((t - T_RELEASE + 0.05) / 0.35)
    d = t - T_RELEASE
    if d > 0:
        z += 0.03 * math.exp(-d / 0.18) * smoothstep(d / 0.05)
        z += 0.12 * smoothstep((t - T_GONE) / (DUR - T_GONE))
    sx = sy = 0.0
    if d > 0:
        amp = 6 * math.exp(-d / 0.16)
        sx = amp * math.sin(d * 97.0)
        sy = amp * math.cos(d * 71.0 + 1.3)
    return z, sx, sy


def star_glow(t):
    """Intensidad del brillo de la estrella y escala del latido."""
    base = 0.6 * smoothstep((t - T_ORBIT0) / T_ORBIT) ** 2
    d = t - T_RELEASE
    flash = 0.0
    if d > 0:
        flash = 1.6 * smoothstep(d / 0.06) * math.exp(-max(0, d - 0.06) / 0.35)
        base = 0.35 + (base - 0.35) * math.exp(-d / 0.5)
    breathe = 0.0
    if t > T_GONE:
        breathe = 0.08 * (1 - math.cos((t - T_GONE) * 2 * math.pi / 2.2)) * 0.5
    scale = 1 + 0.12 * (flash / 1.6)
    return base + flash + breathe, scale


def brightness(t):
    fade_in = ease_out_cubic(t / T_FADE_IN)
    fade_out = 1 - smoothstep((t - (DUR - T_FADE_OUT)) / T_FADE_OUT)
    return fade_in * fade_out


R_OUT = 4.0  # se recalcula en main()


def render(src, out, preview=False):
    global R_OUT
    left, star, right, star_gray, star_x = load_pieces(src)

    # centro de la estrella = punto medio de sus puntas
    sg = star_gray > 0.25
    ys, xs = np.where(sg)
    ocx = star_x + (xs.min() + xs.max()) / 2
    ocy = (ys.min() + ys.max()) / 2

    # radio final para que salgan por completo del encuadre
    need = []
    for sp in (left, right):
        d = math.hypot(sp.cx - ocx, sp.cy - ocy)
        need.append((W / 2 / S + sp.radius + 20) / d)
    R_OUT = max(need) * 1.05

    # resplandor de la estrella
    glow_small = gaussian_blur(star.lin, 10 * S)
    glow_big = gaussian_blur(star.lin, 34 * S)
    glow = (glow_small * 0.6 + glow_big * 1.8).astype(np.float32)
    glow_sprite = Sprite.__new__(Sprite)
    glow_sprite.x0, glow_sprite.y0 = star.x0, star.y0
    glow_sprite.img = Image.fromarray(glow, "F")

    frames = int(round(DUR * FPS))
    if preview:
        frames_to_draw = [int(x) for x in preview.split(",")]
    else:
        frames_to_draw = list(range(frames))

    ff = None
    if out.endswith(".mp4"):
        ff = subprocess.Popen([
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
            "-i", "-",
            "-c:v", "libx264", "-preset", "slow", "-crf", "15",
            "-pix_fmt", "yuv420p", "-profile:v", "high", "-tune", "film",
            "-movflags", "+faststart", out,
        ], stdin=subprocess.PIPE)

    rng = np.random.default_rng(7)

    def world_to_screen(t):
        z, sx, sy = camera(t)
        return mat_t(W / 2 + sx, H / 2 + sy) @ mat_s(S * z) @ mat_t(-ocx, -ocy)

    def snake_matrix(sp, t):
        phi, psi, r, _ = orbit_state(t)
        off = np.array([sp.cx - ocx, sp.cy - ocy])
        c, s = math.cos(phi), math.sin(phi)
        px = ocx + r * (c * off[0] - s * off[1])
        py = ocy + r * (s * off[0] + c * off[1])
        return mat_t(px, py) @ mat_r(psi) @ mat_t(-sp.cx, -sp.cy)

    def snake_disp(t0, t1):
        """Desplazamiento aproximado (px de pantalla) de las puntas entre t0 y t1."""
        best = 0
        if t0 - T_RELEASE > T_EXIT + 0.05:
            return best
        for sp in (left, right):
            a = world_to_screen(t0) @ snake_matrix(sp, t0)
            b = world_to_screen(t1) @ snake_matrix(sp, t1)
            for ang in np.linspace(0, 2 * math.pi, 8, endpoint=False):
                p = np.array([sp.cx + sp.radius * math.cos(ang), sp.cy + sp.radius * math.sin(ang), 1])
                best = max(best, float(np.hypot(*((a @ p) - (b @ p))[:2])))
        return best

    for fi in frames_to_draw:
        t = fi / FPS
        t_end = t + SHUTTER / FPS
        disp = snake_disp(t, t_end)
        n = int(min(40, max(1, math.ceil(disp / 2.5))))
        acc = np.zeros((H, W), np.float32)
        for k in range(n):
            ts = t + (k + 0.5) / n * (SHUTTER / FPS) if n > 1 else t
            canvas = np.zeros((H, W), np.float32)
            cam = world_to_screen(ts)
            g, sscale = star_glow(ts)
            star_m = cam @ mat_t(ocx, ocy) @ mat_s(sscale) @ mat_t(-ocx, -ocy)
            star.draw(canvas, star_m)
            _, _, _, phase = orbit_state(ts)
            if not (phase == 2 and ts - T_RELEASE > T_EXIT + 0.05):
                for sp in (left, right):
                    sp.draw(canvas, cam @ snake_matrix(sp, ts))
            # resplandor (aditivo)
            tmp = np.zeros((H, W), np.float32)
            Sprite.draw(glow_sprite, tmp, star_m, gain=g * 0.5)
            canvas += tmp
            acc += canvas
        acc /= n
        acc *= brightness(t)
        # mapeo suave de altas luces para que el destello no se queme
        acc = acc / (1 + 0.25 * np.maximum(acc - 0.8, 0))
        img = np.clip(acc, 0, 1) ** (1 / GAMMA) * 255
        img += rng.uniform(-0.5, 0.5, img.shape)  # dither contra el banding
        img = np.clip(img + 0.5, 0, 255).astype(np.uint8)
        rgb = np.repeat(img[:, :, None], 3, axis=2)
        if ff:
            ff.stdin.write(rgb.tobytes())
        else:
            Image.fromarray(rgb).save(f"{out}_{fi:04d}.png")
        if fi % 30 == 0:
            print(f"fotograma {fi}/{frames}  submuestras={n}", flush=True)

    if ff:
        ff.stdin.close()
        ff.wait()
        if ff.returncode:
            sys.exit("ffmpeg falló")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("imagen")
    ap.add_argument("salida", help="archivo .mp4, o prefijo para PNG sueltos")
    ap.add_argument("--preview", help="lista de fotogramas a sacar como PNG, p. ej. 0,60,120")
    a = ap.parse_args()
    render(a.imagen, a.salida, a.preview)
