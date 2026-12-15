# Panel de NOVA CRAFT (Cloudflare Workers · gratis)

Panel de administración de Nex Launcher: eventos, anuncios, mods y **códigos personales de un solo uso**,
con publicación **al instante** en todos los launchers.

Funciona en **Cloudflare Workers** con su plan gratuito: no pide tarjeta, incluye HTTPS y una dirección web,
no se apaga y guarda los datos (Durable Objects con SQLite).

## Instalación (solo clics, unos 10 minutos)

1. **Crea una cuenta gratis** en [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) y confirma tu correo.
2. Ve a **Workers & Pages → Create → Import a repository** (Importar un repositorio).
3. Conecta tu GitHub y elige el repositorio **nex-launcher-minecraft-events**.
4. En la configuración:
   - **Project name:** `nex-launcher-minecraft-events` (el que propone Cloudflare; tiene que coincidir con `name` en `wrangler.jsonc`).
   - **Root directory / Path:** `panel`
   - Deja el comando de despliegue como viene (`npx wrangler deploy`).
5. Pulsa **Deploy** y espera a que termine (1-2 minutos).
6. Crea tu clave de administración:
   - En tu panel de Cloudflare: **Settings → Variables and Secrets → Add**.
   - **Type:** `Secret` · **Name:** `ADMIN_KEY` · **Value:** una clave de **al menos 16 caracteres**
     (usa un generador de contraseñas y guárdala en tu gestor).
   - Pulsa **Deploy** para guardar.
7. Abre la dirección que te da Cloudflare (algo como `https://nex-launcher-minecraft-events.TU-USUARIO.workers.dev`):
   entrarás al panel. Inicia sesión con tu clave y **activa la verificación en dos pasos** en *Seguridad*.

A partir de ahí, cada vez que se suba un cambio de la carpeta `panel/` a GitHub, Cloudflare lo actualiza solo.

### Conectar el launcher

Pon la dirección del panel en `src/config/launcher.json` del launcher:

```json
{ "apiUrl": "https://nex-launcher-minecraft-events.TU-USUARIO.workers.dev" }
```

Al subirlo a `main` se publica una versión nueva del launcher y todos los jugadores se conectan solos al panel.

## Seguridad

- La clave vive como **secreto de Cloudflare**; el panel solo guarda su hash (scrypt). Se cambia en
  *Settings → Variables and Secrets → ADMIN_KEY* y la nueva funciona al momento.
- Verificación en dos pasos (TOTP), sesiones con cookie `HttpOnly` + `SameSite=Strict` que caducan,
  protección contra peticiones falsificadas, límite de intentos y registro con IP de cada acción.
- Opcional: añade la variable `ADMIN_IPS` (IP separadas por comas) para permitir el panel solo desde esas IP.
- **Copias de seguridad:** *Seguridad → Descargar copia de seguridad* (sin claves ni secretos).

## Límites del plan gratuito

100 000 peticiones al día y 5 GB de datos: de sobra para un servidor pequeño o mediano.
Cada launcher abierto usa una conexión en vivo y unas pocas peticiones al arrancar.

## Probar en tu PC

```bash
cd panel && npm install
```

```bash
echo "ADMIN_KEY=una-clave-de-prueba-larga" > .dev.vars
```

```bash
npm run dev
```

El panel queda en `http://localhost:8787/admin/`.
