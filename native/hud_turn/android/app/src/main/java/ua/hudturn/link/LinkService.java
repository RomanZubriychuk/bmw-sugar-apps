// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
package ua.hudturn.link;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * HUD Turn Link: the phone's half of HUD Turn's turns under Android Auto. Reads only the navigation notifications of
 * Google Maps and Waze ("200 m", "Turn right onto ...") and serves them, as JSON lines, on TCP port 47123 to the car's
 * head unit (hud-turn-d connects over the Wi-Fi that wireless Android Auto uses). Only private-network addresses may
 * connect; nothing is sent anywhere else, nothing is stored.
 */
public class LinkService extends NotificationListenerService {
    static final int PORT = 47123;
    static final String[] PKGS = { "com.google.android.apps.maps", "com.waze" };
    static final String[] KEYS = { Notification.EXTRA_TITLE, Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT,
            Notification.EXTRA_SUB_TEXT, Notification.EXTRA_INFO_TEXT, Notification.EXTRA_TITLE_BIG, Notification.EXTRA_SUMMARY_TEXT };

    static volatile String state = "stopped";
    static volatile String lastLine = "";
    static volatile int clients = 0;
    static volatile int accepted = 0, refused = 0;
    static volatile String lastPeer = "";
    private final List<Socket> socks = new ArrayList<>();
    private ServerSocket server;
    private Thread accept, beat;
    private volatile String current = "{\"ev\":\"nav\",\"list\":[]}";

    @Override
    public void onListenerConnected() {
        state = "listening on " + PORT;
        update();
        startServer();
    }

    @Override
    public void onListenerDisconnected() {
        state = "disconnected";
        stopServer();
    }

    @Override public void onNotificationPosted(StatusBarNotification sbn) { if (wanted(sbn.getPackageName())) update(); }
    @Override public void onNotificationRemoved(StatusBarNotification sbn) { if (wanted(sbn.getPackageName())) update(); }

    static boolean wanted(String p) {
        for (String w : PKGS) if (w.equals(p)) return true;
        return false;
    }

    private void update() {
        try {
            JSONArray list = new JSONArray();
            StatusBarNotification[] all = getActiveNotifications();
            if (all != null) for (StatusBarNotification s : all) {
                if (!wanted(s.getPackageName())) continue;
                Bundle ex = s.getNotification().extras;
                JSONObject texts = new JSONObject();
                for (String k : KEYS) {
                    CharSequence v = ex.getCharSequence(k);
                    if (v != null && v.length() > 0) texts.put(k, v.toString());
                }
                if (texts.length() == 0) continue;
                JSONObject n = new JSONObject();
                n.put("pkg", s.getPackageName());
                n.put("texts", texts);
                n.put("ongoing", s.isOngoing());
                list.put(n);
            }
            JSONObject o = new JSONObject();
            o.put("ev", "nav");
            o.put("list", list);
            o.put("t", System.currentTimeMillis());
            current = o.toString();
            lastLine = list.length() + " notification(s)";
        } catch (Exception e) {
            lastLine = "error: " + e;
        }
        sendAll(current);
    }

    private static boolean privateAddr(InetAddress a) {
        return a.isSiteLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress();
    }

    private void startServer() {
        if (server != null) return;
        accept = new Thread(() -> {
            try (ServerSocket ss = new ServerSocket(PORT)) {
                server = ss;
                while (!ss.isClosed()) {
                    Socket c = ss.accept();
                    lastPeer = String.valueOf(c.getInetAddress());
                    if (!privateAddr(c.getInetAddress())) { refused++; c.close(); continue; }
                    accepted++;
                    c.setTcpNoDelay(true);
                    synchronized (socks) { socks.add(c); clients = socks.size(); }
                    send(c, "{\"ev\":\"hello\",\"app\":\"hud-turn-link\",\"version\":\"0.1.1\"}");
                    send(c, current);
                }
            } catch (Exception e) {
                state = "server: " + e.getMessage();
            }
            server = null;
        }, "link-accept");
        accept.start();
        // the same again every 2 s: the car knows the phone is there, and the distance stays fresh
        beat = new Thread(() -> {
            while (server != null || accept.isAlive()) {
                try { Thread.sleep(2000); } catch (InterruptedException e) { return; }
                update();
            }
        }, "link-beat");
        beat.start();
    }

    private void stopServer() {
        try { if (server != null) server.close(); } catch (Exception ignored) { }
        if (beat != null) beat.interrupt();
        synchronized (socks) { for (Socket s : socks) try { s.close(); } catch (Exception ignored) { } socks.clear(); clients = 0; }
    }

    private void sendAll(String line) {
        List<Socket> copy;
        synchronized (socks) { copy = new ArrayList<>(socks); }
        for (Socket s : copy) send(s, line);
    }

    private void send(Socket s, String line) {
        try {
            OutputStream o = s.getOutputStream();
            o.write((line + "\n").getBytes(StandardCharsets.UTF_8));
            o.flush();
        } catch (Exception e) {
            synchronized (socks) { socks.remove(s); clients = socks.size(); }
            try { s.close(); } catch (Exception ignored) { }
        }
    }

    @Override
    public void onDestroy() {
        stopServer();
        super.onDestroy();
    }
}
