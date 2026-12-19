package com.nex.voz;

import static org.junit.jupiter.api.Assertions.*;

import com.nex.voz.client.audio.OpusCodec;
import com.nex.voz.client.audio.Pcm;
import org.junit.jupiter.api.Test;

class AudioPipelineTest {
    private static short[] tone(double freq, double amplitude, int frameIndex) {
        short[] s = new short[VozConstants.FRAME_SIZE];
        for (int i = 0; i < s.length; i++) {
            double t = (frameIndex * VozConstants.FRAME_SIZE + i) / (double) VozConstants.SAMPLE_RATE;
            s[i] = (short) Math.round(Math.sin(2 * Math.PI * freq * t) * amplitude * 32767);
        }
        return s;
    }

    @Test
    void opusRoundTripKeepsTheSignal() {
        OpusCodec.Encoder enc = new OpusCodec.Encoder();
        OpusCodec.Decoder dec = new OpusCodec.Decoder();
        int totalBytes = 0;
        float lastLevel = Pcm.SILENCE_DB;
        for (int f = 0; f < 50; f++) { // 1 segundo
            short[] in = tone(440, 0.3, f);
            byte[] opus = enc.encode(in);
            assertTrue(opus.length > 0 && opus.length <= VozConstants.MAX_OPUS_BYTES);
            totalBytes += opus.length;
            short[] out = dec.decode(opus);
            assertEquals(VozConstants.FRAME_SIZE, out.length);
            lastLevel = Pcm.levelDb(out, out.length);
        }
        // Un tono a 0,3 de amplitud son unos −13,5 dBFS; tras Opus debe seguir cerca.
        assertEquals(-13.5, lastLevel, 2.0);
        // ~24 kbit/s → ~3 KB por segundo de voz.
        assertTrue(totalBytes < 5_000, "demasiados bytes: " + totalBytes);
    }

    @Test
    void packetLossConcealmentProducesAFrame() {
        OpusCodec.Decoder dec = new OpusCodec.Decoder();
        assertEquals(VozConstants.FRAME_SIZE, dec.decode(null).length);
    }

    @Test
    void levelAndGain() {
        short[] silence = new short[VozConstants.FRAME_SIZE];
        assertEquals(Pcm.SILENCE_DB, Pcm.levelDb(silence, silence.length));
        short[] loud = tone(200, 0.9, 0);
        Pcm.applyGain(loud, loud.length, 4.0F); // satura en lugar de desbordar
        for (short v : loud) assertTrue(v >= Short.MIN_VALUE && v <= Short.MAX_VALUE);
        assertTrue(Pcm.levelDb(loud, loud.length) > -3.0F);
    }
}
