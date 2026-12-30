// [Paperclip 官方插件打包脚本] 将 Vite 统一产物 dist/ 与 paperclip/ 轻壳封装为可直接发 npm 或本地安装的纯净皮肤插件包
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(ROOT, 'dist');
const OUT_DIR = join(ROOT, 'dist-paperclip-plugin');

if (!existsSync(join(DIST_DIR, 'index.html'))) {
  console.error('[ERROR] 缺少前端构建产物 dist/index.html，请先运行 pnpm run build');
  process.exit(1);
}

const rootPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(join(OUT_DIR, 'paperclip'), { recursive: true });
mkdirSync(join(OUT_DIR, 'ui'), { recursive: true });

// 1. 复制完整前端构建产物（与 Web / opc.exe 100% 共享开罗 38F 画布与全部贴图）
cpSync(DIST_DIR, join(OUT_DIR, 'ui'), { recursive: true });

// 2. 复制 Paperclip 插件清单、零依赖 Worker 与 UI 槽位入口（ui/index.js）
cpSync(join(ROOT, 'paperclip', 'manifest.mjs'), join(OUT_DIR, 'paperclip', 'manifest.mjs'));
cpSync(join(ROOT, 'paperclip', 'worker.mjs'), join(OUT_DIR, 'paperclip', 'worker.mjs'));
cpSync(join(ROOT, 'paperclip', 'ui-entry.mjs'), join(OUT_DIR, 'ui', 'index.js'));

// 3. 复制专属插件 README 与双重开源许可证（代码 MIT + 美术素材仅限开源非商用）
const pluginReadme = join(ROOT, 'paperclip', 'README.md');
cpSync(existsSync(pluginReadme) ? pluginReadme : join(ROOT, 'README.md'), join(OUT_DIR, 'README.md'));
for (const licenseFile of ['LICENSE', 'LICENSE-ART.md']) {
  const srcPath = join(ROOT, licenseFile);
  if (!existsSync(srcPath)) {
    console.error(`[ERROR] 缺少必选授权文件: ${licenseFile}`);
    process.exit(1);
  }
  cpSync(srcPath, join(OUT_DIR, licenseFile));
}

// 4. 生成可安装、可直接 npm publish 的标准 Paperclip 插件 package.json（无作用域可用包名，零运行时依赖）
const pluginPkg = {
  name: 'paperclip-kairo-office',
  version: rootPkg.version || '1.0.0',
  description:
    '2.5D Kairosoft-style 38F skyscraper pixel office read-only status monitor plugin for Paperclip (Code: MIT; Art assets: open-source non-commercial only).',
  license: 'SEE LICENSE IN LICENSE',
  type: 'commonjs',
  author: 'BitDG',
  engines: {
    node: '>=18',
  },
  keywords: [
    'paperclip',
    'paperclip-plugin',
    'ai-agents',
    'pixel-art',
    'kairosoft',
    'virtual-office',
    'agent-dashboard',
    'agent-monitoring',
    'read-only',
  ],
  repository: {
    type: 'git',
    url: 'git+https://github.com/BitDG/agent-company-hq.git',
  },
  homepage: 'https://github.com/BitDG/agent-company-hq#readme',
  bugs: {
    url: 'https://github.com/BitDG/agent-company-hq/issues',
  },
  publishConfig: {
    access: 'public',
  },
  paperclipPlugin: {
    manifest: './paperclip/manifest.mjs',
    worker: './paperclip/worker.mjs',
    ui: './ui',
  },
  exports: {
    './manifest': './paperclip/manifest.mjs',
    './worker': './paperclip/worker.mjs',
    './ui': './ui/index.js',
  },
  files: ['paperclip', 'ui', 'README.md', 'LICENSE', 'LICENSE-ART.md'],
};

writeFileSync(join(OUT_DIR, 'package.json'), `${JSON.stringify(pluginPkg, null, 2)}\n`, 'utf8');

console.log(`[OK] Paperclip 皮肤插件包已生成: ${OUT_DIR}`);
console.log('     本地安装测试: npx paperclipai plugin install ./dist-paperclip-plugin');
console.log('     发布到 npm:   cd dist-paperclip-plugin && npm publish --access public');
