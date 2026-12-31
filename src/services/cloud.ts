import type { FirebaseOptions } from 'firebase/app';
import { mergeDuty, type DutyLog } from '../core/duty';
import type { Store } from '../core/store';
import type { Item, Settings } from '../core/types';

export type CloudStatus =
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'syncing'; email: string }
  | { kind: 'synced'; email: string }
  | { kind: 'error'; email?: string; message: string };

/** 接受 JSON,或從 Firebase 主控台直接複製的 const firebaseConfig = {...} */
export function parseFirebaseConfig(text: string): FirebaseOptions | null {
  const out: Record<string, string> = {};
  const re = /["']?(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId|measurementId)["']?\s*:\s*["']([^"']+)["']/g;
  for (const m of text.matchAll(re)) out[m[1]] = m[2];
  return out.apiKey && out.projectId && out.appId ? out : null;
}

const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': '信箱或密碼不正確。',
  'auth/wrong-password': '信箱或密碼不正確。',
  'auth/user-not-found': '找不到這個帳號，請先建立帳號。',
  'auth/email-already-in-use': '這個信箱已有帳號，請直接登入。',
  'auth/weak-password': '密碼至少要 6 個字。',
  'auth/invalid-email': '信箱格式不正確。',
  'auth/network-request-failed': '連不上網路，請稍後再試。',
  'auth/operation-not-allowed': 'Firebase 專案尚未開啟「電子郵件/密碼」登入。',
  'auth/configuration-not-found': 'Firebase 專案尚未開啟 Authentication。',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'Firebase 設定的 apiKey 不正確。',
  'permission-denied': 'Firestore 拒絕存取，請確認已貼上專案附的安全規則。',
};

export function describeError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  return AUTH_ERRORS[code] ?? `雲端發生錯誤${code ? `(${code})` : ''}。`;
}

export interface EmulatorPorts {
  auth: string;
  firestore: [string, number];
}

export interface Cloud {
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  dispose(): Promise<void>;
}

/** Firebase SDK 只在使用者設定雲端後才載入 */
export async function connectCloud(
  config: FirebaseOptions, store: Store, onStatus: (s: CloudStatus) => void, emulator?: EmulatorPorts,
): Promise<Cloud> {
  const [{ initializeApp, deleteApp }, A, F] = await Promise.all([
    import('firebase/app'), import('firebase/auth'), import('firebase/firestore'),
  ]);
  const app = initializeApp(config, `routine-${Math.random().toString(36).slice(2)}`);
  const auth = A.initializeAuth(app, {
    persistence: typeof indexedDB === 'undefined' ? A.inMemoryPersistence : [A.indexedDBLocalPersistence, A.browserLocalPersistence],
  });
  const db = F.initializeFirestore(app, { ignoreUndefinedProperties: true });
  if (emulator) {
    A.connectAuthEmulator(auth, emulator.auth, { disableWarnings: true });
    F.connectFirestoreEmulator(db, ...emulator.firestore);
  }

  let stop: (() => void)[] = [];
  const stopSync = () => {
    stop.forEach((f) => f());
    stop = [];
    store.onLocalChange = null;
  };

  function startSync(uid: string, email: string) {
    const itemsRef = F.collection(db, 'users', uid, 'items');
    const settingsRef = F.doc(db, 'users', uid, 'meta', 'settings');
    const dutyRef = F.doc(db, 'users', uid, 'meta', 'duty');
    let ready = false;
    let dutyReady = false;
    let settingsReady = false;
    let pending = 0;
    const report = () => onStatus({ kind: ready && settingsReady && dutyReady && !pending ? 'synced' : 'syncing', email });
    const fail = (e: unknown) => onStatus({ kind: 'error', email, message: describeError(e) });

    const track = (p: Promise<void>) => {
      pending++;
      report();
      p.then(() => { pending--; report(); }, (e) => { pending--; fail(e); });
    };
    const pushItems = (items: Item[]) => {
      // 單次批次上限 500 筆
      for (let n = 0; n < items.length; n += 400) {
        const batch = F.writeBatch(db);
        for (const i of items.slice(n, n + 400)) batch.set(F.doc(itemsRef, i.id), i);
        track(batch.commit());
      }
    };
    const pushSettings = (s: Settings) => track(F.setDoc(settingsRef, s));

    const pushDuty = (d: DutyLog) => track(F.setDoc(dutyRef, d));

    report();
    stop.push(
      F.onSnapshot(itemsRef, { includeMetadataChanges: true }, (snap) => {
        // 首次一定要等到伺服器資料，避免用舊的本機資料蓋掉雲端
        if (!ready && snap.metadata.fromCache) return;
        const remote = snap.docs.filter((d) => !d.metadata.hasPendingWrites).map((d) => d.data() as Item);
        store.applyRemote(remote);
        if (!ready) {
          ready = true;
          pushItems(store.localAhead(remote));
          report();
          store.replan();
        }
      }, fail),
      F.onSnapshot(settingsRef, { includeMetadataChanges: true }, (snap) => {
        if (!settingsReady && snap.metadata.fromCache) return;
        const remote = snap.data() as Settings | undefined;
        if (remote && !snap.metadata.hasPendingWrites) store.applyRemote([], remote);
        if (!settingsReady) {
          settingsReady = true;
          const local = store.state.settings;
          if (local.updatedAt > (remote?.updatedAt ?? 0)) pushSettings(local);
          report();
        }
      }, fail),
      F.onSnapshot(dutyRef, { includeMetadataChanges: true }, (snap) => {
        if (!dutyReady && snap.metadata.fromCache) return;
        const remote = snap.data() as DutyLog | undefined;
        const merged = mergeDuty(store.state.duty, remote);
        if (JSON.stringify(merged) !== JSON.stringify(store.state.duty)) store.applyRemoteDuty(remote!);
        if (!dutyReady) {
          dutyReady = true;
          if (merged && JSON.stringify(merged) !== JSON.stringify(mergeDuty(remote, remote))) pushDuty(merged);
          report();
        }
      }, fail),
    );
    store.onLocalChange = ({ items, settings, duty }) => {
      // 還沒對齊前先不寫，對齊時會由 localAhead 一次補上
      if (ready && items.length) pushItems(items);
      if (settingsReady && settings) pushSettings(settings);
      if (dutyReady && duty) pushDuty(duty);
    };
  }

  const offAuth = A.onAuthStateChanged(auth, (user) => {
    stopSync();
    if (user) startSync(user.uid, user.email ?? '');
    else onStatus({ kind: 'signed-out' });
  });

  return {
    signIn: async (e, p) => void (await A.signInWithEmailAndPassword(auth, e, p)),
    signUp: async (e, p) => void (await A.createUserWithEmailAndPassword(auth, e, p)),
    signOut: () => A.signOut(auth),
    resetPassword: (e) => A.sendPasswordResetEmail(auth, e),
    dispose: async () => {
      offAuth();
      stopSync();
      await deleteApp(app);
    },
  };
}
