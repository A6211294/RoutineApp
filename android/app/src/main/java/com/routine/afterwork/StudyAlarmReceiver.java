package com.routine.afterwork;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 鬧鐘時間到、按下「知道了」，以及重新開機或更新 App 後重新登記 */
public class StudyAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        long now = System.currentTimeMillis();
        String action = intent.getAction();
        if (StudyAlarms.STOP.equals(action)) {
            StudyAlarms.stop(context);
            return;
        }
        long after = now;
        if (StudyAlarms.FIRE.equals(action)) {
            long at = intent.getLongExtra("at", 0);
            // 系統可能提早一點點送達，避免同一個再響一次
            after = Math.max(now, at);
            if (now - at <= StudyAlarms.LATE_MS) StudyAlarms.ring(context, intent.getStringExtra("title"), intent.getStringExtra("body"));
        }
        StudyAlarms.scheduleNext(context, after);
    }
}
