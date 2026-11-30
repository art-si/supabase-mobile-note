package com.shiguang.notes;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.view.Window;
import androidx.core.view.WindowCompat;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.SystemBars;

@CapacitorPlugin(name = "SystemBars")
public final class NoteSystemBars extends SystemBars {
    @Override
    public int getThemeColor(Context context, int attribute) {
        if (attribute != android.R.attr.windowBackground || !(context instanceof Activity activity)) {
            return super.getThemeColor(context, attribute);
        }

        // Capacitor sets icon contrast before painting the padding around older WebViews.
        Window window = activity.getWindow();
        boolean lightBackground = WindowCompat.getInsetsController(window, window.getDecorView())
            .isAppearanceLightStatusBars();
        return lightBackground ? Color.rgb(242, 242, 247) : Color.BLACK;
    }
}
