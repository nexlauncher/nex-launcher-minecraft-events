package com.nex.voz.net;

import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry;
import net.minecraft.network.PacketByteBuf;
import net.minecraft.network.codec.PacketCodec;
import net.minecraft.network.packet.CustomPayload;
import net.minecraft.util.Identifier;

/**
 * Paquetes del chat de voz. Todos viajan como «custom payload» por la conexión de Minecraft.
 *
 * <pre>
 * Cliente → servidor   nexvoz:mic     trama de audio del micrófono
 *                      nexvoz:state   micro silenciado / ensordecido
 * Servidor → cliente   nexvoz:hello   el servidor tiene el chat de voz (+ distancia)
 *                      nexvoz:voice   trama de audio de otro jugador cercano
 *                      nexvoz:players quién tiene el chat de voz y su estado
 * </pre>
 */
public final class VozPayloads {
    private VozPayloads() {}

    public static Identifier id(String path) {
        return Identifier.of(NexVoz.MOD_ID, path);
    }

    public static void register() {
        PayloadTypeRegistry.playC2S().register(MicC2S.ID, MicC2S.CODEC);
        PayloadTypeRegistry.playC2S().register(StateC2S.ID, StateC2S.CODEC);
        PayloadTypeRegistry.playS2C().register(HelloS2C.ID, HelloS2C.CODEC);
        PayloadTypeRegistry.playS2C().register(VoiceS2C.ID, VoiceS2C.CODEC);
        PayloadTypeRegistry.playS2C().register(PlayersS2C.ID, PlayersS2C.CODEC);
    }

    /** Trama Opus de 20 ms capturada por el micrófono. {@code end} marca el final de una frase. */
    public record MicC2S(int seq, boolean end, byte[] opus) implements CustomPayload {
        public static final Id<MicC2S> ID = new Id<>(id("mic"));
        public static final PacketCodec<PacketByteBuf, MicC2S> CODEC = CustomPayload.codecOf(MicC2S::write, MicC2S::new);

        private MicC2S(PacketByteBuf buf) {
            this(buf.readVarInt(), buf.readBoolean(), buf.readByteArray(VozConstants.MAX_OPUS_BYTES));
        }

        private void write(PacketByteBuf buf) {
            buf.writeVarInt(seq);
            buf.writeBoolean(end);
            buf.writeByteArray(opus);
        }

        @Override
        public Id<? extends CustomPayload> getId() {
            return ID;
        }
    }

    /** Estado del jugador: lo usa el servidor para no enviar audio a quien está ensordecido. */
    public record StateC2S(int protocol, boolean micMuted, boolean deafened) implements CustomPayload {
        public static final Id<StateC2S> ID = new Id<>(id("state"));
        public static final PacketCodec<PacketByteBuf, StateC2S> CODEC = CustomPayload.codecOf(StateC2S::write, StateC2S::new);

        private StateC2S(PacketByteBuf buf) {
            this(buf.readVarInt(), buf.readBoolean(), buf.readBoolean());
        }

        private void write(PacketByteBuf buf) {
            buf.writeVarInt(protocol);
            buf.writeBoolean(micMuted);
            buf.writeBoolean(deafened);
        }

        @Override
        public Id<? extends CustomPayload> getId() {
            return ID;
        }
    }

    /** El servidor anuncia que tiene el chat de voz y a qué distancia se oye. */
    public record HelloS2C(int protocol, float distance) implements CustomPayload {
        public static final Id<HelloS2C> ID = new Id<>(id("hello"));
        public static final PacketCodec<PacketByteBuf, HelloS2C> CODEC = CustomPayload.codecOf(HelloS2C::write, HelloS2C::new);

        private HelloS2C(PacketByteBuf buf) {
            this(buf.readVarInt(), buf.readFloat());
        }

        private void write(PacketByteBuf buf) {
            buf.writeVarInt(protocol);
            buf.writeFloat(distance);
        }

        @Override
        public Id<? extends CustomPayload> getId() {
            return ID;
        }
    }

    /** Audio de otro jugador, con la posición (ojos) desde la que habla. */
    public record VoiceS2C(UUID sender, int seq, boolean end, double x, double y, double z, byte[] opus)
            implements CustomPayload {
        public static final Id<VoiceS2C> ID = new Id<>(id("voice"));
        public static final PacketCodec<PacketByteBuf, VoiceS2C> CODEC = CustomPayload.codecOf(VoiceS2C::write, VoiceS2C::new);

        private VoiceS2C(PacketByteBuf buf) {
            this(buf.readUuid(), buf.readVarInt(), buf.readBoolean(), buf.readDouble(), buf.readDouble(), buf.readDouble(),
                    buf.readByteArray(VozConstants.MAX_OPUS_BYTES));
        }

        private void write(PacketByteBuf buf) {
            buf.writeUuid(sender);
            buf.writeVarInt(seq);
            buf.writeBoolean(end);
            buf.writeDouble(x);
            buf.writeDouble(y);
            buf.writeDouble(z);
            buf.writeByteArray(opus);
        }

        @Override
        public Id<? extends CustomPayload> getId() {
            return ID;
        }
    }

    /**
     * Lista de jugadores con el chat de voz. Con {@code full} sustituye la lista entera;
     * si no, son cambios sueltos ({@code online = false} significa que se ha ido).
     */
    public record PlayersS2C(boolean full, List<Entry> entries) implements CustomPayload {
        public static final Id<PlayersS2C> ID = new Id<>(id("players"));
        public static final PacketCodec<PacketByteBuf, PlayersS2C> CODEC = CustomPayload.codecOf(PlayersS2C::write, PlayersS2C::read);
        private static final int MAX_ENTRIES = 4096;

        public record Entry(UUID uuid, String name, boolean online, boolean micMuted, boolean deafened) {}

        private static PlayersS2C read(PacketByteBuf buf) {
            boolean full = buf.readBoolean();
            int n = buf.readVarInt();
            if (n < 0 || n > MAX_ENTRIES) throw new IllegalArgumentException("Demasiados jugadores: " + n);
            List<Entry> list = new ArrayList<>(n);
            for (int i = 0; i < n; i++) {
                UUID uuid = buf.readUuid();
                String name = buf.readString(64);
                int flags = buf.readByte();
                list.add(new Entry(uuid, name, (flags & 1) != 0, (flags & 2) != 0, (flags & 4) != 0));
            }
            return new PlayersS2C(full, list);
        }

        private void write(PacketByteBuf buf) {
            buf.writeBoolean(full);
            buf.writeVarInt(entries.size());
            for (Entry e : entries) {
                buf.writeUuid(e.uuid());
                buf.writeString(e.name(), 64);
                buf.writeByte((e.online() ? 1 : 0) | (e.micMuted() ? 2 : 0) | (e.deafened() ? 4 : 0));
            }
        }

        @Override
        public Id<? extends CustomPayload> getId() {
            return ID;
        }
    }
}
