package com.routine.afterwork;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.speech.RecognizerIntent;
import android.util.Base64;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

@CapacitorPlugin(name = "VoiceInput", permissions = @Permission(alias = "microphone", strings = Manifest.permission.RECORD_AUDIO))
public class VoiceInputPlugin extends Plugin {

    private VoiceSession session;
    private VoiceRecorder recorder;
    /** record 結束時要回覆的呼叫；取消時也要回覆，畫面才不會一直等 */
    private PluginCall recording;
    /** 錄音時請音樂、影片先暫停，才不會錄進去或判斷不出何時說完 */
    private final AudioFocusRequest focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build())
        .build();

    /** 在 App 內聆聽。回傳 { text, error, log }，error 是 Android 的語音錯誤碼 */
    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else requestPermissionForAlias("microphone", call, "onPermission");
    }

    @PermissionCallback
    private void onPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            if (call.getMethodName().equals("record")) beginRecording(call);
            else begin(call);
        } else call.reject("Microphone permission denied", "PERMISSION");
    }

    private void begin(PluginCall call) {
        String language = call.getString("language", "zh-TW");
        getActivity().runOnUiThread(() -> {
            cancelAll();
            session = new VoiceSession(getActivity(), language, new VoiceSession.Callback() {
                @Override
                public void onReady() {
                    notifyListeners("ready", new JSObject());
                }

                @Override
                public void onPartial(String text) {
                    notifyListeners("partial", new JSObject().put("text", text));
                }

                @Override
                public void onDone(String text, int error, String log) {
                    call.resolve(new JSObject().put("text", text).put("error", error).put("log", log));
                }
            });
            session.start();
        });
    }

    /** App 自己錄一句話。回傳 { audio, spoke, loudest, ms }，audio 是 base64 的 WAV；取消時沒有 audio */
    @PluginMethod
    public void record(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) beginRecording(call);
        else requestPermissionForAlias("microphone", call, "onPermission");
    }

    private void beginRecording(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelAll();
            recording = call;
            hold(true);
            recorder = new VoiceRecorder(new VoiceRecorder.Callback() {
                @Override
                public void onReady() {
                    notifyListeners("ready", new JSObject());
                }

                @Override
                public void onSpeech() {
                    notifyListeners("speech", new JSObject());
                }

                @Override
                public void onDone(byte[] wav, boolean spoke, double loudest) {
                    String audio = wav == null ? null : Base64.encodeToString(wav, Base64.NO_WRAP);
                    getActivity().runOnUiThread(() -> {
                        if (recording != call) return;
                        recording = null;
                        hold(false);
                        if (audio == null) call.reject("Microphone unavailable", "MICROPHONE");
                        else call.resolve(new JSObject().put("audio", audio).put("spoke", spoke).put("loudest", Math.round(loudest)).put("ms", (wav.length - 44) / (VoiceRecorder.RATE / 500)));
                    });
                }
            });
            recorder.start();
        });
    }

    private void cancelAll() {
        if (session != null) session.cancel();
        if (recorder != null) recorder.cancel();
        if (recording == null) return;
        recording.resolve(new JSObject());
        recording = null;
        hold(false);
    }

    /** 錄音期間取得音訊焦點並保持螢幕開啟 */
    private void hold(boolean on) {
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (on) {
            audio.requestAudioFocus(focus);
            getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            audio.abandonAudioFocusRequest(focus);
            getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session != null) session.stop();
            if (recorder != null) recorder.stop();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelAll();
            call.resolve();
        });
    }

    /** 開啟系統的語音輸入視窗，不經過 App 內的辨識服務 */
    @PluginMethod
    public void dialog(PluginCall call) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("language", "zh-TW"))
            .putExtra(RecognizerIntent.EXTRA_PROMPT, call.getString("prompt", ""));
        try {
            startActivityForResult(call, intent, "onDialog");
        } catch (ActivityNotFoundException e) {
            call.reject("No speech activity", "UNAVAILABLE");
        }
    }

    @ActivityCallback
    private void onDialog(PluginCall call, ActivityResult result) {
        if (call == null) return;
        ArrayList<String> list = result.getResultCode() == Activity.RESULT_OK && result.getData() != null
            ? result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            : null;
        call.resolve(new JSObject().put("text", list == null || list.isEmpty() ? "" : list.get(0)));
    }

    /** 離開 App 後系統不給收音，直接結束 */
    @Override
    protected void handleOnStop() {
        cancelAll();
    }

    @Override
    protected void handleOnDestroy() {
        cancelAll();
    }
}
