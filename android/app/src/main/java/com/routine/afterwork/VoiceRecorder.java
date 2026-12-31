package com.routine.afterwork;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** 由 App 自己錄一句話，不經過手機的辨識服務。錄音只留在記憶體 */
class VoiceRecorder {

    interface Callback {
        void onReady();
        void onSpeech();
        /** wav 為 null 代表麥克風無法使用；取消時不會呼叫 */
        void onDone(byte[] wav, boolean spoke, double loudest);
    }

    static final int RATE = 16000;
    private static final int[] SOURCES = { MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC };

    private final Callback callback;
    private volatile boolean stopping = false;
    private volatile boolean cancelled = false;

    VoiceRecorder(Callback callback) {
        this.callback = callback;
    }

    void start() {
        new Thread(this::run, "voice-recorder").start();
    }

    void stop() {
        stopping = true;
    }

    void cancel() {
        cancelled = true;
    }

    /** 呼叫前已確認麥克風權限 */
    @SuppressLint("MissingPermission")
    private static AudioRecord open() {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        for (int source : SOURCES) {
            AudioRecord r = null;
            try {
                r = new AudioRecord(source, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
                if (r.getState() == AudioRecord.STATE_INITIALIZED) {
                    r.startRecording();
                    if (r.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) return r;
                }
            } catch (RuntimeException e) {
                // 換下一種收音方式
            }
            if (r != null) r.release();
        }
        return null;
    }

    void run() {
        AudioRecord recorder = open();
        if (recorder == null) {
            if (!cancelled) callback.onDone(null, false, 0);
            return;
        }
        SpeechGate gate = new SpeechGate();
        ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        boolean broken = false;
        try {
            if (!cancelled) callback.onReady();
            short[] frame = new short[RATE * SpeechGate.FRAME_MS / 1000];
            while (!cancelled && !stopping) {
                int n = recorder.read(frame, 0, frame.length);
                if (n <= 0) {
                    broken = pcm.size() == 0;
                    break;
                }
                ByteBuffer bytes = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN);
                bytes.asShortBuffer().put(frame, 0, n);
                pcm.write(bytes.array(), 0, n * 2);
                boolean before = gate.spoke;
                SpeechGate.State state = gate.feed(SpeechGate.rms(frame, n));
                if (!before && gate.spoke) callback.onSpeech();
                if (state == SpeechGate.State.FINISHED) break;
            }
        } finally {
            try {
                recorder.stop();
            } catch (IllegalStateException e) {
                // 已經停止
            }
            recorder.release();
        }
        if (!cancelled) callback.onDone(broken ? null : wav(pcm.toByteArray()), gate.spoke, gate.loudest);
    }

    static byte[] wav(byte[] pcm) {
        return ByteBuffer.allocate(44 + pcm.length).order(ByteOrder.LITTLE_ENDIAN)
            .put("RIFF".getBytes()).putInt(36 + pcm.length).put("WAVEfmt ".getBytes())
            .putInt(16).putShort((short) 1).putShort((short) 1).putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16)
            .put("data".getBytes()).putInt(pcm.length).put(pcm).array();
    }
}
