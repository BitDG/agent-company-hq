// [AI 品牌矢量图标 React 组件] 供引擎监控、员工档案、悬停浮卡、Skill/MCP 抽屉与接入中心统一复用

import { useId, useMemo } from 'react';
import {
  AI_BRAND_REGISTRY,
  resolveModelAiBrand,
  resolvePrimaryAiBrand,
  type AiBrandId,
  type AiBrandMeta,
} from '../engine/aiBrandIcons';
import type { EngineId } from '../types/hq';

interface AiBrandIconProps {
  brandId?: AiBrandId;
  engine?: EngineId | null;
  model?: string | null;
  size?: number;
  framed?: boolean;
  className?: string;
  title?: string;
}

function resolveIconMeta(brandId?: AiBrandId, engine?: EngineId | null, model?: string | null): AiBrandMeta {
  if (brandId && AI_BRAND_REGISTRY[brandId]) {
    return AI_BRAND_REGISTRY[brandId];
  }
  if (engine) {
    return resolvePrimaryAiBrand(engine, model);
  }
  const fromModel = resolveModelAiBrand(model);
  if (fromModel) {
    return AI_BRAND_REGISTRY[fromModel];
  }
  return AI_BRAND_REGISTRY.codex;
}

// 为内联 SVG <linearGradient id="..."> 注入实例唯一前缀，避免多个同款图标共存或隐藏时渐变引用失效
function scopeSvgIds(svgBody: string, prefix: string): string {
  if (!svgBody.includes('id="')) return svgBody;
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  return svgBody
    .replace(/id="([^"]+)"/g, `id="${safePrefix}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${safePrefix}-$1)`);
}

export function AiBrandIcon({
  brandId,
  engine,
  model,
  size = 16,
  framed = true,
  className = '',
  title,
}: AiBrandIconProps) {
  const uid = useId();
  const meta = resolveIconMeta(brandId, engine, model);
  const svgSize = framed ? Math.max(10, Math.round(size * 0.74)) : size;
  const scopedSvg = useMemo(() => scopeSvgIds(meta.svgBody, uid), [meta.svgBody, uid]);

  if (!framed) {
    return (
      <span
        title={title ?? `${meta.name} (${meta.vendor})`}
        aria-label={meta.name}
        className={`inline-flex shrink-0 items-center justify-center ${className}`}
        style={{ width: size, height: size }}
      >
        <svg
          width={svgSize}
          height={svgSize}
          viewBox="0 0 24 24"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: scopedSvg }}
        />
      </span>
    );
  }

  return (
    <span
      title={title ?? `${meta.name} (${meta.vendor})`}
      aria-label={meta.name}
      className={`inline-flex shrink-0 items-center justify-center rounded-[5px] border border-kairo-border/75 shadow-[0_1px_0_rgba(59,38,24,0.28)] ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: meta.badgeBg,
        boxShadow: `inset 0 0 0 1px ${meta.accent}44`,
      }}
    >
      <svg
        width={svgSize}
        height={svgSize}
        viewBox="0 0 24 24"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: scopedSvg }}
      />
    </span>
  );
}
