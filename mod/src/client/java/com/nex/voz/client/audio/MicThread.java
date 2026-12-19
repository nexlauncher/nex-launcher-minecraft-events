package com.nex.voz.client.audio;

import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import com.nex.voz.client.ClientConfig;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.jetbrains.annotations.Nullable;

/**
 * Lee el micrófono cada 20 ms, decide si estás hablando (por voz o pulsando la tecla)
 * y, si es así, comprime la trama en Opus y la entrega para enviarla al servidor.
 */
public final class MicThread implements Runnable {
    /** Tras dejar de superar el umbral se sigue transmitiendo este número de tramas (evita cortes entre palabras). */
    private static final int HANGOVER_FRAMES = 15;

    public interface Sink {
        /** Trama lista para enviar; {@code end} marca el final de la frase (con {@code opus} vacío). */
        void send(int seq, boolean end, byte[] opus);
    }

    private final ClientConfig config;
    private final String deviceName;
    private final Supplier<Boolean> canTransmit;
    private final Supplier<Boolean> pushToTalkDown;
    private final Sink sink;
    @Nullable private final Consumer<short[]> monitor;
    private final Thread thread;
    private volatile boolean running = true;
    private volatile float levelDb = Pcm.SILENCE_DB;
    private volatile boolean transmitting;
    private volatile boolean voiceDetected;
    private volatile String error;
    private volatile MicSource source;

    /**
     * @param canTransmit  ¿hay servidor de voz y el micro no está silenciado?
     * @param monitor      recibe cada trama (para «Probar micrófono»); puede ser {@code null}
     */
    public MicThread(ClientConfig config, String deviceName, Supplier<Boolean> canTransmit, Supplier<Boolean> pushToTalkDown,
                     Sink sink, @Nullable Consumer<short[]> monitor) {
        this.config = config;
        this.deviceName = deviceName == null ? "" : deviceName;
        this.canTransmit = canTransmit;
        this.pushToTalkDown = pushToTalkDown;
        this.sink = sink;
        this.monitor = monitor;
        thread = new Thread(this, "NexVoz-Mic");
        thread.setDaemon(true);
        thread.start();
    }

    @Override
    public void run() {
        try {
            String debugFile = System.getProperty("nexvoz.debug.micFile");
            source = debugFile != null ? new FileMic(debugFile) : new OpenAlMic(deviceName);
            NexVoz.LOG.info("Micrófono abierto: {}", debugFile != null ? "WAV " + debugFile : (deviceName.isEmpty() ? "predeterminado" : deviceName));
        } catch (Throwable t) {
            error = t.getMessage() == null ? t.toString() : t.getMessage();
            NexVoz.LOG.error("No se pudo abrir el micrófono: {}", error);
            return;
        }

        OpusCodec.Encoder encoder = new OpusCodec.Encoder();
        short[] frame = new short[VozConstants.FRAME_SIZE];
        int hangover = 0;
        int seq = 0;
        boolean wasSending = false;
        try {
            while (running && source.read(frame)) {
                Pcm.applyGain(frame, frame.length, config.micGain);
                float level = Pcm.levelDb(frame, frame.length);
                levelDb = level;

                boolean active;
                if (config.mode == ClientConfig.Mode.PUSH_TO_TALK) {
                    active = pushToTalkDown.get();
                    voiceDetected = active;
                } else {
                    if (level >= config.thresholdDb) hangover = HANGOVER_FRAMES;
                    else if (hangover > 0) hangover--;
                    active = hangover > 0;
                    voiceDetected = level >= config.thresholdDb;
                }

                boolean send = active && !config.micMuted && canTransmit.get();
                if (send) {
                    sink.send(seq++, false, encoder.encode(frame));
                    wasSending = true;
                } else if (wasSending) {
                    sink.send(seq++, true, new byte[0]);
                    encoder.reset();
                    wasSending = false;
                }
                transmitting = send;

                if (monitor != null) monitor.accept(frame);
            }
        } catch (InterruptedException ignored) {
        } catch (Throwable t) {
            error = t.toString();
            NexVoz.LOG.error("El micrófono dejó de funcionar", t);
        } finally {
            if (wasSending) {
                try {
                    sink.send(seq, true, new byte[0]);
                } catch (Throwable ignored) {
                }
            }
            transmitting = false;
            levelDb = Pcm.SILENCE_DB;
            MicSource s = source;
            if (s != null) s.close();
        }
    }

    /** Nivel actual del micrófono en dBFS (para el medidor del menú). */
    public float levelDb() {
        return levelDb;
    }

    /** ¿Se está enviando tu voz ahora mismo? */
    public boolean isTransmitting() {
        return transmitting;
    }

    /** ¿Se detecta voz (supera el umbral o está pulsada la tecla), se envíe o no? */
    public boolean isVoiceDetected() {
        return voiceDetected;
    }

    @Nullable
    public String error() {
        return error;
    }

    public boolean isAlive() {
        return thread.isAlive();
    }

    /** Detiene el hilo; el propio hilo cierra el dispositivo al salir. */
    public void close() {
        running = false;
        thread.interrupt();
    }
}
