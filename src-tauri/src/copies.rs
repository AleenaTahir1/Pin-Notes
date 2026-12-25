//! Backup as Word, PDF, web page or plain text: every note gets a copy in the backup
//! folder, kept up to date but never read back (Markdown backup is two-way, see sync.rs).
//!
//! The files are made by the same code as Save as, which lives in the frontend, so a
//! hidden window (`index.html?view=copies`, src/backup/copies.ts) asks for one note after
//! another with `next_copy` and is closed when nothing is left.
//!
//! `backup-copies.json` remembers which file belongs to which note. Only files listed
//! there are ever replaced or removed.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::settings::SettingsStore;
use crate::storage::{data_dir, read_json_with_backup, write_atomic, Note, NotesStorage};

const WORKER: &str = "copies-worker";
/// A note that couldn't be saved is tried again after this long.
const RETRY: Duration = Duration::from_secs(60);
/// The hidden window is replaced if it hasn't answered for this long.
const STUCK: Duration = Duration::from_secs(90);

#[derive(Serialize, Deserialize, Clone)]
struct Copy {
    name: String,
    /// What the note looked like when it was saved (see `note_key`).
    key: String,
}

#[derive(Serialize, Deserialize, Default)]
struct Manifest {
    folder: String,
    format: String,
    files: HashMap<String, Copy>,
    /// Files of an earlier file type, removed once the new ones are all there.
    #[serde(default)]
    outdated: Vec<String>,
    /// The folder held a Markdown backup before.
    #[serde(default)]
    was_markdown: bool,
}

#[derive(Clone, Serialize, PartialEq, Debug)]
pub struct Job {
    id: String,
    path: String,
    format: String,
    content: String,
    color: String,
    #[serde(skip)]
    name: String,
    #[serde(skip)]
    key: String,
}

#[derive(Clone, Copy, Serialize, Default, PartialEq, Debug)]
pub struct Progress {
    /// Notes still to be saved.
    left: usize,
    /// Notes that couldn't be saved and will be tried again.
    failed: usize,
}

#[derive(Default)]
struct Inner {
    manifest: Manifest,
    /// Each note as it was on the last look, so a note is saved after typing pauses.
    seen: HashMap<String, String>,
    failed: HashMap<String, (String, Instant)>,
    job: Option<Job>,
    active: Option<Instant>,
}

pub struct Copies {
    inner: Mutex<Inner>,
    file: PathBuf,
}

/// Changes when the note's text or colour does. FNV-1a: the same on every computer.
fn note_key(note: &Note) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in note.color.bytes().chain([0]).chain(note.content.bytes()) {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

impl Inner {
    fn needs_copy(&self, note: &Note, folder: &Path) -> bool {
        if note.content.trim().is_empty() {
            return false; // nothing to save; an earlier copy stays as it was
        }
        let key = note_key(note);
        !self.manifest.files.get(&note.id).is_some_and(|c| c.key == key && folder.join(&c.name).exists())
    }

    fn recently_failed(&self, note: &Note) -> bool {
        self.failed.get(&note.id).is_some_and(|(key, at)| *key == note_key(note) && at.elapsed() < RETRY)
    }

    fn progress(&self, notes: &[Note], folder: &Path) -> Progress {
        let waiting: Vec<_> = notes.iter().filter(|n| self.needs_copy(n, folder)).collect();
        let failed = waiting.iter().filter(|n| self.recently_failed(n)).count();
        Progress { left: waiting.len() - failed, failed }
    }

    /// `<title>.<ext>`, or `<title>-<id>.<ext>` when another file already has that name.
    fn name_for(&self, note: &Note, folder: &Path) -> String {
        let title = crate::sync::file_title(&note.content);
        let ext = &self.manifest.format;
        let short = note.id.split('-').next().unwrap_or("note");
        let (plain, with_id) = (format!("{title}.{ext}"), format!("{title}-{short}.{ext}"));
        let mine = self.manifest.files.get(&note.id).map(|c| c.name.as_str());
        if mine == Some(plain.as_str()) || mine == Some(with_id.as_str()) {
            return mine.unwrap_or_default().to_string();
        }
        let taken = folder.join(&plain).exists()
            || self.manifest.files.iter().any(|(id, c)| *id != note.id && c.name.to_lowercase() == plain.to_lowercase());
        if taken { with_id } else { plain }
    }

    fn next(&mut self, notes: &[Note], folder: &Path) -> Option<Job> {
        let note = notes.iter().find(|n| {
            self.needs_copy(n, folder) && !self.recently_failed(n) && self.seen.get(&n.id) == Some(&note_key(n))
        })?;
        let name = self.name_for(note, folder);
        let job = Job {
            id: note.id.clone(),
            path: folder.join(&name).to_string_lossy().into_owned(),
            format: self.manifest.format.clone(),
            content: note.content.clone(),
            color: note.color.clone(),
            name,
            key: note_key(note),
        };
        self.job = Some(job.clone());
        Some(job)
    }

    fn finished(&mut self, id: &str, ok: bool, folder: &Path) {
        let Some(job) = self.job.take().filter(|j| j.id == id) else { return };
        if !ok || !folder.join(&job.name).exists() {
            self.failed.insert(job.id, (job.key, Instant::now()));
            return;
        }
        self.failed.remove(id);
        let old = self.manifest.files.insert(job.id, Copy { name: job.name.clone(), key: job.key });
        // The title changed, so the copy got a new name.
        if let Some(old) = old.filter(|o| o.name.to_lowercase() != job.name.to_lowercase()) {
            let _ = std::fs::remove_file(folder.join(old.name));
        }
    }

    /// Start using `folder` with `format`.
    fn switch(&mut self, folder: &str, format: &str, was_markdown: bool) {
        self.job = None;
        self.failed.clear();
        if self.manifest.folder != folder {
            self.manifest = Manifest { folder: folder.into(), ..Default::default() };
        }
        if self.manifest.format != format {
            let old = std::mem::take(&mut self.manifest.files);
            self.manifest.outdated.extend(old.into_values().map(|c| c.name));
            self.manifest.format = format.into();
        }
        self.manifest.was_markdown |= was_markdown;
    }
}

impl Copies {
    pub fn new() -> Self {
        let file = data_dir().join("backup-copies.json");
        let manifest = read_json_with_backup(&file);
        Self { inner: Mutex::new(Inner { manifest, ..Default::default() }), file }
    }

    fn save(&self, inner: &Inner) {
        let saved = serde_json::to_vec_pretty(&inner.manifest).map(|json| write_atomic(&self.file, &json));
        if !matches!(saved, Ok(Ok(()))) {
            eprintln!("[Pin Notes] Could not save the list of backup copies");
        }
    }

    /// Everything is saved in the new file type: tidy up what the old one left behind.
    fn tidy(&self, inner: &mut Inner, notes: &[Note], folder: &Path, images: &Path) {
        if inner.manifest.outdated.is_empty() && !inner.manifest.was_markdown {
            return;
        }
        for name in std::mem::take(&mut inner.manifest.outdated) {
            let _ = std::fs::remove_file(folder.join(name));
        }
        if std::mem::take(&mut inner.manifest.was_markdown) {
            crate::sync::remove_plain_copies(folder, notes, images);
        }
        self.save(inner);
    }
}

/// The backup folder or its file type was just chosen. `was_markdown`: this folder held a
/// Markdown backup until now.
pub fn start(app: &AppHandle, was_markdown: bool) {
    let Some((folder, format)) = app.state::<SettingsStore>().copies_folder() else { return };
    let copies = app.state::<Copies>();
    if let Ok(mut inner) = copies.inner.lock() {
        inner.switch(&folder.to_string_lossy(), &format, was_markdown);
        for note in app.state::<NotesStorage>().get_all_notes().unwrap_or_default() {
            inner.seen.insert(note.id.clone(), note_key(&note)); // no need to wait for a pause
        }
        copies.save(&inner);
    }
    tick(app);
}

/// Back to Markdown in the same folder: the copies are no longer kept up to date.
pub fn remove_all(app: &AppHandle, folder: &Path) {
    let copies = app.state::<Copies>();
    let Ok(mut inner) = copies.inner.lock() else { return };
    if Path::new(&inner.manifest.folder) == folder {
        let manifest = std::mem::take(&mut inner.manifest);
        for name in manifest.files.into_values().map(|c| c.name).chain(manifest.outdated) {
            let _ = std::fs::remove_file(folder.join(name));
        }
        copies.save(&inner);
    }
}

/// A note was deleted: its copy goes too.
pub fn remove(app: &AppHandle, id: &str) {
    let Some((folder, _)) = app.state::<SettingsStore>().copies_folder() else { return };
    let copies = app.state::<Copies>();
    let Ok(mut inner) = copies.inner.lock() else { return };
    if inner.job.as_ref().is_some_and(|j| j.id == id) {
        inner.job = None;
    }
    if Path::new(&inner.manifest.folder) == folder {
        if let Some(copy) = inner.manifest.files.remove(id) {
            let _ = std::fs::remove_file(folder.join(copy.name));
            copies.save(&inner);
        }
    }
}

/// True when `folder` already holds copies made by this app.
pub fn owns(app: &AppHandle, folder: &Path) -> bool {
    app.state::<Copies>()
        .inner
        .lock()
        .is_ok_and(|i| Path::new(&i.manifest.folder) == folder && !i.manifest.files.is_empty())
}

pub fn progress(app: &AppHandle) -> Progress {
    let Some((folder, _)) = app.state::<SettingsStore>().copies_folder() else { return Progress::default() };
    let notes = app.state::<NotesStorage>().get_all_notes().unwrap_or_default();
    app.state::<Copies>().inner.lock().map(|i| i.progress(&notes, &folder)).unwrap_or_default()
}

/// Every few seconds (lib.rs): start the hidden window if notes changed since their copy.
pub fn tick(app: &AppHandle) {
    let settings = app.state::<SettingsStore>();
    let Some((folder, format)) = settings.copies_folder().filter(|(f, _)| f.is_dir()) else { return };
    let Ok(notes) = app.state::<NotesStorage>().get_all_notes() else { return };
    let copies = app.state::<Copies>();
    let stuck = {
        let Ok(mut inner) = copies.inner.lock() else { return };
        if inner.manifest.format != format || Path::new(&inner.manifest.folder) != folder {
            inner.switch(&folder.to_string_lossy(), &format, false);
        }
        let ready = notes.iter().any(|n| {
            inner.seen.get(&n.id) == Some(&note_key(n)) && inner.needs_copy(n, &folder) && !inner.recently_failed(n)
        });
        inner.seen = notes.iter().map(|n| (n.id.clone(), note_key(n))).collect();
        let running = inner.active.is_some_and(|t| t.elapsed() < STUCK);
        if !ready || running {
            return;
        }
        // It went quiet in the middle of a note: leave that one for later.
        if let Some(job) = inner.job.take() {
            inner.failed.insert(job.id, (job.key, Instant::now()));
        }
        inner.active.replace(Instant::now()).is_some()
    };
    let result = crate::window::on_main(app, move |app| {
        if let Some(old) = app.get_webview_window(WORKER).filter(|_| stuck) {
            let _ = old.destroy();
        }
        WebviewWindowBuilder::new(app, WORKER, WebviewUrl::App("index.html?view=copies".into()))
            .title("Pin Notes backup")
            .inner_size(400.0, 300.0)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .decorations(false)
            .build()
            .map(|_| ())
            .map_err(|e| e.to_string())
    });
    if let Err(e) = result.and_then(|r| r) {
        eprintln!("[Pin Notes] Could not start the backup: {e}");
        if let Ok(mut inner) = copies.inner.lock() {
            inner.active = None;
        }
    }
}

/// The hidden window asks what to save next, after reporting how the last one went.
/// None means it is done; the window is closed then.
#[tauri::command]
pub async fn next_copy(
    app: AppHandle,
    storage: State<'_, NotesStorage>,
    settings: State<'_, SettingsStore>,
    copies: State<'_, Copies>,
    done: Option<String>,
    ok: bool,
) -> Result<Option<Job>, String> {
    let notes = storage.get_all_notes()?;
    let folder = settings.copies_folder().map(|(f, _)| f).filter(|f| f.is_dir());
    let (job, progress) = {
        let mut inner = copies.inner.lock().map_err(|e| e.to_string())?;
        let mut job = None;
        let mut progress = Progress::default();
        if let Some(folder) = folder.filter(|f| *f == Path::new(&inner.manifest.folder)) {
            if let Some(id) = done {
                inner.finished(&id, ok, &folder);
                copies.save(&inner);
            }
            job = inner.next(&notes, &folder);
            progress = inner.progress(&notes, &folder);
            if progress == Progress::default() {
                copies.tidy(&mut inner, &notes, &folder, &storage.images_dir());
            }
        }
        inner.active = job.as_ref().map(|_| Instant::now());
        (job, progress)
    };
    let _ = app.emit_to("notes-list", "backup-progress", progress);
    if job.is_none() {
        if let Some(window) = app.get_webview_window(WORKER) {
            let _ = window.destroy();
        }
    }
    Ok(job)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, content: &str) -> Note {
        let mut n = Note::new(id.into(), "#fff9c4".into(), 0, 0);
        n.content = content.into();
        n
    }

    fn setup(name: &str) -> (Inner, PathBuf) {
        let dir = std::env::temp_dir().join(format!("pin-copies-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut inner = Inner::default();
        inner.switch(&dir.to_string_lossy(), "pdf", false);
        (inner, dir)
    }

    /// Do what the hidden window does until nothing is left.
    fn run(inner: &mut Inner, notes: &[Note], dir: &Path) -> Vec<String> {
        inner.seen = notes.iter().map(|n| (n.id.clone(), note_key(n))).collect();
        let mut made = vec![];
        while let Some(job) = inner.next(notes, dir) {
            std::fs::write(&job.path, &job.content).unwrap();
            made.push(job.name.clone());
            inner.finished(&job.id, true, dir);
        }
        made
    }

    #[test]
    fn saves_new_and_changed_notes_only() {
        let (mut inner, dir) = setup("changes");
        let mut notes = vec![note("aaaa-1", "# Milk"), note("bbbb-2", "Eggs"), note("cccc-3", "  ")];
        assert_eq!(run(&mut inner, &notes, &dir), ["Milk.pdf", "Eggs.pdf"]); // blank notes are skipped
        assert!(run(&mut inner, &notes, &dir).is_empty());
        notes[1].content = "Bread\nand eggs".into();
        assert_eq!(inner.progress(&notes, &dir), Progress { left: 1, failed: 0 });
        assert!(inner.next(&notes, &dir).is_none(), "waits until typing pauses");
        assert_eq!(run(&mut inner, &notes, &dir), ["Bread.pdf"]);
        assert!(!dir.join("Eggs.pdf").exists(), "the old name is gone");
        std::fs::remove_file(dir.join("Milk.pdf")).unwrap();
        assert_eq!(run(&mut inner, &notes, &dir), ["Milk.pdf"], "a missing copy is made again");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn never_replaces_files_it_did_not_make() {
        let (mut inner, dir) = setup("others");
        std::fs::write(dir.join("Milk.pdf"), "someone's own").unwrap();
        let notes = [note("aaaa-1", "Milk"), note("bbbb-2", "milk"), note("dddd-4", "Tea"), note("eeee-5", "tea")];
        assert_eq!(run(&mut inner, &notes, &dir), ["Milk-aaaa.pdf", "milk-bbbb.pdf", "Tea.pdf", "tea-eeee.pdf"]);
        assert_eq!(std::fs::read_to_string(dir.join("Milk.pdf")).unwrap(), "someone's own");
        assert!(run(&mut inner, &notes, &dir).is_empty(), "names stay put");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_note_does_not_block_the_others() {
        let (mut inner, dir) = setup("failed");
        let notes = [note("aaaa-1", "One"), note("bbbb-2", "Two")];
        inner.seen = notes.iter().map(|n| (n.id.clone(), note_key(n))).collect();
        let first = inner.next(&notes, &dir).unwrap();
        inner.finished(&first.id, false, &dir);
        assert_eq!(run(&mut inner, &notes, &dir), ["Two.pdf"]);
        assert_eq!(inner.progress(&notes, &dir), Progress { left: 0, failed: 1 });
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_file_type_replaces_the_old_copies_at_the_end() {
        let (mut inner, dir) = setup("types");
        let notes = [note("aaaa-1", "One")];
        run(&mut inner, &notes, &dir);
        inner.switch(&dir.to_string_lossy(), "txt", false);
        assert!(dir.join("One.pdf").exists());
        assert_eq!(run(&mut inner, &notes, &dir), ["One.txt"]);
        let copies = Copies { inner: Mutex::default(), file: dir.join("list.json") };
        copies.tidy(&mut inner, &notes, &dir, &dir);
        assert!(!dir.join("One.pdf").exists() && dir.join("One.txt").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
