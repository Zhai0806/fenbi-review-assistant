package com.fenbi.review;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * 语音识别前台服务：让本地识别在 App 切到后台、锁屏时继续跑，
 * 并在通知栏显示识别进度；同时持有一把 PARTIAL_WAKE_LOCK 防止 CPU 休眠。
 */
public class AsrService extends Service {
    public static final String CHANNEL_ID = "asr_job";
    public static final int NOTIF_ID = 1001;
    public static final int DONE_NOTIF_ID = 1002;
    private static final String ACTION_START = "com.fenbi.review.ASR_START";
    private static final String EXTRA_TEXT = "text";
    private PowerManager.WakeLock wakeLock;

    public static void start(Context ctx, String text) {
        Intent i = new Intent(ctx, AsrService.class).setAction(ACTION_START).putExtra(EXTRA_TEXT, text);
        try {
            ContextCompat.startForegroundService(ctx, i);
        } catch (Exception ignored) {
            // 极端情况下（如后台启动限制）启动失败，识别线程仍会继续，只是没有前台保活
        }
    }

    public static void update(Context ctx, String text) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, build(ctx, text, true));
        } catch (Exception ignored) {
        }
    }

    public static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, AsrService.class));
        } catch (Exception ignored) {
        }
    }

    /** 识别完成后发一条可点击的通知（非常驻） */
    public static void notifyDone(Context ctx, String text) {
        try {
            ensureChannel(ctx);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Notification n = build(ctx, text, false);
            nm.notify(DONE_NOTIF_ID, n);
        } catch (Exception ignored) {
        }
    }

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "本地语音识别", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("没有字幕的视频在后台识别文字稿时显示进度");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private static Notification build(Context ctx, String text, boolean ongoing) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, flags);
        return new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(ongoing ? android.R.drawable.stat_sys_download : android.R.drawable.stat_sys_download_done)
                .setContentTitle("粉笔复盘助手 · 本地语音识别")
                .setContentText(text == null || text.isEmpty() ? "正在识别..." : text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text == null ? "" : text))
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(pi)
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannel(this);
        String text = intent != null ? intent.getStringExtra(EXTRA_TEXT) : "正在识别...";
        try {
            startForeground(NOTIF_ID, build(this, text, true));
        } catch (Exception ignored) {
        }
        acquireWakeLock();
        return START_NOT_STICKY;
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fenbi:asr");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(6 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        try {
            stopForeground(true);
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
