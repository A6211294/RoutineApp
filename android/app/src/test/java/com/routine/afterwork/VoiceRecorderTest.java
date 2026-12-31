package com.routine.afterwork;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAudioRecord;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class VoiceRecorderTest {

    /** 依序餵入 {音量, 毫秒}，回傳結束時經過的毫秒；沒有結束回傳 -1 */
    private static int feed(SpeechGate g, double[]... parts) {
        int ms = 0;
        for (double[] p : parts) for (int t = 0; t < p[1]; t += SpeechGate.FRAME_MS) {
            ms += SpeechGate.FRAME_MS;
            if (g.feed(p[0]) == SpeechGate.State.FINISHED) return ms;
        }
        return -1;
    }

    @Test
    public void 說完安靜後結束且中途短暫停頓不會中斷() {
        SpeechGate g = new SpeechGate();
        assertEquals(1000 + 2000 + 1000 + 1500 + SpeechGate.END_MS,
            feed(g, new double[] { 40, 1000 }, new double[] { 2500, 2000 }, new double[] { 60, 1000 }, new double[] { 2500, 1500 }, new double[] { 60, 5000 }));
        assertTrue(g.spoke);
    }

    @Test
    public void 一按就說話也能偵測() {
        SpeechGate g = new SpeechGate();
        assertEquals(1500 + SpeechGate.END_MS, feed(g, new double[] { 900, 100 }, new double[] { 3500, 1400 }, new double[] { 50, 5000 }));
        assertTrue(g.spoke);
    }

    @Test
    public void 吵雜環境以相對音量判斷() {
        SpeechGate g = new SpeechGate();
        assertEquals(2000 + 1500 + SpeechGate.END_MS, feed(g, new double[] { 400, 2000 }, new double[] { 4000, 1500 }, new double[] { 420, 5000 }));
    }

    @Test
    public void 收音偏小也能偵測() {
        SpeechGate g = new SpeechGate();
        assertEquals(1000 + 2000 + SpeechGate.END_MS, feed(g, new double[] { 8, 1000 }, new double[] { 150, 2000 }, new double[] { 9, 5000 }));
        assertTrue(g.spoke);
    }

    @Test
    public void 開頭無聲再遇到吵雜環境時不會誤判為說話() {
        SpeechGate g = new SpeechGate();
        assertEquals(100 + 1000 + 2000 + SpeechGate.END_MS,
            feed(g, new double[] { 0, 100 }, new double[] { 400, 1000 }, new double[] { 4000, 2000 }, new double[] { 420, 60000 }));
        g = new SpeechGate();
        feed(g, new double[] { 0, 100 }, new double[] { 400, 60000 });
        assertFalse(g.maybeSpoke());
    }

    @Test
    public void 聲音不明顯時等說完再交給Gemini判斷() {
        SpeechGate g = new SpeechGate();
        assertEquals(11000 + SpeechGate.END_MS, feed(g, new double[] { 60, 1000 }, new double[] { 150, 10000 }, new double[] { 60, 5000 }));
        assertFalse(g.spoke);
        assertTrue(g.maybeSpoke());
    }

    @Test
    public void 沒人說話或麥克風沒聲音時限時結束() {
        SpeechGate g = new SpeechGate();
        assertEquals(SpeechGate.WAIT_MS, feed(g, new double[] { 0, 60000 }));
        assertFalse(g.spoke);
        assertEquals(0, g.loudest, 0);
    }

    @Test
    public void 單次敲擊不算說話() {
        SpeechGate g = new SpeechGate();
        feed(g, new double[] { 40, 1000 }, new double[] { 5000, 100 }, new double[] { 40, 1000 });
        assertFalse(g.spoke);
    }

    @Test
    public void 一直有聲音時到上限結束() {
        assertEquals(SpeechGate.MAX_MS, feed(new SpeechGate(), new double[] { 50, 500 }, new double[] { 3000, 90000 }));
    }

    private static class Tone implements ShadowAudioRecord.AudioRecordSource {
        int frames = 0;

        @Override
        public int readInShortArray(short[] a, int offset, int size, boolean blocking) {
            short v = (short) (frames++ < 20 ? 3000 : 20);
            for (int i = 0; i < size; i++) a[offset + i] = i % 2 == 0 ? v : (short) -v;
            return size;
        }
    }

    private final List<String> events = new ArrayList<>();
    private byte[] wav;

    private VoiceRecorder recorder() {
        return new VoiceRecorder(new VoiceRecorder.Callback() {
            @Override
            public void onReady() {
                events.add("ready");
            }

            @Override
            public void onSpeech() {
                events.add("speech");
            }

            @Override
            public void onDone(byte[] w, boolean spoke, double loudest) {
                wav = w;
                events.add("done " + spoke + " " + Math.round(loudest));
            }
        });
    }

    @Test
    public void 錄成16k單聲道WAV() {
        ShadowAudioRecord.setSource(new Tone());
        recorder().run();
        assertEquals(List.of("ready", "speech", "done true 3000"), events);
        ByteBuffer b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals("RIFF", new String(wav, 0, 4));
        assertEquals("WAVE", new String(wav, 8, 4));
        assertEquals(wav.length - 8, b.getInt(4));
        assertEquals(1, b.getShort(22));
        assertEquals(16000, b.getInt(24));
        assertEquals(wav.length - 44, b.getInt(40));
        assertEquals(3000, b.getShort(44));
        assertEquals((2000 + SpeechGate.END_MS) * 32, b.getInt(40));
    }

    /** 語音辨識收音全是無聲，一般麥克風正常 */
    @Test
    public void 收音方式沒有聲音時換一般麥克風() {
        Tone tone = new Tone();
        List<Integer> used = new ArrayList<>();
        ShadowAudioRecord.setSourceProvider(r -> {
            used.add(r.getAudioSource());
            return r.getAudioSource() == android.media.MediaRecorder.AudioSource.MIC ? tone : new ShadowAudioRecord.AudioRecordSource() {
                @Override
                public int readInShortArray(short[] a, int offset, int size, boolean blocking) {
                    java.util.Arrays.fill(a, offset, offset + size, (short) 0);
                    return size;
                }
            };
        });
        recorder().run();
        assertEquals(List.of("ready", "speech", "done true 3000"), events);
        assertTrue(used.contains(android.media.MediaRecorder.AudioSource.MIC));
        assertEquals(2000 + SpeechGate.END_MS, (wav.length - 44) / 32);
    }

    @Test
    public void 自己按停止時小聲也交給Gemini判斷() {
        VoiceRecorder[] r = new VoiceRecorder[1];
        ShadowAudioRecord.setSource(new ShadowAudioRecord.AudioRecordSource() {
            int frames = 0;

            @Override
            public int readInShortArray(short[] a, int offset, int size, boolean blocking) {
                java.util.Arrays.fill(a, offset, offset + size, (short) 20);
                if (++frames == 10) r[0].stop();
                return size;
            }
        });
        r[0] = recorder();
        r[0].run();
        assertEquals(List.of("ready", "done true 20"), events);
    }

    @Test
    public void 取消後不回報() {
        ShadowAudioRecord.setSource(new Tone());
        VoiceRecorder r = recorder();
        r.cancel();
        r.run();
        assertTrue(events.isEmpty());
    }
}
