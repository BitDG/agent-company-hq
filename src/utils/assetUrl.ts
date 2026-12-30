// [静态资产相对路径解析] 兼容本地 Web (:4329)、Tauri 桌面端与 Paperclip 插件 /_plugins/<id>/ui/ 挂载路径
export function resolveAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL(clean, document.baseURI).toString();
    } catch {
      return `./${clean}`;
    }
  }
  return `./${clean}`;
}
