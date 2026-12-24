import { invoke } from '@tauri-apps/api/core';
import { EditorView } from '@codemirror/view';
import { imagePaths, noteBodyHtml } from './exportNote';
import { insertImage } from './images';

// Copying and pasting. Other apps get real pictures and clean text (never the
// `![](images/…)` or `=={pink}…==` a note is stored as); src-tauri/src/clipboard.rs puts
// them on the clipboard. Pasting back into a note restores the exact note text.

interface Copied {
  plain: string;
  note: string;
}
let lastCopy: Copied | null = null;

// A copy made in another note window: known by the time this window is used.
window.addEventListener('focus', () => {
  invoke<Copied | null>('last_copy')
    .then((c) => (lastCopy = c ?? null))
    .catch(() => {});
});

/** What other apps should see as plain text: no picture paths, no highlight marks. */
export function clipboardText(note: string): string {
  const lines: string[] = [];
  for (const line of note.split('\n')) {
    const text = line.replace(/!\[[^\]]*\]\([^)\s]+\)/g, '');
    if (text !== line && !text.trim()) continue; // the line was only a picture
    lines.push(text.replace(/==(?:\{\w+\})?([^=\s](?:[^=]*?[^=\s])?)==/g, '$1'));
  }
  const out = lines.join('\n');
  return out.trim() ? out : '';
}

function copy(event: ClipboardEvent, view: EditorView, cut: boolean): boolean {
  const ranges = view.state.selection.ranges.filter((r) => !r.empty);
  if (!ranges.length || !event.clipboardData) return false;
  const note = ranges.map((r) => view.state.sliceDoc(r.from, r.to)).join('\n');
  const plain = clipboardText(note);
  const images = imagePaths(note);
  if (!images.length && plain === note) return false; // nothing special: normal copy
  event.preventDefault();
  event.clipboardData.setData('text/plain', plain);
  lastCopy = { plain, note };
  const html = `<meta charset="utf-8">${noteBodyHtml(note, (p) => p)}`;
  // After this event has finished writing its plain text, add the pictures.
  setTimeout(() => {
    invoke('copy_note', { plain, html, note, images }).catch((err) => console.error('[Pin Notes] Copy failed:', err));
  }, 0);
  if (cut && !view.state.readOnly) {
    view.dispatch({ changes: ranges.map((r) => ({ from: r.from, to: r.to })), scrollIntoView: true, userEvent: 'delete.cut' });
  }
  return true;
}

function insertNote(view: EditorView, note: string) {
  view.dispatch(view.state.replaceSelection(note), { scrollIntoView: true, userEvent: 'input.paste' });
}

/**
 * Pasting: our own copy comes back as it was; a picture (screenshot, "Copy image",
 * picture files) is added to the note, like in Word; everything else is plain text.
 */
function paste(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData;
  if (!data || view.state.readOnly) return false;
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
  if (lastCopy && text.trim() && text === lastCopy.plain.replace(/\r\n?/g, '\n')) {
    event.preventDefault();
    insertNote(view, lastCopy.note);
    return true;
  }
  // Office apps put a picture of the text next to the text itself: keep the text.
  if (text.trim()) return false;
  const files = Array.from(data.items)
    .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f);
  const maybeOurs = !!lastCopy && !lastCopy.plain.trim();
  if (!files.length && !maybeOurs) return false;
  event.preventDefault();
  void (async () => {
    const ours = maybeOurs ? await invoke<Copied | null>('last_copy').catch(() => null) : null;
    if (ours && !ours.plain.trim()) insertNote(view, ours.note);
    else for (const file of files) await insertImage(view, file);
  })();
  return true;
}

export const noteClipboard = EditorView.domEventHandlers({
  copy: (event, view) => copy(event, view, false),
  cut: (event, view) => copy(event, view, true),
  paste,
});
