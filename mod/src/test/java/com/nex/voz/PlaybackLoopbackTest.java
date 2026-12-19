package com.nex.voz;

import static org.junit.jupiter.api.Assertions.*;

import com.nex.voz.client.audio.OpusCodec;
import com.nex.voz.client.audio.VoicePlayback;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.UUID;
import net.minecraft.util.math.Vec3d;
import org.junit.jupiter.api.Test;

/**
 * Reproduce un tono a través de VoicePlayback con el dispositivo «loopback» de OpenAL
 * (sin altavoces) y comprueba el WAV resultante: que suena y que suena por el lado correcto.
 */
class PlaybackLoopbackTest {
    private static double[] levels(File wav) throws Exception {
        byte[] all = Files.readAllBytes(wav.toPath());
        ByteBuffer b = ByteBuffer.wrap(all, 44, all.length - 44).order(ByteOrder.LITTLE_ENDIAN);
        double l = 0, r = 0;
        int n = 0;
        while (b.remaining() >= 4) {
            short sl = b.getShort(), sr = b.getShort();
            l += sl * sl;
            r += sr * sr;
            n++;
        }
        return new double[]{Math.sqrt(l / Math.max(1, n)), Math.sqrt(r / Math.max(1, n))};
    }

    private static double[] play(Vec3d speakerPos, float facingYawDeg) throws Exception {
        File out = File.createTempFile("nexvoz", ".wav");
        System.setProperty("nexvoz.debug.outputFile", out.getAbsolutePath());
        VoicePlayback pb = new VoicePlayback("");
        try {
            for (int i = 0; i < 100 && !pb.isReady() && pb.error() == null; i++) Thread.sleep(20);
            assertNull(pb.error(), "error al abrir la salida");
            assertTrue(pb.isReady());
            // Oyente en el origen mirando hacia -Z (yaw 180 en Minecraft) o hacia donde se indique.
            double yaw = Math.toRadians(facingYawDeg);
            float fx = (float) -Math.sin(yaw), fz = (float) Math.cos(yaw);
            pb.setListener(Vec3d.ZERO, fx, 0, fz, 0, 1, 0);
            UUID speaker = UUID.randomUUID();
            pb.setPosition(speaker, speakerPos);
            OpusCodec.Encoder enc = new OpusCodec.Encoder();
            boolean sawAudible = false;
            for (int f = 0; f < 50; f++) {
                short[] pcm = new short[VozConstants.FRAME_SIZE];
                for (int i = 0; i < pcm.length; i++) {
                    pcm[i] = (short) (Math.sin(2 * Math.PI * 300 * (f * pcm.length + i) / 48000.0) * 8000);
                }
                pb.submit(speaker, f, false, enc.encode(pcm), 1.0F);
                Thread.sleep(20);
                sawAudible |= pb.isAudible(speaker);
            }
            pb.submit(speaker, 50, true, new byte[0], 1.0F);
            Thread.sleep(200);
            assertTrue(sawAudible, "la fuente nunca llegó a sonar: " + pb.debugStats());
        } finally {
            pb.close();
            Thread.sleep(150);
            System.clearProperty("nexvoz.debug.outputFile");
        }
        double[] lv = levels(out);
        out.delete();
        return lv;
    }

    @Test
    void nearbyVoiceIsAudibleAndPanned() throws Exception {
        // Minecraft: yaw 0 mira a +Z; a su derecha está −X.
        double[] right = play(new Vec3d(-3, 0, 0), 0);
        assertTrue(right[0] + right[1] > 200, "no se oye nada: L=" + right[0] + " R=" + right[1]);
        assertTrue(right[1] > right[0] * 1.5, "debería sonar más por la derecha: L=" + right[0] + " R=" + right[1]);
    }

    /** Regresión: tras una pausa (fuente parada) la frase siguiente también tiene que sonar. */
    @Test
    void secondPhraseAfterPauseIsAudible() throws Exception {
        File out = File.createTempFile("nexvoz", ".wav");
        System.setProperty("nexvoz.debug.outputFile", out.getAbsolutePath());
        VoicePlayback pb = new VoicePlayback("");
        try {
            for (int i = 0; i < 100 && !pb.isReady(); i++) Thread.sleep(20);
            pb.setListener(Vec3d.ZERO, 0, 0, 1, 0, 1, 0);
            UUID speaker = UUID.randomUUID();
            pb.setPosition(speaker, new Vec3d(0, 0, 2));
            OpusCodec.Encoder enc = new OpusCodec.Encoder();
            int seq = 0;
            for (int phrase = 0; phrase < 3; phrase++) {
                boolean audible = false;
                for (int f = 0; f < 25; f++) {
                    short[] pcm = new short[VozConstants.FRAME_SIZE];
                    for (int i = 0; i < pcm.length; i++) pcm[i] = (short) (Math.sin(2 * Math.PI * 250 * i / 48000.0) * 8000);
                    pb.submit(speaker, seq++, false, enc.encode(pcm), 1.0F);
                    Thread.sleep(20);
                    audible |= pb.isAudible(speaker);
                }
                pb.submit(speaker, seq++, true, new byte[0], 1.0F);
                enc.reset();
                assertTrue(audible, "la frase " + (phrase + 1) + " no sonó: " + pb.debugStats());
                Thread.sleep(400); // pausa: la fuente se queda sin datos y se para
                assertFalse(pb.isAudible(speaker), "debería haber parado tras la frase " + (phrase + 1));
            }
        } finally {
            pb.close();
            Thread.sleep(150);
            System.clearProperty("nexvoz.debug.outputFile");
            out.delete();
        }
    }

    @Test
    void voiceBeyondRangeIsSilent() throws Exception {
        double[] far = play(new Vec3d(0, 0, 60), 0);
        assertTrue(far[0] + far[1] < 50, "debería ser silencio: L=" + far[0] + " R=" + far[1]);
    }
}
