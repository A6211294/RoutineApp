import { useState, type RefObject } from 'react';
import { fmtTime } from '../core/time';
import type { Settings } from '../core/types';
import { describeError, parseFirebaseConfig, type Cloud, type CloudStatus } from '../services/cloud';
import type { LocalConfig } from '../services/local';
import { sendTest, type NotifyState } from '../services/notify';

interface Props {
  settings: Settings;
  onSettings: (p: Partial<Settings>) => void;
  local: LocalConfig;
  onLocal: (p: Partial<LocalConfig>) => void;
  notify: NotifyState;
  onAskNotify: () => void;
  onTestAlarm: () => Promise<void>;
  cloud: RefObject<Cloud | null>;
  cloudStatus: CloudStatus;
  toast: (t: string) => void;
}

const range = (a: number, b: number) => Array.from({ length: (b - a) / 30 + 1 }, (_, n) => a + n * 30);

function TimeSelect({ label, value, options, onChange }: { label: string; value: number; options: number[]; onChange: (v: number) => void }) {
  return (
    <label className="line">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((m) => <option key={m} value={m}>{fmtTime(m)}</option>)}
      </select>
    </label>
  );
}

export function SettingsView({ settings: s, onSettings, local, onLocal, notify, onAskNotify, onTestAlarm, cloud, cloudStatus, toast }: Props) {
  // 至少留 2 小時給下班後
  const latestOff = s.bedMin - 120;
  return (
    <div className="page">
      <header className="bar"><h1>設定</h1></header>

      <section className="card">
        <h2>時間</h2>
        <TimeSelect label="平日下班" value={s.offWorkWeekday} options={range(12 * 60, latestOff)} onChange={(v) => onSettings({ offWorkWeekday: v })} />
        <TimeSelect label="週末開始" value={s.offWorkWeekend} options={range(6 * 60, latestOff)} onChange={(v) => onSettings({ offWorkWeekend: v })} />
        <TimeSelect label="就寢" value={s.bedMin} options={range(Math.max(s.offWorkWeekday, s.offWorkWeekend) + 120, 1440)} onChange={(v) => onSettings({ bedMin: v })} />
      </section>

      <section className="card">
        <h2>規劃與提醒</h2>
        <label className="switch line">
          <span>第二個月起自動規劃</span>
          <input type="checkbox" checked={s.autoPlan} onChange={(e) => onSettings({ autoPlan: e.target.checked })} />
        </label>
        <label className="switch line">
          <span>每日檢查 19:00 到 20:00 有沒有行程</span>
          <input type="checkbox" checked={s.dutyCheck} onChange={(e) => onSettings({ dutyCheck: e.target.checked })} />
        </label>
        <label className="switch line">
          <span>平日晚上必須有一項學習（週三 21:00 起，其餘 22:00 起）</span>
          <input type="checkbox" checked={s.studySlots} onChange={(e) => onSettings({ studySlots: e.target.checked })} />
        </label>
        <label className="switch line">
          <span>學習時每 50 分鐘響鈴休息，10 分鐘後響鈴回到學習</span>
          <input type="checkbox" checked={s.studyAlarm} onChange={(e) => onSettings({ studyAlarm: e.target.checked })} />
        </label>
        {s.studyAlarm && (notify === 'granted' || notify === 'inexact') && (
          <div className="line">
            <span>休息鬧鐘使用手機的鬧鐘音量</span>
            <button className="ghost" onClick={() => void onTestAlarm().then(() => toast('5 秒後會響鈴，按「知道了」停止'))}>測試</button>
          </div>
        )}
        <label className="line">
          <span>提前多久提醒</span>
          <select value={s.reminderLead} onChange={(e) => onSettings({ reminderLead: Number(e.target.value) })}>
            <option value={30}>30 分鐘</option><option value={60}>1 小時</option><option value={90}>90 分鐘</option>
          </select>
        </label>
        <div className="line">
          <span>通知{{ granted: '已開啟', inexact: '已開啟，但可能晚幾分鐘', denied: '尚未開啟', web: '只在手機 App 內運作' }[notify]}</span>
          {notify === 'denied' && <button className="ghost" onClick={onAskNotify}>開啟</button>}
          {(notify === 'granted' || notify === 'inexact') && (
            <button className="ghost" onClick={() => void sendTest().then(() => toast('10 秒後會跳出測試通知'))}>測試</button>
          )}
        </div>
      </section>

      <CloudCard {...{ local, onLocal, cloud, cloudStatus, toast }} />

      <section className="card">
        <h2>AI 助理</h2>
        <label className="switch line">
          <span>用語音唸出回覆</span>
          <input type="checkbox" checked={s.voiceReply} onChange={(e) => onSettings({ voiceReply: e.target.checked })} />
        </label>
        <label className="field">
          <span>Gemini API 金鑰</span>
          <input type="password" autoComplete="off" value={local.geminiKey} placeholder="在 aistudio.google.com/apikey 建立"
            onChange={(e) => onLocal({ geminiKey: e.target.value.trim() })} />
        </label>
        <label className="field">
          <span>模型</span>
          <input value={local.geminiModel} autoCapitalize="none" onChange={(e) => onLocal({ geminiModel: e.target.value.trim() })} />
        </label>
        <label className="field">
          <span>語音轉文字</span>
          <select value={local.voiceEngine} disabled={!local.geminiKey} onChange={(e) => onLocal({ voiceEngine: e.target.value as 'gemini' | 'phone' })}>
            <option value="gemini">Gemini 聽寫（錄音會傳給 Google）</option>
            <option value="phone">手機內建辨識</option>
          </select>
        </label>
        <p className="sub">金鑰只存在這支手機。使用 Gemini 時，指令、未來 14 天的行程和習慣摘要會傳給 Google。沒有金鑰時使用內建解析和手機內建辨識。</p>
      </section>
    </div>
  );
}

function CloudCard({ local, onLocal, cloud, cloudStatus: st, toast }: Pick<Props, 'local' | 'onLocal' | 'cloud' | 'cloudStatus' | 'toast'>) {
  const [draft, setDraft] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (f: (c: Cloud) => Promise<void>, done?: string) => {
    if (!cloud.current) return;
    setBusy(true);
    setError('');
    try {
      await f(cloud.current);
      setPassword('');
      if (done) toast(done);
    } catch (e) {
      setError(describeError(e));
    }
    setBusy(false);
  };

  const signedIn = st.kind === 'syncing' || st.kind === 'synced' || (st.kind === 'error' && st.email !== undefined);
  return (
    <section className="card">
      <h2>雲端備份</h2>
      {!local.firebase && (
        <>
          <p className="sub">貼上 Firebase 主控台「專案設定」裡的 firebaseConfig。設定前，資料只存在這支手機。</p>
          <label className="field">
            <span>firebaseConfig</span>
            <textarea rows={5} value={draft} autoCapitalize="none" spellCheck={false} onChange={(e) => { setDraft(e.target.value); setError(''); }} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={!draft.trim()} onClick={() => {
            if (parseFirebaseConfig(draft)) onLocal({ firebase: draft });
            else setError('內容不完整，需要包含 apiKey、projectId 和 appId。');
          }}>儲存設定</button>
        </>
      )}
      {local.firebase && signedIn && (
        <>
          <p>{st.kind === 'synced' ? '已同步' : st.kind === 'syncing' ? '同步中…' : st.kind === 'error' ? st.message : ''}</p>
          <p className="sub">{'email' in st ? st.email : ''}</p>
          <button className="ghost" disabled={busy} onClick={() => void run((c) => c.signOut())}>登出</button>
        </>
      )}
      {local.firebase && !signedIn && (
        <form onSubmit={(e) => { e.preventDefault(); void run((c) => c.signIn(email, password)); }}>
          {st.kind === 'error' && <p className="error">{st.message}</p>}
          <label className="field"><span>電子郵件</span>
            <input type="email" required value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="field"><span>密碼</span>
            <input type="password" required minLength={6} value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions wrap">
            <button className="primary" disabled={busy}>登入</button>
            <button type="button" className="ghost" disabled={busy || !email || password.length < 6}
              onClick={() => void run((c) => c.signUp(email, password))}>建立帳號</button>
            <button type="button" className="ghost" disabled={busy || !email}
              onClick={() => void run((c) => c.resetPassword(email), '已寄出重設密碼信')}>忘記密碼</button>
          </div>
        </form>
      )}
      {local.firebase && !signedIn && (
        <button className="link" onClick={() => onLocal({ firebase: '' })}>更換 Firebase 專案</button>
      )}
    </section>
  );
}
