import { useEffect, useRef, useState } from 'react';
import { applyActions, type Action } from '../core/assistant';
import { parseCommand } from '../core/parser';
import type { Store } from '../core/store';
import type { Item } from '../core/types';
import { askGemini, buildPrompt, GeminiError } from '../services/gemini';
import type { LocalConfig } from '../services/local';
import { canUseDialog, cancelListening, listen, listenDialog, speak, stopListening, stopSpeaking, voiceDiagnosis } from '../services/voice';
import { Icon } from './icons';

export interface Message {
  role: 'user' | 'bot';
  text: string;
  note?: string;
  undo?: Item[];
  /** 沒聽到聲音時，提供改用系統語音視窗的按鈕 */
  offerDialog?: boolean;
  /** 語音沒成功時的經過，讓使用者能截圖回報 */
  diagnosis?: string;
}

interface Props {
  store: Store;
  local: LocalConfig;
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  onSave: (c: Item[]) => void;
  onUndo: (u: Item[]) => void;
  onSettings: () => void;
}

const EXAMPLES = ['明天晚上七點跑步一小時', '週六看電影兩小時', '明天有什麼行程'];

export function Assistant({ store, local, messages, setMessages, onSave, onUndo, onSettings }: Props) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'listening' | 'thinking'>('idle');
  const [ready, setReady] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [heardSoFar, setHeardSoFar] = useState('');
  const alive = useRef(true);
  /** 還沒開始收音就按了停止 */
  const quit = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 新版 WebView 的 scrollIntoView 會回傳 Promise，不能當成清除函式
    void end.current?.scrollIntoView({ block: 'end' });
  }, [messages, state, heardSoFar]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void stopSpeaking();
      void cancelListening();
    };
  }, []);

  const add = (m: Message) => setMessages((prev) => [...prev, m]);

  const send = async (input: string) => {
    const msg = input.trim();
    if (!msg || state !== 'idle') return;
    setText('');
    add({ role: 'user', text: msg });
    setState('thinking');

    const today = store.today();
    let actions: Action[] = [];
    let reply = '';
    let note: string | undefined;
    if (local.geminiKey) {
      try {
        const { items, settings } = store.getState();
        const history = messages.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' as const : 'model' as const, text: m.text }));
        const r = await askGemini(local.geminiKey, local.geminiModel, buildPrompt(items, settings, store.now(), today), msg, history);
        actions = r.actions;
        reply = r.reply;
      } catch (e) {
        note = `${e instanceof GeminiError ? e.message : '連不上 Gemini'}，這次改用內建解析。`;
        actions = parseCommand(msg, today);
      }
    } else {
      actions = parseCommand(msg, today);
    }

    // 等待回覆期間資料可能變動，重新取一次
    const { items, settings } = store.getState();
    const out = applyActions(items, actions, settings, store.now(), today);
    if (out.changes.length) onSave(out.changes);
    const answer = out.lines.join('\n') || reply || '我沒聽懂，可以說「明天七點跑步一小時」或「取消明天的跑步」。';
    add({ role: 'bot', text: answer, note, undo: out.changes.length ? out.undo : undefined });
    setState('idle');
    if (settings.voiceReply) void speak(answer);
  };

  const gemini = local.geminiKey && local.voiceEngine === 'gemini' ? { key: local.geminiKey, model: local.geminiModel } : undefined;

  const mic = async (useDialog = false) => {
    if (state === 'listening') {
      if (ready || heardSoFar) return void stopListening();
      quit.current = true;
      return void cancelListening();
    }
    if (state !== 'idle') return;
    quit.current = false;
    let transcribing = false;
    setState('listening');
    setReady(false);
    setSpeaking(false);
    setHeardSoFar('');
    try {
      const heard = useDialog
        ? await listenDialog()
        : await listen({ onReady: () => setReady(true), onPartial: setHeardSoFar, onSpeech: () => setSpeaking(true),
          onTranscribing: () => { transcribing = true; setState('thinking'); } }, gemini);
      // 聆聽途中離開這一頁或按停止，就不要再執行；已經說完的照常處理
      if (!alive.current && !transcribing) return;
      setState('idle');
      if (quit.current) return;
      if (heard) await send(heard);
      else add({ role: 'bot', text: '沒有聽到聲音，請再按一次麥克風。', offerDialog: !useDialog && !gemini && canUseDialog(), diagnosis: useDialog ? undefined : voiceDiagnosis() });
    } catch (e) {
      if (!alive.current && !transcribing) return;
      setState('idle');
      add({ role: 'bot', text: (e as Error).message, diagnosis: voiceDiagnosis() });
    }
  };

  return (
    <div className="page chat">
      <header className="bar">
        <div>
          <h1>助理</h1>
          <p className="sub">{local.geminiKey ? 'Gemini 已連接' : '使用內建解析'}</p>
        </div>
        {!local.geminiKey && <button className="ghost" onClick={onSettings}>連接 Gemini</button>}
      </header>

      <div className="log" aria-live="polite">
        {!messages.length && (
          <div className="hint">
            <p>說出或打出想做的事，我直接幫您排進行程。</p>
            {EXAMPLES.map((e) => <button key={e} className="example" disabled={state !== 'idle'} onClick={() => void send(e)}>{e}</button>)}
          </div>
        )}
        {messages.map((m, n) => (
          <div key={n} className={`msg ${m.role}`}>
            {m.note && <small>{m.note}</small>}
            <p>{m.text}</p>
            {m.diagnosis && <small className="diag">語音紀錄：{m.diagnosis}</small>}
            {m.offerDialog && <button className="link" disabled={state !== 'idle'} onClick={() => void mic(true)}>改用系統語音視窗</button>}
            {m.undo && (
              <button className="link" onClick={() => {
                onUndo(m.undo!);
                setMessages((prev) => prev.map((x) => (x === m ? { ...x, undo: undefined, text: `${x.text}\n(已復原)` } : x)));
              }}>復原</button>
            )}
          </div>
        ))}
        {state === 'listening' && heardSoFar && <div className="msg user live"><p>{heardSoFar}</p></div>}
        {state === 'thinking' && <div className="msg bot"><p>處理中…</p></div>}
        <div ref={end} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <button type="button" className={`mic ${state === 'listening' ? 'live' : ''}`} disabled={state === 'thinking'} onClick={() => void mic()}
          aria-label={state === 'listening' ? '停止聆聽' : '用語音說'}>
          <Icon name={state === 'listening' ? 'stop' : 'mic'} size={26} />
        </button>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={state !== 'listening' ? '或在這裡打字' : speaking ? '聽到了，說完會自動送出' : ready ? '請說話，說完會自動送出' : '準備中…'}
          aria-label="輸入指令" enterKeyHint="send" />
        <button className="icon" aria-label="送出" disabled={!text.trim() || state !== 'idle'}><Icon name="send" /></button>
      </form>
    </div>
  );
}
