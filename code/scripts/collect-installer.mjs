// tauri build 結束後，把最新的 NSIS 安裝檔複製到專案根目錄，並去掉檔名裡的版本與架構。
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const nsisDir = join(root, 'code', 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const outputName = 'BUBU-YIER-setup.exe';
const destination = join(root, outputName);

if (!existsSync(nsisDir)) {
  console.error(`找不到安裝檔資料夾：${nsisDir}`);
  process.exit(1);
}

const installers = readdirSync(nsisDir)
  .filter((name) => name.endsWith('-setup.exe'))
  .map((name) => ({ name, time: statSync(join(nsisDir, name)).mtimeMs }))
  .sort((a, b) => b.time - a.time);

if (installers.length === 0) {
  console.error(`在 ${nsisDir} 找不到 *-setup.exe`);
  process.exit(1);
}

const source = join(nsisDir, installers[0].name);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// 剛產生的安裝檔常會被防毒軟體或 makensis 短暫鎖住（EBUSY），所以多試幾次。
const attempts = 30;
for (let i = 1; i <= attempts; i += 1) {
  try {
    copyFileSync(source, destination);
    console.log(`安裝檔已複製到：${destination}`);
    process.exit(0);
  } catch (error) {
    const busy = error && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code);
    if (!busy) throw error;
    if (i === attempts) {
      console.error(
        `複製失敗：檔案持續被占用（${error.code}）。\n` +
          `請確認 ${outputName} 沒有正在執行或被開啟（例如安裝程式還開著），` +
          `關閉後再執行一次：node code/scripts/collect-installer.mjs\n` +
          `原始安裝檔仍在：${source}`,
      );
      process.exit(1);
    }
    sleep(1000);
  }
}
