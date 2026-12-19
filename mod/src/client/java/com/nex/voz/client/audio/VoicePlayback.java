package com.nex.voz.client.audio;

import com.nex.voz.NexVoz;
import com.nex.voz.VozConstants;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.IntBuffer;
import java.nio.ShortBuffer;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import net.minecraft.util.math.Vec3d;
import org.jetbrains.annotations.Nullable;
import org.lwjgl.BufferUtils;
import org.lwjgl.openal.AL;
import org.lwjgl.openal.AL10;
import org.lwjgl.openal.AL11;
import org.lwjgl.openal.ALC;
import org.lwjgl.openal.ALC10;
import org.lwjgl.openal.ALCCapabilities;
import org.lwjgl.openal.EXTThreadLocalContext;
import org.lwjgl.openal.SOFTLoopback;

/**
 * Reproduce las voces en 3D con OpenAL.
 *
 * <p>Usa su propio dispositivo y su propio contexto (ligado solo a su hilo), así no toca
 * el motor de sonido de Minecraft y el jugador puede elegir otra salida para las voces.
 * Cada jugador que habla tiene una fuente OpenAL a la que se le encolan tramas de 20 ms.
 */
public final class VoicePlayback implements Runnable {
    /** Tramas que se acumulan antes de empezar a sonar (absorbe los saltos de la red). */
    private static final int PREBUFFER = 3;
    /** Con más tramas en cola que esto se descartan algunas para no acumular retraso. */
    private static final int MAX_QUEUED = 12;
    /** Una fuente sin audio durante este tiempo se libera. */
    private static final long IDLE_RELEASE_MS = 15_000;
    private static final UUID LOCAL = new UUID(0, 0);
    private static final boolean DEBUG = Boolean.getBoolean("nexvoz.debug");

    private final String deviceName;
    private final LinkedBlockingQueue<Runnable> tasks = new LinkedBlockingQueue<>();
    private final Map<UUID, Speaker> speakers = new ConcurrentHashMap<>();
    private final Map<UUID, Vec3d> positions = new ConcurrentHashMap<>();
    private final Set<UUID> audible = ConcurrentHashMap.newKeySet();
    private final Thread thread;
    private volatile boolean running = true;
    private volatile Vec3d listenerPos = Vec3d.ZERO;
    private volatile float[] orientation = {0, 0, -1, 0, 1, 0};
    private volatile float maxDistance = VozConstants.DEFAULT_DISTANCE;
    private volatile String error;
    private volatile boolean ready;

    private long device;
    private long context;
    // Modo de prueba: en vez de un altavoz, se mezcla a un WAV (-Dnexvoz.debug.outputFile).
    @Nullable private final String debugFile = System.getProperty("nexvoz.debug.outputFile");
    @Nullable private RandomAccessFile wav;
    private long wavBytes;

    public VoicePlayback(String deviceName) {
        this.deviceName = deviceName == null ? "" : deviceName;
        thread = new Thread(this, "NexVoz-Playback");
        thread.setDaemon(true);
        thread.start();
    }

    private final class Speaker {
        final int source = AL10.alGenSources();
        final OpusCodec.Decoder decoder = new OpusCodec.Decoder();
        final ArrayDeque<Integer> free = new ArrayDeque<>();
        final boolean local;
        long lastPacket = System.currentTimeMillis();
        boolean ended;
        int nextSeq = -1;

        Speaker(boolean local) {
            this.local = local;
            AL10.alSourcef(source, AL10.AL_GAIN, 1.0F);
            if (local) {
                AL10.alSourcei(source, AL10.AL_SOURCE_RELATIVE, AL10.AL_TRUE);
                AL10.alSource3f(source, AL10.AL_POSITION, 0, 0, 0);
            } else {
                AL10.alSourcei(source, AL10.AL_SOURCE_RELATIVE, AL10.AL_FALSE);
                applyDistance();
            }
        }

        void applyDistance() {
            float max = maxDistance;
            // A menos de esta distancia se oye al 100 %; desde ahí baja en línea recta hasta 0.
            AL10.alSourcef(source, AL10.AL_REFERENCE_DISTANCE, Math.min(4.0F, max / 4.0F));
            AL10.alSourcef(source, AL10.AL_MAX_DISTANCE, max);
            AL10.alSourcef(source, AL10.AL_ROLLOFF_FACTOR, 1.0F);
        }

        int queued() {
            return AL10.alGetSourcei(source, AL10.AL_BUFFERS_QUEUED);
        }

        int state() {
            return AL10.alGetSourcei(source, AL10.AL_SOURCE_STATE);
        }

        /**
         * Recupera los búferes ya reproducidos.
         *
         * <p>Ojo: en una fuente parada (AL_STOPPED) OpenAL cuenta como «procesados» todos los búferes
         * de la cola, también los que se acaban de encolar y aún no han sonado. Por eso, cuando la
         * fuente se ha parado (fin de una frase o falta de datos), se vacía la cola entera y se
         * rebobina a AL_INITIAL antes de encolar la siguiente frase.
         */
        void recycle() {
            int state = state();
            if (state == AL10.AL_STOPPED) {
                int queued = queued();
                for (int i = 0; i < queued; i++) free.add(AL10.alSourceUnqueueBuffers(source));
                AL10.alSourceRewind(source);
            } else if (state == AL10.AL_PLAYING || state == AL10.AL_PAUSED) {
                int processed = AL10.alGetSourcei(source, AL10.AL_BUFFERS_PROCESSED);
                for (int i = 0; i < processed; i++) free.add(AL10.alSourceUnqueueBuffers(source));
            }
        }

        void enqueue(short[] pcm) {
            recycle();
            int queued = queued();
            if (queued >= MAX_QUEUED) { // demasiado retraso: se salta esta trama
                droppedFrames++;
                return;
            }
            queuedFrames++;
            int buffer = free.isEmpty() ? AL10.alGenBuffers() : free.poll();
            AL10.alBufferData(buffer, AL10.AL_FORMAT_MONO16, pcm, VozConstants.SAMPLE_RATE);
            AL10.alSourceQueueBuffers(source, buffer);
        }

        boolean playing() {
            return state() == AL10.AL_PLAYING;
        }

        void update() {
            recycle();
            if (!playing()) {
                int queued = queued();
                if (queued > 0 && (queued >= PREBUFFER || ended)) AL10.alSourcePlay(source);
            }
        }

        void stop() {
            AL10.alSourceStop(source);
            recycle();
            ended = false;
            nextSeq = -1;
            decoder.reset();
        }

        void delete() {
            AL10.alSourceStop(source);
            recycle();
            AL10.alDeleteSources(source);
            for (int b : free) AL10.alDeleteBuffers(b);
            free.clear();
        }
    }

    // ---------------------------------------------------------------- API (cualquier hilo)

    /** Trama Opus recibida de otro jugador. */
    public void submit(UUID speaker, int seq, boolean end, byte[] opus, float gain) {
        tasks.add(() -> onFrame(speaker, seq, end, opus, gain));
    }

    /** Audio del propio micrófono para «Probar micrófono» (sin posición). */
    public void submitLocal(short[] pcm) {
        short[] copy = pcm.clone();
        tasks.add(() -> {
            Speaker sp = speakers.computeIfAbsent(LOCAL, u -> new Speaker(true));
            sp.lastPacket = System.currentTimeMillis();
            sp.enqueue(copy);
        });
    }

    public void stopSpeaker(UUID speaker) {
        tasks.add(() -> {
            Speaker sp = speakers.get(speaker);
            if (sp != null) sp.stop();
            audible.remove(speaker);
        });
    }

    public void stopAll() {
        tasks.add(() -> {
            speakers.values().forEach(Speaker::stop);
            audible.clear();
        });
    }

    public void setMaxDistance(float distance) {
        maxDistance = distance;
        tasks.add(() -> speakers.values().forEach(sp -> {
            if (!sp.local) sp.applyDistance();
        }));
    }

    /** Posición y orientación de la cámara (en coordenadas del mundo). */
    public void setListener(Vec3d pos, float fx, float fy, float fz, float ux, float uy, float uz) {
        listenerPos = pos;
        orientation = new float[]{fx, fy, fz, ux, uy, uz};
    }

    public void setPosition(UUID speaker, Vec3d pos) {
        positions.put(speaker, pos);
    }

    /** Jugadores con fuente de audio abierta (sin la prueba del micrófono). */
    public Set<UUID> activeSpeakers() {
        Set<UUID> set = new java.util.HashSet<>(speakers.keySet());
        set.remove(LOCAL);
        return set;
    }

    /** ¿Está sonando ahora mismo la voz de este jugador? */
    public boolean isAudible(UUID speaker) {
        return audible.contains(speaker);
    }

    private volatile long decodedFrames, queuedFrames, droppedFrames;
    private volatile String alDebug = "";

    /** Resumen para el registro de diagnóstico. */
    public String debugStats() {
        StringBuilder pos = new StringBuilder();
        Vec3d l = listenerPos;
        positions.forEach((u, p) -> pos.append(String.format(java.util.Locale.ROOT, " rel(%s)=%.1f,%.1f,%.1f", u.toString().substring(0, 4), p.x - l.x, p.y - l.y, p.z - l.z)));
        return "lista=" + ready + " fuentes=" + speakers.size() + " sonando=" + audible.size() + pos
                + String.format(java.util.Locale.ROOT, " oyente=%.1f,%.1f,%.1f", l.x, l.y, l.z)
                + " al=[" + alDebug + "]"
                + " decodificadas=" + decodedFrames + " encoladas=" + queuedFrames + " descartadas=" + droppedFrames
                + (error != null ? " error=" + error : "");
    }

    public boolean isReady() {
        return ready;
    }

    @Nullable
    public String error() {
        return error;
    }

    public void close() {
        running = false;
        thread.interrupt();
    }

    // ---------------------------------------------------------------- hilo de audio

    private void onFrame(UUID uuid, int seq, boolean end, byte[] opus, float gain) {
        Speaker sp = speakers.get(uuid);
        if (sp == null) {
            sp = new Speaker(false);
            speakers.put(uuid, sp);
        }
        sp.lastPacket = System.currentTimeMillis();
        if (opus.length > 0) {
            if (sp.ended) sp.decoder.reset(); // empieza una frase nueva
            // Hueco en la secuencia: se rellena una trama para suavizar el corte.
            if (sp.nextSeq >= 0 && seq - sp.nextSeq == 1) {
                short[] fill = sp.decoder.decode(null);
                Pcm.applyGain(fill, fill.length, gain);
                sp.enqueue(fill);
            }
            short[] pcm = sp.decoder.decode(opus);
            decodedFrames++;
            Pcm.applyGain(pcm, pcm.length, gain);
            sp.enqueue(pcm);
        }
        sp.nextSeq = seq + 1;
        sp.ended = end;
        sp.update();
    }

    @Override
    public void run() {
        try {
            open();
            ready = true;
            NexVoz.LOG.info("Salida de voz abierta: {}", debugFile != null ? "WAV " + debugFile : (deviceName.isEmpty() ? "predeterminada" : deviceName));
        } catch (Throwable t) {
            error = t.getMessage() == null ? t.toString() : t.getMessage();
            NexVoz.LOG.error("No se pudo abrir la salida de voz: {}", error);
            closeDevice();
            return;
        }
        long nextRender = System.nanoTime();
        try {
            while (running) {
                Runnable task;
                try {
                    task = tasks.poll(5, TimeUnit.MILLISECONDS);
                } catch (InterruptedException e) {
                    if (!running) break;
                    continue;
                }
                while (task != null) {
                    try {
                        task.run();
                    } catch (Throwable t) {
                        NexVoz.LOG.warn("Error de audio: {}", t.toString());
                    }
                    task = tasks.poll();
                }
                updateSources();
                if (wav != null) {
                    // Sin altavoz real: se «reproduce» a tiempo real escribiendo en el WAV.
                    long now = System.nanoTime();
                    while (now >= nextRender) {
                        renderToWav();
                        nextRender += VozConstants.FRAME_MS * 1_000_000L;
                    }
                }
            }
        } finally {
            speakers.values().forEach(Speaker::delete);
            speakers.clear();
            audible.clear();
            closeDevice();
        }
    }

    private void open() throws IOException {
        if (debugFile != null) {
            device = SOFTLoopback.alcLoopbackOpenDeviceSOFT((CharSequence) null);
            if (device == 0L) throw new IllegalStateException("OpenAL no admite el modo loopback");
        } else {
            device = ALC10.alcOpenDevice(deviceName.isEmpty() ? null : deviceName);
            if (device == 0L && !deviceName.isEmpty()) {
                NexVoz.LOG.warn("No se encontró la salida «{}»; se usa la predeterminada.", deviceName);
                device = ALC10.alcOpenDevice((CharSequence) null);
            }
            if (device == 0L) throw new IllegalStateException("No se pudo abrir la salida de audio");
        }
        ALCCapabilities caps = ALC.createCapabilities(device);
        if (!caps.ALC_EXT_thread_local_context) {
            throw new IllegalStateException("OpenAL no admite contextos por hilo (ALC_EXT_thread_local_context)");
        }
        IntBuffer attrs = null;
        if (debugFile != null) {
            attrs = BufferUtils.createIntBuffer(7);
            attrs.put(ALC10.ALC_FREQUENCY).put(VozConstants.SAMPLE_RATE)
                    .put(SOFTLoopback.ALC_FORMAT_CHANNELS_SOFT).put(SOFTLoopback.ALC_STEREO_SOFT)
                    .put(SOFTLoopback.ALC_FORMAT_TYPE_SOFT).put(SOFTLoopback.ALC_SHORT_SOFT)
                    .put(0).flip();
        }
        context = ALC10.alcCreateContext(device, attrs);
        if (context == 0L) throw new IllegalStateException("No se pudo crear el contexto de audio");
        if (!EXTThreadLocalContext.alcSetThreadContext(context)) throw new IllegalStateException("No se pudo activar el contexto de audio");
        AL.createCapabilities(caps); // queda ligado a este hilo: no afecta a Minecraft
        AL10.alDistanceModel(AL11.AL_LINEAR_DISTANCE_CLAMPED);
        AL10.alListenerf(AL10.AL_GAIN, 1.0F);
        if (debugFile != null) {
            wav = new RandomAccessFile(debugFile, "rw");
            wav.setLength(0);
            wav.write(new byte[44]);
            wavBytes = 0;
        }
    }

    private void updateSources() {
        Vec3d l = listenerPos;
        float[] o = orientation;
        AL10.alListener3f(AL10.AL_POSITION, 0, 0, 0);
        AL10.alListenerfv(AL10.AL_ORIENTATION, o);
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<UUID, Speaker>> it = speakers.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<UUID, Speaker> e = it.next();
            Speaker sp = e.getValue();
            if (!sp.local) {
                // Posiciones relativas al oyente: evita perder precisión lejos del origen del mundo.
                Vec3d p = positions.get(e.getKey());
                if (p != null) AL10.alSource3f(sp.source, AL10.AL_POSITION, (float) (p.x - l.x), (float) (p.y - l.y), (float) (p.z - l.z));
            }
            sp.update();
            boolean playing = sp.playing();
            if (DEBUG) {
                int err = AL10.alGetError();
                alDebug = "estado=" + AL10.alGetSourcei(sp.source, AL10.AL_SOURCE_STATE) + " cola=" + AL10.alGetSourcei(sp.source, AL10.AL_BUFFERS_QUEUED)
                        + " procesados=" + AL10.alGetSourcei(sp.source, AL10.AL_BUFFERS_PROCESSED) + " src=" + sp.source + (err != 0 ? " ERROR=" + err : "")
                        + " ctx=" + EXTThreadLocalContext.alcGetThreadContext() + "/" + context + " cur=" + ALC10.alcGetCurrentContext();
            }
            if (playing) audible.add(e.getKey());
            else audible.remove(e.getKey());
            if (!playing && now - sp.lastPacket > IDLE_RELEASE_MS) {
                sp.delete();
                positions.remove(e.getKey());
                it.remove();
            }
        }
    }

    private void renderToWav() {
        ShortBuffer out = BufferUtils.createShortBuffer(VozConstants.FRAME_SIZE * 2);
        SOFTLoopback.alcRenderSamplesSOFT(device, out, VozConstants.FRAME_SIZE);
        ByteBuffer bytes = ByteBuffer.allocate(out.capacity() * 2).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < out.capacity(); i++) bytes.putShort(out.get(i));
        try {
            wav.write(bytes.array());
            wavBytes += bytes.capacity();
        } catch (IOException e) {
            NexVoz.LOG.warn("No se pudo escribir el WAV de prueba: {}", e.toString());
        }
    }

    private void closeDevice() {
        if (wav != null) {
            try {
                writeWavHeader();
                wav.close();
            } catch (IOException ignored) {
            }
            wav = null;
        }
        if (context != 0L) {
            EXTThreadLocalContext.alcSetThreadContext(0L);
            ALC10.alcDestroyContext(context);
            context = 0L;
        }
        if (device != 0L) {
            ALC10.alcCloseDevice(device);
            device = 0L;
        }
        ready = false;
    }

    private void writeWavHeader() throws IOException {
        ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        h.put("RIFF".getBytes()).putInt((int) (36 + wavBytes)).put("WAVE".getBytes());
        h.put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 2)
                .putInt(VozConstants.SAMPLE_RATE).putInt(VozConstants.SAMPLE_RATE * 4).putShort((short) 4).putShort((short) 16);
        h.put("data".getBytes()).putInt((int) wavBytes);
        wav.seek(0);
        wav.write(h.array());
    }
}
