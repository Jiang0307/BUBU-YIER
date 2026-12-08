import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// 前端原始碼都放在 code/；打包輸出仍是專案根目錄的 dist/（Tauri 的 frontendDist 指向它）。
const codeDir = resolve(__dirname, 'code');

export default defineConfig({
  root: codeDir,
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: [
        resolve(codeDir, 'index.html'),
        resolve(codeDir, 'settings.html'),
        resolve(codeDir, 'pet-menu.html'),
      ],
    },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/KuroCat/**', '**/study/**'],
    },
  },
});
