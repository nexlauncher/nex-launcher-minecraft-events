package com.nex.voz.client.gui;

import com.nex.voz.client.ClientConfig;
import com.nex.voz.client.NexVozClient;
import com.nex.voz.client.VoiceClient;
import com.nex.voz.client.audio.AudioDevices;
import com.nex.voz.client.audio.Pcm;
import com.nex.voz.client.render.VoiceIcons;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.DoubleConsumer;
import java.util.function.DoubleFunction;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gl.RenderPipelines;
import net.minecraft.client.gui.DrawContext;
import net.minecraft.client.gui.PlayerSkinDrawer;
import net.minecraft.client.gui.Selectable;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.gui.widget.ButtonWidget;
import net.minecraft.client.gui.widget.CyclingButtonWidget;
import net.minecraft.client.gui.widget.ElementListWidget;
import net.minecraft.client.gui.widget.SliderWidget;
import net.minecraft.client.input.KeyInput;
import net.minecraft.client.network.PlayerListEntry;
import net.minecraft.text.Text;
import net.minecraft.util.Formatting;
import net.minecraft.util.Identifier;
import net.minecraft.util.math.MathHelper;

/** Mini menú del chat de voz: jugadores (silenciar / volumen) y ajustes del micrófono. */
public class VoiceScreen extends Screen {
    private static final int PANEL_W = 310;
    private static final int PANEL_H = 236;
    private static final int ACCENT = 0xFF1E88FF;
    private static final int BG = 0xF0121826;
    private static final int TEXT_DIM = 0xFF9AA4B2;
    private static final int ROW_H = 24;

    private enum Tab { PLAYERS, SETTINGS }

    private static Tab lastTab = Tab.PLAYERS;
    private Tab tab = lastTab;
    private int px, py, pw, ph;
    private PlayerList list;
    private List<UUID> shownPlayers = List.of();
    private int refreshTicks;
    // Posición del medidor de nivel del micrófono (pestaña Ajustes).
    private int meterX, meterY, meterW;

    public VoiceScreen() {
        super(Text.translatable("nexvoz.menu.title"));
    }

    private ClientConfig cfg() {
        return VoiceClient.config();
    }

    @Override
    protected void init() {
        pw = Math.min(PANEL_W, width - 16);
        ph = Math.min(PANEL_H, height - 16);
        px = (width - pw) / 2;
        py = (height - ph) / 2;
        int inner = pw - 20;
        int x = px + 10;
        int y = py + 30;

        // Fila de acciones rápidas.
        int third = (inner - 8) / 3;
        addDrawableChild(ButtonWidget.builder(micText(), b -> {
            VoiceClient.setMicMuted(!cfg().micMuted);
            b.setMessage(micText());
        }).dimensions(x, y, third, 20).build());
        addDrawableChild(ButtonWidget.builder(deafenText(), b -> {
            VoiceClient.setDeafened(!cfg().deafened);
            b.setMessage(deafenText());
        }).dimensions(x + third + 4, y, third, 20).build());
        addDrawableChild(ButtonWidget.builder(modeText(), b -> {
            cfg().mode = cfg().mode == ClientConfig.Mode.VOICE ? ClientConfig.Mode.PUSH_TO_TALK : ClientConfig.Mode.VOICE;
            cfg().save();
            b.setMessage(modeText());
        }).dimensions(x + 2 * (third + 4), y, inner - 2 * (third + 4), 20).build());

        // Pestañas.
        y += 26;
        int half = (inner - 4) / 2;
        ButtonWidget playersTab = addDrawableChild(ButtonWidget.builder(
                Text.translatable("nexvoz.menu.tab.players", VoiceClient.playersForMenu().size()), b -> switchTab(Tab.PLAYERS))
                .dimensions(x, y, half, 20).build());
        ButtonWidget settingsTab = addDrawableChild(ButtonWidget.builder(
                Text.translatable("nexvoz.menu.tab.settings"), b -> switchTab(Tab.SETTINGS))
                .dimensions(x + half + 4, y, inner - half - 4, 20).build());
        playersTab.active = tab != Tab.PLAYERS;
        settingsTab.active = tab != Tab.SETTINGS;

        y += 26;
        if (tab == Tab.PLAYERS) initPlayers(x, y, inner, py + ph - 8 - y);
        else initSettings(x, y, inner);
    }

    private void switchTab(Tab t) {
        tab = t;
        lastTab = t;
        clearAndInit();
    }

    // ---------------------------------------------------------------- pestaña Jugadores

    private void initPlayers(int x, int y, int w, int h) {
        list = new PlayerList(client, w, h, y);
        list.setX(x);
        shownPlayers = new ArrayList<>();
        for (VoiceClient.RemotePlayer p : VoiceClient.playersForMenu()) {
            list.add(new PlayerEntry(p.uuid(), p.name()));
            shownPlayers.add(p.uuid());
        }
        addDrawableChild(list);
    }

    private final class PlayerList extends ElementListWidget<PlayerEntry> {
        PlayerList(MinecraftClient client, int width, int height, int y) {
            super(client, width, height, y, ROW_H);
        }

        void add(PlayerEntry e) {
            addEntry(e);
        }

        @Override
        public int getRowWidth() {
            return width - 10;
        }

        @Override
        public int getRowLeft() {
            return getX() + 2;
        }

        @Override
        protected int getScrollbarX() {
            return getX() + width - 6;
        }

        @Override
        protected void drawMenuListBackground(DrawContext context) {
        }

        @Override
        protected void drawHeaderAndFooterSeparators(DrawContext context) {
        }
    }

    private final class PlayerEntry extends ElementListWidget.Entry<PlayerEntry> {
        private final UUID uuid;
        private final String name;
        private final ButtonWidget muteButton;
        private final VolumeSlider volume;

        PlayerEntry(UUID uuid, String name) {
            this.uuid = uuid;
            this.name = name;
            this.muteButton = ButtonWidget.builder(muteText(), b -> {
                VoiceClient.setPlayerMuted(uuid, !cfg().isMuted(uuid));
                b.setMessage(muteText());
            }).dimensions(0, 0, 64, 18).build();
            this.volume = new VolumeSlider(0, 0, 74, 18, cfg().volumeOf(uuid) / 2.0,
                    v -> Text.translatable("nexvoz.menu.volume", Math.round(v * 200)),
                    v -> VoiceClient.setPlayerVolume(uuid, (float) (v * 2.0)));
        }

        private Text muteText() {
            return cfg().isMuted(uuid)
                    ? Text.translatable("nexvoz.menu.unmute").formatted(Formatting.RED)
                    : Text.translatable("nexvoz.menu.mute");
        }

        @Override
        public void render(DrawContext ctx, int mouseX, int mouseY, boolean hovered, float delta) {
            int x = getContentX();
            int y = getContentY();
            int w = getContentWidth();
            int mid = y + getContentHeight() / 2;
            if (hovered) ctx.fill(x - 2, y - 1, x + w + 2, y + getContentHeight() + 1, 0x22FFFFFF);

            // Cara del jugador.
            PlayerListEntry entry = client.getNetworkHandler() == null ? null : client.getNetworkHandler().getPlayerListEntry(uuid);
            if (entry != null) PlayerSkinDrawer.draw(ctx, entry.getSkinTextures(), x, mid - 8, 16);
            else ctx.fill(x, mid - 8, x + 16, mid + 8, 0xFF39414F);

            // Estado: hablando / silenciado por ti / micro apagado / ensordecido.
            Identifier icon = statusIcon();
            if (icon != null) drawIcon(ctx, icon, x + 19, mid - 6, 12);

            int nameX = x + 34;
            int right = x + w;
            muteButton.setPosition(right - muteButton.getWidth(), mid - 9);
            volume.setPosition(muteButton.getX() - 4 - volume.getWidth(), mid - 9);
            int maxName = volume.getX() - 6 - nameX;
            String shown = textRenderer.trimToWidth(name, maxName);
            boolean speaking = VoiceClient.isSpeaking(uuid);
            ctx.drawTextWithShadow(textRenderer, Text.literal(shown), nameX, mid - 8, speaking ? 0xFF7CC4FF : 0xFFFFFFFF);
            double d = VoiceClient.distanceTo(uuid);
            Text sub = Double.isInfinite(d) ? Text.translatable("nexvoz.menu.far")
                    : d <= VoiceClient.distance() ? Text.translatable("nexvoz.menu.distance", Math.round(d))
                    : Text.translatable("nexvoz.menu.out_of_range", Math.round(d));
            ctx.drawText(textRenderer, sub, nameX, mid + 2, TEXT_DIM, false);

            volume.render(ctx, mouseX, mouseY, delta);
            muteButton.render(ctx, mouseX, mouseY, delta);
        }

        private Identifier statusIcon() {
            if (cfg().isMuted(uuid)) return VoiceIcons.MUTED;
            if (VoiceClient.isSpeaking(uuid)) return VoiceIcons.SPEAKING;
            VoiceClient.RemotePlayer p = VoiceClient.player(uuid);
            if (p != null && p.deafened()) return VoiceIcons.DEAFENED;
            if (p != null && p.micMuted()) return VoiceIcons.MIC_OFF;
            return VoiceIcons.IDLE;
        }

        @Override
        public List<? extends net.minecraft.client.gui.Element> children() {
            return List.of(volume, muteButton);
        }

        @Override
        public List<? extends Selectable> selectableChildren() {
            return List.of(volume, muteButton);
        }
    }

    // ---------------------------------------------------------------- pestaña Ajustes

    private void initSettings(int x, int y, int w) {
        int half = (w - 4) / 2;

        List<String> inputs = new ArrayList<>();
        inputs.add("");
        inputs.addAll(AudioDevices.inputs());
        if (!inputs.contains(cfg().inputDevice)) inputs.add(cfg().inputDevice);
        addDrawableChild(CyclingButtonWidget.builder((String d) -> deviceText(d, w), cfg().inputDevice)
                .values(inputs)
                .build(x, y, w, 20, Text.translatable("nexvoz.menu.input"), (b, v) -> {
                    cfg().inputDevice = v;
                    cfg().save();
                    VoiceClient.restartMic();
                }));

        y += 24;
        List<String> outputs = new ArrayList<>();
        outputs.add("");
        outputs.addAll(AudioDevices.outputs());
        if (!outputs.contains(cfg().outputDevice)) outputs.add(cfg().outputDevice);
        addDrawableChild(CyclingButtonWidget.builder((String d) -> deviceText(d, w), cfg().outputDevice)
                .values(outputs)
                .build(x, y, w, 20, Text.translatable("nexvoz.menu.output"), (b, v) -> {
                    cfg().outputDevice = v;
                    cfg().save();
                    VoiceClient.restartOutput();
                }));

        y += 24;
        addDrawableChild(new VolumeSlider(x, y, half, 20, cfg().voiceVolume / 2.0,
                v -> Text.translatable("nexvoz.menu.voice_volume", Math.round(v * 200)),
                v -> cfg().voiceVolume = (float) (v * 2.0)));
        addDrawableChild(new VolumeSlider(x + half + 4, y, w - half - 4, 20, cfg().micGain / 3.0,
                v -> Text.translatable("nexvoz.menu.mic_gain", Math.round(v * 300)),
                v -> cfg().micGain = (float) (v * 3.0)));

        y += 24;
        // Umbral de activación por voz: de −70 dB (muy sensible) a −10 dB (hay que hablar alto).
        addDrawableChild(new VolumeSlider(x, y, w, 20, (cfg().thresholdDb + 70) / 60.0,
                v -> Text.translatable("nexvoz.menu.threshold", Math.round(-70 + v * 60)),
                v -> cfg().thresholdDb = (float) (-70 + v * 60)));
        meterX = x;
        meterY = y + 22;
        meterW = w;

        y += 30;
        addDrawableChild(CyclingButtonWidget.onOffBuilder(VoiceClient.isMicTest())
                .build(x, y, half, 20, Text.translatable("nexvoz.menu.mic_test"), (b, v) -> VoiceClient.setMicTest(v)));
        addDrawableChild(CyclingButtonWidget.onOffBuilder(cfg().showNameTagIcons)
                .build(x + half + 4, y, w - half - 4, 20, Text.translatable("nexvoz.menu.icons"), (b, v) -> {
                    cfg().showNameTagIcons = v;
                    cfg().showHud = v;
                    cfg().save();
                }));
    }

    private Text deviceText(String device, int buttonWidth) {
        if (device == null || device.isEmpty()) return Text.translatable("nexvoz.menu.device_default");
        String label = AudioDevices.pretty(device);
        int max = buttonWidth - textRenderer.getWidth(Text.translatable("nexvoz.menu.input")) - 24;
        String trimmed = textRenderer.trimToWidth(label, Math.max(40, max));
        return Text.literal(trimmed.length() < label.length() ? trimmed.substring(0, Math.max(0, trimmed.length() - 1)) + "…" : label);
    }

    // ---------------------------------------------------------------- dibujo

    @Override
    public void renderBackground(DrawContext ctx, int mouseX, int mouseY, float delta) {
        // Sin desenfoque: es un menú pequeño y se sigue viendo el juego.
        ctx.fillGradient(0, 0, width, height, 0x50000000, 0x70000000);
    }

    @Override
    public void render(DrawContext ctx, int mouseX, int mouseY, float delta) {
        // Panel.
        ctx.fill(px - 1, py - 1, px + pw + 1, py + ph + 1, 0xFF0A0E16);
        ctx.fill(px, py, px + pw, py + ph, BG);
        ctx.fill(px, py, px + pw, py + 2, ACCENT);

        // Cabecera: hexágono + título + estado.
        drawIcon(ctx, VoiceClient.isSelfSpeaking() ? VoiceIcons.SPEAKING : selfIcon(), px + 10, py + 9, 14);
        ctx.drawTextWithShadow(textRenderer, title.copy().formatted(Formatting.BOLD), px + 28, py + 12, 0xFFFFFFFF);
        Text status = statusText();
        ctx.drawTextWithShadow(textRenderer, status, px + pw - 10 - textRenderer.getWidth(status), py + 12, statusColor());

        super.render(ctx, mouseX, mouseY, delta);

        if (tab == Tab.PLAYERS) {
            if (shownPlayers.isEmpty()) {
                Text msg = VoiceClient.isConnected() ? Text.translatable("nexvoz.menu.nobody") : Text.translatable("nexvoz.menu.no_server_hint");
                List<net.minecraft.text.OrderedText> lines = textRenderer.wrapLines(msg, pw - 40);
                int y = py + 82 + 20;
                for (net.minecraft.text.OrderedText line : lines) {
                    ctx.drawCenteredTextWithShadow(textRenderer, line, px + pw / 2, y, TEXT_DIM);
                    y += 11;
                }
            }
        } else {
            renderMeter(ctx);
        }

        // Pie: teclas.
        Text keys = Text.translatable("nexvoz.menu.keys",
                NexVozClient.openMenu.getBoundKeyLocalizedText(), NexVozClient.toggleMic.getBoundKeyLocalizedText(),
                NexVozClient.toggleDeafen.getBoundKeyLocalizedText(), NexVozClient.pushToTalk.getBoundKeyLocalizedText());
        if (tab == Tab.SETTINGS) {
            ctx.drawCenteredTextWithShadow(textRenderer, keys, px + pw / 2, py + ph - 14, TEXT_DIM);
        }
    }

    /** Barra con el nivel del micrófono y una marca en el umbral de activación. */
    private void renderMeter(DrawContext ctx) {
        int x0 = meterX, y0 = meterY, w = meterW, h = 5;
        ctx.fill(x0, y0, x0 + w, y0 + h, 0xFF06090F);
        float level = VoiceClient.micLevelDb();
        float frac = MathHelper.clamp((level + 70.0F) / 60.0F, 0.0F, 1.0F);
        boolean detected = VoiceClient.isSelfVoiceDetected() && !cfg().micMuted;
        int color = cfg().micMuted ? 0xFF6B7280 : detected ? 0xFF3DDC84 : 0xFF2B6CB0;
        if (level > Pcm.SILENCE_DB) ctx.fill(x0 + 1, y0 + 1, x0 + 1 + Math.round((w - 2) * frac), y0 + h - 1, color);
        int tx = x0 + Math.round(w * MathHelper.clamp((cfg().thresholdDb + 70.0F) / 60.0F, 0, 1));
        ctx.fill(tx, y0 - 1, tx + 1, y0 + h + 1, 0xFFFFFFFF);
        String err = VoiceClient.micError();
        if (err != null) {
            String msg = Text.translatable("nexvoz.menu.mic_error", err).getString();
            ctx.drawText(textRenderer, textRenderer.trimToWidth(msg, w), x0, y0 + h + 2, 0xFFFF6060, false);
        } else if (cfg().mode == ClientConfig.Mode.PUSH_TO_TALK) {
            ctx.drawText(textRenderer, Text.translatable("nexvoz.menu.ptt_hint", NexVozClient.pushToTalk.getBoundKeyLocalizedText()), x0, y0 + h + 2, TEXT_DIM, false);
        }
    }

    private Identifier selfIcon() {
        if (cfg().deafened) return VoiceIcons.DEAFENED;
        if (cfg().micMuted) return VoiceIcons.MIC_OFF;
        return VoiceIcons.IDLE;
    }

    private Text statusText() {
        return switch (VoiceClient.status()) {
            case CONNECTED -> Text.translatable("nexvoz.menu.status.connected", Math.round(VoiceClient.distance()));
            case WRONG_VERSION -> Text.translatable("nexvoz.menu.status.wrong_version");
            case NO_SERVER -> Text.translatable("nexvoz.menu.status.no_server");
        };
    }

    private int statusColor() {
        return switch (VoiceClient.status()) {
            case CONNECTED -> 0xFF3DDC84;
            case WRONG_VERSION -> 0xFFFF6060;
            case NO_SERVER -> TEXT_DIM;
        };
    }

    private static void drawIcon(DrawContext ctx, Identifier icon, int x, int y, int size) {
        ctx.drawTexture(RenderPipelines.GUI_TEXTURED, icon, x, y, 0, 0, size, size,
                VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE, VoiceIcons.TEXTURE_SIZE);
    }

    private Text micText() {
        return cfg().micMuted
                ? Text.translatable("nexvoz.menu.mic.off").formatted(Formatting.RED)
                : Text.translatable("nexvoz.menu.mic.on");
    }

    private Text deafenText() {
        return cfg().deafened
                ? Text.translatable("nexvoz.menu.sound.off").formatted(Formatting.RED)
                : Text.translatable("nexvoz.menu.sound.on");
    }

    private Text modeText() {
        return cfg().mode == ClientConfig.Mode.VOICE
                ? Text.translatable("nexvoz.menu.mode.voice")
                : Text.translatable("nexvoz.menu.mode.ptt", NexVozClient.pushToTalk.getBoundKeyLocalizedText());
    }

    // ---------------------------------------------------------------- ciclo de vida

    @Override
    public void tick() {
        // La lista de jugadores se actualiza sola si alguien entra o sale.
        if (tab == Tab.PLAYERS && ++refreshTicks >= 10) {
            refreshTicks = 0;
            List<UUID> now = VoiceClient.playersForMenu().stream().map(VoiceClient.RemotePlayer::uuid).toList();
            if (!now.equals(shownPlayers)) clearAndInit();
        }
    }

    @Override
    public boolean keyPressed(KeyInput input) {
        if (NexVozClient.openMenu.matchesKey(input)) {
            // Lo cierra NexVozClient en el siguiente tick, ignorando la autorrepetición de la tecla.
            NexVozClient.menuKeyPressedInScreen();
            return true;
        }
        return super.keyPressed(input);
    }

    @Override
    public void removed() {
        if (VoiceClient.isMicTest()) VoiceClient.setMicTest(false);
        cfg().save();
    }

    @Override
    public boolean shouldPause() {
        return false;
    }

    /** Deslizador 0..1 con texto propio. */
    private static final class VolumeSlider extends SliderWidget {
        private final DoubleFunction<Text> label;
        private final DoubleConsumer onChange;

        VolumeSlider(int x, int y, int w, int h, double value, DoubleFunction<Text> label, DoubleConsumer onChange) {
            super(x, y, w, h, Text.empty(), MathHelper.clamp(value, 0, 1));
            this.label = label;
            this.onChange = onChange;
            updateMessage();
        }

        @Override
        protected void updateMessage() {
            setMessage(label.apply(value));
        }

        @Override
        protected void applyValue() {
            onChange.accept(value);
        }
    }
}
