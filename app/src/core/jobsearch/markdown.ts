/**
 * Résumé Markdown → HTML (DECISIONS §30). A small, dependency-free renderer for the subset résumés use:
 * headings, paragraphs, bullet and numbered lists (nested by indentation), bold, italic, inline code, links,
 * horizontal rules and hard line breaks. All text is HTML-escaped; raw HTML in the source is shown as text, and
 * only http(s)/mailto/tel links are kept. The page template is print-ready (A4, one-page friendly).
 */

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(u)) return u;
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(u)) return `https://${u}`;
  return null;
}

/** Inline markup on already-unescaped text. */
export function inline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `@@C${codes.length - 1}@@`;
  });
  const links: string[] = [];
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) => {
    const href = safeHref(url);
    links.push(href ? `<a href="${esc(href)}">${inline(label)}</a>` : esc(m));
    return `@@L${links.length - 1}@@`;
  });
  s = esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
  return s
    .replace(/@@L(\d+)@@/g, (_, i: string) => links[Number(i)]!)
    .replace(/@@C(\d+)@@/g, (_, i: string) => codes[Number(i)]!);
}

interface ListFrame {
  type: 'ul' | 'ol';
  indent: number;
}

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  const lists: ListFrame[] = [];
  let liOpen = false;

  const flushPara = () => {
    if (!para.length) return;
    const html = para
      .map((l, i) =>
        i < para.length - 1 && /\s{2,}$/.test(l) ? `${inline(l.trimEnd())}<br>` : inline(l.trim()),
      )
      .join(' ');
    if (lists.length) out.push(html);
    else out.push(`<p>${html}</p>`);
    para = [];
  };
  const closeLists = (toIndent = -1) => {
    while (lists.length && lists[lists.length - 1]!.indent > toIndent) {
      if (liOpen) out.push('</li>');
      out.push(`</${lists.pop()!.type}>`);
      liOpen = lists.length > 0;
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    ');
    if (!line.trim()) {
      flushPara();
      continue;
    }
    const heading = /^(#{1,4})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushPara();
      closeLists();
      const n = heading[1]!.length;
      out.push(`<h${n}>${inline(heading[2]!)}</h${n}>`);
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushPara();
      closeLists();
      out.push('<hr>');
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushPara();
      const indent = item[1]!.length;
      const type: ListFrame['type'] = /\d/.test(item[2]!) ? 'ol' : 'ul';
      const top = lists[lists.length - 1];
      if (!top || indent > top.indent) {
        out.push(`<${type}>`);
        lists.push({ type, indent });
      } else {
        closeLists(indent);
        const cur = lists[lists.length - 1];
        if (!cur || cur.type !== type) {
          if (cur && cur.indent === indent) closeLists(indent - 1);
          out.push(`<${type}>`);
          lists.push({ type, indent });
        } else if (liOpen) out.push('</li>');
      }
      out.push(`<li>${inline(item[3]!)}`);
      liOpen = true;
      continue;
    }
    if (lists.length && /^\s+/.test(line)) {
      para.push(line);
      continue;
    }
    closeLists();
    para.push(line);
  }
  flushPara();
  closeLists();
  return out.join('\n');
}

const CSS = `
@page { size: A4; margin: 14mm 15mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #1c1c1c; }
body { font: 10.3pt/1.38 -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; }
h1 { font-size: 20pt; margin: 0 0 2pt; letter-spacing: -0.2pt; }
h1 + p { margin-top: 0; color: #444; }
h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: 0.6pt; margin: 11pt 0 4pt;
  padding-bottom: 2pt; border-bottom: 0.8pt solid #bbb; }
h3 { font-size: 10.6pt; margin: 7pt 0 1pt; }
h4 { font-size: 10pt; margin: 5pt 0 1pt; color: #444; font-weight: 600; }
p { margin: 2pt 0 4pt; }
ul, ol { margin: 2pt 0 4pt; padding-left: 14pt; }
li { margin: 0 0 1.5pt; }
li > ul, li > ol { margin: 1pt 0; }
a { color: inherit; text-decoration: none; border-bottom: 0.5pt solid #999; }
code { font: 9.5pt ui-monospace, Menlo, monospace; }
hr { border: 0; border-top: 0.8pt solid #ccc; margin: 8pt 0; }
h2, h3 { break-after: avoid; }
li, p { break-inside: avoid; }
`;

/** Full HTML page for printing a résumé or cover letter (no scripts, no remote loads). */
export function renderResumeHtml(markdown: string, title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(title)}</title>
<style>${CSS}</style></head>
<body><main>
${markdownToHtml(markdown)}
</main></body></html>`;
}
