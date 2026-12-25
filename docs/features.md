# Everything Pin Notes does

[Back to the README](../README.md)

## The full list

- **Always on top, your choice**: Notes float over other windows; the pin button on a note lets it sit behind your work instead
- **Obsidian sync**: Two-way sync with an Obsidian vault: edit notes in either app
- **Markdown formatting**: Headings (H1 to H6), **bold**, *italic*, ~~strikethrough~~, `inline code`, blockquotes, bullet lists, and tickable task checkboxes (`- [ ]` or `-[ ]`), shown live as you type (like Obsidian) and saved as plain markdown that round-trips with Obsidian
- **Pictures in notes**: Paste a screenshot or copied image with Ctrl+V (Cmd+V); copy text and pictures together into Word, Docs or email
- **Find in note**: Ctrl+F (Cmd+F) or the magnifier: matches are highlighted, Enter jumps to the next one
- **Save as**: Export a note as PDF, Word (.docx), a web page, Markdown or plain text from the ⋯ menu, to any folder you choose
- **Smooth editor**: Built on CodeMirror 6: the page follows your cursor, Enter continues lists, Enter on an empty item ends the list, full undo/redo, and long notes stay fast
- **Preview mode**: Markdown/template notes get an eye toggle to flip between editing and a clean, read-only rendered view
- **Templates**: Start notes from 9 built-in templates, or your own templates from your Obsidian vault
- **Dark mode**: Pastel-tinted dark theme with one-click toggle, synced across all notes
- **Notes list panel**: Browse, search, rename and pin-to-top your favorite notes
- **Open a file as a note**: The folder button in the notes list turns a PDF, Word document, web page, Markdown or text file into a note. Notes saved from Pin Notes come back exactly, pictures included
- **Highlighting**: Select text to pop up a color strip (5 colors) with an eraser to remove a highlight
- **Multiple note colors**: 8 pastel themes to color-code your notes
- **Font & text size**: Switch fonts (Handwriting, Clean, Mono) and step text size up/down, each note remembers both
- **Freeform sizing**: Drag any corner or edge to resize, all the way down to a thin one-line note; each note reopens at the size you left it
- **System tray**: Quick actions from the tray icon (new note, notes list, show all, quit). Notes stay out of the taskbar; the minus button hides a note and a click on the tray icon brings it back
- **Global shortcuts**: Create notes and open the list from anywhere on your desktop
- **Safe auto-save**: Notes save on their own within half a second, written safely with a backup copy so a crash or power cut can't wipe them
- **Remembers where you put them**: Notes reopen where you left them, and new notes open next to your mouse
- **Local storage**: JSON file persistence, no cloud, no account required
- **Frameless windows**: Draggable, borderless windows that feel like real sticky notes
- **Neumorphic design**: Soft, modern UI with subtle depth and shadows
- **Reminders**: In 1 hour, this evening, tomorrow or a date you pick. The note pops up in front when it's due, even if it was hidden, and can be snoozed for 10 minutes
- **Drag and drop**: Drop picture files onto a note
- **Undo a delete**: A deleted note can be brought back, pictures included
- **Edge Dock**: Push a note into the screen edge to tuck it away, hover to bring it back
- **Launch at startup**, and the app in **English or Chinese**

On a Mac, use Cmd where this page says Ctrl. The two shortcuts that work from any app are Control Option P and Control Option L.

## Quick Start

1. **Launch Pin Notes**: The app starts in the system tray
2. **Create a note**: Press `Ctrl+Alt+P` or right-click the tray icon
3. **Write anything**: Your note auto-saves as you type
4. **Pick a color**: Click the palette icon to change note color
5. **Highlight text**: Select text and a color strip pops up; pick a color (or the eraser to remove one)

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| **Ctrl+Alt+P** | Create a new note |
| **Ctrl+Alt+L** | Open notes list |
| **Ctrl+W** | Close the current note |
| **Ctrl+F** | Find in the current note |
| **Ctrl+S** | Save as (PDF, Word, web page, Markdown, text) |
| **Ctrl +** / **Ctrl −** | Larger / smaller text |
| **Ctrl+V** | Paste text or a picture |
| **Ctrl+Z** / **Ctrl+Shift+Z** | Undo / redo |

## System Tray

Right-click the tray icon for quick actions:

| Action | Description |
|--------|-------------|
| **New Note** | Create a new sticky note |
| **Notes List** | Open the notes list panel |
| **Show All** | Reopen every note, including closed and hidden ones |
| **Quit** | Close Pin Notes |

## Dark Mode

Click the **sun/moon** icon in the notes-list header to toggle dark mode. Your choice is saved and applies to every open note instantly. In dark mode each note keeps its color as a tint, so a Buttercream note reads as warm dark grey and a Sky note as a cool anthracite.

## Formatting (Markdown)

Notes understand plain Markdown, so anything you write stays readable in Obsidian and vice-versa:

| Type this | Get |
|-----------|-----|
| `# Heading` … `###### Heading` | Headings H1 to H6 |
| `**bold**` | **bold** |
| `*italic*` or `_italic_` | *italic* |
| `~~strike~~` | ~~strikethrough~~ |
| `` `code` `` | `inline code` |
| `> quote` | Blockquote |
| `- item` | Bullet list |
| `- [ ] task` / `-[ ] task` / `- [x] done` | Checkbox (click the box in the note to tick it off) |

Markdown renders when you reopen a note, or instantly via the **👁 Preview** toggle (it appears on the titlebar for any note containing markdown, flip between editing and a clean rendered view).

**Highlights:** select text and a small color strip pops up above it, pick one of 5 colors, or the eraser to remove a highlight. Stored as `==highlights==` for Obsidian. Use the **A− / A+** buttons on a note's titlebar to change its text size and the **Aa** button to change its font, each note remembers both.

## Templates

Skip the blank page, start a note from a template.

1. Open the **notes list** and click the **+** button.
2. Pick **Blank**, or one of the **9 built-in templates** (To-do list, Daily note, Meeting notes, Project plan, Habit tracker, Book notes, Pros & cons, Grocery list, Quick bullets).
3. The note opens pre-filled. `{{date}}` and `{{time}}` are replaced with the current date/time automatically.

**Your own templates (from Obsidian):** once a vault is connected (see below), create a folder named **`Templates`** inside it and drop in any `.md` files. They show up under **"From your vault"** in the **+** menu, so you can reuse the exact note layouts you already keep in Obsidian. (No vault connected yet? The menu shows a link to connect one.)

## Obsidian Sync

Keep your notes in sync with an Obsidian vault, edit them in Pin Notes **or** Obsidian.

1. Open the **notes list** and click the **link (chain)** icon in the header.
2. Pick a folder inside your vault (e.g. `YourVault\PinNotes`). The icon turns purple when sync is on.
3. That's it, edits flow both ways automatically. Each note becomes a `.md` file with front-matter; new `.md` files you add in Obsidian become notes.

**Custom templates:** add a `Templates` folder inside your vault and put `.md` files in it, they appear in Pin Notes' **+** menu under "From your vault" (see [Templates](#templates) above).

To stop, click the **unlink** icon (your `.md` files are kept). Notes: conflicts resolve last-write-wins, and deleting is one-way (delete in Pin Notes to remove a note for good). See [OBSIDIAN_INTEGRATION.md](../OBSIDIAN_INTEGRATION.md) for details.
