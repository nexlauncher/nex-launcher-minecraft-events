package com.nex.voz.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.nex.voz.NexVoz;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import net.fabricmc.loader.api.FabricLoader;

/** Ajustes del jugador: {@code config/nexvoz.json}. */
public final class ClientConfig {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    public enum Mode { VOICE, PUSH_TO_TALK }

    public boolean micMuted = false;
    public boolean deafened = false;
    public Mode mode = Mode.VOICE;
    /** Nivel (dBFS) a partir del cual se considera que hablas en modo «por voz». */
    public float thresholdDb = -42.0F;
    /** Amplificación del micrófono (1 = sin cambios). */
    public float micGain = 1.0F;
    /** Volumen general de las voces (1 = 100 %). */
    public float voiceVolume = 1.0F;
    /** Nombre del dispositivo OpenAL; vacío = el predeterminado del sistema. */
    public String inputDevice = "";
    public String outputDevice = "";
    public boolean showHud = true;
    public boolean showNameTagIcons = true;
    /** Jugadores silenciados por ti (UUID). */
    public Set<String> mutedPlayers = new HashSet<>();
    /** Volumen por jugador (UUID → 0..2). */
    public Map<String, Float> playerVolumes = new HashMap<>();

    public static Path path() {
        return FabricLoader.getInstance().getConfigDir().resolve("nexvoz.json");
    }

    public static ClientConfig load() {
        ClientConfig cfg = null;
        if (Files.isRegularFile(path())) {
            try {
                cfg = GSON.fromJson(Files.readString(path(), StandardCharsets.UTF_8), ClientConfig.class);
            } catch (Exception e) {
                NexVoz.LOG.warn("No se pudo leer {}: {}", path(), e.toString());
            }
        }
        if (cfg == null) cfg = new ClientConfig();
        cfg.sanitize();
        return cfg;
    }

    private void sanitize() {
        if (mode == null) mode = Mode.VOICE;
        if (!(thresholdDb >= -80 && thresholdDb <= 0)) thresholdDb = -42.0F;
        if (!(micGain >= 0 && micGain <= 4)) micGain = 1.0F;
        if (!(voiceVolume >= 0 && voiceVolume <= 2)) voiceVolume = 1.0F;
        if (inputDevice == null) inputDevice = "";
        if (outputDevice == null) outputDevice = "";
        if (mutedPlayers == null) mutedPlayers = new HashSet<>();
        if (playerVolumes == null) playerVolumes = new HashMap<>();
        playerVolumes.values().removeIf(v -> v == null || !(v >= 0 && v <= 2));
    }

    public synchronized void save() {
        try {
            Files.createDirectories(path().getParent());
            Files.writeString(path(), GSON.toJson(this), StandardCharsets.UTF_8);
        } catch (IOException e) {
            NexVoz.LOG.warn("No se pudo guardar {}: {}", path(), e.toString());
        }
    }

    public boolean isMuted(UUID uuid) {
        return mutedPlayers.contains(uuid.toString());
    }

    public float volumeOf(UUID uuid) {
        Float v = playerVolumes.get(uuid.toString());
        return v == null ? 1.0F : v;
    }
}
