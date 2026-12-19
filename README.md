# Nex Launcher

Launcher de Minecraft: Java Edition diseñado para **eventos competitivos y comunitarios**.
Un único launcher reúne **varios eventos y servidores (públicos y privados)**: el organizador
los controla desde un JSON remoto y el jugador solo elige el evento y pulsa **JUGAR**.

## Descargar (jugadores)

**[⬇ Descargar el instalador para Windows](https://github.com/nexlauncher/nex-launcher-minecraft-events/releases/latest)**: descarga `NexLauncher-Setup-x.y.z.exe` de la última versión y ábrelo.

- Si Windows muestra «Windows protegió tu PC», pulsa **Más información → Ejecutar de todas formas** (el instalador aún no tiene firma digital).
- El launcher se actualiza solo: cuando haya una versión nueva, se descarga en segundo plano y se instala al cerrarlo.
- Servidor por defecto: **NOVA CRAFT** · `novaplaylol.holy.gg` · Minecraft 1.21.11.

![Inicio](docs/01-inicio.png)

## Qué hace

| Área | Funcionalidad |
|---|---|
| **Hub de eventos** | Varios eventos y servidores en un mismo launcher, con filtros (en directo, próximos, privados) y jugadores conectados en cada tarjeta. Cada evento tiene su instancia, sus mods y sus colores. |
| **Eventos privados** | El jugador introduce un código y el launcher descarga ese evento desde tu servidor. Se puede abandonar cuando quiera. |
| **Evento en vivo** | Manifiesto remoto (JSON) con caché sin conexión. Cambia nombre, fechas, colores, noticias, cronograma, premios o reglas sin recompilar. |
| **Cuenta atrás** | Estados *Próximamente*, *En directo* y *Finalizado* calculados con `startsAt` / `endsAt`, en la hora local del jugador. |
| **Servidor** | Ping real (Server List Ping) con resolución SRV: jugadores, latencia, versión, MOTD y favicon. Se refresca cada 30 s. |
| **Conexión directa** | Al arrancar, Minecraft entra directamente al servidor del evento (Quick Play). |
| **Cuentas** | Microsoft (OAuth oficial) con token de refresco cifrado mediante el almacén seguro del sistema. Modo offline opcional para LAN. Varias cuentas. |
| **Java automático** | Descarga el runtime **oficial de Mojang** que corresponde a la versión (Java 8/17/21/25). El jugador no instala nada. |
| **Loaders** | Vanilla, **Fabric** y **Quilt** (última versión estable o una fija). |
| **Mods y archivos** | Descarga y verifica cada archivo por SHA‑1. En **modo estricto** mueve a cuarentena cualquier mod no autorizado (anti-trampas). |
| **Reglamento** | El jugador debe aceptarlo antes de jugar. Si subes `revision`, se le vuelve a pedir. |
| **Mantenimiento** | `maintenance.active: true` bloquea el botón JUGAR y muestra tu mensaje. |
| **Skins** | Visor 3D con animaciones (quieto, caminar, correr, volar). Sube un PNG (arrastrándolo o eligiéndolo) o copia la skin de cualquier jugador por su nombre. Detecta el modelo clásico o delgado, cambia la capa y guarda skins en una biblioteca local. Con cuenta Microsoft se aplica de verdad a tu cuenta mediante la API oficial de Minecraft. |
| **Diagnóstico** | Consola en vivo con filtros, búsqueda, copiado y apertura automática si el juego falla. |
| **Ajustes** | RAM (con la recomendada por el evento), resolución, pantalla completa, argumentos JVM, Java personalizado, reparar instalación y qué hacer al iniciar (ocultar, mantener o cerrar). |
| **Chat de voz** | Mod propio **Nex Voz** (Fabric 1.21.11): voz por proximidad con sonido 3D, hexágono celeste encima del nick de quien habla y mini menú para silenciar personas, tu micro o ensordecerte. Ver [abajo](#chat-de-voz-por-proximidad-nex-voz). |

## Chat de voz por proximidad (Nex Voz)

La carpeta [`mod/`](mod/README.md) contiene **Nex Voz**, un mod de Fabric para Minecraft 1.21.11 con chat de voz por proximidad.

![Hablando](docs/11-voz-hablando.png)

- Oyes a quien está cerca (48 bloques por defecto), más fuerte cuanto más cerca y desde su dirección.
- **Hexágono celeste brillante encima del nick** de quien habla (liso, sin símbolo); si no habla, no aparece nada. Tu propio estado sale abajo a la izquierda.
- **Mini menú (V):** silenciar a jugadores, volumen por jugador, silenciar tu micro (**M**), ensordecerte (**N**),
  activación por voz o pulsar para hablar (**B**), elegir micrófono/salida y ajustar la sensibilidad con un medidor.
- Usa la conexión normal de Minecraft: no hay que abrir puertos.

| Jugadores | Ajustes |
|---|---|
| ![Jugadores](docs/12-voz-jugadores.png) | ![Ajustes](docs/13-voz-ajustes.png) |

**Activarlo en NOVA CRAFT:**

1. **Servidor:** tiene que ser Fabric 1.21.11, con [Fabric API](https://modrinth.com/mod/fabric-api) y el `.jar` de Nex Voz en `mods/`.
2. **Launcher (panel):** en el evento pon el loader en `fabric` y añade los mods `fabric-api` y el enlace al `.jar` de la release `nexvoz-v…`.

Instrucciones completas, configuración del servidor, comandos y cómo compilarlo: [mod/README.md](mod/README.md).

## Requisitos

- Node.js 18 o superior (recomendado 20/22)
- Windows 10/11, macOS 12+ o Linux

## Uso

```bash
npm install
```

```bash
npm start
```

### Publicar una versión nueva (con actualización automática)

Sube tus cambios a `main` y listo:

- GitHub **sube la versión sola** (1.0.0 → 1.0.1 → 1.0.2…), compila el instalador en Windows y lo publica en **Releases**.
- Los launchers instalados se actualizan solos.
- Los cambios que solo tocan documentación (`*.md`, `docs/`, `examples/`) o el workflow (`.github/`) no publican nada.
- Para un salto grande (por ejemplo, `2.0.0`), cambia `"version"` en `package.json` y se respetará; a partir de ahí seguirá con 2.0.1, 2.0.2…
- También puedes publicar a mano desde la pestaña **Actions → Publicar launcher → Run workflow**.

### Crear instaladores en tu PC

```bash
npm run dist:win
```

Genera `dist/NexLauncher-Setup-1.0.0.exe` (instalador) y `dist/NexLauncher-Portable-1.0.0.exe`.
Compílalo en Windows; para macOS usa `npm run dist:mac` en un Mac y para Linux `npm run dist:linux`.

## Gestionar el launcher con Nex Server (recomendado)

**Nex Server** (carpeta aparte) incluye el panel web de administración, los **códigos personales de un solo uso**
y la **publicación al instante**. Para conectar el launcher, pon la dirección de tu servidor en `src/config/launcher.json`:

```json
{ "apiUrl": "https://panel.tudominio.com" }
```

Con `apiUrl` configurado:
- Los eventos, noticias y anuncios vienen del panel, y cualquier cambio aparece en todos los launchers abiertos en menos de un segundo.
- El botón **Código** canjea códigos personales. Con cuenta Microsoft, la identidad se verifica con el método oficial de Mojang y el token nunca sale hacia tu servidor.
- Si la organización desactiva un código, el jugador pierde el acceso al momento y recibe un aviso.
- Por seguridad, `apiUrl` debe usar `https://` (solo se permite `http://` para `localhost` en pruebas).

Sin `apiUrl`, el launcher sigue funcionando con los archivos JSON estáticos que se describen abajo.

## Configurar tu evento (modo sin servidor)

### 1. Publica el manifiesto

Sube `src/config/event.json` (editado) a cualquier URL HTTPS que devuelva JSON: GitHub raw, tu web, un bucket, etc.
Después pon esa URL en `src/config/launcher.json`:

```json
{ "brand": "Nex Launcher", "manifestUrl": "https://tu-dominio.com/evento.json" }
```

Desde ese momento, cualquier cambio en el JSON remoto llega a todos los jugadores al abrir el launcher.
Si no hay conexión, se usa la última copia guardada; si no hay ninguna, el `event.json` incluido.

> Para pruebas sin recompilar: `NEX_MANIFEST_URL=https://… npm start`

### 2. Varios eventos (hub)

El manifiesto raíz puede contener una lista de eventos. Cada entrada puede ser el evento completo
o solo un enlace a su propio JSON:

```jsonc
{
  "hub": { "name": "Nex Launcher", "announcement": "Texto de la barra de anuncios (opcional)" },
  "events": [
    { "id": "torneo", "featured": true, "category": "Torneo", "event": { … }, "game": { … } },
    { "manifestUrl": "https://tu-dominio.com/eventos/smp.json" }
  ]
}
```

`featured: true` marca el evento que se selecciona por defecto. Un JSON con un único evento (sin `events`) también sirve.

### 3. Eventos privados por código

En `src/config/launcher.json` define la plantilla de URL; `{code}` se sustituye por el código en mayúsculas:

```json
{ "privateEventUrl": "https://tu-dominio.com/privados/{code}.json" }
```

Sube un archivo por código (por ejemplo `privados/NEX2026.json`, con el mismo formato que un evento;
tienes uno de ejemplo en `examples/NEX2026.json`). Si la URL devuelve 404, el launcher responde
"Código no válido o caducado". Para retirar un evento privado basta con borrar el archivo.
Usa códigos largos y difíciles de adivinar: quien conozca el código puede ver el evento.

> Para probar sin recompilar: `NEX_PRIVATE_URL=https://…/{code}.json npm start`

### 4. Referencia del manifiesto

```jsonc
{
  "id": "mi-evento-2026",          // carpeta de instancia propia por evento
  "category": "Torneo",             // etiqueta de la tarjeta (Torneo, Survival, Creativo…)
  "featured": false,
  "revision": 1,                    // súbelo para obligar a aceptar de nuevo las reglas
  "event": {
    "name": "Nex Championship",
    "edition": "Temporada de Invierno 2026",
    "tagline": "64 jugadores. 6 pruebas. Un solo campeón.",
    "description": "Texto de la pestaña Evento",
    "startsAt": "2026-12-19T20:00:00Z",   // ISO-8601 (UTC recomendado)
    "endsAt":   "2026-12-19T23:30:00Z",
    "banner": "https://…/fondo.jpg",       // opcional, imagen de fondo
    "icon": "https://…/icono.png",         // opcional, icono de la tarjeta y del servidor
    "accent": "#7c5cff", "accent2": "#22d3ee"  // colores de toda la interfaz
  },
  "server": { "name": "Nex Arena", "host": "play.tuserver.com", "port": 25565, "autoJoin": true },
  "game": {
    "minecraft": "1.21.1",
    "loader": "fabric",              // vanilla | fabric | quilt
    "loaderVersion": "latest",       // o una versión fija, p. ej. "0.16.9"
    "recommendedRam": 4096, "minRam": 2048,
    "strictMods": true,              // cuarentena de mods no listados
    "jvmArgs": ""
  },
  "auth": { "microsoft": true, "offline": false },
  "rules": { "required": true, "items": ["Regla 1", "Regla 2"] },
  "mods": [
    { "name": "Sodium", "url": "https://cdn.modrinth.com/…/sodium.jar", "sha1": "…", "file": "sodium.jar" }
  ],
  "files": [
    { "path": "config/sodium-options.json", "url": "https://…", "sha1": "…" },
    { "path": "resourcepacks/Evento.zip", "url": "https://…", "required": false }
  ],
  "schedule": [{ "time": "2026-12-19T20:00:00Z", "title": "Ceremonia", "detail": "…" }],
  "prizes":   [{ "place": "1º", "title": "Campeones", "reward": "500 €" }],
  "news":     [{ "tag": "Anuncio", "title": "…", "date": "2026-12-12", "body": "…", "image": "https://…" }],
  "links":    { "discord": "https://…", "stream": "https://…", "web": "https://…" },
  "maintenance": { "active": false, "message": "Volvemos en 10 minutos" }
}
```

**Hash SHA‑1 de un mod:** en Modrinth aparece en la API de cada versión (`files[].hashes.sha1`).
Si lo omites, el archivo solo se descarga cuando falta; con hash, además se verifica en cada arranque.

### 5. Marca

- Logo de la interfaz: `src/renderer/assets/logo.png`.
- Icono de la app: `build/icon.png` (512×512) y `build/icon.ico`. Se generaron desde el logo de 128 px;
  para que el icono se vea nítido en Windows/macOS, sustitúyelos por una versión de 512 o 1024 px.
- Colores: `event.accent` y `event.accent2` del manifiesto (sin recompilar).

## Estructura

```
src/
  config/            launcher.json (URL del manifiesto) · event.json (evento por defecto)
  main/
    main.js          ventana, IPC y ciclo de vida
    preload.js       API segura expuesta a la interfaz (contextIsolation + sandbox)
    core/
      accounts.js    Microsoft (msmc) y offline, tokens cifrados con safeStorage
      game.js        orquestador: cuenta → Java → loader → archivos → Minecraft
      java.js        runtimes oficiales de Mojang
      loader.js      perfiles Fabric/Quilt
      files.js       sincronización SHA‑1 y cuarentena
      manifest.js    manifiesto remoto + caché + valores por defecto
      ping.js        Server List Ping + SRV
      skins.js       skins y capas (API oficial), búsqueda por nombre, biblioteca
      net.js         descargas atómicas con reintentos
      store.js       ajustes persistentes
  renderer/          interfaz (HTML/CSS/JS sin frameworks, fuentes incluidas)
    vendor/          skinview3d (visor 3D de skins, licencia MIT)
mod/                 Nex Voz: mod de chat de voz por proximidad (Fabric 1.21.11, Gradle)
panel/               panel de administración (Cloudflare Workers)
```

Datos del jugador: `%APPDATA%\.nexlauncher` (Windows), `~/Library/Application Support/.nexlauncher` (macOS), `~/.config/.nexlauncher` (Linux).

## Skins

- **Cuentas Microsoft:** «Aplicar skin» la sube a tu cuenta con la API oficial de Minecraft, así que se ve en cualquier servidor
  (puede tardar un minuto). «Restablecer» vuelve a la skin por defecto y la sección Capa activa u oculta las capas que tengas.
- **Copiar por nombre:** busca la skin pública de cualquier jugador premium y la carga en la vista previa para aplicarla o guardarla.
  Las capas de otros jugadores no se pueden copiar (Minecraft no lo permite).
- **Cuentas offline:** pueden previsualizar y guardar skins, pero Minecraft no permite aplicarlas sin cuenta oficial.
  En servidores con SkinsRestorer basta con usar `/skin <nombre>` dentro del juego.
- Formatos admitidos: PNG de 64×64 o 64×32 (formato antiguo), hasta 256 KB.
- La biblioteca se guarda en la carpeta de datos del launcher, en `skins/`.
- Si cambias la skin muchas veces seguidas, Minecraft puede bloquear los cambios durante un minuto; el launcher te avisa.

## Seguridad

- Interfaz aislada (`contextIsolation`, `sandbox`, CSP estricta, sin `nodeIntegration`).
- Solo se abren enlaces `https://` en el navegador del sistema.
- Rutas del manifiesto protegidas contra *path traversal*.
- Los tokens de Microsoft nunca llegan a la interfaz y se guardan cifrados.

## Notas

- **Inicio de sesión con Microsoft:** usa el cliente público de la librería `msmc`. Para una distribución grande y con tu marca, registra tu propia aplicación en Azure, solicita el acceso a la API de Minecraft y pasa tu `client_id` a `new Auth({ client_id, redirect, prompt })` en `src/main/core/accounts.js`.
- **Forge/NeoForge** no están incluidos; la arquitectura de `loader.js` permite añadirlos.
- Minecraft es una marca de Mojang/Microsoft. Este launcher no está afiliado a ellas.
