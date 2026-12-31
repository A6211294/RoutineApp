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
    /** 開頭幾格麥克風還沒穩定，不能當成環境音量 */
    private static final int WARMUP_FRAMES = 2;
    private static final double MIN_THRESHOLD = 80;
    private static final double MAX_THRESHOLD = 1500;
    /** 比說話聲小這麼多就算安靜，吵雜的地方才停得下來 */
    private static final double QUIET_RATIO = 0.15;

    State state = State.WAITING;
    boolean spoke = false;
    double loudest = 0;
    private final double[] levels = new double[MAX_MS / FRAME_MS];
    private int count = 0;
    private double floor = Double.MAX_VALUE;
    /** 連續兩格都達到的最大音量，單一格的敲擊聲不算 */
    private double steady = 0;

    State feed(double rms) {
        if (state == State.FINISHED) return state;
        if (count > 0) steady = Math.max(steady, Math.min(rms, levels[count - 1]));
        levels[count++] = rms;
        loudest = Math.max(loudest, rms);
        // 完全為 0 是沒有收音，不是安靜
        if (count > WARMUP_FRAMES && rms >= 1) floor = Math.min(floor, rms);
        // 每次都用目前的環境音量重看整段，一開始就說話也不會漏掉
        double threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * 3));
        spoke = steady > threshold;
        if (spoke) state = State.SPEAKING;
        int quietMs = 0;
        // 說話中的小聲片段不算安靜，所以門檻比開始時低
        double quiet = Math.max(Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD / 2, floor * 2)), steady * QUIET_RATIO);
        for (int i = count - 1; i >= 0 && levels[i] <= quiet; i--) quietMs += FRAME_MS;
        boolean waited = count * FRAME_MS >= WAIT_MS;
        // 等到時限時若有疑似說話的聲音，也等它安靜下來，不要切斷
        boolean over = spoke || (waited && maybeSpoke()) ? quietMs >= END_MS : waited;
        if (count == levels.length || over) state = State.FINISHED;
        return state;
    }

    /** 不確定有沒有人說話，但有比環境明顯的聲音，值得交給 Gemini 判斷 */
    boolean maybeSpoke() {
        return spoke || (floor < Double.MAX_VALUE && steady > Math.max(30, floor * 2));
    }

    static double rms(short[] pcm, int length) {
        double sum = 0;
        for (int i = 0; i < length; i++) sum += (double) pcm[i] * pcm[i];
        return length == 0 ? 0 : Math.sqrt(sum / length);
    }
}
