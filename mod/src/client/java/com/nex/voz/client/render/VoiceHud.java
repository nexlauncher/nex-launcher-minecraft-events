package com.nex.voz.client.render;

import com.nex.voz.client.VoiceClient;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElement;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gl.RenderPipelines;
import net.minecraft.client.gui.DrawContext;
import net.minecraft.client.render.RenderTickCounter;
import net.minecraft.text.Text;
import net.minecraft.util.Identifier;

/** Tu propio estado en pantalla (abajo a la izquierda): hablando, micro silenciado o ensordecido. */
public final class VoiceHud implements HudElement {
    private static final int SIZE = 16;
    private static final int MARGIN = 6;

    @Override
    public void render(DrawContext context, RenderTickCounter tickCounter) {
        MinecraftClient client = MinecraftClient.getInstance();
        if (client.options.hudHidden || !VoiceClient.config().showHud || !VoiceClient.isConnected()) return;

        Identifier icon;
        Text label = null;
        if (VoiceClient.config().deafened) {
            icon = VoiceIcons.DEAFENED;
        } else if (VoiceClient.config().micMuted) {
            icon = VoiceIcons.MIC_OFF;
        } else if (VoiceClient.micError() != null) {
            icon = VoiceIcons.MIC_OFF;
            label = Text.translatable("nexvoz.hud.no_mic");
        } else if (VoiceClient.isSelfSpeaking()) {
            icon = VoiceIcons.SPEAKING;
        } else {
            return;
        }

        int x = MARGIN;
        int y = context.getScaledWindowHeight() - SIZE - MARGIN;
        context.drawTexture(RenderPipelines.GUI_TEXTURED, icon, x, y, 0, 0, SIZE, SIZE,
                VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE);
        if (label != null) {
            context.drawTextWithShadow(client.textRenderer, label, x + SIZE + 4, y + (SIZE - 8) / 2, 0xFFFF8080);
        }
    }
}
