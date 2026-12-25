# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Development Commands

```bash
npm install              # Install frontend dependencies
npm run tauri dev        # Run app in development mode (Vite + Tauri with hot reload)
npm run tauri build      # Build production executable
npm run build            # TypeScript check + Vite build (frontend only)
npm test                 # Frontend unit tests (vitest + jsdom)
cd src-tauri && cargo test   # Rust tests (storage, sync)
```

Rust backend builds automatically as part of `tauri dev` / `tauri build`. Prerequisites: Node.js v18+, Rust toolchain.

## Architecture

PinNotes is a Windows sticky notes app built with **Tauri 2.0** (Rust backend + React frontend).

### Frontend (`src/`)
- **React 19 + TypeScript** with **Zustand** for state management
- `App.tsx` routes between `NoteWindow` (individual note) and `NotesList` (all notes view) based on URL params; each is loaded on its own, so keep editor code out of the list's imports
- `store/noteStore.ts` — Zustand store with async actions that call Tauri IPC commands via `invoke()`
- `components/NoteEditor.tsx` — CodeMirror 6 editor. The document IS the stored markdown (no HTML conversion)
- `editor/markdown.ts` — markdown language config: `==highlight==` / `=={color}…==` parser extension, removed CommonMark rules (indented code, setext headings, HTML), Enter/Backspace keymap
- `editor/livePreview.ts` — Obsidian-style decorations: hides markers (shown faintly on the active line), checkbox and bullet widgets, heading/quote line classes
- `editor/highlight.ts` — apply/remove highlight transactions for the selection strip
- `editor/clipboard.ts` — copy / cut / paste: other apps get clean text and real pictures (`copy_note`), pasting back restores the exact note text (`last_copy`)
- `components/Presence.tsx` — plays a popup's closing animation (CSS in `notes.css`); `components/Loader.tsx` — loading outline
- `editor/images.ts` — pictures in notes: saved via `save_image` into `<data dir>/images/`, stored as `![](images/<file>)`, shown with an image widget (asset protocol)
- `editor/find.ts` — find in note (custom @codemirror/search panel, Ctrl/Cmd+F, title-bar magnifier)
- `editor/exportNote.ts` — Save as (.pdf via `export_pdf`, .docx via `editor/docx.ts`, .html with embedded pictures, .md with an images folder, .txt)
- `editor/docx.ts` — Word export (lazy-loaded `docx` library)
- `components/MoreMenu.tsx` — the ⋯ menu (Save as, text size)
- `dev/mockTauri.ts` — in-memory fake backend so `npm run dev` works in a plain browser
- `types.ts` — shared interfaces (`Note`), color constants (`NOTE_COLORS`, `HIGHLIGHTER_COLORS`)
- Content is sent to the backend 150ms after typing pauses; the backend only updates memory

### Backend (`src-tauri/src/`)
- `lib.rs` — Tauri app setup, plugin registration, event handlers
- `commands.rs` — IPC command handlers (`create_note`, `update_note`, `delete_note`, `get_notes`, etc.)
- `storage.rs` — notes in memory (`Mutex`), flushed to disk by a background writer 400ms after a change (atomic temp-file + rename, previous file kept as `.bak`, damaged files moved aside and the `.bak` used). `update_note` only takes window-owned fields (content, color, font, size); position/visibility/pin/on-top are app-owned
- `hidden.rs` — the – button: hidden notes come back from the tray icon (last hidden first); after a minute hidden their window is released to free memory
- `clipboard.rs` — puts copied notes on the clipboard: HTML + RTFD (macOS), HTML (Windows), picture files when only pictures are copied
- `window.rs` — Creates frameless, transparent windows for notes (skip taskbar, per-note always-on-top, position tracked on move, pulled back on-screen) and the notes list; new notes spawn near the cursor. On macOS all windows share one web engine process (`share_engine`)
- `pdf.rs` — Save as PDF: renders the note page in a hidden window (`pinprint://` scheme) and prints it with the system web engine (WebView2 `PrintToPdf` / WebKit print operation)
- `sync.rs` — two-way Obsidian vault sync (`.md` files with front-matter)
- `hotkey.rs` — Global shortcut registration (Ctrl+Alt+P = new note, Ctrl+Alt+L = notes list, Ctrl+Alt+H = hide / bring back all)
- `hide_all.rs` — the hide-all shortcut; remembers which windows it hid
- `spaces.rs` — macOS: notes kept on top become non-activating panels so they stay over full screen apps (see the KVO note there before touching it)
- `copies.rs` — backup as PDF / Word / text / web page: a hidden window (`?view=copies`, `src/backup/copies.ts`) saves one note after another; one-way, unlike `sync.rs`
- `tray.rs` — System tray with menu (New Note, Notes List, Show All, Quit)

### Data Flow
React components → Zustand store → `invoke()` IPC → Rust commands → `NotesStorage` (memory) → background writer → `notes.json` (+ Obsidian mirror, `notes-changed` event to the list)

Data stored at: `%APPDATA%\pinnotes\Pin Notes\data\notes.json` (Windows), `~/Library/Application Support/com.pinnotes.Pin-Notes/notes.json` (macOS). Override with `PIN_NOTES_DATA_DIR` for test runs.

### Key Libraries
- **CodeMirror 6** (`@codemirror/*`, `@lezer/markdown`) — the note editor
- **@fontsource** — Caveat / Patrick Hand bundled locally (no Google Fonts fetch)
- **tauri-plugin-global-shortcut** — system-wide hotkey
- **tauri-plugin-positioner** — window positioning

## Conventions

- Rust commands: `snake_case` (e.g., `create_note`)
- React components: `PascalCase` (e.g., `NoteWindow`)
- CSS classes: `kebab-case` (e.g., `note-window`)
- Frontend errors logged with `[Pin Notes]` prefix
- Rust errors propagated as `Result<T, String>`

## Releases

Every push to `main` runs `.github/workflows/release.yml`, which bumps the version and publishes an update that the in-app updater installs for all users. Work on a branch. Never push or merge to `main` until the owner has tested the build herself and said to ship.
