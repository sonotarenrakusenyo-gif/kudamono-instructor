#!/usr/bin/env node
/**
 * Export TEXTBOOK chapters 1–9 from js/content.js to Markdown for Gemini upload.
 * Usage: node scripts/export-textbook-markdown.mjs [outputPath]
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');
const DEFAULT_OUT =
  process.env.TEXTBOOK_EXPORT_PATH ||
  '/cursor/stores/self/docs/textbook-export-for-gemini.md';

const EXPORT_DATE = new Date().toISOString().slice(0, 10);

function loadTextbook() {
  const contentPath = path.join(REPO_ROOT, 'js/content.js');
  const code = fs.readFileSync(contentPath, 'utf8').replace(
    /^const TEXTBOOK =/m,
    'TEXTBOOK ='
  );
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${code}\n;`, sandbox, { filename: contentPath });
  if (!sandbox.TEXTBOOK) {
    throw new Error('Failed to load TEXTBOOK from js/content.js');
  }
  return sandbox.TEXTBOOK;
}

/** Inline HTML in strings → readable Markdown/plain text */
function htmlToMarkdown(html) {
  if (html == null || html === '') return '';
  let s = String(html);
  s = s.replace(/\r\n/g, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');
  s = s.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**');
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**');
  s = s.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*');
  s = s.replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*');
  s = s.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  s = s.replace(/<[^>]+>/g, '');
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
  return s.trim();
}

function mdTable(headers, rows) {
  const esc = (c) =>
    String(c ?? '')
      .replace(/\|/g, '\\|')
      .replace(/\n/g, ' ');
  const head = `| ${headers.map(esc).join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((row) => `| ${row.map(esc).join(' | ')} |`).join('\n');
  return [head, sep, body].join('\n');
}

function diagramSvgToMarkdown(svg) {
  if (!svg) return '';
  const lines = [];

  if (svg.includes('jam-triangle')) {
    const elements = [
      ...svg.matchAll(/<div class="jam-element (\w+)"[^>]*>([\s\S]*?)<\/div>/gi),
    ];
    for (const m of elements) {
      const label =
        m[1] === 'pectin'
          ? 'ペクチン'
          : m[1] === 'acid'
            ? '酸'
            : m[1] === 'sugar'
              ? '糖分'
              : m[1];
      lines.push(`- **${label}**: ${htmlToMarkdown(m[2])}`);
    }
    const center = svg.match(/<div class="jam-center"[^>]*>([\s\S]*?)<\/div>/i);
    if (center) lines.push(`- **ゲル化の条件**: ${htmlToMarkdown(center[1])}`);
    return lines.join('\n');
  }

  const h4Blocks = [
    ...svg.matchAll(
      /<h4[^>]*>([\s\S]*?)<\/h4>\s*<p[^>]*>([\s\S]*?)<\/p>\s*<ul>([\s\S]*?)<\/ul>/gi
    ),
  ];
  if (h4Blocks.length > 0) {
    for (const m of h4Blocks) {
      lines.push(`#### ${htmlToMarkdown(m[1])}`);
      lines.push(htmlToMarkdown(m[2]));
      const lis = [...m[3].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)];
      for (const li of lis) {
        lines.push(`- ${htmlToMarkdown(li[1])}`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  const h4 = [...svg.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/gi)];
  for (const m of h4) lines.push(`#### ${htmlToMarkdown(m[1])}`);
  const ps = [...svg.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
  for (const m of ps) {
    const t = htmlToMarkdown(m[1]);
    if (t) lines.push(t);
  }
  const uls = [...svg.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)];
  for (const ul of uls) {
    const lis = [...ul[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)];
    for (const li of lis) {
      lines.push(`- ${htmlToMarkdown(li[1])}`);
    }
  }
  if (lines.length === 0) return htmlToMarkdown(svg);
  return lines.join('\n');
}

function renderBlock(block) {
  const out = [];
  const push = (line = '') => {
    if (line !== '') out.push(line);
    else out.push('');
  };

  switch (block.type) {
    case 'lead':
      push(`> ${htmlToMarkdown(block.text)}`);
      break;
    case 'paragraph':
      push(htmlToMarkdown(block.text));
      break;
    case 'callout': {
      const variant = block.variant ? `（${block.variant}）` : '';
      push(`**【${block.title}】${variant}**`);
      push('');
      for (const line of htmlToMarkdown(block.text).split('\n')) {
        push(line);
      }
      break;
    }
    case 'compare':
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      for (const item of block.items || []) {
        push(`#### ${item.label}${item.sublabel ? ` — ${item.sublabel}` : ''}`);
        for (const p of item.points || []) {
          push(`- ${htmlToMarkdown(p)}`);
        }
        push('');
      }
      break;
    case 'table':
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      push(mdTable(block.headers || [], block.rows || []));
      push('');
      break;
    case 'nutritionCompare': {
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      const nutrients = block.nutrients || [];
      const nutLabels = nutrients.map((n) => n.label);
      const headers = ['品種', ...nutLabels, '備考'];
      const rows = (block.items || []).map((item) => {
        const vals = nutrients.map((n) => {
          const v = item[n.key];
          const unit = n.unit || '';
          return v != null ? `${v}${unit}` : '—';
        });
        return [item.label, ...vals, item.note ? htmlToMarkdown(item.note) : ''];
      });
      push(mdTable(headers, rows));
      push('');
      if (block.caption) {
        push(`*${htmlToMarkdown(block.caption)}*`);
        push('');
      }
      break;
    }
    case 'chart': {
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      const unit = block.unit || '';
      for (const item of block.items || []) {
        let line = `- **${item.label}**: ${item.value}${unit}`;
        if (item.note) line += ` — ${htmlToMarkdown(item.note)}`;
        push(line);
      }
      if (block.caption) {
        push('');
        push(`*${htmlToMarkdown(block.caption)}*`);
      }
      push('');
      break;
    }
    case 'tasteScale': {
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      const left = block.leftLabel || '酸っぱい';
      const right = block.rightLabel || '甘い';
      push(`**味スケール**: ${left} ←————————→ ${right}`);
      push('');
      const sorted = [...(block.items || [])].sort(
        (a, b) => Number(a.position) - Number(b.position)
      );
      for (const item of sorted) {
        const hint = item.hint ? `（${item.hint}）` : '';
        push(
          `- **${item.label}** … ${left}から${right}へ約 ${item.position}% 付近${hint}`
        );
      }
      if (block.caption) {
        push('');
        push(`*${htmlToMarkdown(block.caption)}*`);
      }
      push('');
      break;
    }
    case 'cards':
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      for (const card of block.items || []) {
        const icon = card.icon ? `${card.icon} ` : '';
        push(`#### ${icon}${card.title}`);
        for (const e of card.effects || []) {
          push(`- ${htmlToMarkdown(e)}`);
        }
        if (card.sources) {
          push(`- *出典*: ${htmlToMarkdown(card.sources)}`);
        }
        push('');
      }
      break;
    case 'timeline':
      for (let i = 0; i < (block.items || []).length; i++) {
        const item = block.items[i];
        push(`**${i + 1}. ${item.era}**`);
        push(htmlToMarkdown(item.content));
        push('');
      }
      break;
    case 'calendar': {
      push(`**季節**: ${block.season || ''}`);
      push('');
      for (const m of block.months || []) {
        push(`**${m.month}月**`);
        const fruits = (m.fruits || [])
          .map((f) => (typeof f === 'string' ? f : f.label))
          .join('、');
        if (fruits) push(`- ${fruits}`);
        if (m.continues?.length) {
          const cont = m.continues
            .map((n) => (typeof n === 'string' ? n : n.label))
            .join('、');
          push(`- 継続: ${cont}`);
        }
        push('');
      }
      break;
    }
    case 'ranking':
      if (block.caption) {
        push(`*${htmlToMarkdown(block.caption)}*`);
        push('');
      }
      for (const item of block.items || []) {
        push(`#### ${item.fruit}`);
        if (item.rank1) push(`- 🥇 1位: ${htmlToMarkdown(item.rank1)}`);
        if (item.rank2) push(`- 🥈 2位: ${htmlToMarkdown(item.rank2)}`);
        if (item.rank3) push(`- 🥉 3位: ${htmlToMarkdown(item.rank3)}`);
        if (item.varieties) push(`- 品種・補足: ${htmlToMarkdown(item.varieties)}`);
        if (item.link) {
          push(`- リンク: [${item.link.label}](${item.link.href})`);
        }
        push('');
      }
      break;
    case 'image': {
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      push(`*画像*: \`${block.src}\``);
      if (block.alt) push(`*代替テキスト（alt）*: ${block.alt}`);
      if (block.caption) push(`*キャプション*: ${htmlToMarkdown(block.caption)}`);
      push('');
      break;
    }
    case 'diagram':
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      push(diagramSvgToMarkdown(block.svg));
      push('');
      break;
    case 'list': {
      if (block.title) {
        push(`### ${block.title}`);
        push('');
      }
      const items = block.items || [];
      if (block.ordered) {
        items.forEach((item, i) => push(`${i + 1}. ${htmlToMarkdown(item)}`));
      } else {
        for (const item of items) {
          push(`- ${htmlToMarkdown(item)}`);
        }
      }
      push('');
      break;
    }
    default:
      push(`<!-- 未対応ブロック type=${block.type} -->`);
      push(JSON.stringify(block, null, 2));
      push('');
  }
  return out.join('\n');
}

function exportTextbook(textbook, maxChapter = 9) {
  const chapters = textbook.chapters.filter((ch) => ch.number <= maxChapter);
  const lines = [];

  lines.push('# 果物インストラクター認定試験対策テキスト — Gemini用エクスポート');
  lines.push('');
  lines.push('| 項目 | 内容 |');
  lines.push('| --- | --- |');
  lines.push('| 目的 | Geminiへアップロードし、この全文から問題集を作成する |');
  lines.push('| ソース | `/agent/repos/kudamono-instructor`（`js/content.js`） |');
  lines.push(`| エクスポート日 | ${EXPORT_DATE} |`);
  lines.push('| 備考 | **Gemini用：この全文から問題集を作成** |');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(`# ${textbook.title}`);
  lines.push('');
  lines.push(textbook.subtitle);
  lines.push('');

  for (const ch of chapters) {
    const badge = ch.badge ? ' ★' : '';
    lines.push(`# 第${ch.number}章 ${ch.icon || ''} ${ch.title}${badge}`);
    lines.push('');

    for (const sec of ch.sections) {
      lines.push(`## ${sec.title}`);
      if (sec.tags?.length) {
        lines.push('');
        lines.push(`**タグ**: ${sec.tags.map((t) => `\`${t}\``).join(' ')}`);
      }
      lines.push('');
      lines.push(`*セクションID*: \`${sec.id}\``);
      lines.push('');

      for (const block of sec.blocks || []) {
        lines.push(renderBlock(block));
      }
      lines.push('---');
      lines.push('');
    }
  }

  return { markdown: lines.join('\n'), chapters };
}

function main() {
  const outPath = process.argv[2] || DEFAULT_OUT;
  const textbook = loadTextbook();
  const { markdown, chapters } = exportTextbook(textbook, 9);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, markdown, 'utf8');

  const sectionCount = chapters.reduce((n, ch) => n + ch.sections.length, 0);
  const stats = {
    output: outPath,
    lines: markdown.split('\n').length,
    characters: [...markdown].length,
    chapters: chapters.length,
    sections: sectionCount,
  };

  console.log(JSON.stringify(stats, null, 2));
}

main();