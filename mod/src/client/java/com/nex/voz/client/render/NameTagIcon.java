package com.nex.voz.client.render;

import com.nex.voz.client.VoiceClient;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.render.LightmapTextureManager;
import net.minecraft.client.render.RenderLayers;
import net.minecraft.client.render.VertexConsumer;
import net.minecraft.client.render.command.OrderedRenderCommandQueue;
import net.minecraft.client.render.entity.state.PlayerEntityRenderState;
import net.minecraft.client.render.state.CameraRenderState;
import net.minecraft.client.util.math.MatrixStack;
import net.minecraft.util.Identifier;
import org.joml.Matrix4f;

/**
 * Dibuja un hexágono liso encima del nombre de un jugador, en su esquina derecha,
 * con la misma orientación y escala que usa Minecraft para las etiquetas de nombre.
 */
public final class NameTagIcon {
    /** Tamaño del icono en unidades de texto (una línea de texto mide 9). */
    private static final float SIZE = 8.0F;
    /** Separación entre el hexágono y el borde superior del fondo del nombre. */
    private static final float GAP = 1.0F;

    private NameTagIcon() {}

    public static void submit(PlayerEntityRenderState state, MatrixStack matrices, OrderedRenderCommandQueue queue, CameraRenderState camera) {
        VoiceClient.Icon icon = state.getData(VoiceIcons.NAME_TAG_ICON);
        if (icon == null || state.displayName == null || state.nameLabelPos == null) return;

        Identifier texture = VoiceIcons.nameTagTexture(icon);
        float textWidth = MinecraftClient.getInstance().textRenderer.getWidth(state.displayName);
        // Encima del nombre y a un lado: el hexágono queda centrado sobre la esquina derecha del texto.
        float x0 = textWidth / 2.0F - SIZE / 2.0F;
        // El fondo del nombre empieza en y = −1; el hexágono va justo encima.
        // Igual que PlayerEntityRenderer: el texto de «debajo del nombre» sube la etiqueta una línea,
        // y las orejas de deadmau5 la desplazan 10 unidades.
        float y0 = (state.extraEars ? -10.0F : 0.0F) - 1.0F - GAP - SIZE;
        boolean lifted = state.playerName != null;

        matrices.push();
        if (lifted) matrices.translate(0.0F, 9.0F * 1.15F * 0.025F, 0.0F);
        matrices.translate(state.nameLabelPos.x, state.nameLabelPos.y + 0.5, state.nameLabelPos.z);
        matrices.multiply(camera.orientation);
        matrices.scale(0.025F, -0.025F, 0.025F);

        int light = state.light;
        if (!state.sneaking) {
            // Se ve a través de las paredes (tenue), como el propio nombre…
            queue.submitCustom(matrices, RenderLayers.textSeeThrough(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0x80FFFFFF, light));
            // …y a plena intensidad cuando no hay nada delante.
            queue.submitCustom(matrices, RenderLayers.text(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0xFFFFFFFF, LightmapTextureManager.applyEmission(light, 2)));
        } else {
            queue.submitCustom(matrices, RenderLayers.text(texture),
                    (entry, vc) -> quad(entry.getPositionMatrix(), vc, x0, y0, 0x80FFFFFF, light));
        }
        matrices.pop();
    }

    private static void quad(Matrix4f m, VertexConsumer vc, float x, float y, int argb, int light) {
        float x1 = x + SIZE, y1 = y + SIZE;
        vc.vertex(m, x, y, 0).color(argb).texture(0, 0).light(light);
        vc.vertex(m, x, y1, 0).color(argb).texture(0, 1).light(light);
        vc.vertex(m, x1, y1, 0).color(argb).texture(1, 1).light(light);
        vc.vertex(m, x1, y, 0).color(argb).texture(1, 0).light(light);
    }
}
