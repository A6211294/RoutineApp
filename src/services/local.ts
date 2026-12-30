import { DEFAULT_MODEL } from './gemini';

/** 只存在這支手機、不會同步到雲端的設定 */
export interface LocalConfig {
  geminiKey: string;
  geminiModel: string;
  /** 語音轉文字的方式；gemini 需要金鑰，沒有金鑰時用手機內建 */
  voiceEngine: 'gemini' | 'phone';
  firebase: string;
}

const KEY = 'routine.local.v1';

export function loadLocal(): LocalConfig {
  let saved: Partial<LocalConfig> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch { /* 用預設值 */ }
  return { geminiKey: '', geminiModel: DEFAULT_MODEL, voiceEngine: 'gemini', firebase: '', ...saved };
}

export function saveLocal(c: LocalConfig): void {
  localStorage.setItem(KEY, JSON.stringify(c));
}
