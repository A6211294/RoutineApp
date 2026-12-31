# 下班後

個人用的 Android 下班行程規劃 App。以 WebView（Capacitor）包裝 React 網頁，資料可同步到自己的 Firebase。

- 手動安排下班後的行程，每項 1 到 5 小時（以半小時為單位）
- 各時段與每日的長條圖分析
- 滿 30 天後依習慣自動規劃未來 21 天
- 每個行程開始前 1 小時跳出手機通知
- 平日晚上自動保留學習時段，內容自己填寫
- 學習行程每 50 分鐘響鈴休息，10 分鐘後響鈴回到學習
- 每天檢查 19:00 到 20:00 有沒有行程：沒有就每 10 分鐘提示一次，到 20:00 仍沒有就列入異常清單
- 語音或文字助理直接安排、修改、取消行程；有 Gemini 金鑰時由 App 錄音，再由 Gemini 轉成文字

流程圖在 [docs/flowchart.md](docs/flowchart.md)。

## 設定雲端備份（Firebase）

1. 到 [Firebase 主控台](https://console.firebase.google.com/) 建立專案。
2. **Authentication → Sign-in method** 開啟「電子郵件/密碼」。
3. **Firestore Database** 建立資料庫（版本選 Standard，ID 用 `(default)`，不要選 MongoDB 相容），在「規則」貼上 [firestore.rules](firestore.rules) 的內容並發布。
4. **專案設定 → 您的應用程式** 新增網頁應用程式，複製 `firebaseConfig`。
5. 在 App 的「設定 → 雲端備份」貼上，然後建立帳號。若顯示「Firestore 拒絕存取」，請確認規則已發布，再完全關閉 App 重開。

沒有設定時，資料只存在手機；之後登入會自動補上傳。

## 設定 AI 助理（選用）

到 [Google AI Studio](https://aistudio.google.com/apikey) 建立 API 金鑰，貼到 App 的「設定 → AI 助理」。金鑰只存在手機。沒有金鑰或連線失敗時，使用內建的中文規則解析。

有金鑰時，按麥克風說的話會錄音並傳給 Google 轉成文字。可以在同一頁把「語音轉文字」改成「手機內建辨識」。

## 開發

修改請在 `develop` 分支進行，規則見 [CLAUDE.md](CLAUDE.md)。

需要 Node.js 24、JDK 21 與 Android SDK。

```bash
npm install
npm run dev          # 瀏覽器預覽
npm test             # 單元測試
npm run test:e2e     # 介面測試（需先 npx playwright install chromium）
npm run test:cloud   # Firestore 同步與安全規則（需 firebase-tools 與 JDK 25）
npm run android      # 建置網頁並同步到 android/
cd android && ./gradlew assembleRelease
```

release 版需要 `android/keystore.properties`（`storeFile`、`alias`、`password`）與金鑰檔，兩者都不會進版控。更新 App 必須使用同一把金鑰簽章。
