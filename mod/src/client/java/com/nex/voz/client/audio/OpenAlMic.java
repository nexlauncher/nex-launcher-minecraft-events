package com.nex.voz.client.audio;

import com.nex.voz.VozConstants;
import java.nio.ShortBuffer;
import org.lwjgl.BufferUtils;
import org.lwjgl.openal.AL10;
import org.lwjgl.openal.ALC10;
import org.lwjgl.openal.ALC11;

/** Micrófono real mediante la captura de OpenAL (la misma librería de audio que usa Minecraft). */
public final class OpenAlMic implements MicSource {
    private static final int FRAME = VozConstants.FRAME_SIZE;
    private final long device;
    private final ShortBuffer buffer = BufferUtils.createShortBuffer(FRAME);
    private volatile boolean open = true;

    /** @param name nombre del dispositivo o vacío para el predeterminado. */
    public OpenAlMic(String name) {
        device = ALC11.alcCaptureOpenDevice(name == null || name.isEmpty() ? null : name,
                VozConstants.SAMPLE_RATE, AL10.AL_FORMAT_MONO16, FRAME * 16);
        if (device == 0L) throw new IllegalStateException("No se pudo abrir el micrófono «" + (name == null || name.isEmpty() ? "predeterminado" : name) + "»");
        ALC11.alcCaptureStart(device);
    }

    @Override
    public boolean read(short[] frame) throws InterruptedException {
        while (open) {
            int available = ALC10.alcGetInteger(device, ALC11.ALC_CAPTURE_SAMPLES);
            // Si se acumula retraso (más de 100 ms), se descarta lo viejo.
            while (available > FRAME * 5) {
                ALC11.alcCaptureSamples(device, buffer, FRAME);
                available -= FRAME;
            }
            if (available >= FRAME) {
                ALC11.alcCaptureSamples(device, buffer, FRAME);
                buffer.get(0, frame, 0, FRAME);
                return true;
            }
            Thread.sleep(2);
        }
        return false;
    }

    @Override
    public synchronized void close() {
        if (!open) return;
        open = false;
        ALC11.alcCaptureStop(device);
        ALC11.alcCaptureCloseDevice(device);
    }
}
