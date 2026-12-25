// Dev-only: lets the UI run in a plain browser (`npm run dev`, then open
// http://localhost:1420/?noteId=demo or /?view=list) by faking the Tauri backend in
// memory. Never loaded inside the real app (main.tsx only imports it when the Tauri
// runtime is missing).
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Note } from '../types';

const now = () => Math.floor(Date.now() / 1000);
const make = (id: string, content: string): Note => ({
  id,
  content,
  color: '#fff9c4',
  position_x: 200,
  position_y: 200,
  width: 280,
  height: 320,
  created_at: now(),
  updated_at: now(),
  is_visible: true,
  is_pinned: false,
  font: '',
  font_size: 0,
  always_on_top: true,
});

const notes = new Map<string, Note>([
  ['demo', make('demo', '')],
  ['todo', make('todo', '# To-do\n\n- [ ] milk\n- [x] eggs\n- [ ] ')],
]);

// Exposed so tests in the browser console can inspect what was "saved".
(window as unknown as { __mockNotes: Map<string, Note>; __saveCount: number }).__mockNotes = notes;
(window as unknown as { __saveCount: number }).__saveCount = 0;

export function installMockTauri() {
  if (location.search.includes('whatsnew')) {
    localStorage.setItem('pinnotes-seen-version', '1.0.10');
  }
  const deleted = new Map<string, Note>();
  let backupFormat = /\bpdf\b/.test(location.search) ? 'pdf' : 'md';
  let backupPath: string | null = /backup|missing/.test(location.search) ? '/Users/you/Dropbox/Pin Notes' : null;
  // ?reminder gives the to-do note a reminder later today (notes list preview).
  if (location.search.includes('reminder')) {
    const n = notes.get('todo');
    const at = new Date();
    at.setHours(18, 30, 0, 0);
    if (n) notes.set('todo', { ...n, reminder_at: Math.floor(at.getTime() / 1000) });
  }
  // ?ringing shows a note whose reminder just went off.
  if (location.search.includes('ringing')) {
    const n = notes.get('todo');
    if (n) notes.set('todo', { ...n, reminder_ringing: true });
  }
  mockWindows('main');
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case 'get_note':
        return notes.get(a.id as string) ?? null;
      case 'get_all_notes':
        return [...notes.values()];
      case 'update_note': {
        const n = { ...(a.note as Note), updated_at: now() };
        notes.set(n.id, n);
        (window as unknown as { __saveCount: number }).__saveCount++;
        return n;
      }
      case 'set_note_content': {
        const n = notes.get(a.id as string);
        if (n) notes.set(n.id, { ...n, content: a.content as string, updated_at: now() });
        return null;
      }
            case 'import_file':
        return { kind: 'markdown', text: '# Imported note\n- [x] came from a file', data: '' };
      case 'create_note': {
        const id = `n${notes.size + 1}`;
        const n = { ...[...notes.values()][0], id, content: (a.content as string) ?? '', updated_at: now() };
        notes.set(id, n);
        return n;
      }
      case 'set_note_reminder': {
        const n = notes.get(a.id as string);
        if (n) notes.set(n.id, { ...n, reminder_at: (a.at as number | null) ?? null, reminder_ringing: false });
        return null;
      }
      case 'dismiss_reminder': {
        const n = notes.get(a.id as string);
        if (n) notes.set(n.id, { ...n, reminder_ringing: false });
        return null;
      }
      case 'delete_note': {
        const n = notes.get(a.id as string);
        if (n) deleted.set(n.id, n);
        notes.delete(a.id as string);
        return null;
      }
      case 'restore_note': {
        const n = deleted.get(a.id as string);
        if (n) notes.set(n.id, n);
        return null;
      }
      case 'hide_note':
      case 'copy_note':
        (window as unknown as { __lastCopy: unknown }).__lastCopy = { cmd, ...a };
        return null;
      case 'last_copy':
        return null;
      case 'set_note_on_top':
      case 'close_note':
      case 'open_note':
        return null;
      // ?update shows the update popup, ?whatsnew the after-update card.
      case 'plugin:app|version':
        return location.search.includes('update') ? '1.0.10' : '1.1.0';
      case 'plugin:updater|check':
        return location.search.includes('update')
          ? {
              rid: 1,
              currentVersion: '1.0.10',
              version: '1.1.0',
              date: '',
              body: "## Pin Notes v1.1.0\n\n### What's new\n\n- Smoother writing: the page follows your cursor\n- Undo and redo work everywhere\n- Notes remember where you put them\n- Safer saving with a backup copy\n\n### Installation\n- Windows",
              rawJson: {},
            }
          : null;
      case 'plugin:dialog|open':
        return '/Users/you/Dropbox';
      // ?backup starts with backup on, ?missing with its folder gone, ?busy picks a folder in use.
      case 'set_obsidian_vault':
        backupFormat = (a.format as string) ?? backupFormat;
        backupPath = `${a.dir}${a.subfolder ? '/Pin Notes' : ''}`;
        return notes.size;
      case 'disconnect_obsidian':
        backupPath = null;
        return null;
      case 'check_backup_folder':
        return { other_notes: location.search.includes('busy') ? 12 : 0, subfolder: true };
      case 'backup_folder_ok':
        return !location.search.includes('missing');
      case 'get_data_dir':
        return '/mock';
      case 'read_image':
        return window.__pinImages?.[(a.path as string) ?? ''] ?? '';
      case 'export_note':
      case 'export_pdf':
      case 'export_file':
        (window as unknown as { __lastExport: unknown }).__lastExport = { cmd, ...a };
        return null;
      case 'plugin:dialog|save':
        return `/Users/you/Desktop/${((a.options as { defaultPath?: string })?.defaultPath) ?? 'note.md'}`;
      case 'save_image': {
        const bytes = args as unknown as Uint8Array;
        let bin = '';
        bytes.forEach((b) => (bin += String.fromCharCode(b)));
        const path = `images/mock-${Object.keys(window.__pinImages ?? {}).length + 1}.png`;
        window.__pinImages = { ...(window.__pinImages ?? {}), [path]: `data:image/png;base64,${btoa(bin)}` };
        return path;
      }
      case 'backup_status':
        return { path: backupPath, format: backupFormat, progress: { left: backupFormat === 'md' ? 0 : 3, failed: 0 } };
      case 'get_vault_templates':
        return [];
      default:
        return null;
    }
  }, { shouldMockEvents: true });
}
