import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const v = vi.hoisted(() => ({
  result: async (): Promise<{ text: string; error: number; log?: string }> => ({ text: '', error: 0 }),
  dialog: async (): Promise<{ text: string }> => ({ text: '' }),
  record: async (): Promise<object> => ({}),
  dialogs: 0,
  events: {} as Record<string, (d: unknown) => void>,
  removed: 0,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    listen: () => v.result(),
    record: () => v.record(),
    dialog: () => { v.dialogs++; return v.dialog(); },
    stop: async () => {},
    cancel: async () => {},
    addListener: async (e: string, cb: (d: unknown) => void) => { v.events[e] = cb; return { remove: async () => { v.removed++; } }; },
  }),
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: {} }));
vi.mock('@capacitor-community/text-to-speech', () => ({ TextToSpeech: { stop: async () => {}, speak: async () => {} } }));
import { canUseDialog, cancelListening, listen, listenDialog, voiceDiagnosis } from '../../src/services/voice';

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => void m.set(k, x), removeItem: (k: string) => void m.delete(k) });
  Object.assign(v, { dialogs: 0, removed: 0, dialog: async () => ({ text: '' }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('手機語音輸入', () => {
  it('即時回報文字,結束後移除監聽', async () => {
    const seen: string[] = [];
    v.result = async () => {
      v.events.ready(undefined);
      v.events.partial({ text: '明天' });
      return { text: '明天跑步', error: 0 };
    };
    expect(await listen({ onReady: () => seen.push('ready'), onPartial: (t) => seen.push(t) })).toBe('明天跑步');
    expect(seen).toEqual(['ready', '明天']);
    expect(v.removed).toBe(2);
  });
  it('只是沒聲音時不跳系統視窗', async () => {
    v.result = async () => ({ text: '', error: 0 });
    expect(await listen()).toBe('');
    expect(v.dialogs).toBe(0);
    expect(canUseDialog()).toBe(true);
  });
  it('辨識服務不能用時改開系統視窗,成功後記住', async () => {
    v.result = async () => ({ text: '', error: 13 });
    v.dialog = async () => ({ text: '看書' });
    expect(await listen()).toBe('看書');
    v.result = async () => { throw new Error('不應再用 App 內辨識'); };
    expect(await listen()).toBe('看書');
    expect(canUseDialog()).toBe(false);
  });
  it('兩種都不能用時說明原因並附代碼', async () => {
    v.result = async () => ({ text: '', error: 12 });
    v.dialog = async () => { throw new Error('x'); };
    await expect(listen()).rejects.toThrow(/Google App.*代碼 12/);
  });
  it('沒有權限、沒有網路時直接說明', async () => {
    v.result = async () => { throw Object.assign(new Error('x'), { code: 'PERMISSION' }); };
    await expect(listen()).rejects.toThrow('麥克風權限');
    v.result = async () => ({ text: '', error: 2 });
    await expect(listen()).rejects.toThrow('需要網路');
    expect(v.dialogs).toBe(0);
  });
  it('系統視窗按取消時不記住', async () => {
    expect(await listenDialog()).toBe('');
    expect(canUseDialog()).toBe(true);
  });
  it('保留聆聽經過供回報,下次聆聽時清掉', async () => {
    v.result = async () => ({ text: '', error: 0, log: 'Google 代碼 7' });
    await listen();
    expect(voiceDiagnosis()).toBe('Google 代碼 7');
    v.result = async () => ({ text: '跑步', error: 0, log: '' });
    await listen();
    expect(voiceDiagnosis()).toBe('');
  });
  it('還沒開始收音就離開畫面時,不會在背景聆聽', async () => {
    let started = false;
    v.result = async () => { started = true; return { text: 'x', error: 0 }; };
    const p = listen();
    await cancelListening();
    expect(await p).toBe('');
    expect(started).toBe(false);
  });
});

describe('Gemini 聽寫', () => {
  const g = { key: 'k', model: 'm' };
  const reply = (json: unknown, status = 200) => {
    const f = vi.fn(async (_u: string, _o: { body: string; headers: Record<string, string> }) => new Response(JSON.stringify(json), { status }));
    vi.stubGlobal('fetch', f);
    return f;
  };
  const text = (t: string) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ text: t }) }] } }] });

  it('錄音傳給 Gemini 並回傳文字', async () => {
    const f = reply(text(' 明天七點跑步 '));
    v.record = async () => { v.events.speech(undefined); return { audio: 'QUJD', spoke: true, loudest: 3000 }; };
    const seen: string[] = [];
    expect(await listen({ onSpeech: () => seen.push('speech'), onTranscribing: () => seen.push('transcribing') }, g)).toBe('明天七點跑步');
    expect(seen).toEqual(['speech', 'transcribing']);
    expect(JSON.parse(f.mock.calls[0][1].body).contents[0].parts[0].inlineData).toEqual({ mimeType: 'audio/wav', data: 'QUJD' });
  });
  it('沒有人說話或已取消時不傳送錄音', async () => {
    const f = reply(text('x'));
    v.record = async () => ({ audio: 'QUJD', spoke: false, loudest: 90 });
    expect(await listen({}, g)).toBe('');
    expect(voiceDiagnosis()).toBe('App 錄音，沒偵測到說話，音量 90');
    v.record = async () => ({});
    expect(await listen({}, g)).toBe('');
    v.record = async () => { await cancelListening(); return { audio: 'QUJD', spoke: true, loudest: 3000 }; };
    expect(await listen({}, g)).toBe('');
    expect(f).not.toHaveBeenCalled();
  });
  it('剛開始就按停止時不當成麥克風故障', async () => {
    const f = reply(text('x'));
    v.record = async () => ({ audio: '', spoke: false, loudest: 0, ms: 0 });
    expect(await listen({}, g)).toBe('');
    v.record = async () => ({ audio: 'QUJD', spoke: false, loudest: 0, ms: 100 });
    expect(await listen({}, g)).toBe('');
    expect(f).not.toHaveBeenCalled();
  });
  it('伺服器忙線或斷線時自動再試一次,不必重說', async () => {
    v.record = async () => ({ audio: 'QUJD', spoke: true, loudest: 3000 });
    for (const first of [async () => new Response('{}', { status: 503 }), async () => { throw new TypeError('Failed to fetch'); }]) {
      const f = vi.fn(async () => new Response(JSON.stringify(text('明天跑步')))).mockImplementationOnce(first);
      vi.stubGlobal('fetch', f);
      expect(await listen({}, g)).toBe('明天跑步');
      expect(f).toHaveBeenCalledTimes(2);
    }
  });
  it('有聲音但聽不出內容、回覆不完整時分別說明', async () => {
    v.record = async () => ({ audio: 'QUJD', spoke: true, loudest: 3000 });
    reply(text(''));
    await expect(listen({}, g)).rejects.toThrow('聽不出內容');
    reply({ candidates: [{ content: { parts: [{ text: '{"text":"明' }] } }] });
    await expect(listen({}, g)).rejects.toThrow('回覆不完整');
  });
  it('麥克風沒聲音、被佔用、Gemini 失敗時說明原因', async () => {
    reply({ error: { message: 'x' } }, 429);
    v.record = async () => ({ audio: 'QUJD', spoke: false, loudest: 0 });
    await expect(listen({}, g)).rejects.toThrow('麥克風沒有收到任何聲音');
    v.record = async () => { throw Object.assign(new Error('x'), { code: 'MICROPHONE' }); };
    await expect(listen({}, g)).rejects.toThrow('佔用');
    v.record = async () => ({ audio: 'QUJD', spoke: true, loudest: 3000 });
    await expect(listen({}, g)).rejects.toThrow('用量已達上限，沒有轉成文字');
  });
});
