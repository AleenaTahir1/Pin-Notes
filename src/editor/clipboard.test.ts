// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
let stillOurs: unknown = null;
let saved = 0;
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    calls.push({ cmd, args });
    if (cmd === 'last_copy') return stillOurs;
    if (cmd === 'save_image') return `images/new${++saved}.png`;
    return null;
  }),
}));

import { clipboardText, noteClipboard } from './clipboard';

// jsdom's File has no arrayBuffer().
const picture = () =>
  Object.assign(new File([new Uint8Array([1])], 'p.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });

const UUID = '1f2e3d4c-aaaa-bbbb-cccc-0123456789ab';
const tick = () => new Promise((r) => setTimeout(r, 10));

// jsdom has no layout, and CodeMirror measures text on the next frame.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const open: EditorView[] = [];
function editor(doc: string, readOnly = false) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(0, doc.length),
      extensions: [noteClipboard, EditorState.readOnly.of(readOnly)],
    }),
  });
  open.push(view);
  return view;
}
function fire(view: EditorView, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}, files: File[] = []) {
  const store: Record<string, string> = { ...data };
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  event.clipboardData = {
    getData: (t: string) => store[t] ?? '',
    setData: (t: string, v: string) => (store[t] = v),
    items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
  };
  view.contentDOM.dispatchEvent(event);
  return { store, handled: event.defaultPrevented };
}

beforeEach(() => {
  calls.length = 0;
  stillOurs = null;
});
afterEach(() => {
  open.splice(0).forEach((view) => view.destroy());
  document.body.innerHTML = '';
});

describe('copying', () => {
  it('never shows picture file names or highlight marks as text', () => {
    expect(clipboardText(`Hi\n![](images/${UUID}.png)\nthere ![x](images/a.png)!`)).toBe('Hi\nthere !');
    expect(clipboardText(`![](images/${UUID}.png)\n\n![](images/b.png)\n`)).toBe('');
    expect(clipboardText('=={pink}one== and ==two=={blue}')).toBe('one and two{blue}');
    expect(clipboardText('if a == b: # not a highlight\n**bold** stays')).toBe('if a == b: # not a highlight\n**bold** stays');
  });
  it('select all + copy hands the pictures over, with clean text', async () => {
    const note = `Trip\n![](images/${UUID}.png)\nend`;
    const { store, handled } = fire(editor(note), 'copy');
    expect(handled).toBe(true);
    expect(store['text/plain']).toBe('Trip\nend');
    await tick();
    const { args } = calls.find((c) => c.cmd === 'copy_note')!;
    expect(args).toMatchObject({ plain: 'Trip\nend', note, images: [`images/${UUID}.png`] });
    expect(args.html).toContain(`<img src="images/${UUID}.png"`); // filled in by the app
  });
  it('plain notes copy the normal way', () => {
    expect(fire(editor('just words == fine'), 'copy').handled).toBe(false);
  });
  it('cut removes the text; a read-only preview only copies', () => {
    const cut = editor('![](images/a.png)');
    fire(cut, 'cut');
    expect(cut.state.doc.toString()).toBe('');
    const preview = editor('![](images/a.png)', true);
    fire(preview, 'cut');
    expect(preview.state.doc.toString()).toBe('![](images/a.png)');
  });
});

describe('pasting', () => {
  it('our own copy comes back exactly, pictures and colours included', () => {
    const note = `- [x] =={pink}Book==\n![](images/${UUID}.png)`;
    const { store } = fire(editor(note), 'copy');
    const target = editor('');
    // Windows hands text back with \r\n
    fire(target, 'paste', { 'text/plain': store['text/plain'].replace(/\n/g, '\r\n') });
    expect(target.state.doc.toString()).toBe(note);
  });
  it('a pictures-only copy comes back, unless something newer was copied since', async () => {
    const note = '![](images/a.png)\n![](images/b.png)';
    fire(editor(note), 'copy');
    const shot = picture();
    stillOurs = { plain: '', note };
    const same = editor('');
    fire(same, 'paste', {}, [shot]);
    await tick();
    expect(same.state.doc.toString()).toBe(note);
    stillOurs = null; // a screenshot was taken after the copy
    const newer = editor('');
    fire(newer, 'paste', {}, [shot]);
    await tick();
    expect(newer.state.doc.toString()).toMatch(/^!\[\]\(images\/new\d+\.png\)\n$/);
  });
  it('several picture files all go in; text from other apps is left alone', async () => {
    const view = editor('');
    fire(view, 'paste', {}, [picture(), picture()]);
    await tick();
    expect(view.state.doc.toString().match(/!\[\]/g)).toHaveLength(2);
    const text = editor('');
    fire(text, 'paste', { 'text/plain': 'hello' }, [picture()]);
    await tick();
    expect(text.state.doc.toString()).toBe('hello');
  });
});
