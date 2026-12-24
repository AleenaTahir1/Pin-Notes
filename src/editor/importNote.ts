import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { saveImageBytes } from './saveImage';

// Notes list → Open file: turn a .pdf / .docx / .html / .md / .txt file into a new note.
// Rust (src-tauri/src/import.rs) reads the file; files Pin Notes saved carry the note
// inside them and come back as Markdown. Word documents and other web pages are
// converted here. Also: renaming a note from the list.

interface Imported {
  kind: 'markdown' | 'html' | 'docx';
  text: string;
  data: string;
}

export const OPEN_EXTENSIONS = ['pdf', 'docx', 'html', 'htm', 'md', 'markdown', 'txt'];

/** Ask for a file and make a note from it. Returns false if cancelled. */
export async function openFileAsNote(): Promise<boolean> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Notes', extensions: OPEN_EXTENSIONS }],
  });
  if (!path || Array.isArray(path)) return false;
  const res = await invoke<Imported>('import_file', { path });
  let content: string;
  if (res.kind === 'html') content = await htmlToMarkdown(res.text);
  else if (res.kind === 'docx') content = await docxToMarkdown(res.data);
  else content = res.text;
  await invoke('create_note', { content: content.trim() ? content : null });
  return true;
}

// ---------- pictures ----------

function bytesFromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function storeDataUrl(src: string): Promise<string | null> {
  const m = /^data:image\/(\w+)(?:\+xml)?;base64,(.*)$/s.exec(src);
  if (!m) return null;
  try {
    return await saveImageBytes(bytesFromBase64(m[2]), m[1].replace('jpeg', 'jpg'));
  } catch {
    return null;
  }
}

// ---------- web pages ----------

const HL_BY_HEX: Record<string, string> = {
  fff59d: '', f8bbd9: '{pink}', c8e6c9: '{green}', bbdefb: '{blue}', e1bee7: '{purple}',
};

function markColor(el: Element): string {
  const bg = (el as HTMLElement).style?.background || (el as HTMLElement).style?.backgroundColor || '';
  const hex = /#([0-9a-f]{6})/i.exec(bg)?.[1]?.toLowerCase();
  if (hex && hex in HL_BY_HEX) return HL_BY_HEX[hex];
  const rgb = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(bg);
  if (rgb) {
    const h = rgb.slice(1, 4).map((n) => (+n).toString(16).padStart(2, '0')).join('');
    if (h in HL_BY_HEX) return HL_BY_HEX[h];
  }
  return '';
}

async function inlineMd(node: Node): Promise<string> {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (['script', 'style', 'head', 'title', 'noscript', 'template'].includes(tag)) return '';
  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const src = el.getAttribute('src') ?? '';
    const alt = (el.getAttribute('alt') ?? '').replace(/[[\]]/g, '');
    const stored = await storeDataUrl(src);
    if (stored) return `\n![${alt === 'Image' ? '' : alt}](${stored})\n`;
    return /^https?:/.test(src) ? `\n![${alt}](${src})\n` : '';
  }
  if (tag === 'input' && el.getAttribute('type') === 'checkbox') return '';
  let inner = '';
  for (const child of Array.from(el.childNodes)) inner += await inlineMd(child);
  // Marks hug the text; spaces around it stay outside.
  const around = (open: string, close = open) =>
    inner.trim() ? `${/^\s*/.exec(inner)![0]}${open}${inner.trim()}${close}${/\s*$/.exec(inner)![0]}` : inner;
  const wrap = (mark: string) => around(mark);
  switch (tag) {
    case 'strong':
    case 'b':
      return wrap('**');
    case 'em':
    case 'i':
      return wrap('*');
    case 's':
    case 'del':
    case 'strike':
      return wrap('~~');
    case 'code':
      return around('`');
    case 'mark':
      return around(`==${markColor(el)}`, '==');
    default:
      return inner;
  }
}

const BLOCKS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'tr', 'figure', 'body']);

async function blockMd(el: Element, out: string[], depth = 0): Promise<void> {
  const tag = el.tagName.toLowerCase();
  if (['script', 'style', 'head', 'noscript', 'template', 'nav'].includes(tag)) return;
  if (tag === 'footer' && /Saved from Pin Notes/.test(el.textContent ?? '')) return;
  const clean = (s: string) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  if (/^h[1-6]$/.test(tag)) {
    out.push(`${'#'.repeat(+tag[1])} ${clean(await inlineMd(el))}`);
    return;
  }
  if (tag === 'li') {
    const box = el.querySelector(':scope > input[type=checkbox]') as HTMLInputElement | null;
    let text = clean(await inlineMd(el));
    let task: string | null = box ? (box.checked || box.hasAttribute('checked') ? 'x' : ' ') : null;
    // Pin Notes web pages show tasks as ☐ / ☑ (and strike done ones).
    const sym = /^([☐☑✓✔])\s*/.exec(text);
    if (sym) {
      task = sym[1] === '☐' ? ' ' : 'x';
      text = text.slice(sym[0].length).replace(/^~~(.*)~~$/, '$1');
    }
    const indent = '  '.repeat(depth);
    out.push(task !== null ? `${indent}- [${task}] ${text}` : `${indent}- ${text}`);
    return;
  }
  if (tag === 'ul' || tag === 'ol') {
    for (const li of Array.from(el.children)) {
      if (li.tagName.toLowerCase() === 'li') {
        // Text of this item without its nested lists, then the nested lists one level in.
        const copy = li.cloneNode(true) as Element;
        copy.querySelectorAll('ul, ol').forEach((n) => n.remove());
        await blockMd(copy, out, depth);
        for (const sub of Array.from(li.querySelectorAll(':scope > ul, :scope > ol'))) await blockMd(sub, out, depth + 1);
      }
    }
    return;
  }
  if (tag === 'blockquote') {
    for (const line of clean(await inlineMd(el)).split('\n')) out.push(`> ${line}`);
    return;
  }
  if (tag === 'pre') {
    for (const line of (el.textContent ?? '').split('\n')) out.push(line);
    return;
  }
  if (tag === 'tr') {
    const cells = await Promise.all(Array.from(el.children).map(async (c) => clean(await inlineMd(c))));
    out.push(cells.join(' | '));
    return;
  }
  // Containers: blocks inside become their own lines; loose inline content becomes a line.
  const hasBlocks = Array.from(el.children).some((c) => BLOCKS.has(c.tagName.toLowerCase()) || c.tagName.toLowerCase() === 'tbody');
  if (!hasBlocks) {
    const text = clean(await inlineMd(el));
    if (text) out.push(...text.split('\n'));
    else if (tag === 'p' || tag === 'div') out.push('');
    return;
  }
  let loose = '';
  const flush = () => {
    const t = clean(loose);
    if (t) out.push(...t.split('\n'));
    loose = '';
  };
  for (const child of Array.from(el.childNodes)) {
    const ctag = child.nodeType === Node.ELEMENT_NODE ? (child as Element).tagName.toLowerCase() : '';
    if (ctag && (BLOCKS.has(ctag) || ctag === 'tbody' || ctag === 'thead')) {
      flush();
      await blockMd(child as Element, out, depth);
    } else {
      loose += await inlineMd(child);
    }
  }
  flush();
}

/** A web page as a note (headings, lists, checkboxes, quotes, highlights, pictures). */
export async function htmlToMarkdown(html: string): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.querySelector('main.note') ?? doc.querySelector('main, article') ?? doc.body;
  const out: string[] = [];
  if (root) await blockMd(root, out);
  return tidy(out);
}

function tidy(lines: string[]): string {
  const out: string[] = [];
  for (const l of lines.map((l) => l.replace(/\s+$/, ''))) {
    if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

// ---------- Word documents ----------

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const kids = (el: Element, name: string) => Array.from(el.children).filter((c) => c.localName === name);
const kid = (el: Element | undefined, name: string) => (el ? kids(el, name)[0] : undefined);
const wval = (el: Element | undefined) => el?.getAttributeNS(W, 'val') ?? el?.getAttribute('w:val') ?? null;
const isOn = (el: Element | undefined) => !!el && !['0', 'false', 'none'].includes(wval(el) ?? 'true');

const WORD_HL: Record<string, string> = { yellow: '', magenta: '{pink}', green: '{green}', brightGreen: '{green}', cyan: '{blue}', blue: '{blue}', darkMagenta: '{purple}' };

/** A Word document as a note (headings, bullets, checkboxes, bold/italic, highlights, pictures). */
export async function docxToMarkdown(base64: string): Promise<string> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(base64, { base64: true });
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This Word file has no text');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');

  const rels = new Map<string, string>();
  const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string');
  if (relsXml) {
    const r = new DOMParser().parseFromString(relsXml, 'application/xml');
    for (const rel of Array.from(r.getElementsByTagName('Relationship'))) {
      rels.set(rel.getAttribute('Id') ?? '', rel.getAttribute('Target') ?? '');
    }
  }
  const picture = async (id: string): Promise<string | null> => {
    const target = rels.get(id);
    if (!target) return null;
    const file = zip.file(`word/${target.replace(/^\/?word\//, '').replace(/^\//, '')}`);
    if (!file) return null;
    const ext = (target.split('.').pop() ?? 'png').toLowerCase().replace('jpeg', 'jpg');
    if (!['png', 'jpg', 'gif', 'bmp', 'webp'].includes(ext)) return null;
    try {
      return await saveImageBytes(await file.async('uint8array'), ext);
    } catch {
      return null;
    }
  };

  const runText = async (r: Element): Promise<string> => {
    let text = '';
    for (const c of Array.from(r.children)) {
      if (c.localName === 't') text += c.textContent ?? '';
      else if (c.localName === 'tab') text += '\t';
      else if (c.localName === 'br' || c.localName === 'cr') text += '\n';
      else if (c.localName === 'drawing' || c.localName === 'pict') {
        const blip = c.getElementsByTagNameNS('*', 'blip')[0] ?? c.getElementsByTagNameNS('*', 'imagedata')[0];
        const id = blip?.getAttributeNS(R, 'embed') || blip?.getAttributeNS(R, 'id') || blip?.getAttribute('r:embed') || blip?.getAttribute('r:id');
        const path = id ? await picture(id) : null;
        if (path) text += `\n![](${path})\n`;
      }
    }
    if (!text.trim() || text.includes('![](')) return text;
    const pr = kid(r, 'rPr');
    let out = text;
    const lead = /^\s*/.exec(out)?.[0] ?? '';
    const trail = /\s*$/.exec(out)?.[0] ?? '';
    out = out.trim();
    if (isOn(kid(pr, 'b'))) out = `**${out}**`;
    if (isOn(kid(pr, 'i'))) out = `*${out}*`;
    if (isOn(kid(pr, 'strike'))) out = `~~${out}~~`;
    const hl = wval(kid(pr, 'highlight'));
    const shd = kid(pr, 'shd')?.getAttributeNS(W, 'fill')?.toLowerCase();
    if (hl && hl !== 'none') out = `==${WORD_HL[hl] ?? ''}${out}==`;
    else if (shd && shd in HL_BY_HEX) out = `==${HL_BY_HEX[shd]}${out}==`;
    return lead + out + trail;
  };

  const paraText = async (p: Element): Promise<string> => {
    let text = '';
    for (const c of Array.from(p.children)) {
      if (c.localName === 'r') text += await runText(c);
      else if (c.localName === 'hyperlink' || c.localName === 'ins' || c.localName === 'smartTag') {
        for (const r of kids(c, 'r')) text += await runText(r);
      }
    }
    return text.replace(/\*\*\*\*/g, '').replace(/~~~~/g, '');
  };

  const out: string[] = [];
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  for (const block of body ? Array.from(body.children) : []) {
    if (block.localName === 'tbl') {
      for (const tr of block.getElementsByTagNameNS(W, 'tr')) {
        const cells: string[] = [];
        for (const tc of kids(tr, 'tc')) {
          const parts = await Promise.all(kids(tc, 'p').map(paraText));
          cells.push(parts.join(' ').trim());
        }
        out.push(cells.join(' | '));
      }
      continue;
    }
    if (block.localName !== 'p') continue;
    const pPr = kid(block, 'pPr');
    const style = wval(kid(pPr, 'pStyle')) ?? '';
    const numPr = kid(pPr, 'numPr');
    const level = Number(wval(kid(numPr, 'ilvl')) ?? 0);
    let text = (await paraText(block)).replace(/\t/g, ' ');
    const heading = /^(?:heading|Heading)\s*([1-6])$/.exec(style) ?? (style === 'Title' ? [, '1'] : null);
    const sym = /^\s*([☐☑☒✓✔])\s*/.exec(text);
    if (sym) {
      const done = sym[1] !== '☐';
      text = text.slice(sym[0].length);
      if (done) text = text.replace(/^~~(.*)~~$/, '$1');
      out.push(`${'  '.repeat(level)}- [${done ? 'x' : ' '}] ${text.trim()}`);
    } else if (heading) {
      out.push(`${'#'.repeat(Number(heading[1]))} ${text.trim().replace(/^\*\*(.*)\*\*$/, '$1')}`);
    } else if (numPr || /List/.test(style)) {
      out.push(`${'  '.repeat(level)}- ${text.trim()}`);
    } else if (/Quote/.test(style)) {
      out.push(`> ${text.trim().replace(/^\*(.*)\*$/, '$1')}`);
    } else {
      out.push(...text.replace(/^\n+|\n+$/g, '').split('\n'));
    }
  }
  return tidy(out);
}

// ---------- renaming from the notes list ----------

/** The note's title as the notes list shows it (first line, no Markdown marks). */
export function noteListTitle(content: string): string {
  const first = content.split('\n').find((l) => l.trim() && !/^!\[[^\]]*\]\([^)]*\)\s*$/.test(l.trim())) ?? '';
  return first
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s*)?/, '')
    .replace(/^>\s?/, '')
    .replace(/==\{\w+\}/g, '')
    .replace(/[=*_~`]/g, '')
    .trim();
}

/**
 * Give the note a new title: the first line becomes `title` (keeping it a heading if it
 * was one). If the note starts with a list, quote or picture, the title goes above it.
 */
export function renameNote(content: string, title: string): string {
  const name = title.replace(/\s+/g, ' ').trim();
  if (!name) return content;
  const lines = content.split('\n');
  const i = lines.findIndex((l) => l.trim() !== '');
  if (i === -1) return `# ${name}`;
  const line = lines[i];
  const h = /^(#{1,6})\s+/.exec(line);
  if (h) lines[i] = `${h[1]} ${name}`;
  else if (/^\s*([-*+]\s|>|!\[)/.test(line)) lines.splice(i, 0, `# ${name}`);
  else lines[i] = name;
  return lines.join('\n');
}
