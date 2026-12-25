# Development guide

[Back to the README](../README.md)

## What you need

- Node.js 22 (the version the automatic checks use)
- Rust, stable
- The [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your system

## Run it

```bash
git clone https://github.com/AleenaTahir1/Pin-Notes.git
cd Pin-Notes
npm install
npm run tauri dev
```

## Test and build

```bash
npm test
npm run tauri build
```

Pull requests are welcome. Please read [CONTRIBUTING.md](../CONTRIBUTING.md) first.

## Project Structure

```
Pin-Notes/
├── src/                    # The windows (React and TypeScript)
│   ├── components/         # Note window, notes list, menus, update popup
│   ├── editor/             # The note editor: live Markdown, find, pictures, copy, save as, open files
│   ├── store/              # Notes, theme and languages
│   ├── styles/             # CSS
│   └── types.ts            # Shared types, colours, fonts and text sizes
├── src-tauri/src/          # The app itself (Rust)
│   ├── storage.rs          # Saving notes and pictures, with a backup copy
│   ├── window.rs           # Note windows
│   ├── reminders.rs        # Reminders
│   ├── clipboard.rs        # Copying text and pictures to other apps
│   ├── edge_dock.rs        # Tucking notes into the screen edge
│   ├── hidden.rs           # Hiding notes and bringing them back
│   ├── import.rs, pdf.rs   # Opening files as notes, saving PDFs
│   ├── sync.rs             # Two-way Obsidian sync
│   ├── hotkey.rs, tray.rs  # Shortcuts and the tray or menu bar icon
│   └── commands.rs, lib.rs # Commands the windows call, and app setup
└── docs/                   # These guides, and the pictures in the README
```

## Tech Stack

- **Frontend**: React 19, TypeScript, Zustand
- **Backend**: Rust, Tauri 2
- **Markdown**: Two-way Obsidian sync (custom highlight syntax `==text==`)
- **UI Style**: Neumorphic design
- **Build**: Vite
