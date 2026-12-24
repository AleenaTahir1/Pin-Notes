import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';
import { EditorView, WidgetType } from '@codemirror/view';
import { saveImageBytes } from './saveImage';

// Pasted images live in an `images` folder next to the notes and are written into the
// note as `![](images/<file>)`, so the note stays plain Markdown (and Obsidian shows it).

declare global {
  interface Window {
    /** Dev-only (src/dev/mockTauri.ts): pasted images kept as data URLs. */
    __pinImages?: Record<string, string>;
  }
}

let dataDir: Promise<string> | null = null;
const getDataDir = () => (dataDir ??= invoke<string>('get_data_dir'));

/** A URL the webview can load for an image path stored in a note. */
export async function imageUrl(path: string): Promise<string> {
  if (/^(https?:|data:|blob:|asset:)/.test(path)) return path;
  const dev = window.__pinImages?.[path];
  if (dev) return dev;
  const dir = await getDataDir();
  return convertFileSrc(await join(dir, ...path.split('/')));
}

/** A picture as a data: URL, for files that carry their pictures inside (PDF, web page). */
export async function imageDataUrl(path: string): Promise<string> {
  return window.__pinImages?.[path] ?? invoke<string>('read_image', { path });
}

/** `![alt](path)` at the start of `text`, or null. */
export function parseImage(text: string): { alt: string; path: string } | null {
  const m = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(text);
  return m ? { alt: m[1], path: m[2] } : null;
}

export class ImageWidget extends WidgetType {
  constructor(readonly path: string, readonly alt: string) {
    super();
  }
  eq(other: ImageWidget) {
    return other.path === this.path && other.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'cm-image';
    const img = document.createElement('img');
    img.alt = this.alt || 'Image';
    img.draggable = false;
    img.decoding = 'async';
    img.loading = 'lazy';
    // Re-measure once the picture has a size, so the caret and scrolling stay right.
    img.onload = () => view.requestMeasure();
    img.onerror = () => wrap.classList.add('cm-image-missing');
    imageUrl(this.path)
      .then((url) => (img.src = url))
      .catch(() => wrap.classList.add('cm-image-missing'));
    wrap.appendChild(img);
    return wrap;
  }
  get estimatedHeight() {
    return 160;
  }
  ignoreEvent() {
    return false;
  }
}

/** Save an image file and put it in the note at the caret, on its own line. */
export async function insertImage(view: EditorView, file: Blob): Promise<void> {
  const ext = (file.type.split('/')[1] || (file as File).name?.split('.').pop()?.toLowerCase() || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'png');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const path = await saveImageBytes(bytes, ext);
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const insert = `${from > line.from ? '\n' : ''}![](${path})\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true,
      userEvent: 'input.paste',
    });
  } catch (err) {
    console.error('[Pin Notes] Could not paste the image:', err);
  }
}

const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name);

/**
 * Drag picture files (from Finder, Explorer, the desktop or a browser) onto a note to
 * put them in it where they are dropped. Other drops (text) work as before.
 */
export const dropImages = EditorView.domEventHandlers({
  dragover(event) {
    if (Array.from(event.dataTransfer?.items ?? []).some((i) => i.kind === 'file')) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      return true;
    }
    return false;
  },
  drop(event, view) {
    const files = Array.from(event.dataTransfer?.files ?? []).filter(isImageFile);
    if (!files.length) return false;
    event.preventDefault();
    if (view.state.readOnly) return true;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
    view.dispatch({ selection: { anchor: pos } });
    view.focus();
    void (async () => {
      for (const file of files) await insertImage(view, file);
    })();
    return true;
  },
});

