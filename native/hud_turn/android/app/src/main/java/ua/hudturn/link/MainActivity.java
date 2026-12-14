// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
package ua.hudturn.link;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** One screen: whether the notification access is given (a button to give it) and what the link does. */
public class MainActivity extends Activity {
    private TextView status;
    private final Handler h = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(48, 96, 48, 48);
        TextView t = new TextView(this);
        t.setTextSize(20);
        t.setText("HUD Turn Link\n\nПередає в машину лише сповіщення навігації Google Maps і Waze (поворот, відстань, вулиця) через Wi‑Fi Android Auto. Більше нічого.\n");
        l.addView(t);
        Button access = new Button(this);
        access.setText("Дати доступ до сповіщень");
        access.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        l.addView(access);
        status = new TextView(this);
        status.setTextSize(16);
        status.setPadding(0, 32, 0, 0);
        l.addView(status);
        setContentView(l);
    }

    private boolean granted() {
        String s = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(new ComponentName(this, LinkService.class).flattenToString());
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            status.setText((granted() ? "Доступ є ✓" : "Доступу немає: натисни кнопку вище й увімкни HUD Turn Link")
                    + "\nСлужба: " + LinkService.state + "\nМашина підключена: " + (LinkService.clients > 0 ? "так" : "ні")
                    + "\nЗараз: " + LinkService.lastLine);
            h.postDelayed(this, 1000);
        }
    };

    @Override protected void onResume() { super.onResume(); h.post(tick); }
    @Override protected void onPause() { super.onPause(); h.removeCallbacks(tick); }
}
