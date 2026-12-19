package com.nex.voz.client.audio;

/** Origen de audio del micrófono: entrega tramas de 20 ms (960 muestras, 48 kHz, mono). */
public interface MicSource extends AutoCloseable {
    /** Bloquea hasta llenar {@code frame}. Devuelve {@code false} si se ha cerrado. */
    boolean read(short[] frame) throws InterruptedException;

    @Override
    void close();
}
