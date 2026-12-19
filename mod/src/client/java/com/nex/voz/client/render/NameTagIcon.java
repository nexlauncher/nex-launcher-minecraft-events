package com.nex.voz.client.render;

import net.minecraft.client.MinecraftClient;
import net.minecraft.client.render.LightmapTextureManager;
import net.minecraft.client.render.RenderLayers;
import net.minecraft.client.render.VertexConsumer;
import net.minecraft.client.render.command.OrderedRenderCommandQueue;
import net.minecraft.client.render.entity.state.PlayerEntityRenderState;
import net.minecraft.client.render.state.CameraRenderState;
import net.minecraft.client.util.math.MatrixStack;
import org.joml.Matrix4f;

/**
 * Mientras un jugador habla, dibuja un hexágono celeste brillante (liso, con halo) encima de su
 * nombre, desplazado hacia la derecha. Usa la misma orientación y escala que Minecraft para las
 * etiquetas de nombre. Si no habla, no se dibuja nada.
 */
public final class NameTagIcon {
    /** Alto del hexágono en unidades de texto (una línea de texto mide 9). */
    private static final float HEX = 8.0F;
    /** La textura lleva el halo alrededor: el hexágono ocupa 21 de sus 32 px de alto. */
    private static final float QUAD = HEX * 32.0F / 21.2F;
    /** Separación entre el hexágono y el borde superior del fondo del nombre. */
    private static final float GAP = 1.0F;
    /** Siempre a plena luz: brilla igual de día, de noche o en una cueva. */
    private static final int FULL_BRIGHT = LightmapTextureManager.MAX_LIGHT_COORDINATE;

    private NameTagIcon() {}

    public static void submit(PlayerEntityRenderState state, MatrixStack matrices, OrderedRenderCommandQueue queue, CameraRenderState camera) {
        if (!Boolean.TRUE.equals(state.getData(VoiceIcons.NAME_TAG_SPEAKING)) || state.displayName == null || state.nameLabelPos == null) return;

        float textWidth = MinecraftClient.getInstance().textRenderer.getWidth(state.displayName);
        // Encima del nombre, a medio camino entre el centro y la esquina derecha.
        float centerX = textWidth / 4.0F;
        // El fondo del nombre empieza en y = −1; el hexágono va justo encima.
        // Igual que PlayerEntityRenderer: el texto de «debajo del nombre» sube la etiqueta una línea,
        // y las orejas de deadmau5 la desplazan 10 unidades.
        float centerY = (state.extraEars ? -10.0F : 0.0F) - 1.0F - GAP - HEX / 2.0F;
        float x0 = centerX - QUAD / 2.0F;
        float y0 = centerY - QUAD / 2.0F;
        boolean lifted = state.playerName != null;

        matrices.push();
        if (lifted) matrices.translate(0.0F, 9.0F * 1.15F * 0.025F, 0.0F);
        matrices.translate(state.nameLabelPos.x, state.nameLabelPos.y + 0.5, state.nameLabelPos.z);
        matrices.multiply(camera.orientation);
        matrices.scale(0.025F, -0.025F, 0.025F);

        var texture = VoiceIcons.NAME_TAG_SPEAKING_TEXTURE;
        if (!state.sneaking) {
            // Se ve a través de las paredes (más tenue), como el propio nombre…
            queue.submitCustom(matrices, RenderLayers.textSeeThrough(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0x80FFFFFF));
            // …y a plena intensidad cuando no hay nada delante.
            queue.submitCustom(matrices, RenderLayers.text(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0xFFFFFFFF));
        } else {
            queue.submitCustom(matrices, RenderLayers.text(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0xB0FFFFFF));
        }
        matrices.pop();
    }

    private static void quad(Matrix4f m, VertexConsumer vc, float x, float y, int argb) {
        float x1 = x + QUAD, y1 = y + QUAD;
        vc.vertex(m, x, y, 0).color(argb).texture(0, 0).light(FULL_BRIGHT);
        vc.vertex(m, x, y1, 0).color(argb).texture(0, 1).light(FULL_BRIGHT);
        vc.vertex(m, x1, y1, 0).color(argb).texture(1, 1).light(FULL_BRIGHT);
        vc.vertex(m, x1, y, 0).color(argb).texture(1, 0).light(FULL_BRIGHT);
    }
}
