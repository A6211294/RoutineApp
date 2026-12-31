import { registerPlugin } from '@capacitor/core';
import type { StudyAlarm } from '../core/study';
import { isNative } from './notify';

interface StudyAlarmPlugin {
  /** 取代先前排定的全部鬧鐘 */
  sync(o: { alarms: StudyAlarm[] }): Promise<void>;
}
const Native = registerPlugin<StudyAlarmPlugin>('StudyAlarm');

let last: string | null = null;

/** 每次啟動一定重排一次，之後內容有變才重排 */
export async function syncStudyAlarms(alarms: StudyAlarm[]): Promise<void> {
  if (!isNative()) return;
  const key = JSON.stringify(alarms);
  if (key === last) return;
  last = key;
  try {
    await Native.sync({ alarms });
  } catch (e) {
    last = null;
    console.error('排定學習鬧鐘失敗', e);
  }
}

/** 5 秒後響一次，之後恢復原本的鬧鐘 */
export async function testStudyAlarm(alarms: StudyAlarm[]): Promise<void> {
  const test = { at: Date.now() + 5000, title: '學習鬧鐘測試', body: '聽到鈴聲，代表休息鬧鐘可以正常運作。', date: '' };
  last = null;
  await syncStudyAlarms([test, ...alarms]);
}
