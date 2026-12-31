import { expect, test, type Page } from '@playwright/test';
import { month } from '../unit/helpers';
import { DEFAULT_SETTINGS } from '../../src/core/types';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page, now: string, items: unknown[] = [], studySlots = false) {
  await page.clock.install({ time: new Date(now) });
  await page.addInitScript(([s]) => {
    if (!localStorage.getItem('routine.state.v1')) localStorage.setItem('routine.state.v1', s);
  }, [JSON.stringify({ items, settings: { ...DEFAULT_SETTINGS, voiceReply: false, studySlots } })]);
  await page.goto('/');
}
const tab = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name }).click();
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test('手動新增、編輯、完成、刪除與復原', async ({ page }) => {
  await open(page, '2027-01-04T17:00:00+08:00');
  await page.getByRole('button', { name: '在 19:00 新增行程' }).click();
  await page.getByLabel('要做什麼').fill('跑步');
  await expect(page.getByRole('button', { name: '運動' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('長度').selectOption('90');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('19:00 到 20:30')).toBeVisible();

  // 重疊會被擋下
  await page.getByRole('button', { name: '新增行程', exact: true }).click();
  await page.getByLabel('要做什麼').fill('讀書');
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1170');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('alert')).toContainText('重疊');
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1230');
  await page.getByLabel('長度').selectOption('120');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('20:30 到 22:30')).toBeVisible();
  await noOverflow(page);

  await page.getByRole('button', { name: '跑步，標記完成' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: '跑步，取消完成' })).toBeVisible();

  await page.getByText('讀書').click();
  await page.getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('20:30 到 22:30')).toBeHidden();
  await page.getByRole('button', { name: '復原' }).click();
  await expect(page.getByText('20:30 到 22:30')).toBeVisible();
});

test('第一個月分析長條圖與習慣', async ({ page }) => {
  await open(page, '2027-02-02T17:00:00+08:00', month());
  await expect(page.getByText('第 30 天')).toBeVisible();
  await tab(page, '分析');
  await expect(page.getByRole('img', { name: /下班後各時段累計，最高為 19:00/ })).toBeVisible();
  await expect(page.getByText('週二 20:00')).toBeVisible();
  await page.getByLabel('篩選星期').selectOption('2');
  await expect(page.getByRole('img', { name: /最高為 20:00/ })).toBeVisible();
  await noOverflow(page);
});

test('第二個月自動出現建議,刪除後不再出現', async ({ page }) => {
  await open(page, '2027-02-03T17:00:00+08:00', month());
  await expect(page.getByText('自動', { exact: true })).toBeVisible();
  await page.getByText('跑步').click();
  await page.getByRole('button', { name: '刪除' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: '2 月 3 日' })).toBeVisible();
  await expect(page.getByText('自動', { exact: true })).toBeHidden();
});

test('助理用文字安排並可復原', async ({ page }) => {
  await open(page, '2027-01-04T17:00:00+08:00');
  await tab(page, '助理');
  await page.getByLabel('輸入指令').fill('明天晚上七點跑步一小時，然後八點讀書兩小時');
  await page.getByRole('button', { name: '送出' }).click();
  await expect(page.getByText('已安排 明天 1/5（二） 19:00 到 20:00 跑步')).toBeVisible();
  await tab(page, '行程');
  await page.getByRole('button', { name: '1 月 5 日' }).click();
  await expect(page.getByText('20:00 到 22:00')).toBeVisible();
  await tab(page, '助理');
  await page.getByRole('button', { name: '復原' }).click();
  await tab(page, '行程');
  await expect(page.getByText('20:00 到 22:00')).toBeHidden();
});

test('麥克風說話後直接安排', async ({ page }) => {
  await page.addInitScript(() => {
    class Fake {
      onresult!: (e: unknown) => void; onend!: () => void; lang = '';
      start() { setTimeout(() => { this.onresult({ results: [[{ transcript: '今天晚上九點瑜伽一小時' }]] }); this.onend(); }, 50); }
      stop() {}
    }
    Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
  });
  await open(page, '2027-01-04T17:00:00+08:00');
  await tab(page, '助理');
  await page.getByRole('button', { name: '用語音說' }).click();
  await expect(page.getByText(/已安排 今天.*21:00 到 22:00 瑜伽/)).toBeVisible();
});

test('Gemini:動作會執行,失敗時改用內建解析', async ({ page }) => {
  let fail = false;
  let body = '';
  await page.route('**/v1beta/models/**', (r) => {
    body = r.request().postData() ?? '';
    if (fail) return r.fulfill({ status: 400, json: { error: { message: 'API key not valid.' } } });
    const text = JSON.stringify({ reply: '', actions: [{ type: 'add', title: '練吉他', date: '2027-01-05', start: '20:00', durationMin: 90, category: '休閒' }] });
    return r.fulfill({ json: { candidates: [{ content: { parts: [{ text }] } }] } });
  });
  await open(page, '2027-01-04T17:00:00+08:00');
  await tab(page, '設定');
  await page.getByLabel('Gemini API 金鑰').fill('test-key');
  await tab(page, '助理');
  await expect(page.getByText('Gemini 已連接')).toBeVisible();
  const say = async (t: string) => {
    await page.getByLabel('輸入指令').fill(t);
    await page.getByRole('button', { name: '送出' }).click();
  };
  await say('明天晚點想練一下吉他');
  await expect(page.getByText(/20:00 到 21:30 練吉他/)).toBeVisible();
  expect(body).toContain('responseJsonSchema');
  fail = true;
  await say('後天七點跑步');
  await expect(page.getByText(/金鑰無效.*改用內建解析/)).toBeVisible();
  await expect(page.getByText(/19:00 到 20:00 跑步/)).toBeVisible();
});

test('設定:下班時間影響可排時段,錯誤的 Firebase 設定會提示', async ({ page }) => {
  await open(page, '2027-01-04T12:00:00+08:00');
  await tab(page, '設定');
  await page.getByLabel('平日下班').selectOption('1170');
  await page.getByLabel('firebaseConfig').fill('abc');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByRole('alert')).toContainText('apiKey');
  await noOverflow(page);
  await tab(page, '行程');
  await expect(page.getByRole('button', { name: '在 19:00 新增行程' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '在 19:30 新增行程' })).toBeEnabled();
});

test('19:00 到 20:00 沒行程會提示，補上後消失', async ({ page }) => {
  await open(page, '2027-01-04T19:40:00+08:00');
  const prompt = page.getByRole('button', { name: /19:00 到 20:00 還沒有行程/ });
  await prompt.click();
  await expect(page.getByRole('combobox', { name: /^開始/ })).toHaveValue('1140');
  await page.getByLabel('要做什麼').fill('跑步');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('19:00 到 20:00', { exact: true })).toBeVisible();
  await expect(prompt).toBeHidden();
});

test('App 開著跨過 20:00 會列入異常清單，補登不會消除', async ({ page }) => {
  await open(page, '2027-01-04T19:55:00+08:00');
  await expect(page.getByText('點這裡安排')).toBeVisible();
  await page.clock.fastForward('06:00');
  await expect(page.getByText('已列入異常清單')).toBeVisible();
  await expect(page.getByText('點這裡安排')).toBeHidden();
  await page.getByRole('button', { name: '在 19:30 新增行程' }).click();
  await page.getByLabel('要做什麼').fill('補登');
  await page.getByRole('button', { name: '儲存' }).click();
  await tab(page, '分析');
  await expect(page.getByRole('heading', { name: '異常清單（1 天）' })).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button', { name: /2027\/1\/4/ }).click();
  await expect(page.getByRole('heading', { name: '1 月 4 日' })).toBeVisible();
});

test('說話時即時顯示文字，沒聽到時可以再試', async ({ page }) => {
  await page.addInitScript(() => {
    const words = ['', '今天晚上九點瑜伽'];
    class Fake {
      onstart!: () => void; onresult!: (e: unknown) => void; onend!: () => void; lang = '';
      start() {
        const w = words.shift()!;
        setTimeout(() => {
          this.onstart();
          if (w) this.onresult({ results: [[{ transcript: w }]] });
        }, 50);
      }
      stop() { this.onend(); }
    }
    Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
  });
  await open(page, '2027-01-04T17:00:00+08:00');
  await tab(page, '助理');
  await page.getByRole('button', { name: '用語音說' }).click();
  await expect(page.getByPlaceholder('請說話')).toBeVisible();
  await page.getByRole('button', { name: '停止聆聽' }).click();
  await expect(page.getByText('沒有聽到聲音')).toBeVisible();
  await page.getByRole('button', { name: '用語音說' }).click();
  await expect(page.getByText('今天晚上九點瑜伽')).toBeVisible();
  await page.getByRole('button', { name: '停止聆聽' }).click();
  await expect(page.getByText(/已安排 今天.*21:00 到 22:00 瑜伽/)).toBeVisible();
});

test('還沒開始收音就按停止，不會出現錯誤訊息', async ({ page }) => {
  await page.addInitScript(() => {
    class Fake { onend!: () => void; start() {} stop() { this.onend(); } }
    Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
  });
  await open(page, '2027-01-04T17:00:00+08:00');
  await tab(page, '助理');
  await page.getByRole('button', { name: '用語音說' }).click();
  await expect(page.getByPlaceholder('準備中')).toBeVisible();
  // 聆聽時點範例不會同時送出另一個指令
  await expect(page.getByRole('button', { name: '週六看電影兩小時' })).toBeDisabled();
  await page.getByRole('button', { name: '停止聆聽' }).click();
  await expect(page.getByRole('button', { name: '用語音說' })).toBeVisible();
  await expect(page.locator('.msg')).toHaveCount(0);
});

test('長度可以選 1 到 5 小時，超過就寢時間的不顯示', async ({ page }) => {
  await open(page, '2027-01-04T17:00:00+08:00');
  await page.getByRole('button', { name: '新增行程' }).first().click();
  await page.getByLabel('要做什麼').fill('看展');
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1140');
  const length = page.getByLabel('長度');
  await expect(length.locator('option')).toHaveCount(9);
  await length.selectOption('300');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('19:00 到 24:00')).toBeVisible();
  await page.getByRole('button', { name: '新增行程' }).first().click();
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1260');
  await expect(length.locator('option')).toHaveText(['1 小時（到 22:00）', '1.5 小時（到 22:30）', '2 小時（到 23:00）', '2.5 小時（到 23:30）', '3 小時（到 24:00）']);
  // 改晚開始時，選好的長度會縮短到放得下
  await length.selectOption('180');
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1380');
  await expect(length.locator('option')).toHaveText(['1 小時（到 24:00）']);
  await expect(length).toHaveValue('60');
});

test('平日學習時段自動保留，填寫內容後完成', async ({ page }) => {
  await open(page, '2027-01-06T17:00:00+08:00', [], true);
  await expect(page.getByText('21:00 到 24:00 是學習時段')).toBeVisible();
  // 其他分類不能排進來
  await page.getByRole('button', { name: '新增行程', exact: true }).click();
  await page.getByLabel('要做什麼').fill('看電影');
  await page.getByRole('combobox', { name: /^開始/ }).selectOption('1320');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('alert')).toContainText('保留給學習');
  await page.getByRole('button', { name: '取消' }).click();

  await page.getByText('21:00 到 24:00 是學習時段').click();
  await expect(page.getByLabel('要做什麼')).toHaveValue('');
  await expect(page.getByRole('button', { name: '運動' })).toBeDisabled();
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('alert')).toContainText('請填寫');
  await page.getByLabel('要做什麼').fill('Excel');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('Excel', { exact: true })).toBeVisible();
  await expect(page.getByText('是學習時段')).toBeHidden();
  await noOverflow(page);

  await page.reload();
  await page.getByText('Excel', { exact: true }).click();
  await page.getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('21:00 到 24:00 還沒有學習項目')).toBeVisible();
  await page.getByRole('button', { name: '1 月 7 日' }).click();
  await expect(page.getByText('22:00 到 24:00 是學習時段')).toBeVisible();
  await page.getByRole('button', { name: '1 月 9 日' }).click();
  await expect(page.getByText('學習')).toBeHidden();
  await tab(page, '設定');
  await expect(page.getByText('平日晚上必須有一項學習')).toBeVisible();
  await noOverflow(page);
});
