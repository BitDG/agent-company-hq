// [Paperclip 官方 UI 插件清单] 声明纯只读可视化槽位（侧边栏 + 38F 整页 + 首页实时小窗），绝不写数据、绝不抢入口
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export default {
  id: 'bitdg.paperclip-kairo-office',
  apiVersion: 1,
  version: pkg.version || '1.0.0',
  displayName: 'OPC · 38F 开罗观测台',
  description:
    '2.5D Kairosoft-style 38F skyscraper pixel office read-only status monitor for your Paperclip AI company. Strictly read-only (Code: MIT; Art assets: non-commercial open-source only).',
  author: pkg.author || 'BitDG',
  categories: ['ui'],
  capabilities: ['ui.sidebar.register', 'ui.page.register', 'ui.dashboardWidget.register'],
  entrypoints: {
    worker: './paperclip/worker.mjs',
    ui: './ui',
  },
  ui: {
    slots: [
      {
        type: 'sidebar',
        id: 'opc-kairo-sidebar',
        displayName: '38F 观测台',
        exportName: 'OpcSidebarLink',
      },
      {
        type: 'page',
        id: 'opc-kairo-page',
        displayName: 'OPC · 38F 开罗观测台',
        exportName: 'OpcOfficePage',
        routePath: 'opc-office',
      },
      {
        type: 'dashboardWidget',
        id: 'opc-kairo-widget',
        displayName: '38F 开罗实时办公室',
        exportName: 'OpcDashboardWidget',
      },
    ],
  },
};
