package com.nex.voz;

import static org.junit.jupiter.api.Assertions.*;

import com.nex.voz.net.VozPayloads.HelloS2C;
import com.nex.voz.net.VozPayloads.MicC2S;
import com.nex.voz.net.VozPayloads.PlayersS2C;
import com.nex.voz.net.VozPayloads.StateC2S;
import com.nex.voz.net.VozPayloads.VoiceS2C;
import io.netty.buffer.Unpooled;
import java.util.List;
import java.util.UUID;
import net.minecraft.network.PacketByteBuf;
import net.minecraft.network.codec.PacketCodec;
import org.junit.jupiter.api.Test;

class PayloadCodecTest {
    private static <T> T roundTrip(PacketCodec<PacketByteBuf, T> codec, T value) {
        PacketByteBuf buf = new PacketByteBuf(Unpooled.buffer());
        codec.encode(buf, value);
        T back = codec.decode(buf);
        assertEquals(0, buf.readableBytes(), "sobran bytes");
        return back;
    }

    @Test
    void mic() {
        MicC2S back = roundTrip(MicC2S.CODEC, new MicC2S(1234, false, new byte[]{1, 2, 3}));
        assertEquals(1234, back.seq());
        assertFalse(back.end());
        assertArrayEquals(new byte[]{1, 2, 3}, back.opus());
    }

    @Test
    void voiceKeepsSenderAndPosition() {
        UUID u = UUID.randomUUID();
        VoiceS2C back = roundTrip(VoiceS2C.CODEC, new VoiceS2C(u, 7, true, 1.5, 64.62, -2_999_999.25, new byte[0]));
        assertEquals(u, back.sender());
        assertEquals(7, back.seq());
        assertTrue(back.end());
        assertEquals(-2_999_999.25, back.z());
        assertEquals(0, back.opus().length);
    }

    @Test
    void stateHelloAndPlayers() {
        StateC2S s = roundTrip(StateC2S.CODEC, new StateC2S(VozConstants.PROTOCOL, true, false));
        assertTrue(s.micMuted());
        assertFalse(s.deafened());
        HelloS2C h = roundTrip(HelloS2C.CODEC, new HelloS2C(VozConstants.PROTOCOL, 48.0F));
        assertEquals(48.0F, h.distance());

        UUID a = UUID.randomUUID(), b = UUID.randomUUID();
        PlayersS2C p = roundTrip(PlayersS2C.CODEC, new PlayersS2C(true, List.of(
                new PlayersS2C.Entry(a, "Ana", true, false, true),
                new PlayersS2C.Entry(b, "Beto", false, true, false))));
        assertTrue(p.full());
        assertEquals(2, p.entries().size());
        assertEquals(new PlayersS2C.Entry(a, "Ana", true, false, true), p.entries().get(0));
        assertEquals(new PlayersS2C.Entry(b, "Beto", false, true, false), p.entries().get(1));
    }

    @Test
    void oversizedOpusIsRejected() {
        PacketByteBuf buf = new PacketByteBuf(Unpooled.buffer());
        buf.writeVarInt(1);
        buf.writeBoolean(false);
        buf.writeByteArray(new byte[VozConstants.MAX_OPUS_BYTES + 1]);
        assertThrows(RuntimeException.class, () -> MicC2S.CODEC.decode(buf));
    }
}
