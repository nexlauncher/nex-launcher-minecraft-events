package com.nex.voz;

import com.nex.voz.net.VozPayloads;
import com.nex.voz.server.VoiceServer;
import net.fabricmc.api.ModInitializer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Nex Voz: chat de voz por proximidad.
 *
 * <p>El mismo .jar funciona en el cliente y en el servidor. El servidor solo reenvía
 * el audio (ya comprimido en Opus por el cliente) a los jugadores que están cerca;
 * todo viaja por la conexión normal de Minecraft, así que no hace falta abrir puertos.
 */
public class NexVoz implements ModInitializer {
    public static final String MOD_ID = "nexvoz";
    public static final Logger LOG = LoggerFactory.getLogger("Nex Voz");

    @Override
    public void onInitialize() {
        VozPayloads.register();
        VoiceServer.init();
    }
}
