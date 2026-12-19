package com.nex.voz.client;

import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.InputUtil;
import org.lwjgl.glfw.GLFW;

/**
 * Tecla que conmuta algo (abrir el menú, silenciar el micro, ensordecer).
 *
 * <p>Minecraft cuenta la autorrepetición del teclado como pulsaciones nuevas, así que al mantener
 * la tecla un momento se conmutaría muchas veces seguidas. Esta clase solo dispara al pulsarla:
 * mientras siga mantenida, las repeticiones se ignoran.
 */
final class ToggleKey {
    final KeyBinding binding;
    private boolean held;
    private boolean pending;

    ToggleKey(KeyBinding binding) {
        this.binding = binding;
    }

    /** Pulsación que ha recibido una pantalla (las pantallas no la pasan a {@link KeyBinding}). */
    void press() {
        pending = true;
    }

    /** Se llama una vez por tick: ¿hay que conmutar ahora? */
    boolean poll(MinecraftClient client) {
        boolean pressed = pending;
        pending = false;
        while (binding.wasPressed()) pressed = true;
        boolean fire = pressed && !held;
        if (fire) held = true;
        else if (!pressed && !isPhysicallyDown(client)) held = false;
        return fire;
    }

    private boolean isPhysicallyDown(MinecraftClient client) {
        InputUtil.Key key = KeyBindingHelper.getBoundKeyOf(binding);
        long window = client.getWindow().getHandle();
        if (key.getCategory() == InputUtil.Type.KEYSYM) return InputUtil.isKeyPressed(client.getWindow(), key.getCode());
        if (key.getCategory() == InputUtil.Type.MOUSE) return GLFW.glfwGetMouseButton(window, key.getCode()) == GLFW.GLFW_PRESS;
        return false;
    }
}
