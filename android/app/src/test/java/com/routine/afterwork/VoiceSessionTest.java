package com.routine.afterwork;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.ComponentName;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Bundle;
import android.os.Looper;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;
import androidx.test.core.app.ApplicationProvider;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowPackageManager;
import org.robolectric.shadows.ShadowSpeechRecognizer;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class VoiceSessionTest {

    private final Application app = ApplicationProvider.getApplicationContext();
    private final List<String> done = new ArrayList<>();
    private final List<String> partials = new ArrayList<>();
    private int ready = 0;
    private VoiceSession session;

    private final VoiceSession.Callback callback = new VoiceSession.Callback() {
        @Override
        public void onReady() {
            ready++;
        }

        @Override
        public void onPartial(String text) {
            partials.add(text);
        }

        @Override
        public void onDone(String text, int error) {
            done.add(text + "|" + error);
        }
    };

    private void install(String pkg) {
        ShadowPackageManager pm = shadowOf(app.getPackageManager());
        ComponentName name = new ComponentName(pkg, pkg + ".Recognizer");
        ServiceInfo info = new ServiceInfo();
        info.packageName = pkg;
        info.name = name.getClassName();
        pm.addOrUpdateService(info);
        pm.addIntentFilterForService(name, new IntentFilter(RecognitionService.SERVICE_INTERFACE));
    }

    @Before
    public void setUp() {
        install("com.example.vendor");
        install(VoiceSession.GOOGLE_APP);
        session = new VoiceSession(app, "zh-TW", callback);
        session.start();
        pass(0);
    }

    private static void pass(long ms) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));
    }

    private static ShadowSpeechRecognizer latest() {
        return shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer());
    }

    private static Bundle words(String... w) {
        Bundle b = new Bundle();
        b.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, new ArrayList<>(Arrays.asList(w)));
        return b;
    }

    private void error(int code) {
        latest().triggerOnReadyForSpeech(new Bundle());
        latest().triggerOnError(code);
        pass(VoiceSession.RESTART_DELAY + 50);
    }

    @Test
    public void 優先用Google再用預設() {
        List<ComponentName> s = VoiceSession.findServices(app);
        assertEquals(VoiceSession.GOOGLE_APP, s.get(0).getPackageName());
        assertNull(s.get(1));
        assertEquals("com.example.vendor", s.get(2).getPackageName());
        Intent i = latest().getLastRecognizerIntent();
        assertEquals("zh-TW", i.getStringExtra("android.speech.extra.LANGUAGE"));
    }

    @Test
    public void 安靜而中斷時自動接續並能取得之後的話() {
        for (int n = 0; n < 4; n++) {
            SpeechRecognizer before = ShadowSpeechRecognizer.getLatestSpeechRecognizer();
            error(n % 2 == 0 ? SpeechRecognizer.ERROR_SPEECH_TIMEOUT : SpeechRecognizer.ERROR_NO_MATCH);
            assertTrue(before != ShadowSpeechRecognizer.getLatestSpeechRecognizer());
            assertTrue(done.isEmpty());
        }
        latest().triggerOnResults(words("明天七點跑步"));
        assertEquals(List.of("明天七點跑步|0"), done);
    }

    @Test
    public void 一直安靜超過時限就結束() {
        pass(100);
        latest().triggerOnReadyForSpeech(new Bundle());
        pass(VoiceSession.QUIET_LIMIT);
        latest().triggerOnError(SpeechRecognizer.ERROR_SPEECH_TIMEOUT);
        assertEquals(List.of("|0"), done);
    }

    @Test
    public void 最終結果是空的時用辨識到一半的文字() {
        latest().triggerOnReadyForSpeech(new Bundle());
        latest().triggerOnPartialResults(words("今天看書"));
        latest().triggerOnResults(words(""));
        assertEquals(List.of("今天看書"), partials);
        assertEquals(List.of("今天看書|0"), done);
    }

    @Test
    public void 中途斷線時保留文字() {
        latest().triggerOnReadyForSpeech(new Bundle());
        latest().triggerOnPartialResults(words("今天看書"));
        latest().triggerOnError(SpeechRecognizer.ERROR_NETWORK);
        assertEquals(List.of("今天看書|0"), done);
    }

    @Test
    public void 服務不支援語言時換下一個全部失敗才回報() {
        error(13);
        assertTrue(done.isEmpty());
        error(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
        assertTrue(done.isEmpty());
        error(12);
        assertEquals(List.of("|12"), done);
    }

    @Test
    public void 忙線先重試再換服務() {
        for (int n = 0; n < 8; n++) {
            assertTrue(done.isEmpty());
            error(SpeechRecognizer.ERROR_RECOGNIZER_BUSY);
        }
        error(SpeechRecognizer.ERROR_RECOGNIZER_BUSY);
        assertEquals(List.of("|8"), done);
    }

    @Test
    public void 服務完全沒反應時不會卡住() {
        pass(3 * (VoiceSession.READY_LIMIT + VoiceSession.RESTART_DELAY) + 500);
        assertEquals(List.of("|5"), done);
        assertEquals(0, ready);
    }

    @Test
    public void 說完卻沒有結果時會結束() {
        latest().triggerOnReadyForSpeech(new Bundle());
        latest().triggerOnPartialResults(words("今天看書"));
        latest().triggerOnEndOfSpeech();
        pass(VoiceSession.RESULT_LIMIT + 50);
        assertEquals(List.of("今天看書|0"), done);
    }

    @Test
    public void 按停止會等最後結果且只結束一次() {
        latest().triggerOnReadyForSpeech(new Bundle());
        session.stop();
        latest().triggerOnResults(words("瑜伽"));
        pass(VoiceSession.HARD_LIMIT);
        assertEquals(List.of("瑜伽|0"), done);
    }

    @Test
    public void 按停止後沒有回應也會結束() {
        latest().triggerOnReadyForSpeech(new Bundle());
        session.stop();
        pass(VoiceSession.STOP_LIMIT + 50);
        assertEquals(List.of("|0"), done);
    }
}
