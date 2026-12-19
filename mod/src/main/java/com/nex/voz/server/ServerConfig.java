package com.nex.voz.server;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import net.fabricmc.loader.api.FabricLoader;

/** Configuración del servidor: {@code config/nexvoz-server.json}. */
public final class ServerConfig {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    /** Distancia en bloques a la que se oye a un jugador. */
    public float distance = VozConstants.DEFAULT_DISTANCE;
    /** Los espectadores oyen a todos, pero solo los espectadores les oyen a ellos (evita chivatazos en eventos). */
    public boolean spectatorsOnlyHeardBySpectators = true;
    /** Tramas por segundo que se aceptan de cada jugador (50 = audio continuo). */
    public int maxPacketsPerSecond = 75;

    public static Path path() {
        return FabricLoader.getInstance().getConfigDir().resolve("nexvoz-server.json");
    }

    public static ServerConfig load() {
        Path file = path();
        ServerConfig cfg = null;
        if (Files.isRegularFile(file)) {
            try {
                cfg = GSON.fromJson(Files.readString(file, StandardCharsets.UTF_8), ServerConfig.class);
            } catch (Exception e) {
                NexVoz.LOG.warn("No se pudo leer {}: {}. Se usan los valores por defecto.", file, e.toString());
            }
        }
        if (cfg == null) cfg = new ServerConfig();
        cfg.sanitize();
        cfg.save();
        return cfg;
    }

    private void sanitize() {
        if (!(distance >= 1.0F && distance <= 512.0F)) distance = VozConstants.DEFAULT_DISTANCE;
        if (maxPacketsPerSecond < 50 || maxPacketsPerSecond > 500) maxPacketsPerSecond = 75;
    }

    public void save() {
        try {
            Files.createDirectories(path().getParent());
            Files.writeString(path(), GSON.toJson(this), StandardCharsets.UTF_8);
        } catch (IOException e) {
            NexVoz.LOG.warn("No se pudo guardar {}: {}", path(), e.toString());
        }
    }
}
