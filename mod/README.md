# Nex Voz · chat de voz por proximidad

Mod de Fabric para **Minecraft 1.21.11** que añade chat de voz por proximidad: oyes a los jugadores que tienes cerca,
más fuerte cuanto más cerca están y desde la dirección en la que están (sonido 3D).

![Hablando](../docs/11-voz-hablando.png)

- **Hexágono celeste brillante encima del nick** de quien está hablando (liso, sin símbolo y con un halo; se ve igual de día y de noche).
  Cuando no habla no aparece nada. Cuando hablas tú, el hexágono sale en tu pantalla, abajo a la izquierda.
- **Mini menú** (tecla **V**) para silenciar a personas, ajustar el volumen de cada una, silenciar tu micro, ensordecerte,
  elegir micrófono y salida, y ajustar la sensibilidad con un medidor en directo.
- **Activación por voz** o **pulsar para hablar**.
- Todo viaja por la propia conexión de Minecraft: **no hace falta abrir puertos** en el servidor.
- El audio se comprime con **Opus** (~24 kbit/s, unos 3 KB/s por persona que habla), en Java puro: no necesita librerías nativas.

| Jugadores | Ajustes |
|---|---|
| ![Jugadores](../docs/12-voz-jugadores.png) | ![Ajustes](../docs/13-voz-ajustes.png) |

## Controles

| Tecla | Acción |
|---|---|
| **V** | Abrir / cerrar el menú de voz |
| **M** | Silenciar / activar tu micrófono |
| **N** | Ensordecerte (no oyes a nadie y no te llega audio) |
| **B** | Pulsar para hablar (solo en ese modo) |

Se pueden cambiar en *Opciones → Controles → Chat de voz (Nex Voz)*. Mantener pulsada V, M o N cuenta como una sola pulsación.

## Iconos

| Icono | Dónde | Significado |
|---|---|---|
| ![](src/main/resources/assets/nexvoz/textures/icon/nametag_speaking.png) | Encima del nick | Está hablando (si no habla, no aparece nada) |
| ![](src/main/resources/assets/nexvoz/textures/icon/speaking.png) | Tu pantalla / menú | Estás hablando (en el menú: esa persona está hablando) |
| ![](src/main/resources/assets/nexvoz/textures/icon/muted.png) | Menú | Lo has silenciado tú |
| ![](src/main/resources/assets/nexvoz/textures/icon/mic_off.png) | Tu pantalla / menú | Micrófono silenciado |
| ![](src/main/resources/assets/nexvoz/textures/icon/deafened.png) | Tu pantalla / menú | Ensordecido |

Al pulsar **Silenciar** en el menú, esa persona deja de oírse y ya no le aparece el hexágono aunque hable:

![Silenciado](../docs/14-voz-silenciado.png)

## Instalación

El mod tiene que estar **en el servidor y en los jugadores**. El servidor solo reenvía el audio a quien está cerca.

### Servidor

1. El servidor tiene que ser **Fabric 1.21.11** (en la mayoría de hostings basta con elegir *Fabric* como tipo de servidor).
2. Copia en la carpeta `mods/`:
   - [Fabric API](https://modrinth.com/mod/fabric-api) para 1.21.11.
   - `nexvoz-x.y.z-mc1.21.11.jar` (de las *Releases* de este repositorio, etiqueta `nexvoz-v…`).
3. Reinicia. En el registro aparece `Chat de voz activo: se oye a 48.0 bloques.`

Los jugadores que entren sin el mod juegan con normalidad, solo que sin voz.

> **Servidores Paper/Spigot:** este mod no funciona en ellos (no cargan mods de Fabric). Haría falta un plugin
> que hable el mismo protocolo; el formato de los paquetes está documentado en `VozPayloads.java`.

**Configuración** (`config/nexvoz-server.json`, se crea solo):

```jsonc
{
  "distance": 48.0,                        // bloques a los que se oye a alguien
  "spectatorsOnlyHeardBySpectators": true, // los espectadores oyen a todos, pero solo otros espectadores les oyen
  "maxPacketsPerSecond": 75                // límite anti-abuso por jugador (50 = audio continuo)
}
```

**Comandos** (operadores):

| Comando | Qué hace |
|---|---|
| `/nexvoz status` | Quién tiene el chat de voz, su estado y cuántas tramas se han recibido y reenviado |
| `/nexvoz distance <bloques>` | Cambia la distancia al momento (se guarda) |
| `/nexvoz reload` | Vuelve a leer `nexvoz-server.json` |

### Jugadores (con Nex Launcher)

En el panel de NOVA CRAFT, en el evento:

1. **Loader:** `fabric` (versión `latest`).
2. **Mods:** añade `fabric-api` (se resuelve solo desde Modrinth) y la URL del `.jar` de Nex Voz de la release, por ejemplo
   `https://github.com/nexlauncher/nex-launcher-minecraft-events/releases/download/nexvoz-v1.0.0/nexvoz-1.0.0-mc1.21.11.jar`.
   El panel descarga el archivo y calcula su SHA-1.

Al pulsar JUGAR, el launcher instala Fabric y los dos mods automáticamente.

Sin el launcher: instala Fabric Loader para 1.21.11 y copia los mismos dos `.jar` en `.minecraft/mods`.

### Ajustes del jugador

Se guardan en `config/nexvoz.json`: micro silenciado, ensordecido, modo, sensibilidad, ganancia, volumen,
dispositivos, y los jugadores silenciados y sus volúmenes (por UUID, así que se recuerdan aunque cambien de nombre).

## Problemas frecuentes

- **«Sin micrófono» abajo a la izquierda:** el sistema no deja abrir el micrófono. En Windows revisa
  *Configuración → Privacidad → Micrófono → Permitir que las aplicaciones de escritorio accedan al micrófono*.
  Después elige el micrófono en *V → Ajustes*.
- **No me oyen:** abre *V → Ajustes* y habla: la barra debe ponerse **verde** y pasar la marca blanca.
  Si no llega, baja la *Sensibilidad* o sube la *Ganancia micro*. *Probar micro* te devuelve tu propia voz.
- **El menú dice «Sin chat de voz en este servidor»:** el servidor no tiene el mod (o no es Fabric).
- **«Versión distinta»:** el servidor y el jugador usan versiones incompatibles de Nex Voz; actualiza ambos.

## Cómo funciona

```
Micrófono ─► activación por voz / tecla ─► Opus (20 ms) ─► nexvoz:mic ─► servidor
servidor: ¿mismo mundo? ¿a menos de `distance`? ¿no está ensordecido? ─► nexvoz:voice (con la posición)
cliente: Opus ─► fuente OpenAL 3D en la posición del jugador ─► altavoces
```

- `src/main` (cliente y servidor): paquetes de red (`net/VozPayloads`) y el reenvío por proximidad (`server/VoiceServer`).
- `src/client`: micrófono (`audio/MicThread`, captura de OpenAL), reproducción 3D (`audio/VoicePlayback`, con su propio
  dispositivo y contexto OpenAL para no interferir con el sonido del juego), iconos
  encima del nick (`mixin/PlayerEntityRendererMixin`, `render/NameTagIcon`), HUD (`render/VoiceHud`) y el menú (`gui/VoiceScreen`).
- Los iconos se generan con `tools/make_icons.py`.

## Compilar y probar

Necesitas Java 21.

```bash
cd mod
./gradlew build        # compila y pasa las pruebas → build/libs/nexvoz-<versión>+mc1.21.11.jar
./gradlew runServer    # servidor de desarrollo
./gradlew runClient    # cliente de desarrollo
```

Las pruebas cubren el códec Opus, el formato de los paquetes y la reproducción 3D real con OpenAL (sin altavoces,
mediante el dispositivo *loopback*): que la voz suena, que se oye por el lado correcto, que fuera de alcance hay
silencio y que una frase después de una pausa también suena.

Opciones de diagnóstico (argumentos de la JVM):

| Opción | Efecto |
|---|---|
| `-Dnexvoz.debug=true` | Cada 5 s escribe en el registro tramas enviadas/recibidas, nivel del micro y estado de la salida |
| `-Dnexvoz.debug.micFile=voz.wav` | Usa un WAV (48 kHz, mono, 16 bits) en bucle como micrófono |
| `-Dnexvoz.debug.outputFile=salida.wav` | En vez de sonar por los altavoces, graba lo que oirías en un WAV estéreo |

### Publicar una versión

Sube `mod_version` en `gradle.properties` y sube los cambios a `main`. El workflow **Mod de voz (Nex Voz)** compila,
pasa las pruebas y crea la release `nexvoz-v<versión>` con el `.jar` (sin marcarla como la última, para no interferir
con las actualizaciones del launcher). Si la versión ya existe no se sobrescribe: el SHA-1 que guarda el panel seguiría
siendo válido.

## Licencias de terceros

Incluye [Concentus](https://github.com/lostromb/concentus) (Opus en Java, licencia BSD de 3 cláusulas).
Ver `THIRD_PARTY_NOTICES.txt`.
