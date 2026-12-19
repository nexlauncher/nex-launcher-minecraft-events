package com.nex.voz.client;

import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import com.nex.voz.client.audio.MicThread;
import com.nex.voz.client.audio.Pcm;
import com.nex.voz.client.audio.VoicePlayback;
import com.nex.voz.net.VozPayloads.HelloS2C;
import com.nex.voz.net.VozPayloads.MicC2S;
import com.nex.voz.net.VozPayloads.PlayersS2C;
import com.nex.voz.net.VozPayloads.StateC2S;
import com.nex.voz.net.VozPayloads.VoiceS2C;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.render.Camera;
import net.minecraft.entity.player.PlayerEntity;
import net.minecraft.text.Text;
import net.minecraft.util.Formatting;
import net.minecraft.util.math.Vec3d;
import org.jetbrains.annotations.Nullable;
import org.joml.Vector3fc;

/** Estado del chat de voz en el cliente: conexión, jugadores, micrófono y reproducción. */
public final class VoiceClient {
    /** Tiempo que se sigue mostrando a alguien como «hablando» tras su última trama (si no hay salida de audio). */
    private static final long SPEAKING_HOLD_MS = 250;

    public record RemotePlayer(UUID uuid, String name, boolean micMuted, boolean deafened) {}

    /** Icono que se dibuja encima del nombre de un jugador. */
    public enum Icon { SPEAKING, MUTED_BY_YOU }

    public enum Status { NO_SERVER, CONNECTED, WRONG_VERSION }

    private static ClientConfig config = new ClientConfig();
    private static volatile Status status = Status.NO_SERVER;
    private static volatile float distance = VozConstants.DEFAULT_DISTANCE;
    private static final Map<UUID, RemotePlayer> PLAYERS = new ConcurrentHashMap<>();
    private static final Map<UUID, Long> LAST_HEARD = new ConcurrentHashMap<>();
    private static final Map<UUID, Vec3d> PACKET_POS = new ConcurrentHashMap<>();

    @Nullable private static MicThread mic;
    @Nullable private static VoicePlayback playback;
    private static volatile boolean pushToTalkDown;
    private static volatile boolean micTest;
    /** Estadísticas para diagnóstico ({@code -Dnexvoz.debug=true}). */
    private static final boolean DEBUG = Boolean.getBoolean("nexvoz.debug");
    private static long sentFrames, receivedFrames, lastStatsAt;

    private VoiceClient() {}

    public static void init() {
        config = ClientConfig.load();
    }

    public static ClientConfig config() {
        return config;
    }

    // ---------------------------------------------------------------- red

    static void onHello(HelloS2C hello) {
        if (hello.protocol() != VozConstants.PROTOCOL) {
            status = Status.WRONG_VERSION;
            NexVoz.LOG.warn("El servidor usa otra versión de Nex Voz (protocolo {} ≠ {}).", hello.protocol(), VozConstants.PROTOCOL);
            notify(Text.translatable("nexvoz.msg.wrong_version").formatted(Formatting.RED));
            return;
        }
        boolean wasConnected = status == Status.CONNECTED;
        status = Status.CONNECTED;
        distance = hello.distance();
        if (playback != null) playback.setMaxDistance(distance);
        ensureAudio();
        sendState();
        if (!wasConnected) NexVoz.LOG.info("Conectado al chat de voz (distancia {} bloques).", distance);
    }

    static void onPlayers(PlayersS2C update) {
        if (update.full()) PLAYERS.clear();
        for (PlayersS2C.Entry e : update.entries()) {
            if (e.online()) PLAYERS.put(e.uuid(), new RemotePlayer(e.uuid(), e.name(), e.micMuted(), e.deafened()));
            else {
                PLAYERS.remove(e.uuid());
                LAST_HEARD.remove(e.uuid());
                PACKET_POS.remove(e.uuid());
            }
        }
    }

    static void onVoice(VoiceS2C voice) {
        if (status != Status.CONNECTED || config.deafened || config.isMuted(voice.sender())) return;
        UUID uuid = voice.sender();
        receivedFrames++;
        if (voice.end()) LAST_HEARD.remove(uuid);
        else LAST_HEARD.put(uuid, System.currentTimeMillis());
        PACKET_POS.put(uuid, new Vec3d(voice.x(), voice.y(), voice.z()));
        VoicePlayback pb = playback;
        if (pb != null) {
            PlayerEntity other = findPlayer(uuid);
            pb.setPosition(uuid, other != null ? other.getEyePos() : PACKET_POS.get(uuid));
            float gain = config.voiceVolume * config.volumeOf(uuid);
            pb.submit(uuid, voice.seq(), voice.end(), voice.opus(), gain);
        }
    }

    static void onDisconnect() {
        status = Status.NO_SERVER;
        PLAYERS.clear();
        LAST_HEARD.clear();
        PACKET_POS.clear();
        micTest = false;
        ensureAudio();
    }

    private static void sendMic(int seq, boolean end, byte[] opus) {
        if (status != Status.CONNECTED) return;
        try {
            if (MinecraftClient.getInstance().getNetworkHandler() != null) {
                ClientPlayNetworking.send(new MicC2S(seq, end, opus));
                sentFrames++;
            }
        } catch (Exception ignored) {
            // La conexión se está cerrando.
        }
    }

    private static void sendState() {
        if (status != Status.CONNECTED || MinecraftClient.getInstance().getNetworkHandler() == null) return;
        if (!ClientPlayNetworking.canSend(StateC2S.ID)) return;
        ClientPlayNetworking.send(new StateC2S(VozConstants.PROTOCOL, config.micMuted, config.deafened));
    }

    // ---------------------------------------------------------------- audio

    /** Abre o cierra el micrófono y la salida según haga falta. */
    private static synchronized void ensureAudio() {
        boolean needed = status == Status.CONNECTED || micTest;
        if (needed) {
            if (playback == null) {
                playback = new VoicePlayback(config.outputDevice);
                playback.setMaxDistance(distance);
            }
            if (mic == null) {
                VoicePlayback pb = playback;
                mic = new MicThread(config, config.inputDevice,
                        () -> status == Status.CONNECTED,
                        () -> pushToTalkDown,
                        VoiceClient::sendMic,
                        frame -> {
                            if (micTest && pb != null) pb.submitLocal(frame);
                        });
            }
        } else {
            closeAudio();
        }
    }

    private static synchronized void closeAudio() {
        if (mic != null) mic.close();
        if (playback != null) playback.close();
        mic = null;
        playback = null;
    }

    public static synchronized void restartMic() {
        if (mic != null) mic.close();
        mic = null;
        ensureAudio();
    }

    public static synchronized void restartOutput() {
        closeAudio();
        ensureAudio();
    }

    public static void shutdown() {
        closeAudio();
    }

    // ---------------------------------------------------------------- acciones del jugador

    public static void setMicMuted(boolean muted) {
        config.micMuted = muted;
        config.save();
        sendState();
    }

    public static void setDeafened(boolean deafened) {
        config.deafened = deafened;
        config.save();
        if (deafened && playback != null) playback.stopAll();
        if (deafened) LAST_HEARD.clear();
        sendState();
    }

    public static void toggleMicMuted() {
        setMicMuted(!config.micMuted);
        notify(Text.translatable(config.micMuted ? "nexvoz.msg.mic_off" : "nexvoz.msg.mic_on")
                .formatted(config.micMuted ? Formatting.RED : Formatting.AQUA));
    }

    public static void toggleDeafened() {
        setDeafened(!config.deafened);
        notify(Text.translatable(config.deafened ? "nexvoz.msg.deafened" : "nexvoz.msg.undeafened")
                .formatted(config.deafened ? Formatting.RED : Formatting.AQUA));
    }

    public static void setPlayerMuted(UUID uuid, boolean muted) {
        if (muted) {
            config.mutedPlayers.add(uuid.toString());
            LAST_HEARD.remove(uuid);
            if (playback != null) playback.stopSpeaker(uuid);
        } else {
            config.mutedPlayers.remove(uuid.toString());
        }
        config.save();
    }

    public static void setPlayerVolume(UUID uuid, float volume) {
        if (Math.abs(volume - 1.0F) < 0.01F) config.playerVolumes.remove(uuid.toString());
        else config.playerVolumes.put(uuid.toString(), volume);
    }

    public static void setMicTest(boolean on) {
        micTest = on;
        ensureAudio();
    }

    public static boolean isMicTest() {
        return micTest;
    }

    // ---------------------------------------------------------------- consultas (para HUD y menú)

    public static Status status() {
        return status;
    }

    public static boolean isConnected() {
        return status == Status.CONNECTED;
    }

    public static float distance() {
        return distance;
    }

    /** ¿Se está enviando tu voz ahora mismo? */
    public static boolean isSelfSpeaking() {
        MicThread m = mic;
        return m != null && m.isTransmitting();
    }

    public static boolean isSelfVoiceDetected() {
        MicThread m = mic;
        return m != null && m.isVoiceDetected();
    }

    public static float micLevelDb() {
        MicThread m = mic;
        return m == null ? Pcm.SILENCE_DB : m.levelDb();
    }

    @Nullable
    public static String micError() {
        MicThread m = mic;
        return m == null ? null : m.error();
    }

    @Nullable
    public static String outputError() {
        VoicePlayback pb = playback;
        return pb == null ? null : pb.error();
    }

    public static boolean isSpeaking(UUID uuid) {
        if (config.deafened || config.isMuted(uuid)) return false;
        VoicePlayback pb = playback;
        if (pb != null && pb.isReady()) return pb.isAudible(uuid);
        Long t = LAST_HEARD.get(uuid);
        return t != null && System.currentTimeMillis() - t < SPEAKING_HOLD_MS;
    }

    /** Icono encima del nombre de otro jugador, o {@code null} si no hay que mostrar nada. */
    @Nullable
    public static Icon iconFor(UUID uuid) {
        if (status != Status.CONNECTED || !config.showNameTagIcons) return null;
        if (config.isMuted(uuid) && PLAYERS.containsKey(uuid)) return Icon.MUTED_BY_YOU;
        return isSpeaking(uuid) ? Icon.SPEAKING : null;
    }

    @Nullable
    public static RemotePlayer player(UUID uuid) {
        return PLAYERS.get(uuid);
    }

    /** Jugadores con el chat de voz (sin ti), ordenados: primero los cercanos y luego por nombre. */
    public static List<RemotePlayer> playersForMenu() {
        MinecraftClient client = MinecraftClient.getInstance();
        UUID self = client.player == null ? null : client.player.getUuid();
        List<RemotePlayer> list = new ArrayList<>();
        for (RemotePlayer p : PLAYERS.values()) if (!p.uuid().equals(self)) list.add(p);
        list.sort(Comparator.comparingDouble((RemotePlayer p) -> distanceTo(p.uuid())).thenComparing(p -> p.name().toLowerCase()));
        return list;
    }

    /** Distancia hasta un jugador, o infinito si no está a la vista. */
    public static double distanceTo(UUID uuid) {
        MinecraftClient client = MinecraftClient.getInstance();
        PlayerEntity other = findPlayer(uuid);
        if (client.player == null || other == null) return Double.POSITIVE_INFINITY;
        return client.player.getEyePos().distanceTo(other.getEyePos());
    }

    @Nullable
    private static PlayerEntity findPlayer(UUID uuid) {
        MinecraftClient client = MinecraftClient.getInstance();
        return client.world == null ? null : client.world.getPlayerByUuid(uuid);
    }

    // ---------------------------------------------------------------- tick

    static void tick(MinecraftClient client, boolean pttPressed) {
        pushToTalkDown = pttPressed;
        if (DEBUG && System.currentTimeMillis() - lastStatsAt > 5000) {
            lastStatsAt = System.currentTimeMillis();
            VoicePlayback p = playback;
            NexVoz.LOG.info("[debug] estado={} enviadas={} recibidas={} micro={} dB salida={}", status, sentFrames, receivedFrames,
                    Math.round(micLevelDb()), p == null ? "cerrada" : p.debugStats());
        }
        VoicePlayback pb = playback;
        if (pb == null || client.world == null) return;
        Camera camera = client.gameRenderer.getCamera();
        if (camera.isReady()) {
            Vector3fc f = camera.getHorizontalPlane();
            Vector3fc u = camera.getVerticalPlane();
            pb.setListener(camera.getCameraPos(), f.x(), f.y(), f.z(), u.x(), u.y(), u.z());
        }
        for (UUID uuid : pb.activeSpeakers()) {
            PlayerEntity other = client.world.getPlayerByUuid(uuid);
            if (other != null) pb.setPosition(uuid, other.getEyePos());
            else {
                Vec3d p = PACKET_POS.get(uuid);
                if (p != null) pb.setPosition(uuid, p);
            }
        }
    }

    private static void notify(Text text) {
        MinecraftClient client = MinecraftClient.getInstance();
        if (client.inGameHud != null) client.inGameHud.setOverlayMessage(text, false);
    }
}
