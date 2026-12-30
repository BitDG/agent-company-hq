import { Fragment, type ReactNode } from 'react';

interface MarkdownRendererProps {
  content: string;
  isJson?: boolean;
}

// [行内 Markdown 解析器] 零第三方依赖，支持加粗、斜体、删除线、行内代码与链接安全渲染
function renderInline(text: string): ReactNode[] {
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*]+\*|\[([^\]]+)\]\(([^)]+)\))/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    keyIdx += 1;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={keyIdx}
          className="rounded border border-kairo-border/30 bg-kairo-paper-warm px-1 py-0.5 font-mono text-[11px] font-bold text-kairo-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={keyIdx} className="font-black text-kairo-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={keyIdx} className="text-kairo-ink-soft line-through">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={keyIdx} className="italic text-kairo-ink">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('[')) {
      const label = match[2] ?? token;
      const href = match[3] ?? '';
      const isHttp = /^https?:\/\//i.test(href);
      if (isHttp) {
        nodes.push(
          <a
            key={keyIdx}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-bold text-kairo-codex underline decoration-kairo-codex/50 hover:decoration-kairo-codex"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(
          <span
            key={keyIdx}
            title={href}
            className="rounded bg-kairo-codex-soft px-1 py-0.5 font-semibold text-kairo-codex"
          >
            {label}
          </span>,
        );
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

// [JSON 语法轻量美化] 用于清晰展示 FREEZE_REGISTRY.json 与 checklist.json
function JsonPrettyView({ content }: { content: string }) {
  let formatted = content;
  try {
    formatted = JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    formatted = content;
  }
  return (
    <pre className="overflow-x-auto rounded-lg border-2 border-kairo-border bg-kairo-ink p-3.5 font-mono text-[11.5px] leading-relaxed text-kairo-cream">
      {formatted}
    </pre>
  );
}

// [开罗羊皮纸风 Markdown 渲染器] 支持标题、GFM 表格、引用块、代码块、列表、分割线与行内样式
export function MarkdownRenderer({ content, isJson = false }: MarkdownRendererProps) {
  if (isJson) {
    return <JsonPrettyView content={content} />;
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 跳过空行与 HTML 注释锚点
    if (!trimmed || /^<!--.*-->$/.test(trimmed)) {
      i += 1;
      continue;
    }

    // 1. 围栏代码块
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // 跳过结束 ```
      blockKey += 1;
      blocks.push(
        <div key={blockKey} className="my-2.5 overflow-hidden rounded-lg border-2 border-kairo-border">
          {lang && (
            <div className="border-b border-kairo-border bg-kairo-paper-warm px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-kairo-ink-soft">
              {lang}
            </div>
          )}
          <pre className="overflow-x-auto bg-kairo-ink p-3 font-mono text-[11.5px] leading-relaxed text-kairo-cream">
            {codeLines.join('\n')}
          </pre>
        </div>,
      );
      continue;
    }

    // 2. 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blockKey += 1;
      blocks.push(<hr key={blockKey} className="my-3 border-t-2 border-dashed border-kairo-paper-warm" />);
      i += 1;
      continue;
    }

    // 3. 标题 (# / ## / ### / ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = headingMatch[2];
      blockKey += 1;
      if (level === 1) {
        blocks.push(
          <h1
            key={blockKey}
            className="mb-2.5 border-b-2 border-kairo-border pb-1.5 text-base font-black text-kairo-ink"
          >
            {renderInline(body)}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2
            key={blockKey}
            className="mt-4 mb-2 flex items-center gap-1.5 border-l-4 border-kairo-gold pl-2 text-sm font-black text-kairo-ink"
          >
            {renderInline(body)}
          </h2>,
        );
      } else {
        blocks.push(
          <h3 key={blockKey} className="mt-3 mb-1 text-xs font-black text-kairo-ink">
            {renderInline(body)}
          </h3>,
        );
      }
      i += 1;
      continue;
    }

    // 4. GFM 表格
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blockKey += 1;
      blocks.push(
        <div key={blockKey} className="my-2.5 overflow-x-auto rounded-lg border-2 border-kairo-border">
          <table className="w-full border-collapse text-left text-[11.5px]">
            <thead>
              <tr className="border-b-2 border-kairo-border bg-kairo-paper-warm">
                {headers.map((h, idx) => (
                  <th key={idx} className="px-2.5 py-1.5 font-black text-kairo-ink">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className={`border-b border-kairo-border/25 last:border-b-0 ${
                    rIdx % 2 === 0 ? 'bg-kairo-cream' : 'bg-kairo-paper'
                  }`}
                >
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 align-top text-kairo-ink">
                      {renderInline(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // 5. 引用块 (>)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blockKey += 1;
      blocks.push(
        <blockquote
          key={blockKey}
          className="my-2 rounded-r-md border-l-4 border-kairo-codex bg-kairo-codex-soft/60 px-3 py-2 text-xs leading-relaxed text-kairo-ink"
        >
          {quoteLines.map((ql, idx) => (
            <div key={idx}>{renderInline(ql)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    // 6. 无序 / 有序列表
    if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
      const isOrdered = /^\d+\.\s+/.test(trimmed);
      const listItems: string[] = [];
      while (i < lines.length && /^(\s*)([-*+]|\d+\.)\s+/.test(lines[i])) {
        listItems.push(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ''));
        i += 1;
      }
      blockKey += 1;
      const ListTag = isOrdered ? 'ol' : 'ul';
      blocks.push(
        <ListTag
          key={blockKey}
          className={`my-2 space-y-1 pl-5 text-xs leading-relaxed text-kairo-ink ${
            isOrdered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {listItems.map((item, idx) => {
            const checked = /^\[[xX]\]\s+/.exec(item);
            const unchecked = /^\[\s\]\s+/.exec(item);
            if (checked || unchecked) {
              const label = item.replace(/^\[.?\]\s+/, '');
              return (
                <li key={idx} className="list-none -ml-4 flex items-start gap-1.5">
                  <span
                    className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border border-kairo-border text-[9px] font-black ${
                      checked ? 'bg-kairo-mint text-kairo-cream' : 'bg-kairo-cream text-kairo-ink'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                  <span>{renderInline(label)}</span>
                </li>
              );
            }
            return <li key={idx}>{renderInline(item)}</li>;
          })}
        </ListTag>,
      );
      continue;
    }

    // 7. 普通段落（合并相邻非结构行）
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|```|>|[-*+]\s+|\d+\.\s+|---|\*\*\*|<!--)/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blockKey += 1;
    blocks.push(
      <p key={blockKey} className="my-1.5 text-xs leading-relaxed text-kairo-ink">
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <article className="select-text">{blocks}</article>;
}
