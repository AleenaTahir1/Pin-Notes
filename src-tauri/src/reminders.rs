//! Reminders: a note can be set to pop up at a time. A background tick (lib.rs) fires
//! the ones that are due, including any that came due while Pin Notes wasn't running.

use tauri::{AppHandle, Emitter, Manager};

use crate::storage::NotesStorage;
use crate::window::{note_label, show_note};

/// Set or clear a note's reminder (unix seconds).
#[tauri::command]
pub fn set_note_reminder(app: AppHandle, id: String, at: Option<i64>) -> Result<(), String> {
    app.state::<NotesStorage>()
        .update_note_with(&id, false, |n| {
            n.reminder_at = at;
            n.reminder_ringing = false;
        })?
        .ok_or("Note not found")?;
    let _ = app.emit_to("notes-list", "notes-changed", ());
    Ok(())
}

/// The user saw the reminder: hide the banner.
#[tauri::command]
pub fn dismiss_reminder(app: AppHandle, id: String) -> Result<(), String> {
    app.state::<NotesStorage>().update_note_with(&id, false, |n| n.reminder_ringing = false)?;
    Ok(())
}

/// Ids of notes whose reminder time has come, given the current time.
pub fn due(notes: &[crate::storage::Note], now: i64) -> Vec<String> {
    notes
        .iter()
        .filter(|n| n.reminder_at.is_some_and(|t| t <= now))
        .map(|n| n.id.clone())
        .collect()
}

/// Pop up every note whose reminder is due.
pub fn fire_due(app: &AppHandle) {
    let storage = app.state::<NotesStorage>();
    let ids = match storage.data.lock() {
        Ok(data) => due(&data.notes, chrono::Utc::now().timestamp()),
        Err(_) => return,
    };
    for id in ids {
        let _ = storage.update_note_with(&id, false, |n| {
            n.reminder_at = None;
            n.reminder_ringing = true;
        });
        let _ = show_note(app, &id, true);
        if let Some(window) = app.get_webview_window(&note_label(&id)) {
            // Back from the screen edge if it was docked there, and ask for attention
            // (taskbar flash on Windows, Dock bounce on macOS).
            if crate::edge_dock::is_docked_hidden(app, &id) {
                let (app, id) = (app.clone(), id.clone());
                tauri::async_runtime::spawn(async move {
                    let _ = crate::edge_dock::reveal_docked_note(app, id).await;
                });
            }
            let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
        let _ = app.emit_to(note_label(&id).as_str(), "note-reminder", ());
        let _ = app.emit_to("notes-list", "notes-changed", ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::Note;

    #[test]
    fn only_due_reminders_fire() {
        let mut a = Note::new("a".into(), "#fff".into(), 0, 0);
        a.reminder_at = Some(100);
        let mut b = Note::new("b".into(), "#fff".into(), 0, 0);
        b.reminder_at = Some(200);
        let c = Note::new("c".into(), "#fff".into(), 0, 0);
        assert_eq!(due(&[a.clone(), b.clone(), c.clone()], 150), vec!["a".to_string()]);
        assert_eq!(due(&[a, b, c], 200).len(), 2);
    }

    #[test]
    fn old_notes_without_reminder_fields_still_load() {
        let json = r##"{"id":"x","content":"","color":"#fff","position_x":0,"position_y":0,"width":1,"height":1,"created_at":0,"updated_at":0,"is_visible":true}"##;
        let n: Note = serde_json::from_str(json).unwrap();
        assert_eq!(n.reminder_at, None);
        assert!(!n.reminder_ringing);
    }
}
