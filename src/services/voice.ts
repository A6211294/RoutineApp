import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { GeminiError, transcribe } from './gemini';
import { isNative } from './notify';

const LANG = 'zh-TW';
const DIALOG_KEY = 'routine.voice.dialog';

interface VoiceInputPlugin {
  listen(o: { language: string }): Promise<{ text: string; error: number; log: string }>;
  record(): Promise<{ audio?: string; spoke?: boolean; loudest?: number; ms?: number }>;
  dialog(o: { language: string; prompt: string }): Promise<{ text: string }>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  addListener(e: 'ready' | 'speech', cb: () => void): Promise<PluginListenerHandle>;
  addListener(e: 'partial', cb: (d: { text: string }) => void): Promise<PluginListenerHandle>;
}
const VoiceInput = registerPlugin<VoiceInputPlugin>('VoiceInput');

interface WebRecognition {
  lang: string;
  interimResults: boolean;
  onstart: () => void;
  onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
}

let web: WebRecognition | null = null;
let turn = 0;
let diagnosis = '';

/** 最近一次聆聽的經過，沒有成功時顯示，方便找原因 */
export const voiceDiagnosis = () => diagnosis;

export interface ListenHooks {
  /** 真的開始收音了 */
  onReady?: () => void;
  /** 辨識到一半的文字 */
  onPartial?: (text: string) => void;
  /** 偵測到有人說話（Gemini 聽寫） */
  onSpeech?: () => void;
  /** 說完了，正在轉成文字（Gemini 聽寫） */
  onTranscribing?: () => void;
}

export interface GeminiAccess { key: string; model: string }

/** 聽一句話。沒聽到內容時回傳空字串，無法使用時丟出可直接顯示的錯誤 */
export async function listen(hooks: ListenHooks = {}, gemini?: GeminiAccess): Promise<string> {
  const mine = ++turn;
  diagnosis = '';
  // 停止朗讀沒有回應時，不要卡住聆聽
  await Promise.race([stopSpeaking(), new Promise((r) => setTimeout(r, 500))]);
  if (mine !== turn) return '';
  if (!isNative()) return listenWeb(hooks);
  return gemini ? listenGemini(hooks, mine, gemini) : listenNative(hooks, mine);
}

/** 整段錄音的最大音量低於這個值，表示麥克風沒有送出聲音（安靜的房間也會大於它） */
const DEAD_LEVEL = 1;
/** 剛開始就按停止，還沒錄到內容 */
const TOO_SHORT_MS = 500;

function micError(e: unknown): Error {
  const code = (e as { code?: string }).code;
  if (code === 'PERMISSION') return new Error('需要麥克風權限才能用語音，可到系統設定開啟。');
  if (code === 'MICROPHONE') return new Error('麥克風無法使用，可能正被其他 App 佔用。請關閉通話或錄音後再試。');
  return e as Error;
}

/** App 自己錄音，再交給 Gemini 轉成文字，不依賴手機的辨識服務 */
async function listenGemini(hooks: ListenHooks, mine: number, g: GeminiAccess): Promise<string> {
  const handles = await Promise.all([
    VoiceInput.addListener('ready', () => hooks.onReady?.()),
    VoiceInput.addListener('speech', () => hooks.onSpeech?.()),
  ]);
  let r: Awaited<ReturnType<VoiceInputPlugin['record']>>;
  try {
    if (mine !== turn) return '';
    r = await VoiceInput.record();
  } catch (e) {
    throw micError(e);
  } finally {
    handles.forEach((h) => void h.remove());
  }
  if (mine !== turn || !r.audio) return '';
  const loudest = r.loudest ?? 0;
  if ((r.ms ?? TOO_SHORT_MS) < TOO_SHORT_MS) return '';
  diagnosis = `App 錄音，${r.spoke ? '有' : '沒'}偵測到說話，音量 ${loudest}`;
  if (loudest < DEAD_LEVEL) {
    throw new Error('麥克風沒有收到任何聲音。請確認快速設定裡的「麥克風存取」已開啟；有連接藍牙裝置時，請先中斷再試。');
  }
  if (!r.spoke) return '';
  hooks.onTranscribing?.();
  let text: string;
  try {
    text = await transcribe(g.key, g.model, r.audio);
  } catch (e) {
    throw new Error(`${e instanceof GeminiError ? e.message : '連不上 Gemini'}，沒有轉成文字。請再試一次或直接打字。`);
  }
  if (!text) throw new Error('有收到聲音，但聽不出內容。請靠近手機再說一次。');
  return text;
}

async function listenNative(hooks: ListenHooks, mine: number): Promise<string> {
  // 這支手機先前只有系統視窗能用，就直接開它
  if (localStorage.getItem(DIALOG_KEY)) return listenDialog();
  const handles = await Promise.all([
    VoiceInput.addListener('ready', () => hooks.onReady?.()),
    VoiceInput.addListener('partial', (d) => hooks.onPartial?.(d.text)),
  ]);
  let error: number;
  try {
    // 還沒開始就離開了畫面
    if (mine !== turn) return '';
    const r = await VoiceInput.listen({ language: LANG });
    diagnosis = r.log ?? '';
    if (r.text || !r.error) return r.text;
    error = r.error;
  } catch (e) {
    throw micError(e);
  } finally {
    handles.forEach((h) => void h.remove());
  }
  if (error === 1 || error === 2) throw new Error(`語音辨識需要網路，請檢查連線或直接打字。（代碼 ${error}）`);
  return listenDialog(error);
}

/** 改用系統的語音輸入視窗；成功的話，之後都用它 */
export async function listenDialog(error?: number): Promise<string> {
  try {
    const { text } = await VoiceInput.dialog({ language: LANG, prompt: '請說出要安排的事' });
    if (text) localStorage.setItem(DIALOG_KEY, '1');
    return text;
  } catch {
    localStorage.removeItem(DIALOG_KEY);
    throw new Error(`這支手機的語音辨識無法使用，請安裝或更新 Google App，或直接打字。${error ? `（代碼 ${error}）` : ''}`);
  }
}

export const canUseDialog = () => isNative() && !localStorage.getItem(DIALOG_KEY);

async function listenWeb(hooks: ListenHooks): Promise<string> {
  const w = window as unknown as Record<string, new () => WebRecognition>;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) throw new Error('這個瀏覽器不支援語音輸入，請直接打字。');
  return new Promise((resolve, reject) => {
    let text = '';
    const r = new Ctor();
    web = r;
    r.lang = LANG;
    r.interimResults = true;
    r.onstart = () => hooks.onReady?.();
    r.onresult = (e) => {
      text = Array.from(e.results, (x) => x[0].transcript).join('');
      hooks.onPartial?.(text);
    };
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve('') : reject(new Error('語音辨識沒有成功，請再試一次。')));
    r.onend = () => resolve(text);
    r.start();
  });
}

/** 說完了，等最後結果 */
export async function stopListening(): Promise<void> {
  if (isNative()) await VoiceInput.stop().catch(() => {});
  else web?.stop();
}

/** 離開畫面，不需要結果 */
export async function cancelListening(): Promise<void> {
  turn++;
  if (isNative()) await VoiceInput.cancel().catch(() => {});
  else web?.stop();
}

export async function speak(text: string): Promise<void> {
  try {
    if (isNative()) await TextToSpeech.speak({ text, lang: LANG, rate: 1 });
    else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LANG;
      speechSynthesis.speak(u);
    }
  } catch {
    // 沒有中文語音時，畫面上仍有文字回覆
  }
}

export async function stopSpeaking(): Promise<void> {
  try {
    if (isNative()) await TextToSpeech.stop();
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
  } catch { /* 沒有在說話 */ }
}
