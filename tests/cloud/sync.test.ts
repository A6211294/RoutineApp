import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, getDocs, getFirestore, setDoc, terminate } from 'firebase/firestore';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/store';
import { connectCloud, type Cloud, type CloudStatus } from '../../src/services/cloud';
import { item, memKV } from '../unit/helpers';

/** 需要 Firebase 模擬器:npm run test:cloud */
const config = { apiKey: 'demo', projectId: 'demo-routine', appId: 'demo' };
const ports = { auth: 'http://127.0.0.1:9099', firestore: ['127.0.0.1', 8080] as [string, number] };
const open: Cloud[] = [];
afterAll(() => Promise.all(open.map((c) => c.dispose())));

async function phone(store = new Store(memKV())) {
  let status: CloudStatus = { kind: 'off' };
  const cloud = await connectCloud(config, store, (s) => (status = s), ports);
  open.push(cloud);
  return { store, cloud, status: () => status };
}
const until = (f: () => boolean) => expect.poll(f, { timeout: 8000, interval: 40 }).toBe(true);
const mail = (n: string) => `${n}-${Date.now()}@example.com`;

describe('Firestore 同步', () => {
  it('登入前的資料會上傳,第二支手機拿得到,刪除與設定也會同步', async () => {
    const email = mail('a');
    const a = await phone();
    a.store.save([item({ id: 'one' })]);
    await a.cloud.signUp(email, 'secret1');
    await until(() => a.status().kind === 'synced');

    const b = await phone();
    await b.cloud.signIn(email, 'secret1');
    await until(() => b.store.state.items.filter((i) => !i.needsTitle).length === 1);
    await until(() => b.status().kind === 'synced');

    b.store.save([item({ id: 'two', startMin: 1260, title: '讀書' })]);
    await until(() => a.store.state.items.some((i) => i.title === '讀書'));
    a.store.save([{ ...a.store.state.items.find((i) => i.id === 'one')!, deleted: true }]);
    await until(() => !!b.store.state.items.find((i) => i.id === 'one')?.deleted);
    a.store.saveSettings({ offWorkWeekday: 1110 });
    await until(() => b.store.state.settings.offWorkWeekday === 1110);
  });

  it('舊手機連上時不會蓋掉雲端較新的內容', async () => {
    const email = mail('b');
    const a = await phone();
    a.store.save([item({ id: 'x', title: '新版' })]);
    await a.cloud.signUp(email, 'secret1');
    await until(() => a.status().kind === 'synced');
    const old = new Store(memKV(), () => new Date(1000));
    old.save([item({ id: 'x', title: '舊版' })]);
    const b = await phone(old);
    await b.cloud.signIn(email, 'secret1');
    await until(() => b.store.state.items[0].title === '新版');
    expect(a.store.state.items[0].title).toBe('新版');
  });

  it('異常清單會同步到第二支手機並合併', async () => {
    const email = mail('duty');
    const at = (d: number) => new Store(memKV(), () => new Date(2020, 0, d, 21));
    const a = await phone(at(2));
    a.store.applyRemoteDuty({ through: '2020-01-02', missed: ['2020-01-02'] });
    await a.cloud.signUp(email, 'secret1');
    await until(() => a.status().kind === 'synced');
    const b = await phone(at(3));
    b.store.applyRemoteDuty({ through: '2020-01-03', missed: ['2020-01-03'] });
    await b.cloud.signIn(email, 'secret1');
    await until(() => b.store.state.duty?.missed.length === 2);
    await until(() => a.store.state.duty?.missed.length === 2 && a.store.state.duty.through === '2020-01-03');
  });

  it('大量資料(900 筆)可以一次上傳', async () => {
    const a = await phone();
    a.store.applyRemote(Array.from({ length: 900 }, (_, n) => item({ id: `n${n}`, date: '2020-01-01' })));
    const email = mail('c');
    await a.cloud.signUp(email, 'secret1');
    await until(() => a.status().kind === 'synced');
    const b = await phone();
    await b.cloud.signIn(email, 'secret1');
    await until(() => b.store.state.items.filter((i) => !i.needsTitle).length === 900);
  });

  it('密碼錯誤有清楚訊息;別人讀寫不到我的資料', async () => {
    const mine = mail('d');
    const other = mail('e');
    const a = await phone();
    await a.cloud.signUp(mine, 'secret1');
    await expect(a.cloud.signIn(mine, 'wrong-password')).rejects.toMatchObject({ code: expect.stringMatching(/invalid-credential|wrong-password/) });
    const app = initializeApp(config, 'probe');
    const auth = getAuth(app);
    connectAuthEmulator(auth, ports.auth, { disableWarnings: true });
    const db = getFirestore(app);
    connectFirestoreEmulator(db, ...ports.firestore);
    const { user } = await signInWithEmailAndPassword(auth, mine, 'secret1');
    await setDoc(doc(db, 'users', user.uid, 'items', 'z'), item());
    const b = await phone();
    await b.cloud.signUp(other, 'secret1');
    await signInWithEmailAndPassword(auth, other, 'secret1');
    await expect(getDocs(collection(db, 'users', user.uid, 'items'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(db, 'users', user.uid, 'items', 'z'), item())).rejects.toMatchObject({ code: 'permission-denied' });
    await terminate(db);
    await deleteApp(app);
  });
});
