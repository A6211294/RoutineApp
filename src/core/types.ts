export const CATEGORIES = ['運動', '飲食', '學習', '休閒', '社交', '家務', '其他'] as const;
export type Category = (typeof CATEGORIES)[number];

export type Source = 'manual' | 'ai' | 'auto';
export type Status = 'planned' | 'done' | 'skipped';

export interface Item {
  id: string;
  /** 當地日期 YYYY-MM-DD */
  date: string;
  /** 從午夜起算的分鐘數 */
  startMin: number;
  durationMin: number;
  title: string;
  category: Category;
  source: Source;
  status: Status;
  remind: boolean;
  updatedAt: number;
  /** 排進目前時段的時間,用來判斷是否在每日截止前設定 */
  placedAt?: number;
  /** 刪除標記，讓其他裝置也能同步到刪除 */
  deleted?: boolean;
  /** 自動規劃產生時的原始名稱;使用者改過或刪過後用來避免重複建議 */
  autoTitle?: string;
  /** 由系統汰換（不是使用者刪的）,之後可以再次建議 */
  systemDeleted?: boolean;
  /** 學習時段自動排入，等使用者填內容 */
  needsTitle?: boolean;
}

export interface Settings {
  offWorkWeekday: number;
  offWorkWeekend: number;
  bedMin: number;
  reminderLead: number;
  autoPlan: boolean;
  /** 每日檢查 19:00 到 20:00 是否有行程 */
  dutyCheck: boolean;
  /** 平日晚上的學習時段必須有一項學習 */
  studySlots: boolean;
  /** 學習行程每 50 分鐘響鈴休息、10 分鐘後響鈴回到學習 */
  studyAlarm: boolean;
  voiceReply: boolean;
  updatedAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  offWorkWeekday: 18 * 60,
  offWorkWeekend: 18 * 60,
  bedMin: 24 * 60,
  reminderLead: 60,
  autoPlan: true,
  dutyCheck: true,
  studySlots: true,
  studyAlarm: true,
  voiceReply: true,
  updatedAt: 0,
};

export const MIN_DURATION = 60;
export const MAX_DURATION = 300;
export const STEP = 30;
export const LEARNING_DAYS = 30;
export const PLAN_HORIZON = 21;
