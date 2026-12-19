package com.nex.voz.client;

import com.nex.voz.NexVoz;
import com.nex.voz.client.gui.VoiceScreen;
import com.nex.voz.client.render.VoiceHud;
import com.nex.voz.net.VozPayloads.HelloS2C;
import com.nex.voz.net.VozPayloads.PlayersS2C;
import com.nex.voz.net.VozPayloads.VoiceS2C;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.InputUtil;
import net.minecraft.util.Identifier;
import org.lwjgl.glfw.GLFW;

public class NexVozClient implements ClientModInitializer {
    private static final KeyBinding.Category CATEGORY = KeyBinding.Category.create(Identifier.of(NexVoz.MOD_ID, "voice"));

    public static KeyBinding openMenu;
    public static KeyBinding toggleMic;
    public static KeyBinding toggleDeafen;
    public static KeyBinding pushToTalk;
    private static ToggleKey menuToggle;
    private static ToggleKey micToggle;
    private static ToggleKey deafenToggle;

    @Override
    public void onInitializeClient() {
        VoiceClient.init();

        openMenu = KeyBindingHelper.registerKeyBinding(new KeyBinding("key.nexvoz.menu", InputUtil.Type.KEYSYM, GLFW.GLFW_KEY_V, CATEGORY));
        toggleMic = KeyBindingHelper.registerKeyBinding(new KeyBinding("key.nexvoz.mute", InputUtil.Type.KEYSYM, GLFW.GLFW_KEY_M, CATEGORY));
        toggleDeafen = KeyBindingHelper.registerKeyBinding(new KeyBinding("key.nexvoz.deafen", InputUtil.Type.KEYSYM, GLFW.GLFW_KEY_N, CATEGORY));
        pushToTalk = KeyBindingHelper.registerKeyBinding(new KeyBinding("key.nexvoz.push_to_talk", InputUtil.Type.KEYSYM, GLFW.GLFW_KEY_B, CATEGORY));
        menuToggle = new ToggleKey(openMenu);
        micToggle = new ToggleKey(toggleMic);
        deafenToggle = new ToggleKey(toggleDeafen);

        ClientPlayNetworking.registerGlobalReceiver(HelloS2C.ID, (payload, ctx) -> VoiceClient.onHello(payload));
        ClientPlayNetworking.registerGlobalReceiver(PlayersS2C.ID, (payload, ctx) -> VoiceClient.onPlayers(payload));
        ClientPlayNetworking.registerGlobalReceiver(VoiceS2C.ID, (payload, ctx) -> VoiceClient.onVoice(payload));
        ClientPlayConnectionEvents.DISCONNECT.register((handler, client) -> VoiceClient.onDisconnect());
        ClientLifecycleEvents.CLIENT_STOPPING.register(client -> VoiceClient.shutdown());

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (menuToggle.poll(client)) {
                if (client.currentScreen instanceof VoiceScreen screen) screen.close();
                else if (client.currentScreen == null) client.setScreen(new VoiceScreen());
            }
            if (micToggle.poll(client)) VoiceClient.toggleMicMuted();
            if (deafenToggle.poll(client)) VoiceClient.toggleDeafened();
            VoiceClient.tick(client, pushToTalk.isPressed());
        });

        HudElementRegistry.addLast(Identifier.of(NexVoz.MOD_ID, "status"), new VoiceHud());
    }

    /** El menú está abierto y se ha pulsado su tecla: se cierra en el siguiente tick (sin repetir). */
    public static void menuKeyPressedInScreen() {
        menuToggle.press();
    }
}
