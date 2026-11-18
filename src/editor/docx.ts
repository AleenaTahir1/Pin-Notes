import {
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
  type ParagraphChild,
} from 'docx';
import { noteTitle } from './exportNote';

// Save as Word (.docx). Loaded only when someone picks it, so the editor stays light.

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  mark?: string;
}
export type Piece = Run | { image: string; alt: string };

const HL: Record<string, string> = {
  yellow: 'FFF59D',
  pink: 'F8BBD9',
  green: 'C8E6C9',
  blue: 'BBDEFB',
  purple: 'E1BEE7',
};

type Rule = { re: RegExp; make: (m: RegExpExecArray, style: Omit<Run, 'text'>) => Piece[] };

// Earliest match wins; formatting inside highlights / bold is parsed again.
const RULES: Rule[] = [
  { re: /`([^`]+)`/, make: (m, st) => [{ ...st, text: m[1], code: true }] },
  { re: /!\[([^\]]*)\]\(([^)\s]+)\)/, make: (m) => [{ image: m[2], alt: m[1] }] },
  {
    re: /==(?:\{(\w+)\})?([^=\s](?:[^=]*?[^=\s])?)==/,
    make: (m, st) => inlinePieces(m[2], { ...st, mark: HL[m[1]] ?? HL.yellow }),
  },
  { re: /\*\*([^*]+)\*\*/, make: (m, st) => inlinePieces(m[1], { ...st, bold: true }) },
  { re: /~~([^~]+)~~/, make: (m, st) => inlinePieces(m[1], { ...st, strike: true }) },
  { re: /\*([^*\s][^*]*)\*/, make: (m, st) => inlinePieces(m[1], { ...st, italic: true }) },
];

/** A line's text split into styled runs and pictures. */
export function inlinePieces(s: string, style: Omit<Run, 'text'> = {}): Piece[] {
  const out: Piece[] = [];
  let rest = s;
  while (rest) {
    let best: { m: RegExpExecArray; rule: Rule } | null = null;
    for (const rule of RULES) {
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { m, rule };
    }
    if (!best) break;
    if (best.m.index > 0) out.push({ ...style, text: rest.slice(0, best.m.index) });
    out.push(...best.rule.make(best.m, style));
    rest = rest.slice(best.m.index + best.m[0].length);
  }
  if (rest) out.push({ ...style, text: rest });
  return out;
}

const PAGE_WIDTH_PX = 600; // A4 with 1-inch margins, at 96 dpi

async function imageRun(dataUrl: string | undefined, alt: string): Promise<ParagraphChild> {
  const fallback = new TextRun({ text: `[${alt || 'Image'}]`, italics: true, color: '888888' });
  if (!dataUrl) return fallback;
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    let type = (/^data:image\/(\w+)/.exec(dataUrl)?.[1] ?? 'png').replace('jpeg', 'jpg');
    let data = dataUrl;
    // Word reads PNG, JPEG, GIF and BMP; anything else (WebP) is converted to PNG.
    if (!['png', 'jpg', 'gif', 'bmp'].includes(type)) {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')?.drawImage(img, 0, 0);
      data = canvas.toDataURL('image/png');
      type = 'png';
    }
    const scale = Math.min(1, PAGE_WIDTH_PX / (img.naturalWidth || PAGE_WIDTH_PX));
    return new ImageRun({
      type: type as 'png' | 'jpg' | 'gif' | 'bmp',
      data: Uint8Array.from(atob(data.split(',')[1]), (c) => c.charCodeAt(0)),
      transformation: {
        width: Math.round((img.naturalWidth || PAGE_WIDTH_PX) * scale),
        height: Math.round((img.naturalHeight || 300) * scale),
      },
      altText: { name: alt || 'Image', description: alt || 'Image', title: alt || 'Image' },
    });
  } catch {
    return fallback;
  }
}

async function children(pieces: Piece[], imageData: (path: string) => string | undefined, extra: Omit<Run, 'text'> = {}) {
  const out: ParagraphChild[] = [];
  for (const p of pieces) {
    if ('image' in p) {
      out.push(await imageRun(imageData(p.image), p.alt));
      continue;
    }
    const r = { ...extra, ...p };
    out.push(
      new TextRun({
        text: r.text,
        bold: r.bold,
        italics: r.italic,
        strike: r.strike,
        font: r.code ? 'Consolas' : undefined,
        shading: r.mark
          ? { type: ShadingType.CLEAR, color: 'auto', fill: r.mark }
          : r.code
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'EEEEEE' }
            : undefined,
      }),
    );
  }
  return out;
}

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

/** The note as a Word document, base64-encoded. */
export async function noteToDocx(md: string, imageData: (path: string) => string | undefined): Promise<string> {
  const paragraphs: Paragraph[] = [];
  for (const line of md.split('\n')) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const task = /^(\s*)[-*+]\s*\[([ xX])\]\s?(.*)$/.exec(line);
    const li = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const q = /^>\s?(.*)$/.exec(line);
    if (h) {
      paragraphs.push(new Paragraph({ heading: HEADINGS[h[1].length - 1], children: await children(inlinePieces(h[2]), imageData) }));
    } else if (task) {
      const done = task[2].trim() !== '';
      paragraphs.push(
        new Paragraph({
          indent: { left: 360 + Math.floor(task[1].length / 2) * 360 },
          children: [
            new TextRun({ text: done ? '☑ ' : '☐ ', font: 'Segoe UI Symbol' }),
            ...(await children(inlinePieces(task[3]), imageData, done ? { strike: true } : {})),
          ],
        }),
      );
    } else if (li) {
      paragraphs.push(
        new Paragraph({
          bullet: { level: Math.min(8, Math.floor(li[1].length / 2)) },
          children: await children(inlinePieces(li[2]), imageData),
        }),
      );
    } else if (q) {
      paragraphs.push(
        new Paragraph({
          indent: { left: 240 },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'BBBBBB', space: 8 } },
          children: await children(inlinePieces(q[1]), imageData, { italic: true }),
        }),
      );
    } else {
      paragraphs.push(new Paragraph({ children: await children(inlinePieces(line), imageData) }));
    }
  }
  const doc = new Document({
    creator: 'Pin Notes',
    title: noteTitle(md),
    styles: { default: { document: { run: { font: 'Calibri', size: 24 } } } },
    sections: [{ children: paragraphs }],
  });
  return Packer.toBase64String(doc);
}
