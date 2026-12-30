import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// [前端构建配置] 采用相对资源根路径 base: './'，保证同一份 dist/ 产物可在本地 Web、Tauri 桌面端与 Paperclip 插件 /_plugins/<id>/ui/ 下零分叉渲染
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5179,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4329',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
