<div align="center">
  <img src="code/src-tauri/icons/icon.png" alt="BUBU-YIER 一二和布布" width="88" height="88" />
  <h1>BUBU-YIER · 一二和布布</h1>
  <p>
    <strong>輕量透明置頂的「一二和布布」桌面敲鍵盤寵物</strong><br />
    <sub>Rust + Tauri v2 + TypeScript Canvas 2D 打造 · 雙角色交接換班 · 3D 透視按鍵投影 · 揉頭爆汗互動 · 9 種生態待機彩蛋</sub>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Version-v0.1.0-f28ba6?style=flat-square" alt="Version v0.1.0" />
    <img src="https://img.shields.io/badge/Tauri-v2%20%2B%20Rust-c98660?style=flat-square&logo=tauri&logoColor=fff" alt="Tauri v2 + Rust" />
    <img src="https://img.shields.io/badge/Frontend-TypeScript%20%2B%20Canvas%202D-583a2e?style=flat-square&logo=typescript&logoColor=fff" alt="TypeScript + Canvas 2D" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%2010%2F11%20%7C%20Web%20%E9%A0%90%E8%A6%BD-818cf8?style=flat-square" alt="Platform macOS, Windows & Web" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#demos"><strong>🎬 實機動態展示</strong></a> &nbsp;·&nbsp;
    <a href="#features"><strong>✨ 特色動畫與彩蛋</strong></a> &nbsp;·&nbsp;
    <a href="#interactions"><strong>🎮 互動與待機機制</strong></a> &nbsp;·&nbsp;
    <a href="#settings"><strong>⚙️ 設定與系統匣</strong></a> &nbsp;·&nbsp;
    <a href="#quickstart"><strong>🛠️ 執行與打包安裝</strong></a>
  </p>
</div>

<br />

<a id="demos"></a>

## 🎬 實機動態展示

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-yier-typing.webp" alt="一二即時敲鍵、粉光透視按鍵投影、連擊爆汗與揉頭互動展示" width="100%" />
      <br />
      <strong>🐼 一二 · 即時敲鍵 × 粉光投影 × 爆汗 &amp; 揉頭</strong>
      <br />
      <sub>全域鍵鼠即時同步 · 連續速打 3 秒觸發努力爆汗 · 左鍵按頭軟彈揉頭</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-character-switch.webp" alt="一二與布布雙角色 4.7 秒專屬交接換班及布布白光按鍵投影展示" width="100%" />
      <br />
      <strong>🔄 一二 ↔ 布布 · 4.7s 專屬交接換班動畫</strong>
      <br />
      <sub>跳下辦公椅跑動擊掌交接 · 一二粉白鍵帽粉光 / 布布經典灰鍵帽白光</sub>
    </td>
  </tr>
</table>

---

<a id="features"></a>

## ✨ 核心特色與動態彩蛋

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-entrance-exit.webp" alt="開機從鍵盤後冒出登場與系統匣結束一腳踹飛桌子下班動畫展示" width="100%" />
      <br />
      <strong>✨ 開機「冒出」登場 × 🚪 系統匣「踹桌下班」退場</strong>
      <br />
      <sub>啟動時從鍵盤後探頭冒出就座 · 結束程式時皺眉一腳踹飛鍵盤，手寫「下班」瀟灑離場</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-fishing-phone.webp" alt="長待機自動輪換：一二辦公椅摸魚與布布左右把風偷偷滑手機展示" width="100%" />
      <br />
      <strong>🐟 長待機輪換：辦公椅摸魚 × 📱 偷偷滑手機</strong>
      <br />
      <sub>無操作滿 2 分鐘自動輪換：滑離工位翹腳拍大魚「摸魚中…」，或左右把風偷偷低頭滑手機</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-drinks.webp" alt="短待機隨機小憩：一二喝熱茶與布布吸珍珠奶茶展示" width="100%" />
      <br />
      <strong>☕ 短待機小憩：喝熱茶 × 🧋 吸珍珠奶茶</strong>
      <br />
      <sub>閒置 25–45 秒隨機觸發：端起熱茶吹氣啜飲露笑顏，或舉起珍珠奶茶猛吸「滋~」</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-sleep-settings.webp" alt="深夜或深度掛機趴桌打瞌睡驚醒以及獨立設定視窗與系統匣預覽" width="100%" />
      <br />
      <strong>💤 深夜趴睡驚醒 × ⚙️ 獨立設定視窗 &amp; 系統匣控制</strong>
      <br />
      <sub>深夜或久坐不動自動趴桌飄 Zzz，鍵鼠一動立即驚醒回工位；從桌寵右鍵選單進入設定</sub>
    </td>
  </tr>
</table>

- **🐼🐻 一二 & 布布雙角色 + 交接換班**：依據標準三視圖精細繪製，兩隻角色擁有專屬配色鍵帽、滑鼠與辦公轉椅；切換角色時完整播放 4.7 秒跳椅擊掌換班動畫。
- **⌨️ 全域鍵鼠同步 + 視線追蹤 + 疾速爆汗**：即使焦點在其他應用程式，桌寵依然即時跟敲按鍵、滑動滑鼠並隨鍵位方向轉動視線；連續快速敲擊超過 3 秒還會努力冒汗。
- **✨ 3D 透視按鍵投影（預設關閉）**：開啟後敲擊鍵帽會沿原透視向上放大並伴隨立體光柱淡出——**一二**為鍵帽同款粉光，**布布**為清爽白光。
- **🫶 療癒揉頭、捏臉 & 自由拖曳**：左鍵按住頭頂移動即可揉頭（腦袋隨方向軟彈搖擺並瞇眼享受），按住左側臉頰可觸發對方伸爪捏臉互動，拖曳身體或鍵盤自由擺放視窗位置，輕點鍵帽也能直接敲鍵。
- **🐟 9 種生態待機彩蛋 + 儀式感進出場合**：涵蓋喝熱茶、喝珍珠奶茶、伸懶腰、吹口哨、一二補妝、布布挖鼻屎、辦公椅摸魚、把風滑手機、深夜趴桌打瞌睡，以及開機「冒出」與結束「踹桌下班」專屬演出。
- **🎵 音樂節拍律動**：偵測系統正在播放的音樂（Windows），桌寵會隨節拍左右搖頭、冒出音符，偶爾還會跟著吹口哨；靈敏度可在設定中調整。
- **💞 貼貼感應**：把兩隻拖到彼此旁邊，牠們會面對面、換成開心的笑眼並冒出愛心，偶爾還會親親；感應距離與開關可在設定中調整。
- **🚪 角色切換與下班方式**：只顯示單一角色時，另一隻會走出畫面下班、上班的那隻則走進來坐上椅子；下班方式可選「蹬桌」或「走路」。
- **🪶 輕量原生體驗 & 無障礙支援**：透明無邊框、不佔工作列、多螢幕位置記憶、防越界縮放，並自動遵循系統 `prefers-reduced-motion` 減少動態效果設定。

---

<a id="interactions"></a>

## 🎮 互動操作與生態待機機制

### 桌面互動一覽

| 操作方式 | 觸發效果 |
| --- | --- |
| **左鍵按住頭頂拖曳** | 揉一二 / 布布的頭，腦袋隨拖曳方向軟彈搖擺 |
| **左鍵按住左側臉頰拖曳** | 捏一二 / 布布的臉，臉頰隨滑鼠拖曳方向與距離拉扯，放開後軟彈回正 |
| **左鍵拖曳身體或鍵盤** | 自由移動透明桌寵視窗，自動記住跨螢幕位置 |
| **輕點桌寵鍵帽** | 直接觸發對應鍵帽敲擊與按鍵投影 |
| **全域敲鍵盤 / 移滑鼠 / 滾輪** | 背景應用程式正常接收輸入，桌寵即時同步敲鍵、握鼠與喚醒待機 |
| **右鍵點擊角色（Windows / macOS）** | 開啟快捷選單，可進入設定、隱藏桌寵、暫停鍵鼠偵測、開啟滑鼠穿透、重設位置或結束程式 |
| **右鍵點擊 macOS Dock 中的桌寵圖示** | 開啟設定、顯示已隱藏的桌寵、關閉滑鼠穿透或重設位置 |
| **桌寵已隱藏或開啟穿透時點按 macOS Dock 圖示** | 重新顯示桌寵並恢復滑鼠點擊 |
| **右鍵點擊 Windows 系統匣圖示 / 點擊 macOS 選單列圖示** | 呼叫系統匣快捷選單（設定、顯示/隱藏、暫停、穿透、重設、結束） |

> macOS 開啟「在全螢幕應用程式上方顯示」後，Dock 圖示會隱藏，以上 Dock 操作請改用選單列圖示。

### 生態待機時間軸

| 待機階段 | 觸發條件 | 演出動作 |
| --- | --- | --- |
| **短待機小憩** | 閒置 25–45 秒（35% 機率，3 分鐘冷卻） | 隨機播放 **☕ 喝熱茶**、**🧋 喝珍珠奶茶**、**🙌 伸懶腰**、**🎵 吹口哨**、**🎀 補妝** 或 **挖鼻屎**。補妝僅一二可觸發，挖鼻屎僅布布可觸發，吹口哨的抽選權重是其他單一短待機動作的一半 |
| **長待機摸魚** | 一般時段連續無操作滿 2 分鐘 | 自動輪換 **🐟 辦公椅摸魚** 與 **📱 偷偷滑手機** |
| **深夜 / 深度打盹** | 深夜 `23:00–05:00` 滿 2 分鐘，或任意時段滿 8 分鐘 | 進入 **💤 趴桌打瞌睡**（飄 Zzz），任意鍵鼠輸入即刻驚醒回工位 |

---

<a id="settings"></a>

## ⚙️ 獨立設定與系統匣

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🎛️ 獨立設定視窗（右鍵角色後選擇「設定…」）</strong>
      <ul>
        <li><strong>角色切換</strong>：在「一二」與「布布」間即時交接切換</li>
        <li><strong>無段縮放</strong>：<code>25%</code> – <code>150%</code> 即時調整視窗尺寸，自動限制範圍防止超出螢幕</li>
        <li><strong>永遠在最上層</strong>：一鍵切換視窗置頂層級</li>
        <li><strong>在全螢幕應用程式上方顯示</strong>（僅 macOS，預設關閉）：其他應用程式進入全螢幕時桌寵仍然可見；受系統限制，開啟後會隱藏 Dock 圖示與 ⌘Tab 切換項目</li>
        <li><strong>按鍵投影</strong>：一鍵開關立體光柱與浮起鍵帽投影（預設關閉）</li>
        <li><strong>鍵鼠方向</strong>：預設「正向」，選擇「反向」可將鍵盤和滑鼠轉向一二或布布</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <strong>📌 系統匣 / macOS 選單列選單（一二頭像）</strong>
      <ul>
        <li><strong>設定</strong>：快速開啟獨立設定視窗</li>
        <li><strong>隱藏 / 顯示桌寵</strong>：隨時收起或恢復桌寵畫面</li>
        <li><strong>暫停 / 恢復鍵鼠偵測</strong>：暫時停止監聽鍵鼠動作</li>
        <li><strong>開啟 / 關閉滑鼠穿透</strong>：穿透點擊下方視窗，辦公遊戲零遮擋</li>
        <li><strong>重設位置 / 結束</strong>：一鍵歸位主螢幕右下角，或播放「踹桌下班」動畫後結束程式</li>
      </ul>
    </td>
  </tr>
</table>

> [!NOTE]
> **本機隱私與設定檔儲存**：其他視窗取得焦點時，所有鍵盤與滑鼠輸入仍由前景應用程式正常接收，桌寵僅在本機記憶體中使用動作事件驅動畫面動畫，不記錄也不上傳任何輸入內容。所有偏好設定與視窗座標自動儲存在 Windows `%APPDATA%\local.BUBU-YIER.app\desktop.json` 或 macOS `~/Library/Application Support/local.BUBU-YIER.desktop/desktop.json`。

---

<a id="quickstart"></a>

## 🛠️ 本機執行與打包安裝

前置環境：**Node.js 18+**、**Rust (`cargo`)**（僅桌面端建置需要；純瀏覽器預覽只需 Node.js）。

```bash
# 1. 安裝相依套件
npm install

# 2. 啟動桌面透明桌寵（Tauri v2 開發模式，預設使用 1420 連接埠）
npm run tauri:dev

# 或：僅在瀏覽器中快速預覽（與桌面開發模式共用 1420 連接埠）
npm run dev
```

### 打包 macOS 應用程式與 DMG 安裝映像檔

在 macOS 上執行：

```bash
npm run tauri:build
```

建置完成後，會在以下路徑產生 macOS 應用程式套件與 DMG 安裝映像檔：

```text
code/src-tauri/target/release/bundle/macos/BUBU-YIER.app
code/src-tauri/target/release/bundle/dmg/YIERBUBU_<版本>_<架構>.dmg
```

其中 `<架構>` 在 Apple Silicon 上為 `aarch64`，在 Intel Mac 上為 `x64`。

- 將 `BUBU-YIER.app` 拖入「應用程式」資料夾即可使用。
- 首次開啟背景全域鍵鼠同步時，請從選單列或右鍵點擊桌寵開啟「設定…」，在「全域鍵鼠同步」中點擊「請求授權」，並在系統設定的 **隱私權與安全性 → 輸入監控** 中允許 `BUBU-YIER`（如系統提示請重新開啟應用程式）。
- 本機建置使用臨時（ad-hoc）簽章且未經 Apple 公證，適合在本機使用；直接發佈給其他 Mac 會被 Gatekeeper 阻擋。
- 臨時簽章下，每次重新建置或升級後「輸入監控」授權都會失效：請在系統設定中移除舊的 `BUBU-YIER` 項目後重新授權，或執行 `tccutil reset ListenEvent local.BUBU-YIER.desktop`。

### 打包 Windows 標準安裝程式

```bash
npm run tauri:build
```

請在專案根目錄（`package.json` 所在的資料夾）執行。建置完成後，會自動把最新的 **NSIS 安裝檔** 複製到專案根目錄：

```text
BUBU-YIER-setup.exe
```

原始產物（檔名含版本與架構）仍保留在：

```text
code/src-tauri/target/release/bundle/nsis/
```

<details>
<summary>📦 <b>安裝、解除安裝與跨版本覆蓋升級說明</b></summary>

<br />

- 安裝檔會將程式安裝至獨立目錄，自動建立捷徑，並在 Windows「已安裝的應用程式」中註冊標準解除安裝項目。
- 後續版本升級只需更新版本號並重新執行 `npm run tauri:build`，直接執行新版安裝程式即可**覆蓋升級並完整保留使用者設定**（`%APPDATA%\local.BUBU-YIER.app\desktop.json`）。
- 如需驗證前端 TypeScript 與 Vite 建置產物，可單獨執行 `npm run build`。

</details>

---

## 🗂️ 專案結構

```text
BUBU-YIER/
├─ code/
│  ├─ src/            前端（TypeScript + Canvas）
│  │  ├─ scene/       場景繪圖（小熊、鍵盤、滑鼠、椅子）
│  │  ├─ idle/        待機動作（釣魚、補妝、伸懶腰、吹口哨、摳鼻子）
│  │  ├─ transitions/ 進場、下班、角色切換動畫
│  │  ├─ effects/     愛心、音符等粒子效果
│  │  ├─ interaction/ 揉頭、捏臉等互動
│  │  ├─ settings/    設定視窗
│  │  └─ menu/        右鍵選單
│  ├─ src-tauri/      Rust 後端（視窗、拖曳、貼貼感應、音樂節拍偵測、系統匣）
│  ├─ scripts/        打包後處理腳本
│  └─ *.html          三個視窗的入口頁
├─ docs/              README 用的展示圖
├─ dist/              前端打包輸出（自動產生）
└─ package.json       npm 指令（需在此資料夾執行）
```

---

## 📄 授權條款

本專案基於 [MIT License](./LICENSE) 開源釋出。