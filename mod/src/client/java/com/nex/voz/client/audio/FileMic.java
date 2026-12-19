package com.nex.voz.client.audio;

import com.nex.voz.VozConstants;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;

/**
 * Micrófono simulado para pruebas: reproduce en bucle un WAV (48 kHz, 16 bits, mono) a velocidad real.
 * Se activa con {@code -Dnexvoz.debug.micFile=ruta.wav}.
 */
public final class FileMic implements MicSource {
    private final short[] samples;
    private int pos;
    private long nextFrameAt = System.nanoTime();
    private volatile boolean open = true;

    public FileMic(String path) throws Exception {
        try (AudioInputStream in = AudioSystem.getAudioInputStream(new File(path))) {
            AudioFormat f = in.getFormat();
            if (f.getSampleRate() != VozConstants.SAMPLE_RATE || f.getChannels() != 1 || f.getSampleSizeInBits() != 16) {
                throw new IllegalArgumentException("El WAV debe ser 48 kHz, mono, 16 bits: " + f);
            }
            byte[] raw = readAll(in);
            samples = new short[raw.length / 2];
            for (int i = 0; i < samples.length; i++) {
                int lo = raw[2 * i] & 0xff, hi = raw[2 * i + 1];
                samples[i] = (short) (f.isBigEndian() ? ((raw[2 * i] << 8) | (raw[2 * i + 1] & 0xff)) : ((hi << 8) | lo));
            }
        }
        if (samples.length < VozConstants.FRAME_SIZE) throw new IllegalArgumentException("WAV demasiado corto");
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        in.transferTo(out);
        return out.toByteArray();
    }

    @Override
    public boolean read(short[] frame) throws InterruptedException {
        if (!open) return false;
        nextFrameAt += VozConstants.FRAME_MS * 1_000_000L;
        long wait = nextFrameAt - System.nanoTime();
        if (wait > 0) Thread.sleep(wait / 1_000_000L, (int) (wait % 1_000_000L));
        else if (wait < -200_000_000L) nextFrameAt = System.nanoTime();
        for (int i = 0; i < frame.length; i++) {
            frame[i] = samples[pos];
            pos = (pos + 1) % samples.length;
        }
        return open;
    }

    @Override
    public void close() {
        open = false;
    }
}
