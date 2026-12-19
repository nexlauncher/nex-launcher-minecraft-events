package com.nex.voz.client.render;

import com.nex.voz.NexVoz;
import com.nex.voz.client.VoiceClient;
import net.fabricmc.fabric.api.client.rendering.v1.RenderStateDataKey;
import net.minecraft.util.Identifier;

/** Texturas de los iconos (hexágonos) del chat de voz. */
public final class VoiceIcons {
    public static final Identifier SPEAKING = tex("speaking");
    public static final Identifier MUTED = tex("muted");
    public static final Identifier MIC_OFF = tex("mic_off");
    public static final Identifier DEAFENED = tex("deafened");
    public static final Identifier IDLE = tex("idle");
    /** Versiones lisas (sin símbolo) para encima del nick. */
    public static final Identifier NAME_TAG_SPEAKING = tex("nametag_speaking");
    public static final Identifier NAME_TAG_MUTED = tex("nametag_muted");
    public static final int TEXTURE_SIZE = 32;

    /** Icono que hay que dibujar encima del nombre (se guarda en el estado de render del jugador). */
    public static final RenderStateDataKey<VoiceClient.Icon> NAME_TAG_ICON = RenderStateDataKey.create(() -> "nexvoz:name_tag_icon");

    private VoiceIcons() {}

    private static Identifier tex(String name) {
        return Identifier.of(NexVoz.MOD_ID, "textures/icon/" + name + ".png");
    }

    /** Textura del hexágono de encima del nick: azul si habla, gris si lo has silenciado. */
    public static Identifier nameTagTexture(VoiceClient.Icon icon) {
        return switch (icon) {
            case SPEAKING -> NAME_TAG_SPEAKING;
            case MUTED_BY_YOU -> NAME_TAG_MUTED;
        };
    }
}
