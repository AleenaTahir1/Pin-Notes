// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

// Pictures are saved through the backend; pretend to.
let saved = 0;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === 'save_image' ? `images/new${++saved}.png` : null)),
  convertFileSrc: (p: string) => p,
}));

import { docxToMarkdown, htmlToMarkdown, noteListTitle, renameNote } from './importNote';
import { noteToHtmlPage } from './exportNote';
import { noteToDocx } from './docx';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('rename from the notes list', () => {
  it('shows the first line without marks', () => {
    expect(noteListTitle('![](images/a.png)\n## **Trip** ==plan==\nmore')).toBe('Trip plan');
    expect(noteListTitle('- [ ] milk')).toBe('milk');
  });
  it('replaces the title and keeps headings', () => {
    expect(renameNote('# Old\nbody', 'New name')).toBe('# New name\nbody');
    expect(renameNote('Old\nbody', ' New ')).toBe('New\nbody');
    expect(renameNote('\n- [ ] milk', 'Shopping')).toBe('\n# Shopping\n- [ ] milk');
    expect(renameNote('![](images/a.png)', 'Photo')).toBe('# Photo\n![](images/a.png)');
    expect(renameNote('', 'Hi')).toBe('# Hi');
    expect(renameNote('# Keep', '   ')).toBe('# Keep');
  });
});

describe('open a web page as a note', () => {
  it('a Pin Notes page without the hidden note still converts well', async () => {
    const md = '# Trip\nPack **light** and =={pink}book hotel==\n- [x] Passport\n- [ ] Tickets\n- snacks\n> Leave by 8';
    const page = noteToHtmlPage(md, (p) => p).replace(/<script type="application\/x-pinnotes"[\s\S]*?<\/script>/, '');
    expect(await htmlToMarkdown(page)).toBe('# Trip\nPack **light** and =={pink}book hotel==\n- [x] Passport\n- [ ] Tickets\n- snacks\n> Leave by 8');
  });
  it('other pages: headings, nested lists, checkboxes, pictures; scripts dropped', async () => {
    const html = `<html><head><title>x</title><style>p{}</style></head><body>
      <h2>Plan</h2><p>Hello <em>there</em> <b>you</b></p>
      <ul><li>one<ul><li>inner</li></ul></li><li><input type="checkbox" checked> done</li></ul>
      <img src="${PNG}" alt="cat"><script>alert(1)</script><table><tr><td>a</td><td>b</td></tr></table></body></html>`;
    const md = await htmlToMarkdown(html);
    expect(md).toContain('## Plan\nHello *there* **you**');
    expect(md).toContain('- one\n  - inner\n- [x] done');
    expect(md).toMatch(/!\[cat\]\(images\/new\d+\.png\)/);
    expect(md).toContain('a | b');
    expect(md).not.toContain('alert');
  });
});

describe('open a Word document as a note', () => {
  it('a note saved as Word comes back', async () => {
    const md = '# Trip plan\nPack **light** and =={pink}book the hotel==\n- [x] Passport\n- [ ] Tickets\n- snacks\n中文笔记';
    const b64 = await noteToDocx(md, () => undefined);
    expect(await docxToMarkdown(b64)).toBe(md);
  });
});
