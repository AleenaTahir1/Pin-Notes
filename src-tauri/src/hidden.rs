//! Notes hidden with the – button. They have no taskbar button, so the tray / menu bar
//! icon brings them back, most recently hidden first. A note that stays hidden for a
//! minute gives its window (and the memory behind it) back; it is rebuilt when shown.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::hide_all::HiddenByShortcut;
use crate::storage::NotesStorage;
use crate::window::{create_notes_list_window, note_label, show_note};

const RELEASE_AFTER: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct HiddenNotes {
    /// (note id, which hide this was), oldest first.
    stack: Mutex<Vec<(String, u64)>>,
    next: AtomicU64,
}

impl HiddenNotes {
    fn push(&self, id: &str) -> u64 {
        let token = self.next.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut s) = self.stack.lock() {
            s.retain(|(i, _)| i != id);
            s.push((id.to_string(), token));
        }
        token
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut s) = self.stack.lock() {
            s.retain(|(i, _)| i != id);
        }
    }

    pub fn contains(&self, id: &str) -> bool {
        self.stack.lock().is_ok_and(|s| s.iter().any(|(i, _)| i == id))
    }

    fn pop(&self) -> Option<String> {
        self.stack.lock().ok()?.pop().map(|(id, _)| id)
    }

    fn still_hidden(&self, id: &str, token: u64) -> bool {
        self.stack.lock().is_ok_and(|s| s.iter().any(|(i, t)| i == id && *t == token))
    }
}

/// The – button. The note's window saves its text before calling this.
#[tauri::command]
pub async fn hide_note(app: AppHandle, id: String) -> Result<(), String> {
    let Some(window) = app.get_webview_window(&note_label(&id)) else {
        return Ok(());
    };
    let token = app.state::<HiddenNotes>().push(&id);
    window.hide().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        std::thread::sleep(RELEASE_AFTER);
        if app.state::<HiddenNotes>().still_hidden(&id, token) {
            if let Some(window) = app.get_webview_window(&note_label(&id)) {
                let _ = window.destroy();
            }
        }
    });
    Ok(())
}

/// Click on the tray / menu bar icon: bring back the note hidden last. With nothing
/// hidden, open the notes list. After the hide-all shortcut, all of those come back.
pub fn bring_back(app: &AppHandle) -> Result<(), String> {
    if app.state::<HiddenByShortcut>().any() {
        crate::hide_all::bring_back(app);
        return Ok(());
    }
    while let Some(id) = app.state::<HiddenNotes>().pop() {
        // It may have been deleted from the list meanwhile.
        if app.state::<NotesStorage>().get_note(&id)?.is_some() {
            return show_note(app, &id, true);
        }
    }
    create_notes_list_window(app)
}

#[cfg(target_os = "macos")]
pub fn any(app: &AppHandle) -> bool {
    app.state::<HiddenByShortcut>().any() || app.state::<HiddenNotes>().stack.lock().is_ok_and(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_hidden_comes_back_first() {
        let h = HiddenNotes::default();
        h.push("a");
        h.push("b");
        h.push("a"); // hidden again: now the most recent
        assert_eq!(h.pop().as_deref(), Some("a"));
        assert_eq!(h.pop().as_deref(), Some("b"));
        assert_eq!(h.pop(), None);
    }

    #[test]
    fn reopening_a_note_cancels_its_release() {
        let h = HiddenNotes::default();
        let first = h.push("a");
        h.remove("a");
        let second = h.push("a");
        assert!(!h.still_hidden("a", first));
        assert!(h.still_hidden("a", second));
        assert!(h.contains("a"));
    }
}
