package com.nex.voz;

/** Valores compartidos por el cliente y el servidor. */
public final class VozConstants {
    /** Versión del protocolo de red. Súbela si cambia el formato de los paquetes. */
    public static final int PROTOCOL = 1;
    /** Opus a 48 kHz, mono, tramas de 20 ms. */
    public static final int SAMPLE_RATE = 48_000;
    public static final int FRAME_SIZE = 960;
    public static final int FRAME_MS = 20;
    /** Tamaño máximo de una trama Opus aceptada (a 24 kbit/s una trama ocupa ~60 bytes). */
    public static final int MAX_OPUS_BYTES = 1_000;
    /** Distancia por defecto, en bloques, a la que se oye a otro jugador. */
    public static final float DEFAULT_DISTANCE = 48.0F;

    private VozConstants() {}
}
