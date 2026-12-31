package com.routine.afterwork;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 學習時的休息鬧鐘。清單存在手機，系統一次只登記最近的一個，響了再登記下一個，
 * App 沒開著也能運作。使用鬧鐘音量，手機靜音時仍會響。
 */
final class StudyAlarms {

    static final String FIRE = "com.routine.afterwork.STUDY_FIRE";
    static final String STOP = "com.routine.afterwork.STUDY_STOP";
    static final String CHANNEL = "study-alarm";
    static final int NOTIFICATION = 2;
    /** 沒有人按時，響這麼久就停 */
    static final long RING_MS = 60000;
    /** 手機關機等原因遲到太久的就不響了 */
    static final long LATE_MS = 120000;
    private static final String PREFS = "study-alarms";

    private StudyAlarms() {}

    static void save(Context c, String json) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("list", json).commit();
    }

    private static JSONArray load(Context c) {
        try {
            return new JSONArray(c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("list", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** 時間晚於 after 的第一個；沒有時回傳 null */
    static JSONObject next(Context c, long after) {
        JSONArray list = load(c);
        JSONObject best = null;
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.optJSONObject(i);
            if (a != null && a.optLong("at") > after && (best == null || a.optLong("at") < best.optLong("at"))) best = a;
        }
        return best;
    }

    static void scheduleNext(Context c, long after) {
        AlarmManager manager = c.getSystemService(AlarmManager.class);
        JSONObject a = next(c, after);
        Intent intent = new Intent(c, StudyAlarmReceiver.class).setAction(FIRE);
        if (a != null) intent.putExtra("at", a.optLong("at")).putExtra("title", a.optString("title")).putExtra("body", a.optString("body"));
        PendingIntent fire = PendingIntent.getBroadcast(c, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (a == null) {
            manager.cancel(fire);
            return;
        }
        long at = a.optLong("at");
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()) {
            manager.setAlarmClock(new AlarmManager.AlarmClockInfo(at, open(c)), fire);
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire);
        }
    }

    private static PendingIntent open(Context c) {
        Intent intent = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void ring(Context c, String title, String body) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "學習休息鬧鐘", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("學習每 50 分鐘提醒休息，10 分鐘後提醒回到學習");
        channel.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        );
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 600, 400, 600, 400 });
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);

        PendingIntent stop = PendingIntent.getBroadcast(
            c, 1, new Intent(c, StudyAlarmReceiver.class).setAction(STOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF23406E)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open(c))
            .setAutoCancel(true)
            .setTimeoutAfter(RING_MS)
            .addAction(new Notification.Action.Builder(null, "知道了", stop).build())
            .build();
        // 像鬧鐘一樣持續響，直到按下或逾時
        n.flags |= Notification.FLAG_INSISTENT;
        // 先收掉上一個，新的才會重新響
        manager.cancel(NOTIFICATION);
        manager.notify(NOTIFICATION, n);
    }

    static void stop(Context c) {
        c.getSystemService(NotificationManager.class).cancel(NOTIFICATION);
    }
}
