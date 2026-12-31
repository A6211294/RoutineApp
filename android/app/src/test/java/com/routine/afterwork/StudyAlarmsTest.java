package com.routine.afterwork;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import androidx.test.core.app.ApplicationProvider;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class StudyAlarmsTest {

    private final Context app = ApplicationProvider.getApplicationContext();
    private final AlarmManager manager = app.getSystemService(AlarmManager.class);
    private final NotificationManager notes = app.getSystemService(NotificationManager.class);
    private final long now = System.currentTimeMillis();

    private String alarm(long at, String title) {
        return "{\"at\":" + at + ",\"title\":\"" + title + "\",\"body\":\"內容\"}";
    }

    @Before
    public void setUp() {
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
        StudyAlarms.save(app, "[" + alarm(now + 1200000, "回到學習") + "," + alarm(now + 600000, "休息") + "," + alarm(now - 1000, "過去") + "]");
        StudyAlarms.scheduleNext(app, now);
    }

    private void fire(long at, String title) {
        new StudyAlarmReceiver().onReceive(app, new Intent(StudyAlarms.FIRE).putExtra("at", at).putExtra("title", title).putExtra("body", "內容"));
    }

    private Notification shown() {
        return shadowOf(notes).getNotification(StudyAlarms.NOTIFICATION);
    }

    @Test
    public void 只登記最近的一個() {
        assertEquals(1, shadowOf(manager).getScheduledAlarms().size());
        assertEquals(now + 600000, manager.getNextAlarmClock().getTriggerTime());
    }

    @Test
    public void 響鈴後接著登記下一個() {
        fire(now + 600000, "休息");
        assertNotNull(shown());
        assertEquals(now + 1200000, manager.getNextAlarmClock().getTriggerTime());
        fire(now + 1200000, "回到學習");
        assertNull(manager.getNextAlarmClock());
        assertEquals("回到學習", shown().extras.getString(Notification.EXTRA_TITLE));
    }

    @Test
    public void 使用鬧鐘音量並持續響直到按下() {
        fire(now, "休息");
        assertEquals(AudioAttributes.USAGE_ALARM, notes.getNotificationChannel(StudyAlarms.CHANNEL).getAudioAttributes().getUsage());
        assertTrue((shown().flags & Notification.FLAG_INSISTENT) != 0);
        assertEquals(StudyAlarms.RING_MS, shown().getTimeoutAfter());
        new StudyAlarmReceiver().onReceive(app, new Intent(StudyAlarms.STOP));
        assertNull(shown());
        assertNotNull(manager.getNextAlarmClock());
    }

    @Test
    public void 遲到太久不響但仍登記下一個() {
        fire(now - StudyAlarms.LATE_MS - 5000, "休息");
        assertNull(shown());
        assertNotNull(manager.getNextAlarmClock());
    }

    @Test
    public void 重新開機後重新登記() {
        manager.cancelAll();
        new StudyAlarmReceiver().onReceive(app, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertEquals(now + 600000, manager.getNextAlarmClock().getTriggerTime());
        assertNull(shown());
    }

    @Test
    public void 清空後取消() {
        StudyAlarms.save(app, "[]");
        StudyAlarms.scheduleNext(app, now);
        assertNull(manager.getNextAlarmClock());
    }
}
