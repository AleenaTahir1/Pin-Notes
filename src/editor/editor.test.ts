// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import { undo, history, insertNewlineAndIndent } from '@codemirror/commands';
import type { StateCommand } from '@codemirror/state';
import { noteMarkdown, exitEmptyItem } from './markdown';

// What the Enter key runs in the app (note keymap, then the default newline).
const insertNewlineContinueMarkup: StateCommand = (t) =>
  exitEmptyItem(t) || insertNewlineContinueMarkupCommand({ nonTightLists: false })(t) || insertNewlineAndIndent(t);
import { livePreview, previewFacet, toggleTaskAt } from './livePreview';
import { applyHighlight, removeHighlight } from './highlight';
import { normalizeTaskShorthand, hasMarkdown, stepFontSize, toDarkPastel, isDarkColor, applyTemplatePlaceholders } from '../types';

const stateOf = (doc: string, anchor = doc.length, head = anchor) =>
  EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: [noteMarkdown(), history()] });

function nodes(doc: string): string[] {
  const s = stateOf(doc);
  ensureSyntaxTree(s, s.doc.length, 1000);
  const out: string[] = [];
  syntaxTree(s).iterate({ enter: (n) => void out.push(n.name) });
  return out;
}

// Run a StateCommand and return the resulting document + caret.
function cmd(doc: string, pos: number, command: typeof insertNewlineContinueMarkup) {
  let state = stateOf(doc, pos);
  command({ state, dispatch: (tr) => (state = tr.state) });
  return { doc: state.doc.toString(), caret: state.selection.main.head };
}

describe('parsing (what gets styled)', () => {
  it('colored and plain highlights', () => {
    expect(nodes('=={pink}hi==')).toContain('Highlight');
    expect(nodes('==hi==')).toContain('Highlight');
  });
  it('plain "==" in text is not a highlight', () => {
    expect(nodes('if a == b and c == d')).not.toContain('Highlight');
  });
  it('maths with spaced asterisks is not italic', () => {
    expect(nodes('2 * 3 * 4')).not.toContain('Emphasis');
  });
  it('asterisks inside inline code are not formatted', () => {
    expect(nodes('`a*b*c`')).not.toContain('Emphasis');
  });
  it('tasks, bullets, headings, quotes, strike', () => {
    const n = nodes('# H\n- [ ] t\n- b\n> q\n~~s~~');
    for (const name of ['ATXHeading1', 'TaskMarker', 'ListMark', 'Blockquote', 'Strikethrough']) expect(n).toContain(name);
  });
  it('a "-" typed under a line does not turn that line into a heading', () => {
    expect(nodes('Shopping\n- ')).not.toContain('SetextHeading2');
  });
  it('indented text stays plain (no code block)', () => {
    expect(nodes('    indented')).not.toContain('CodeBlock');
  });
});

describe('Enter / Backspace behave like a notes app', () => {
  it('Enter at end of a checkbox continues the list and puts the caret on the new item', () => {
    const doc = '# To-do\n- [ ] milk\n- [ ] eggs';
    const r = cmd(doc, doc.length, insertNewlineContinueMarkup);
    expect(r.doc).toBe('# To-do\n- [ ] milk\n- [ ] eggs\n- [ ] ');
    expect(r.caret).toBe(r.doc.length);
  });
  it('Enter at end of a bullet continues the list', () => {
    const r = cmd('- one', 5, insertNewlineContinueMarkup);
    expect(r.doc).toBe('- one\n- ');
  });
  it('Enter on an empty bullet or checkbox leaves the list', () => {
    expect(cmd('- one\n- ', 8, insertNewlineContinueMarkup).doc).toBe('- one\n');
    expect(cmd('- [ ] a\n- [ ] ', 14, insertNewlineContinueMarkup).doc).toBe('- [ ] a\n');
    expect(cmd('text\n- ', 7, insertNewlineContinueMarkup).doc).toBe('text\n');
  });
  it('Enter at end of a heading starts a plain line', () => {
    const r = cmd('# Groceries', 11, insertNewlineContinueMarkup);
    expect(r.doc).toBe('# Groceries\n');
  });
  it('Enter in the middle of a checked task starts an unchecked one', () => {
    const r = cmd('- [x] bread and milk', 12, insertNewlineContinueMarkup);
    expect(r.doc).toBe('- [x] bread\n- [ ] and milk');
  });
  it('Backspace right after a bullet marker removes the marker', () => {
    const r = cmd('- item', 2, deleteMarkupBackward);
    expect(r.doc).toBe('item');
  });
  it('undo reverts list continuation', () => {
    let state = stateOf('- a', 3);
    insertNewlineContinueMarkup({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe('- a\n- ');
    undo({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe('- a');
  });
});

describe('highlighting', () => {
  const apply = (doc: string, from: number, to: number, color: 'pink' | 'yellow' = 'pink') => {
    const s = stateOf(doc, from, to);
    const spec = applyHighlight(s, color);
    return spec ? s.update(spec).state.doc.toString() : doc;
  };
  it('wraps the selection', () => {
    expect(apply('hello world', 6, 11)).toBe('hello =={pink}world==');
  });
  it('one highlight per line for multi-line selections, ignoring outer spaces', () => {
    expect(apply('one \ntwo', 0, 8)).toBe('=={pink}one== \n=={pink}two==');
  });
  it('recolors instead of nesting when the selection overlaps a highlight', () => {
    expect(apply('a =={yellow}bc== d', 5, 13)).toBe('a =={pink}bc== d');
  });
  it('empty selection does nothing', () => {
    expect(apply('abc', 1, 1)).toBe('abc');
  });
  it('remove highlight keeps the text', () => {
    const s = stateOf('x =={blue}keep== y', 12);
    const spec = removeHighlight(s)!;
    expect(s.update(spec).state.doc.toString()).toBe('x keep y');
  });
  // Every "==" must be a real highlight marker, never raw text on screen.
  const allParsed = (doc: string) => {
    const tree = ensureSyntaxTree(stateOf(doc, 0), doc.length, 5000)!;
    let marks = 0;
    tree.iterate({ enter: (n) => void (n.name === 'HighlightMark' && marks++) });
    return marks === (doc.match(/==/g) ?? []).length;
  };
  const chain = (doc: string, ...steps: [number, number, 'pink' | 'yellow' | 'purple' | 'green' | 'blue'][]) =>
    steps.reduce((d, [f, t, c]) => apply(d, f, t, c as 'pink'), doc);
  it('recolouring half a word stays one highlight (no ==== or {green}{blue})', () => {
    const once = apply('Client2', 1, 4, 'pink'); // C=={pink}lie==nt2
    expect(once).toBe('C=={pink}lie==nt2');
    expect(allParsed(once)).toBe(true);
    const again = chain(once, [10, 17, 'purple' as 'pink']);
    expect(again).toBe('C=={purple}lient2==');
    expect(allParsed(again)).toBe(true);
  });
  it('highlights side by side both still work', () => {
    const d = chain('Client2:', [0, 6, 'green' as 'pink'], [17, 19, 'blue' as 'pink']);
    expect(d).toBe('=={green}Client===={blue}2:==');
    expect(allParsed(d)).toBe(true);
  });
  it('never splits bold, code or a checkbox', () => {
    expect(apply('**Client2:**', 1, 2)).toBe('=={pink}**Client2:**==');
    expect(apply('a `code` b', 4, 6)).toBe('a =={pink}`code`== b');
    expect(apply('- [ ] milk', 3, 10)).toBe('- [ ] =={pink}milk==');
    expect(allParsed(apply('# Client2:', 9, 10))).toBe(true);
  });
  it('the eraser repairs broken highlight text from older versions', () => {
    const s = stateOf('**===={green}{blue}Client2:**==', 0, 31);
    expect(s.update(removeHighlight(s)!).state.doc.toString()).toBe('**Client2:**');
  });
});

describe('live preview view', () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });
  const mount = (doc: string, preview = false) => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, extensions: [noteMarkdown(), livePreview, previewFacet.of(preview)] }),
    });
    return view;
  };

  it('stores exactly what was loaded (no conversion)', () => {
    const tricky = 'if a == b\n2 * 3 * 4\n_soft_\n>\n-[ ] x\n**bold *and italic***\n`a*b*c`\n  indented\n\n\ntrailing\n';
    expect(mount(tricky).state.doc.toString()).toBe(tricky);
  });
  it('draws checkboxes and bullets and hides markers when not editing', () => {
    const v = mount('# Title\n- [ ] milk\n- [x] eggs\n- bread\n**b** =={pink}h==');
    const dom = v.contentDOM;
    expect(dom.querySelectorAll('.cm-task-box').length).toBe(2);
    expect(dom.querySelector('.cm-task-box[data-checked="true"]')).not.toBeNull();
    expect(dom.querySelector('.cm-bullet')).not.toBeNull();
    expect(dom.querySelector('.cm-h1')).not.toBeNull();
    expect(dom.textContent).not.toContain('**');
    expect(dom.textContent).not.toContain('{pink}');
    expect(dom.textContent).not.toContain('# ');
    expect(dom.querySelector('.cm-hl-pink')).not.toBeNull();
  });
  it('clicking a checkbox toggles it in the text', () => {
    const v = mount('- [ ] milk');
    expect(toggleTaskAt(v, 0)).toBe(true);
    expect(v.state.doc.toString()).toBe('- [x] milk');
    toggleTaskAt(v, 3);
    expect(v.state.doc.toString()).toBe('- [ ] milk');
  });
  it('a 3,000-line note loads and stays identical', () => {
    const big = Array.from({ length: 3000 }, (_, i) => (i % 10 ? `line ${i} with **bold** and =={pink}mark==` : `# Heading ${i}`)).join('\n');
    expect(mount(big).state.doc.toString()).toBe(big);
  });
});

describe('checkbox shorthand', () => {
  it('old "-[ ]" notes load as real checkboxes', () => {
    expect(normalizeTaskShorthand('-[ ] a\n  -[x] b\n- [ ] c\ntext -[ ] d')).toBe('- [ ] a\n  - [x] b\n- [ ] c\ntext -[ ] d');
  });
  it('typing "-[ ]" turns into "- [ ]"', () => {
    let state = stateOf('-[ ', 3);
    state = state.update({ changes: { from: 3, insert: ']' }, selection: { anchor: 4 }, userEvent: 'input.type' }).state;
    expect(state.doc.toString()).toBe('- [ ]');
    expect(state.selection.main.head).toBe(5);
  });
});

describe('types helpers', () => {
  it('hasMarkdown', () => {
    expect(hasMarkdown('just text')).toBe(false);
    expect(hasMarkdown('if a == b then c == d')).toBe(false);
    expect(hasMarkdown('# h')).toBe(true);
    expect(hasMarkdown('- [ ] t')).toBe(true);
    expect(hasMarkdown('a **b** c')).toBe(true);
    expect(hasMarkdown('=={pink}x==')).toBe(true);
  });
  it('stepFontSize clamps and steps', () => {
    expect(stepFontSize(18, 1)).toBe(22);
    expect(stepFontSize(18, -1)).toBe(15);
    expect(stepFontSize(32, 1)).toBe(32);
    expect(stepFontSize(13, -1)).toBe(13);
  });
  it('dark pastel stays dark and isDarkColor agrees', () => {
    for (const c of ['#fff9c4', '#eef5ff', '#e1f7f2']) {
      expect(isDarkColor(toDarkPastel(c))).toBe(true);
      expect(isDarkColor(c)).toBe(false);
    }
  });
  it('template placeholders filled', () => {
    expect(applyTemplatePlaceholders('{{date}} {{time}}')).not.toContain('{{');
  });
});

describe('pasted images', () => {
  it('reads ![alt](path)', async () => {
    const { parseImage } = await import('./images');
    expect(parseImage('![](images/a.png)')).toEqual({ alt: '', path: 'images/a.png' });
    expect(parseImage('![shot](images/b-1.jpg) after')).toEqual({ alt: 'shot', path: 'images/b-1.jpg' });
    expect(parseImage('not an image')).toBeNull();
  });
  it('an image line shows the picture, not the markdown, and the text stays unchanged', async () => {
    window.__pinImages = { 'images/a.png': 'data:image/png;base64,iVBORw0KGgo=' };
    const doc = 'Before\n![](images/a.png)\nAfter';
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, extensions: [noteMarkdown(), livePreview] }),
    });
    const img = view.contentDOM.querySelector('.cm-image img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(view.contentDOM.textContent).not.toContain('images/a.png');
    await new Promise((r) => setTimeout(r, 0));
    expect(img.src).toContain('data:image/png');
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });
  it('notes with images count as markdown', () => {
    expect(hasMarkdown('look ![](images/x.png)')).toBe(true);
  });
});

describe('find in note', () => {
  it('counts matches (any case) and knows which one is selected', async () => {
    const { matchCount, findInNote } = await import('./find');
    const { setSearchQuery, SearchQuery, findNext } = await import('@codemirror/search');
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'Milk, eggs\nmilk again\nno match here\nMILK', extensions: [noteMarkdown(), findInNote] }),
    });
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'milk' })) });
    expect(matchCount(view.state)).toEqual({ total: 3, current: 0 });
    findNext(view);
    expect(matchCount(view.state)).toEqual({ total: 3, current: 1 });
    findNext(view);
    expect(matchCount(view.state).current).toBe(2);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'zebra' })) });
    expect(matchCount(view.state).total).toBe(0);
    view.destroy();
  });
  it('typing a word letter by letter searches the whole word, not just one letter', async () => {
    const { findInNote, toggleFind, matchCount } = await import('./find');
    const { getSearchQuery } = await import('@codemirror/search');
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'eggs\nmilk tea\nsome milk', extensions: [noteMarkdown(), findInNote] }),
    });
    toggleFind(view);
    const input = view.dom.querySelector('.cm-find-input') as HTMLInputElement;
    input.focus();
    for (const ch of 'milk') {
      // A key press replaces the selected text in the box, as a real keyboard would.
      input.setRangeText(ch, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(input.selectionStart).toBe(input.value.length);
      expect(input.selectionEnd).toBe(input.value.length);
    }
    expect(input.value).toBe('milk');
    expect(getSearchQuery(view.state).search).toBe('milk');
    expect(matchCount(view.state)).toEqual({ total: 2, current: 1 });
    // Enter steps to the next match and the box still keeps the whole word.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(matchCount(view.state).current).toBe(2);
    input.setRangeText(' ', input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
    expect(input.value).toBe('milk ');
    view.destroy();
  });
  it('Ctrl+F opens the find bar and Esc closes it', async () => {
    const { findInNote, toggleFind } = await import('./find');
    const { searchPanelOpen } = await import('@codemirror/search');
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: 'abc', extensions: [findInNote] }) });
    toggleFind(view);
    expect(searchPanelOpen(view.state)).toBe(true);
    expect(view.dom.querySelector('.cm-find .cm-find-input')).not.toBeNull();
    toggleFind(view);
    expect(searchPanelOpen(view.state)).toBe(false);
    view.destroy();
  });
});

describe('save as', () => {
  const md = '# Meeting notes\nAttendees: **Sara**\n- [x] Send slides\n- [ ] Book =={pink}room==\n- coffee\n> quote\n![](images/abc.png)\nPrice `a*b`';
  it('title and image paths', async () => {
    const { noteTitle, imagePaths, imagesFolderFor } = await import('./exportNote');
    expect(noteTitle(md)).toBe('Meeting notes');
    expect(noteTitle('![](images/x.png)\n')).toBe('Pin Note');
    expect(noteTitle('# a/b: c?')).toBe('a-b- c-');
    expect(imagePaths(md)).toEqual(['images/abc.png']);
    expect(imagesFolderFor('My notes 1.md')).toBe('My-notes-1-images');
  });
  it('plain text has no markdown marks', async () => {
    const { noteToText } = await import('./exportNote');
    expect(noteToText(md)).toBe('Meeting notes\nAttendees: Sara\n[x] Send slides\n[ ] Book room\n• coffee\nquote\n[Image]\nPrice a*b');
  });
  it('web page has headings, checkboxes, highlights and embedded pictures, and escapes HTML', async () => {
    const { noteToHtmlPage } = await import('./exportNote');
    const html = noteToHtmlPage(md + '\n<script>x</script>', (p) => (p === 'images/abc.png' ? 'data:image/png;base64,AAA' : p));
    expect(html).toContain('<h1>Meeting notes</h1>');
    expect(html).toContain('<strong>Sara</strong>');
    expect(html).toContain('☑ <s>Send slides</s>');
    expect(html).toContain('<mark style="background:#f8bbd9">room</mark>');
    expect(html).toContain('<img src="data:image/png;base64,AAA"');
    expect(html).toContain('<blockquote>quote</blockquote>');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('<title>Meeting notes</title>');
  });
  it('PDF page is laid out for paper and keeps colours', async () => {
    const { noteToHtmlPage } = await import('./exportNote');
    const page = noteToHtmlPage(md, (p) => p, '#c8e6c9', true);
    expect(page).toContain('print-color-adjust: exact');
    expect(page).toContain('footer { display: none; }');
    expect(page).toContain('border-top: 6px solid #c8e6c9');
    expect(noteToHtmlPage(md, (p) => p)).not.toContain('print-color-adjust');
  });
  it('Word runs keep bold, highlight colours, code and pictures', async () => {
    const { inlinePieces } = await import('./docx');
    expect(inlinePieces('Book =={pink}**big** room== now')).toEqual([
      { text: 'Book ' },
      { text: 'big', mark: 'F8BBD9', bold: true },
      { text: ' room', mark: 'F8BBD9' },
      { text: ' now' },
    ]);
    expect(inlinePieces('a `x*y*z` ![cat](images/c.png) ~~old~~ *it*')).toEqual([
      { text: 'a ' },
      { text: 'x*y*z', code: true },
      { text: ' ' },
      { image: 'images/c.png', alt: 'cat' },
      { text: ' ' },
      { text: 'old', strike: true },
      { text: ' ' },
      { text: 'it', italic: true },
    ]);
  });
  it('Word document is a valid .docx (zip) file', async () => {
    const { noteToDocx } = await import('./docx');
    const b64 = await noteToDocx(md + '\n中文笔记', () => undefined);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
    expect(bytes.length).toBeGreaterThan(2000);
  });
});
