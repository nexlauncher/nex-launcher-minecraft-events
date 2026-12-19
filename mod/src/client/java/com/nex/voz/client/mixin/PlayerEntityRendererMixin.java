package com.nex.voz.client.mixin;

import com.nex.voz.client.VoiceClient;
import com.nex.voz.client.render.NameTagIcon;
import com.nex.voz.client.render.VoiceIcons;
import net.minecraft.client.render.command.OrderedRenderCommandQueue;
import net.minecraft.client.render.entity.PlayerEntityRenderer;
import net.minecraft.client.render.entity.state.PlayerEntityRenderState;
import net.minecraft.client.render.state.CameraRenderState;
import net.minecraft.client.util.math.MatrixStack;
import net.minecraft.entity.PlayerLikeEntity;
import net.minecraft.entity.player.PlayerEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(PlayerEntityRenderer.class)
public abstract class PlayerEntityRendererMixin {
    /** Al preparar el estado de render de un jugador, se apunta si está hablando. */
    @Inject(
            method = "updateRenderState(Lnet/minecraft/entity/PlayerLikeEntity;Lnet/minecraft/client/render/entity/state/PlayerEntityRenderState;F)V",
            at = @At("TAIL"))
    private void nexvoz$captureVoiceIcon(PlayerLikeEntity entity, PlayerEntityRenderState state, float tickProgress, CallbackInfo ci) {
        state.setData(VoiceIcons.NAME_TAG_SPEAKING, entity instanceof PlayerEntity && VoiceClient.showNameTagIcon(entity.getUuid()));
    }

    /** Después de dibujar el nombre, se añade el hexágono encima (solo si está hablando). */
    @Inject(
            method = "renderLabelIfPresent(Lnet/minecraft/client/render/entity/state/PlayerEntityRenderState;Lnet/minecraft/client/util/math/MatrixStack;Lnet/minecraft/client/render/command/OrderedRenderCommandQueue;Lnet/minecraft/client/render/state/CameraRenderState;)V",
            at = @At("TAIL"))
    private void nexvoz$renderVoiceIcon(PlayerEntityRenderState state, MatrixStack matrices, OrderedRenderCommandQueue queue,
                                        CameraRenderState camera, CallbackInfo ci) {
        NameTagIcon.submit(state, matrices, queue, camera);
    }
}
