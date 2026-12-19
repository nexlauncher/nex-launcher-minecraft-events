package com.nex.voz.client.audio;

import java.util.List;
import org.lwjgl.openal.ALC10;
import org.lwjgl.openal.ALC11;
import org.lwjgl.openal.ALUtil;
import org.lwjgl.openal.EnumerateAllExt;

/** Lista los micrófonos y salidas de audio que ve OpenAL. */
public final class AudioDevices {
    private AudioDevices() {}

    public static List<String> inputs() {
        try {
            List<String> list = ALUtil.getStringList(0L, ALC11.ALC_CAPTURE_DEVICE_SPECIFIER);
            return list == null ? List.of() : list;
        } catch (Throwable t) {
            return List.of();
        }
    }

    public static List<String> outputs() {
        try {
            boolean all = ALC10.alcIsExtensionPresent(0L, "ALC_ENUMERATE_ALL_EXT");
            List<String> list = ALUtil.getStringList(0L, all ? EnumerateAllExt.ALC_ALL_DEVICES_SPECIFIER : ALC10.ALC_DEVICE_SPECIFIER);
            return list == null ? List.of() : list;
        } catch (Throwable t) {
            return List.of();
        }
    }

    /** Quita el prefijo «OpenAL Soft on » que añade OpenAL a los nombres. */
    public static String pretty(String device) {
        if (device == null || device.isEmpty()) return device;
        return device.startsWith("OpenAL Soft on ") ? device.substring("OpenAL Soft on ".length()) : device;
    }
}
