import { App as CapApp } from '@capacitor/app';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { missedDays } from '../core/duty';
import { buildDutyReminders, buildReminders, clearableDutyIds } from '../core/reminders';
import { buildStudyAlarms } from '../core/study';
import { Store } from '../core/store';
import type { Item } from '../core/types';
import { syncStudyAlarms, testStudyAlarm } from '../services/alarm';
import { connectCloud, describeError, parseFirebaseConfig, type Cloud, type CloudStatus } from '../services/cloud';
import { loadLocal, saveLocal, type LocalConfig } from '../services/local';
import { isNative, notifyState, onReminderTap, requestNotify, syncReminders, type NotifyState } from '../services/notify';
import { Assistant, type Message } from './Assistant';
import { DayView } from './DayView';
import { EditSheet, type Editing } from './EditSheet';
import { Icon } from './icons';
import { SettingsView } from './SettingsView';
import { StatsView } from './StatsView';

const store = new Store(localStorage);

type Tab = 'day' | 'stats' | 'ai' | 'settings';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'day', label: '行程', icon: 'day' },
  { id: 'stats', label: '分析', icon: 'chart' },
  { id: 'ai', label: '助理', icon: 'chat' },
  { id: 'settings', label: '設定', icon: 'gear' },
];

export interface Toast {
  text: string;
  undo?: Item[];
}

export function App() {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [today, setToday] = useState(store.today);
  const [date, setDate] = useState(store.today);
  const [, setMinute] = useState(0);
  const [tab, setTab] = useState<Tab>('day');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [local, setLocalState] = useState<LocalConfig>(loadLocal);
  const [messages, setMessages] = useState<Message[]>([]);
  const [notify, setNotify] = useState<NotifyState>('web');
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>({ kind: 'off' });
  const cloud = useRef<Cloud | null>(null);

  const setLocal = useCallback((patch: Partial<LocalConfig>) => {
    setLocalState((prev) => {
      const next = { ...prev, ...patch };
      saveLocal(next);
      return next;
    });
  }, []);

  // 開啟、回到前景、跨日時重新規劃
  useEffect(() => {
    const tick = () => {
      const t = store.today();
      setToday((prev) => {
        if (prev !== t) setDate((d) => (d === prev ? t : d));
        return t;
      });
      store.replan();
      setMinute(Math.floor(store.now().getTime() / 60000));
      void notifyState().then(setNotify);
    };
    tick();
    const timer = setInterval(tick, 60000);
    const visible = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  useEffect(() => {
    const now = store.now();
    void syncReminders(
      [...buildReminders(state.items, state.settings, now, today), ...buildDutyReminders(state.items, state.settings, now, today)],
      clearableDutyIds(state.items, state.settings, today),
    );
    void syncStudyAlarms(buildStudyAlarms(state.items, state.settings, now, today));
  }, [state, today, notify]);

  useEffect(() => {
    onReminderTap((d) => {
      setTab('day');
      setDate(d);
    });
  }, []);

  // Android 返回鍵：先關視窗，再回到行程頁，最後離開
  const back = useRef(() => {});
  back.current = () => {
    if (editing) setEditing(null);
    else if (tab !== 'day') setTab('day');
    else void CapApp.minimizeApp();
  };
  useEffect(() => {
    if (!isNative()) return;
    const h = CapApp.addListener('backButton', () => back.current());
    return () => void h.then((x) => x.remove());
  }, []);

  const firebaseConfig = useMemo(() => parseFirebaseConfig(local.firebase), [local.firebase]);
  useEffect(() => {
    if (!firebaseConfig) {
      setCloudStatus({ kind: 'off' });
      return;
    }
    let dead = false;
    let mine: Cloud | null = null;
    connectCloud(firebaseConfig, store, (s) => !dead && setCloudStatus(s)).then(
      (c) => {
        if (dead) void c.dispose();
        else cloud.current = mine = c;
      },
      (e) => !dead && setCloudStatus({ kind: 'error', message: describeError(e) }),
    );
    return () => {
      dead = true;
      cloud.current = null;
      void mine?.dispose();
    };
  }, [firebaseConfig]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const askNotify = async () => {
    const r = await requestNotify();
    setNotify(r);
    if (r === 'denied') setToast({ text: '通知沒有開啟，請到系統設定允許「下班後」傳送通知。' });
  };

  /** 儲存並視需要在第一次新增時要求通知權限 */
  const save = (changes: Item[], text?: string) => {
    const before = new Map(state.items.map((i) => [i.id, i]));
    const undo = changes.map((c) => before.get(c.id) ?? { ...c, deleted: true });
    store.save(changes);
    if (text) setToast({ text, undo });
    if (notify === 'denied' && !localStorage.getItem('routine.asked')) {
      localStorage.setItem('routine.asked', '1');
      void askNotify();
    }
  };

  const missed = useMemo(() => missedDays(state.items, state.duty), [state.items, state.duty]);

  return (
    <div className="app">
      <main>
        {tab === 'day' && (
          <DayView items={state.items} settings={state.settings} date={date} today={today} now={store.now()} missed={missed.includes(date)}
            notify={notify} onAskNotify={askNotify} onDate={setDate} onEdit={setEditing} onSave={save} />
        )}
        {tab === 'stats' && (
          <StatsView items={state.items} settings={state.settings} today={today} missed={missed}
            onOpenDay={(d) => { setDate(d); setTab('day'); }} />
        )}
        {tab === 'ai' && (
          <Assistant store={store} local={local} messages={messages} setMessages={setMessages}
            onSave={(c) => save(c)} onUndo={(u) => store.save(u)} onSettings={() => setTab('settings')} />
        )}
        {tab === 'settings' && (
          <SettingsView settings={state.settings} onSettings={(p) => store.saveSettings(p)} local={local} onLocal={setLocal}
            onTestAlarm={() => testStudyAlarm(buildStudyAlarms(state.items, state.settings, store.now(), today))}
            notify={notify} onAskNotify={askNotify} cloud={cloud} cloudStatus={cloudStatus} toast={(text) => setToast({ text })} />
        )}
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button onClick={() => { store.save(toast.undo!); setToast(null); }}>復原</button>
          )}
        </div>
      )}

      <nav className="tabs" aria-label="主選單">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {editing && (
        <EditSheet editing={editing} items={state.items} settings={state.settings} today={today} now={store.now()}
          onClose={() => setEditing(null)} onSave={(c, text) => { save(c, text); setEditing(null); }} />
      )}
    </div>
  );
}
