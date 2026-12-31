# RoutineApp 開發規格

給 Claude 閱讀的工作規則。動手修改前先讀完；規則由 Jerry 訂定，有補充時更新這份文件。Claude 自己的技術規格在 [docs/claude-spec.md](docs/claude-spec.md)，兩者不同時以這份為準。

## 工作流程（Jerry 的規定）

1. **打包 APK 前先詢問。** 調整完不要直接打包，先問 Jerry 是否需要。正式版和測試版都一樣。
2. **所有修改都在 `develop` 分支進行。** 不直接修改 `main`。
3. **以 `develop` 的內容進行測試。** 需要測試用 APK 時，先問 Jerry 是否打包。
4. **測試沒問題後，才合併到 `main`。**
5. **每次測試完合併到 `main` 時，都要一併調整文件**，例如流程圖。
6. **`main` 只保留各正式版本的歷程**（1.0.0、1.1.0…），一個版本一筆提交，主要功能調整寫在提交說明。版本在 `develop` 最終測試完、合併到 `main` 時才遞增。`develop` 的歷程保留不變。

這一節只有 Jerry 能更改，Claude 不得自行改寫或刪除。

### 執行方式

以下是 Claude 對上述規則的做法，Jerry 可以隨時更改：

- 開始前先更新 `develop`。`main` 的歷程與 `develop` 分開，不要把 `main` 合併進 `develop`。
- 修改後執行下方的自動測試，通過後推送到 `develop`，再回報改了什麼、測試結果，並詢問是否打包。
- 每次打包都要重新詢問；上一次的同意不適用於下一次。
- 合併前，逐項核對這次的修改與 `docs/flowchart.md`、`README.md`、`docs/claude-spec.md`、這份文件的規則表是否一致，在 `develop` 補齊後才合併；同時重新產生專案檔案區的流程圖圖片。
- 等 Jerry 確認測試沒問題並同意後才合併。合併時先在 `develop` 改成正式版本號，再把 `develop` 的完整內容做成 `main` 的一筆新提交，標題為「版本號 主要內容」，說明列出功能調整和更新的文件：

  ```bash
  git push origin $(git commit-tree develop^{tree} -p origin/main -F 說明檔):refs/heads/main
  ```

- `main` 只往前新增，不強制覆寫。2026-12-31 依 Jerry 要求整理過一次，之前的完整歷程都在 `develop`。
- 只為測試而改的內容（例如暫時調整檢查時段）不能進入 `main`。

### 提交標題

| 分支 | 用途 | 格式 | 例子 |
|---|---|---|---|
| `develop` | 新功能 | `功能：做了什麼` | `功能：新增學習休息鬧鐘` |
| `develop` | 修正問題 | `修正：什麼問題` | `修正：長度選單超過 24:00` |
| `develop` | 只改文件 | `文件：改了什麼` | `文件：更新流程圖` |
| `develop` | 打包給手機測試 | `測試檔 版本：主要內容` | `測試檔 1.1.0-test.3：調整鬧鐘音量` |
| `main` | 正式版本 | `版本 主要內容` | `1.1.0 學習時段與休息鬧鐘` |

## 溝通

- 使用繁體中文，回報先說結果，再說 Jerry 需要做的事。
- 新功能先更新 `docs/flowchart.md` 的 Mermaid 流程圖，再開發。

## 測試

需要 Node.js 24。

```bash
npx tsc --noEmit     # 型別檢查
npm test             # 單元測試
npm run test:e2e     # 介面測試
(cd android && ./gradlew :app:testDebugUnitTest)   # 語音輸入的 Android 端，需要 JDK 21 與 Android SDK
npm run test:cloud   # Firestore 同步與安全規則，需要 firebase-tools 與 JDK 25
```

- 修正問題時，加上能重現該問題的測試。
- 自動測試涵蓋不到手機的通知、麥克風與背景行為，這些要請 Jerry 在手機上確認，回報時要說明。

## 打包（取得 Jerry 同意後）

- `android/app/build.gradle` 的 `versionCode` 每次打包都要加 1，否則無法蓋過安裝。
- `versionName` 與 `package.json` 的 `version` 一起更新，手機上顯示的版本要和提交標題相同：
  - 測試檔（`develop`）：`下一個正式版本-test.次數`，例如 `1.1.0-test.3`。
  - 正式版（`main`）：只有數字，例如 `1.1.0`。
- 只有正式版可以稱為「版本」，測試檔一律稱為「測試檔」。
- 必須用同一把簽章金鑰，否則手機要先移除 App，未同步的資料會遺失。
- 指令：`npm run android`，再到 `android/` 執行 `./gradlew assembleRelease`（JDK 21）。

## 不可提交的內容

這個儲存庫是公開的。以下內容不可提交：

- 簽章金鑰與 `keystore.properties`
- Firebase 設定、Gemini 金鑰、任何密碼或連線字串
- APK 檔

## 主要規則與程式位置

| 規則 | 位置 |
|---|---|
| 每項行程 1 到 5 小時（半小時為單位）、在下班後到就寢前、不可重疊 | `src/core/rules.ts` |
| 滿 30 天後自動規劃未來 21 天 | `src/core/planner.ts` |
| 行程開始前 1 小時提醒 | `src/core/reminders.ts` |
| 19:00 到 20:00 時段本身必須有行程；沒有就每 10 分鐘提示，到 20:00 仍沒有就列入異常清單 | `src/core/duty.ts` |
| 週三 21:00 到 24:00、其餘平日 22:00 到 24:00 必須有一項「學習」，自動排入、內容由使用者填寫 | `src/core/study.ts` |
| 「學習」行程每 50 分鐘響鈴休息、10 分鐘後響鈴回到學習 | `src/core/study.ts`、`android/app/src/main/java/com/routine/afterwork/StudyAlarms.java` |
| 助理的中文解析、Gemini | `src/core/parser.ts`、`src/services/gemini.ts` |
| 語音輸入（預設）：App 錄音後由 Gemini 轉文字 | `src/services/voice.ts`、`android/app/src/main/java/com/routine/afterwork/VoiceRecorder.java`、`SpeechGate.java` |
| 語音輸入（沒有金鑰或選手機內建時）：自動接續、換辨識服務、系統視窗備援 | 同目錄的 `VoiceSession.java` |
| Firestore 同步 | `src/services/cloud.ts`、`firestore.rules` |
