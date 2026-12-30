package com.routine.afterwork;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;
import java.util.List;

/**
 * 聽一句話。手機的辨識服務常在短暫安靜後自行結束，或服務本身無法使用，
 * 所以這裡會自動接續聆聽、換用其他辨識服務，並保留辨識到一半的文字。
 * 所有方法都要在主執行緒呼叫。
 */
class VoiceSession {

    interface Callback {
        void onReady();
        void onPartial(String text);
        /** 結束時只呼叫一次。text 為空時，error 是最後一個錯誤碼；0 表示沒有聽到內容 */
        void onDone(String text, int error);
    }

    static final String GOOGLE_APP = "com.google.android.googlequicksearchbox";
    /** 一直沒聽到內容時，最多自動接續這麼久 */
    static final long QUIET_LIMIT = 15000;
    static final long HARD_LIMIT = 45000;
    static final long READY_LIMIT = 5000;
    static final long RESULT_LIMIT = 6000;
    static final long STOP_LIMIT = 2500;
    static final long RESTART_DELAY = 300;
    private static final int MAX_FAILS = 2;
    /** Android 12 起的錯誤碼，直接寫數值以支援較舊的系統 */
    private static final int LANGUAGE_NOT_SUPPORTED = 12;
    private static final int LANGUAGE_UNAVAILABLE = 13;

    private final Context context;
    private final String language;
    private final Callback callback;
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** null 代表手機預設的服務 */
    private final List<ComponentName> services;
    private int index = 0;
    private int fails = 0;
    private int lastError = 0;
    private long startedAt;
    private String partial = "";
    private boolean stopping = false;
    private boolean done = false;
    private SpeechRecognizer recognizer;
    private Round round;

    VoiceSession(Context context, String language, Callback callback) {
        this.context = context;
        this.language = language;
        this.callback = callback;
        this.services = findServices(context);
    }

    /** Google App 的線上辨識支援繁體中文，優先使用；其次是手機預設，再來是其他服務 */
    static List<ComponentName> findServices(Context context) {
        List<ComponentName> google = new ArrayList<>();
        List<ComponentName> others = new ArrayList<>();
        for (ResolveInfo r : context.getPackageManager().queryIntentServices(new Intent(RecognitionService.SERVICE_INTERFACE), 0)) {
            ComponentName name = new ComponentName(r.serviceInfo.packageName, r.serviceInfo.name);
            (GOOGLE_APP.equals(name.getPackageName()) ? google : others).add(name);
        }
        List<ComponentName> all = new ArrayList<>(google);
        if (!google.isEmpty() || !others.isEmpty()) all.add(null);
        all.addAll(others);
        return all;
    }

    void start() {
        startedAt = SystemClock.elapsedRealtime();
        if (services.isEmpty()) {
            finish("", SpeechRecognizer.ERROR_CLIENT);
            return;
        }
        handler.postDelayed(() -> finish(partial, lastError), HARD_LIMIT);
        listen();
    }

    /** 使用者說完了，等最後結果 */
    void stop() {
        if (done || stopping) return;
        stopping = true;
        if (recognizer != null) recognizer.stopListening();
        handler.postDelayed(() -> finish(partial, 0), STOP_LIMIT);
    }

    void cancel() {
        finish("", 0);
    }

    private final Runnable restart = this::listen;
    private final Runnable noReady = () -> nextService(SpeechRecognizer.ERROR_CLIENT);
    private final Runnable noResult = () -> quiet();

    private void listen() {
        if (done) return;
        release();
        ComponentName service = services.get(index);
        try {
            recognizer = service == null
                ? SpeechRecognizer.createSpeechRecognizer(context)
                : SpeechRecognizer.createSpeechRecognizer(context, service);
            recognizer.setRecognitionListener(round = new Round());
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
                .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName())
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            recognizer.startListening(intent);
            handler.postDelayed(noReady, READY_LIMIT);
        } catch (RuntimeException e) {
            nextService(SpeechRecognizer.ERROR_CLIENT);
        }
    }

    private void release() {
        handler.removeCallbacks(noReady);
        handler.removeCallbacks(noResult);
        handler.removeCallbacks(restart);
        round = null;
        if (recognizer == null) return;
        recognizer.destroy();
        recognizer = null;
    }

    private void finish(String text, int error) {
        if (done) return;
        done = true;
        handler.removeCallbacksAndMessages(null);
        release();
        callback.onDone(text, text.isEmpty() ? error : 0);
    }

    private void again() {
        release();
        handler.postDelayed(restart, RESTART_DELAY);
    }

    private void nextService(int error) {
        if (done) return;
        lastError = error;
        fails = 0;
        if (stopping || !partial.isEmpty() || index + 1 >= services.size()) finish(partial, stopping ? 0 : error);
        else {
            index++;
            again();
        }
    }

    /** 這一輪沒有結果：有辨識到一半的文字就用，否則在時限內接續聆聽 */
    private void quiet() {
        if (done) return;
        boolean timeUp = SystemClock.elapsedRealtime() - startedAt >= QUIET_LIMIT;
        if (stopping || !partial.isEmpty() || timeUp) finish(partial, 0);
        else again();
    }

    private static String first(Bundle b) {
        ArrayList<String> list = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null) for (String s : list) if (s != null && !s.trim().isEmpty()) return s.trim();
        return "";
    }

    /** 每一輪聆聽一個；換過之後，舊連線遲到的回報一律忽略 */
    private class Round implements RecognitionListener {

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (this != round) return;
            handler.removeCallbacks(noReady);
            callback.onReady();
        }

        @Override
        public void onError(int error) {
            if (this != round) return;
            switch (error) {
                case SpeechRecognizer.ERROR_NO_MATCH:
                case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                    quiet();
                    break;
                case LANGUAGE_NOT_SUPPORTED:
                case LANGUAGE_UNAVAILABLE:
                case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                    nextService(error);
                    break;
                default:
                    if (stopping || !partial.isEmpty() || ++fails > MAX_FAILS) nextService(error);
                    else again();
            }
        }

        @Override
        public void onResults(Bundle results) {
            if (this != round) return;
            String text = first(results);
            if (text.isEmpty()) quiet();
            else finish(text, 0);
        }

        @Override
        public void onPartialResults(Bundle results) {
            if (this != round) return;
            String text = first(results);
            if (text.isEmpty()) return;
            partial = text;
            callback.onPartial(text);
        }

        @Override
        public void onEndOfSpeech() {
            if (this != round) return;
            handler.removeCallbacks(noResult);
            handler.postDelayed(noResult, RESULT_LIMIT);
        }

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEvent(int eventType, Bundle params) {}
    }
}
