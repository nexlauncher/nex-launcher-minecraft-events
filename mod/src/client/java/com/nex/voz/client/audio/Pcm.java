package com.nex.voz.client.audio;

/** Utilidades para audio PCM de 16 bits. */
public final class Pcm {
    public static final float SILENCE_DB = -100.0F;

    private Pcm() {}

    /** Nivel RMS en dBFS (0 = máximo, −100 = silencio). */
    public static float levelDb(short[] samples, int count) {
        if (count <= 0) return SILENCE_DB;
        double sum = 0;
        for (int i = 0; i < count; i++) {
            double s = samples[i] / 32768.0;
            sum += s * s;
        }
        double rms = Math.sqrt(sum / count);
        if (rms <= 1e-5) return SILENCE_DB;
        return (float) Math.max(SILENCE_DB, 20.0 * Math.log10(rms));
    }

    /** Multiplica las muestras por {@code gain} saturando en vez de desbordar. */
    public static void applyGain(short[] samples, int count, float gain) {
        if (gain == 1.0F) return;
        for (int i = 0; i < count; i++) {
            int v = Math.round(samples[i] * gain);
            samples[i] = (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, v));
        }
    }
}
