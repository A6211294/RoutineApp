package com.routine.afterwork;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.speech.RecognizerIntent;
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

    /** 在 App 內聆聽。回傳 { text, error, log }，error 是 Android 的語音錯誤碼 */
    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else requestPermissionForAlias("microphone", call, "onPermission");
    }

    @PermissionCallback
    private void onPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else call.reject("Microphone permission denied", "PERMISSION");
    }

    private void begin(PluginCall call) {
        String language = call.getString("language", "zh-TW");
        getActivity().runOnUiThread(() -> {
            if (session != null) session.cancel();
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

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session != null) session.stop();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session != null) session.cancel();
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
        if (session != null) session.cancel();
    }

    @Override
    protected void handleOnDestroy() {
        if (session != null) session.cancel();
    }
}
