# 從夯到拉 · 原神 XP 報告

用 1v1 或 3–5 人排序，排出你對原神角色的五檔喜好，並分析你偏愛哪些標籤。所有計算和紀錄都只留在瀏覽器裡。

## 使用

- **離線**：雙擊 `index.html`。這種開法匯出的分享圖，第一名會用半身圖（瀏覽器限制本機圖片）。
- **本機網站**：在這個資料夾執行 `python -m http.server 8126 --bind 127.0.0.1`，再開 `http://127.0.0.1:8126`。
- 兩種開法的進度分開儲存。

操作：1v1 用 ← → 選擇，空白鍵是「差不多」；多人排序可以按數字鍵。Ctrl+Z 回退。滑鼠停留或手機長按可以看全身。

## 遊戲更新後加入新角色

需要 Python 和 Pillow（Anaconda 已內建）。

1. 執行 `python tools/update.py`，會從 Project Yatta 取得新角色與立繪。
2. 輸出的「新角色（請檢查構圖）」就是這次新增的角色。如果出現「沒有對照」的提示，把代碼補進 `tools/update.py` 的對照表。
3. 雙擊 `tools/preview.html` 檢查構圖。虛線應該完整包住人物；不對就改 `tools/focus.json`，再執行一次步驟 1。
   格式是 `[臉x, 臉y, 身體左, 上, 右, 下]`，以 2048×1024 的立繪像素計算。
4. 執行 `node tools/test.js` 確認全部通過。

舊的進度更新後仍可繼續，只是那一局不會加入新角色。

## 放上 GitHub Pages

1. 在 GitHub 建立一個公開的 repository。
2. 在 repository 頁面選 **Add file → Upload files**，把這個資料夾**裡面**的所有東西拖進去。網頁一次最多上傳 100 個檔案，所以 `assets/full` 和 `assets/bust` 各要分兩批；拖曳時要保留資料夾路徑。
3. 到 **Settings → Pages**，Source 選 **Deploy from a branch**，分支選 `main`、資料夾選 `/ (root)`，按 Save。
4. 等一兩分鐘，同一頁會出現網址。

嫌分批麻煩的話，可以改用 GitHub Desktop 一次上傳整個資料夾。

## 檔案

| 位置 | 內容 |
| --- | --- |
| `js/engine.js` | 排名模型與出題 |
| `js/analysis.js` | 標籤偏好與稱號 |
| `js/app.js` | 介面與存檔 |
| `js/share.js` | 分享長圖 |
| `js/data.js`、`js/bust-inline.js`、`assets/` | 由 `tools/update.py` 產生，不要手改 |
| `tools/simulate.js` | 模擬玩家，估算要排幾題：`node tools/simulate.js 每題人數 角色數 次數` |

## 來源與版權

非官方的粉絲作品，與 HoYoverse 無關，不收費也沒有廣告。《原神》的角色、名稱與圖像版權屬於 HoYoverse，資料與立繪取自 [Project Yatta](https://gi.yatta.moe/)。

玩法參考 [從夯到拉 · 角色喜好報告](https://github.com/dsk1d2a/conghangdala)與其[鳴潮版](https://github.com/kakikiku676767/conghangdala-mingchao)，程式為獨立重寫。
