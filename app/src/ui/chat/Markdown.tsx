import { Fragment, type ReactNode } from 'react';

const ID = /\[([0-9A-HJKMNP-TV-Z]{26})\]/g;

/** Inline: **bold**, `code`, and record ids in [brackets] (hidden: the cards carry the links). */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let i = 0;
  const clean = text.replace(ID, '').replace(/\s+([.,;:])/g, '$1');
  for (const m of clean.matchAll(re)) {
    if (m.index! > last) out.push(clean.slice(last, m.index));
    const t = m[0];
    out.push(
      t.startsWith('**') ? (
        <strong key={`${key}-${i++}`} className="font-semibold text-foreground">
          {t.slice(2, -2)}
        </strong>
      ) : (
        <code key={`${key}-${i++}`} className="rounded bg-surface-3 px-1 py-px text-[0.92em]">
          {t.slice(1, -1)}
        </code>
      ),
    );
    last = m.index! + t.length;
  }
  if (last < clean.length) out.push(clean.slice(last));
  return out;
}

/** Small, safe Markdown subset for assistant text: paragraphs, bullet/numbered lists, headings, bold, code. */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) {
      const k = `p${blocks.length}`;
      blocks.push(
        <p key={k} className="m-0">
          {para.map((l, i) => (
            <Fragment key={i}>
              {i > 0 ? <br /> : null}
              {inline(l, `${k}-${i}`)}
            </Fragment>
          ))}
        </p>,
      );
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      const k = `l${blocks.length}`;
      const items = list.items.map((it, i) => <li key={i}>{inline(it, `${k}-${i}`)}</li>);
      blocks.push(
        list.ordered ? (
          <ol key={k} className="m-0 list-decimal space-y-0.5 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={k} className="m-0 list-disc space-y-0.5 pl-5 marker:text-faint-foreground">
            {items}
          </ul>
        ),
      );
      list = null;
    }
  };
  for (const line of lines) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const head = /^#{1,4}\s+(.*)$/.exec(line);
    if (bullet || num) {
      flushPara();
      const ordered = !!num;
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? num)![1]!);
    } else if (head) {
      flushPara();
      flushList();
      blocks.push(
        <p key={`h${blocks.length}`} className="m-0 font-semibold text-foreground">
          {inline(head[1]!, `h${blocks.length}`)}
        </p>,
      );
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return <div className="flex flex-col gap-2">{blocks}</div>;
}
