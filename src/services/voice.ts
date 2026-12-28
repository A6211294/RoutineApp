import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { isNative } from './notify';

const LANG = 'zh-TW';

interface WebRecognition {
  lang: string;
  onresult: (e: { results: { 0: { transcript: string } }[] }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
}

let web: WebRecognition | null = null;

/** 聽一句話。沒聽到內容時回傳空字串，無法使用時丟出可直接顯示的錯誤 */
export async function listen(): Promise<string> {
  await stopSpeaking();
  if (isNative()) {
    if (!(await SpeechRecognition.available()).available) {
      throw new Error('這支手機沒有語音辨識服務，請安裝或啟用 Google App,或直接打字。');
    }
    let p = await SpeechRecognition.checkPermissions();
    if (p.speechRecognition !== 'granted') p = await SpeechRecognition.requestPermissions();
    if (p.speechRecognition !== 'granted') throw new Error('需要麥克風權限才能用語音，可到系統設定開啟。');
    try {
      const r = await SpeechRecognition.start({ language: LANG, maxResults: 1, partialResults: false, popup: false });
      return r.matches?.[0] ?? '';
    } catch (e) {
      const m = String((e as Error).message ?? e);
      if (/No match|No speech|Client side/i.test(m)) return '';
      if (/network/i.test(m)) throw new Error('語音辨識需要網路，請檢查連線或直接打字。');
      throw new Error('語音辨識沒有成功，請再試一次。');
    }
  }
  const w = window as unknown as Record<string, new () => WebRecognition>;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) throw new Error('這個瀏覽器不支援語音輸入，請直接打字。');
  return new Promise((resolve, reject) => {
    let text = '';
    const r = new Ctor();
    web = r;
    r.lang = LANG;
    r.onresult = (e) => { text = e.results[0][0].transcript; };
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve('') : reject(new Error('語音辨識沒有成功，請再試一次。')));
    r.onend = () => resolve(text);
    r.start();
  });
}

export async function stopListening(): Promise<void> {
  // 原生外掛的 stop() 成功時不會回應，所以不等待它
  if (isNative()) void SpeechRecognition.stop().catch(() => {});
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
