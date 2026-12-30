// [Paperclip 插件前端挂载入口] 纯 ESM 零构建依赖；Paperclip 宿主自动提供 react，
// 实际 38F 办公室画布由同目录构建产物 ui/index.html?embed=paperclip 完整承接，确保美术与样式 100% 隔离统一
import React from 'react';

const h = React.createElement;
const PLUGIN_KEY = 'bitdg.paperclip-kairo-office';
const ROUTE = 'opc-office';

let cachedPluginIdPromise = null;
function resolvePluginId() {
  if (!cachedPluginIdPromise) {
    cachedPluginIdPromise = fetch('/api/plugins/ui-contributions', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        const hit = Array.isArray(list) ? list.find((p) => p && p.pluginKey === PLUGIN_KEY) : null;
        return (hit && hit.pluginId) || PLUGIN_KEY;
      })
      .catch(() => PLUGIN_KEY);
  }
  return cachedPluginIdPromise;
}

function resolveCompanyPrefix(context) {
  if (context && context.companyPrefix) return context.companyPrefix;
  if (typeof window === 'undefined') return '';
  const first = window.location.pathname.split('/')[1] || '';
  if (!first || first.startsWith('_') || first === 'api' || first.toLowerCase() === ROUTE) {
    return '';
  }
  return decodeURIComponent(first);
}

function buildPageHref(context) {
  const prefix = resolveCompanyPrefix(context);
  return prefix ? `/${encodeURIComponent(prefix)}/${ROUTE}` : `/${ROUTE}`;
}

function buildOfficeIframeUrl(pluginId, context, extraParams) {
  const q = new URLSearchParams({ embed: 'paperclip' });
  const company = context && (context.companyId || context.companyPrefix);
  if (company) q.set('company', String(company));
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      q.set(k, String(v));
    }
  }
  return `/_plugins/${encodeURIComponent(pluginId)}/ui/index.html?${q.toString()}`;
}

function officeBuildingIcon() {
  return h(
    'svg',
    {
      className: 'h-4 w-4 shrink-0',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
    },
    h('rect', { x: 4, y: 3, width: 16, height: 18, rx: 2 }),
    h('path', { d: 'M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M9 21v-3h6v3' }),
  );
}

// [槽位 1] 侧边栏入口链接
export function OpcSidebarLink({ context }) {
  const href = buildPageHref(context);
  const active = typeof window !== 'undefined' && window.location.pathname.startsWith(href);
  return h(
    'a',
    {
      href,
      'aria-current': active ? 'page' : undefined,
      className:
        'flex items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors ' +
        (active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
          : 'text-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'),
      style: { textDecoration: 'none' },
    },
    h('span', { className: 'relative shrink-0' }, officeBuildingIcon()),
    h('span', { className: 'flex-1 truncate' }, '38F 开罗观测台'),
  );
}

// [槽位 2] Paperclip 侧边栏整页视图（完整 38F 城市全景 + 顶部副屏全屏打开外链）
export function OpcOfficePage({ context }) {
  const [pluginId, setPluginId] = React.useState(PLUGIN_KEY);

  React.useEffect(() => {
    let alive = true;
    resolvePluginId().then((id) => {
      if (alive) setPluginId(id);
    });
    return () => {
      alive = false;
    };
  }, []);

  const iframeUrl = buildOfficeIframeUrl(pluginId, context);

  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: 'calc(100vh - 56px)',
        minHeight: '560px',
        background: '#d8edfb',
        borderRadius: '10px',
        overflow: 'hidden',
        border: '2px solid #3b2618',
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: '#f7efd8',
          borderBottom: '2px solid #3b2618',
          color: '#3b2618',
          fontSize: '12px',
          fontWeight: 700,
        },
      },
      h('span', null, 'OPC · 38F 开罗观测台（严格只读状态检查 · 绝不抢占 AI 入口）'),
      h(
        'a',
        {
          href: iframeUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: {
            padding: '2px 10px',
            borderRadius: '6px',
            border: '2px solid #3b2618',
            background: '#f5b726',
            color: '#3b2618',
            textDecoration: 'none',
            fontWeight: 800,
            fontSize: '11px',
          },
          title: '在独立新标签页全屏打开（适合放到第二块副屏常驻观测）',
        },
        '副屏全屏打开 ↗',
      ),
    ),
    h('iframe', {
      src: iframeUrl,
      title: 'OPC · 38F 开罗观测台',
      style: {
        width: '100%',
        flex: '1 1 auto',
        border: '0',
        display: 'block',
      },
    }),
  );
}

// [槽位 3] Paperclip Dashboard 首页迷你 38F 实时缩略窗
export function OpcDashboardWidget({ context }) {
  const [pluginId, setPluginId] = React.useState(PLUGIN_KEY);

  React.useEffect(() => {
    let alive = true;
    resolvePluginId().then((id) => {
      if (alive) setPluginId(id);
    });
    return () => {
      alive = false;
    };
  }, []);

  const compactUrl = buildOfficeIframeUrl(pluginId, context, { widget: '1' });
  const pageHref = buildPageHref(context);

  return h(
    'div',
    {
      style: {
        borderRadius: '10px',
        overflow: 'hidden',
        border: '2px solid #3b2618',
        background: '#f7efd8',
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 10px',
          borderBottom: '2px solid #3b2618',
          color: '#3b2618',
          fontSize: '12px',
          fontWeight: 800,
        },
      },
      h('span', null, 'OPC · 38F 开罗实时观测'),
      h(
        'a',
        {
          href: pageHref,
          style: {
            padding: '2px 8px',
            borderRadius: '5px',
            border: '1.5px solid #3b2618',
            background: '#f5b726',
            color: '#3b2618',
            textDecoration: 'none',
            fontSize: '11px',
            fontWeight: 800,
          },
        },
        '进入整页 38F →',
      ),
    ),
    h('iframe', {
      src: compactUrl,
      title: 'OPC · 38F 实时小窗',
      style: {
        width: '100%',
        height: '300px',
        border: '0',
        display: 'block',
      },
    }),
  );
}
