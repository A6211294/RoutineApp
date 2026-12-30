package com.routine.afterwork;

/** 依每 100 毫秒的音量判斷一句話何時說完。不碰 Android，方便測試 */
class SpeechGate {

    enum State { WAITING, SPEAKING, FINISHED }

    static final int FRAME_MS = 100;
    /** 說完後安靜這麼久就結束 */
    static final int END_MS = 1600;
    /** 一直沒人說話時最多等這麼久 */
    static final int WAIT_MS = 10000;
    static final int MAX_MS = 45000;
    /** 整段都低於這個音量，表示麥克風沒有送出聲音 */
    static final double DEAD_LEVEL = 8;
    private static final double MIN_THRESHOLD = 200;
    private static final double MAX_THRESHOLD = 1500;

    State state = State.WAITING;
    boolean spoke = false;
    double loudest = 0;
    private double floor = Double.MAX_VALUE;
    private int elapsed = 0;
    private int loudRun = 0;
    private int quietMs = 0;

    State feed(double rms) {
        if (state == State.FINISHED) return state;
        elapsed += FRAME_MS;
        loudest = Math.max(loudest, rms);
        floor = Math.min(floor, rms);
        boolean loud = rms > Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * 3));
        if (loud) {
            quietMs = 0;
            // 連續兩格才算說話，避免把敲擊聲當成開始
            if (++loudRun >= 2) {
                spoke = true;
                state = State.SPEAKING;
            }
        } else {
            loudRun = 0;
            quietMs += FRAME_MS;
        }
        if (elapsed >= MAX_MS || (spoke ? quietMs >= END_MS : elapsed >= WAIT_MS)) state = State.FINISHED;
        return state;
    }

    static double rms(short[] pcm, int length) {
        double sum = 0;
        for (int i = 0; i < length; i++) sum += (double) pcm[i] * pcm[i];
        return length == 0 ? 0 : Math.sqrt(sum / length);
    }
}
