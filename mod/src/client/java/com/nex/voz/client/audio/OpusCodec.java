package com.nex.voz.client.audio;

import com.nex.voz.VozConstants;
import io.github.jaredmdobson.concentus.OpusApplication;
import io.github.jaredmdobson.concentus.OpusDecoder;
import io.github.jaredmdobson.concentus.OpusEncoder;
import io.github.jaredmdobson.concentus.OpusException;
import io.github.jaredmdobson.concentus.OpusSignal;
import java.util.Arrays;

/** Opus en Java puro (Concentus): 48 kHz, mono, tramas de 20 ms, ~24 kbit/s. */
public final class OpusCodec {
    public static final int BITRATE = 24_000;

    private OpusCodec() {}

    public static final class Encoder {
        private final OpusEncoder encoder;
        private final byte[] out = new byte[VozConstants.MAX_OPUS_BYTES];

        public Encoder() {
            try {
                encoder = new OpusEncoder(VozConstants.SAMPLE_RATE, 1, OpusApplication.OPUS_APPLICATION_VOIP);
            } catch (OpusException e) {
                throw new IllegalStateException("No se pudo crear el codificador Opus", e);
            }
            encoder.setBitrate(BITRATE);
            encoder.setSignalType(OpusSignal.OPUS_SIGNAL_VOICE);
            encoder.setComplexity(5);
        }

        /** Codifica una trama de {@link VozConstants#FRAME_SIZE} muestras. */
        public byte[] encode(short[] pcm) {
            try {
                int len = encoder.encode(pcm, 0, VozConstants.FRAME_SIZE, out, 0, out.length);
                return Arrays.copyOf(out, len);
            } catch (OpusException e) {
                throw new IllegalStateException("Error al codificar Opus", e);
            }
        }

        public void reset() {
            encoder.resetState();
        }
    }

    public static final class Decoder {
        private OpusDecoder decoder;

        public Decoder() {
            reset();
        }

        /** Devuelve una trama PCM; con {@code opus == null} genera relleno para una trama perdida. */
        public short[] decode(byte[] opus) {
            short[] pcm = new short[VozConstants.FRAME_SIZE];
            try {
                if (opus == null || opus.length == 0) {
                    decoder.decode(null, 0, 0, pcm, 0, VozConstants.FRAME_SIZE, false);
                } else {
                    decoder.decode(opus, 0, opus.length, pcm, 0, VozConstants.FRAME_SIZE, false);
                }
            } catch (OpusException | RuntimeException e) {
                reset();
                Arrays.fill(pcm, (short) 0);
            }
            return pcm;
        }

        public void reset() {
            try {
                decoder = new OpusDecoder(VozConstants.SAMPLE_RATE, 1);
            } catch (OpusException e) {
                throw new IllegalStateException("No se pudo crear el decodificador Opus", e);
            }
        }
    }
}
