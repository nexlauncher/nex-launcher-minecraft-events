package com.nex.voz.server;

import com.mojang.brigadier.arguments.FloatArgumentType;
import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import com.nex.voz.net.VozPayloads.HelloS2C;
import com.nex.voz.net.VozPayloads.MicC2S;
import com.nex.voz.net.VozPayloads.PlayersS2C;
import com.nex.voz.net.VozPayloads.StateC2S;
import com.nex.voz.net.VozPayloads.VoiceS2C;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.fabric.api.networking.v1.ServerPlayConnectionEvents;
import net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.command.CommandManager;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.text.Text;
import net.minecraft.util.math.Vec3d;

/**
 * Reenvía el audio de cada jugador a los que están cerca, en el mismo mundo.
 * El servidor no descomprime nada: solo decide quién recibe cada trama.
 */
public final class VoiceServer {
    private static ServerConfig config = new ServerConfig();
    /** Jugadores conectados que tienen el mod (han enviado su estado). */
    private static final Map<UUID, PlayerVoice> PLAYERS = new ConcurrentHashMap<>();

    private VoiceServer() {}

    private static final class PlayerVoice {
        final String name;
        boolean micMuted;
        boolean deafened;
        long windowStart;
        int packetsInWindow;
        long received;
        long forwarded;

        PlayerVoice(String name) {
            this.name = name;
        }

        PlayersS2C.Entry entry(UUID uuid, boolean online) {
            return new PlayersS2C.Entry(uuid, name, online, micMuted, deafened);
        }
    }

    public static void init() {
        ServerLifecycleEvents.SERVER_STARTING.register(server -> {
            config = ServerConfig.load();
            PLAYERS.clear();
            NexVoz.LOG.info("Chat de voz activo: se oye a {} bloques.", config.distance);
        });
        ServerLifecycleEvents.SERVER_STOPPED.register(server -> PLAYERS.clear());

        // Los canales se negocian en la fase de configuración, así que al entrar ya se sabe
        // si el cliente tiene el mod: se le saluda (los clientes sin mod no reciben nada).
        ServerPlayConnectionEvents.JOIN.register((handler, sender, server) -> sendHello(handler.player));
        ServerPlayConnectionEvents.DISCONNECT.register((handler, server) -> {
            UUID uuid = handler.player.getUuid();
            PlayerVoice gone = PLAYERS.remove(uuid);
            if (gone != null) broadcast(server, new PlayersS2C(false, List.of(gone.entry(uuid, false))), uuid);
        });

        ServerPlayNetworking.registerGlobalReceiver(StateC2S.ID, (payload, ctx) -> onState(ctx.player(), payload));
        ServerPlayNetworking.registerGlobalReceiver(MicC2S.ID, (payload, ctx) -> onMic(ctx.player(), payload));

        CommandRegistrationCallback.EVENT.register((dispatcher, registry, env) -> dispatcher.register(
                CommandManager.literal("nexvoz")
                        .requires(CommandManager.requirePermissionLevel(CommandManager.GAMEMASTERS_CHECK))
                        .then(CommandManager.literal("reload").executes(c -> {
                            config = ServerConfig.load();
                            helloAll(c.getSource().getServer());
                            c.getSource().sendFeedback(() -> Text.literal("Nex Voz: configuración recargada (distancia " + config.distance + " bloques)."), true);
                            return 1;
                        }))
                        .then(CommandManager.literal("distance")
                                .then(CommandManager.argument("blocks", FloatArgumentType.floatArg(1.0F, 512.0F)).executes(c -> {
                                    config.distance = FloatArgumentType.getFloat(c, "blocks");
                                    config.save();
                                    helloAll(c.getSource().getServer());
                                    c.getSource().sendFeedback(() -> Text.literal("Nex Voz: ahora se oye a " + config.distance + " bloques."), true);
                                    return 1;
                                })))
                        .then(CommandManager.literal("status").executes(c -> {
                            int n = PLAYERS.size();
                            c.getSource().sendFeedback(() -> Text.literal("Nex Voz: " + n + " jugador(es) con chat de voz · distancia " + config.distance + " bloques."), false);
                            PLAYERS.forEach((u, v) -> c.getSource().sendFeedback(() -> Text.literal(" · " + v.name
                                    + (v.micMuted ? " [micro silenciado]" : "") + (v.deafened ? " [ensordecido]" : "")
                                    + " — tramas recibidas " + v.received + ", reenviadas " + v.forwarded), false));
                            return n;
                        }))));
    }

    public static ServerConfig config() {
        return config;
    }

    private static void sendHello(ServerPlayerEntity player) {
        if (ServerPlayNetworking.canSend(player, HelloS2C.ID)) {
            ServerPlayNetworking.send(player, new HelloS2C(VozConstants.PROTOCOL, config.distance));
        }
    }

    private static void helloAll(MinecraftServer server) {
        for (ServerPlayerEntity p : server.getPlayerManager().getPlayerList()) sendHello(p);
    }

    private static void onState(ServerPlayerEntity player, StateC2S state) {
        if (state.protocol() != VozConstants.PROTOCOL) {
            NexVoz.LOG.warn("{} usa otra versión de Nex Voz (protocolo {} ≠ {}); se ignora su voz.",
                    player.getName().getString(), state.protocol(), VozConstants.PROTOCOL);
            return;
        }
        UUID uuid = player.getUuid();
        boolean isNew = !PLAYERS.containsKey(uuid);
        PlayerVoice pv = PLAYERS.computeIfAbsent(uuid, u -> new PlayerVoice(player.getName().getString()));
        pv.micMuted = state.micMuted();
        pv.deafened = state.deafened();

        if (isNew) {
            List<PlayersS2C.Entry> all = new ArrayList<>();
            PLAYERS.forEach((u, v) -> all.add(v.entry(u, true)));
            ServerPlayNetworking.send(player, new PlayersS2C(true, all));
        }
        broadcast(player.getEntityWorld().getServer(), new PlayersS2C(false, List.of(pv.entry(uuid, true))), uuid);
    }

    private static void onMic(ServerPlayerEntity sender, MicC2S mic) {
        PlayerVoice pv = PLAYERS.get(sender.getUuid());
        if (pv == null || pv.micMuted) return;
        if (mic.opus().length == 0 && !mic.end()) return;

        // Límite de tramas por segundo para que nadie pueda saturar el servidor.
        long now = System.currentTimeMillis();
        if (now - pv.windowStart >= 1000) {
            pv.windowStart = now;
            pv.packetsInWindow = 0;
        }
        if (++pv.packetsInWindow > config.maxPacketsPerSecond) return;
        pv.received++;

        Vec3d from = sender.getEyePos();
        double maxSq = (double) config.distance * config.distance;
        boolean senderSpectator = sender.isSpectator();
        VoiceS2C out = new VoiceS2C(sender.getUuid(), mic.seq(), mic.end(), from.x, from.y, from.z, mic.opus());

        for (ServerPlayerEntity listener : sender.getEntityWorld().getPlayers()) {
            if (listener == sender) continue;
            PlayerVoice lv = PLAYERS.get(listener.getUuid());
            if (lv == null || lv.deafened) continue;
            if (senderSpectator && config.spectatorsOnlyHeardBySpectators && !listener.isSpectator()) continue;
            if (listener.getEyePos().squaredDistanceTo(from) > maxSq) continue;
            ServerPlayNetworking.send(listener, out);
            pv.forwarded++;
        }
    }

    /** Envía un cambio de la lista a todos los jugadores con el mod (menos {@code except}, que ya lo sabe). */
    private static void broadcast(MinecraftServer server, PlayersS2C update, UUID except) {
        if (server == null) return;
        for (ServerPlayerEntity p : server.getPlayerManager().getPlayerList()) {
            if (p.getUuid().equals(except) || !PLAYERS.containsKey(p.getUuid())) continue;
            ServerPlayNetworking.send(p, update);
        }
    }
}
