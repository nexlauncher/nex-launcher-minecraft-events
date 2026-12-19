package com.nex.voz.client.render;

import com.nex.voz.NexVoz;
import net.fabricmc.fabric.api.client.rendering.v1.RenderStateDataKey;
import net.minecraft.util.Identifier;

/** Texturas de los iconos (hexágonos) del chat de voz. */
public final class VoiceIcons {
    public static final Identifier SPEAKING = tex("speaking");
    public static final Identifier MUTED = tex("muted");
    public static final Identifier MIC_OFF = tex("mic_off");
    public static final Identifier DEAFENED = tex("deafened");
    public static final Identifier IDLE = tex("idle");
    /** Hexágono liso celeste (con halo) que aparece encima del nick mientras alguien habla. */
    public static final Identifier NAME_TAG_SPEAKING_TEXTURE = tex("nametag_speaking");
    public static final int TEXTURE_SIZE = 32;

    /** ¿Hay que dibujar el hexágono encima del nombre? (se guarda en el estado de render del jugador). */
    public static final RenderStateDataKey<Boolean> NAME_TAG_SPEAKING = RenderStateDataKey.create(() -> "nexvoz:name_tag_speaking");

    private VoiceIcons() {}

    private static Identifier tex(String name) {
        return Identifier.of(NexVoz.MOD_ID, "textures/icon/" + name + ".png");
    }
}
