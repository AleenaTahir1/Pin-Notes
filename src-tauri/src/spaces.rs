//! macOS: notes that are kept on top also follow the user to other desktops and stay over
//! full screen apps. macOS only allows that for "panels" that don't activate their app, so
//! a note's window is turned into one. On Windows, on-top windows already do this.

use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(target_os = "macos")]
mod mac {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ffi::c_void;

    use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
    use objc2::{define_class, msg_send, sel, ClassType, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSPanel, NSResponder, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask};
    use objc2_foundation::{NSObject, NSString};
    use tauri::WebviewWindow;

    /// Takes the room of the window library's own fields (two flags), which stay in place
    /// while a window is a panel. Never read here.
    struct Reserved(#[allow(dead_code)] [std::cell::Cell<bool>; 2]);

    thread_local! {
        /// The class each panel had before, by address.
        static BEFORE: RefCell<HashMap<usize, &'static AnyClass>> = RefCell::new(HashMap::new());
    }

    fn become_panel(win: &AnyObject) {
        BEFORE.with_borrow_mut(|b| b.insert(win as *const _ as usize, win.class()));
        unsafe { AnyObject::set_class(win, NotePanel::class()) };
    }

    /// The web view watches its window (KVO), and macOS keeps track of that in the window's
    /// class. Give the window its own class back while watchers come and go; without this
    /// the app crashes when a note is closed.
    fn as_before(win: &AnyObject, change: impl FnOnce()) {
        let before = BEFORE.with_borrow(|b| b.get(&(win as *const _ as usize)).copied());
        if let Some(class) = before {
            unsafe { AnyObject::set_class(win, class) };
        }
        change();
        if before.is_some() {
            become_panel(win);
        }
    }

    define_class!(
        #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "PinNotePanel"]
        #[ivars = Reserved]
        struct NotePanel;

        impl NotePanel {
            // Borderless panels refuse the keyboard unless told otherwise.
            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key(&self) -> bool {
                true
            }
            #[unsafe(method(canBecomeMainWindow))]
            fn can_become_main(&self) -> bool {
                true
            }

            #[unsafe(method(addObserver:forKeyPath:options:context:))]
            fn add_observer(&self, observer: &AnyObject, key: &NSString, options: usize, context: *mut c_void) {
                as_before(self, || unsafe {
                    msg_send![self, addObserver: observer, forKeyPath: key, options: options, context: context]
                });
            }
            #[unsafe(method(removeObserver:forKeyPath:context:))]
            fn remove_observer_context(&self, observer: &AnyObject, key: &NSString, context: *mut c_void) {
                as_before(self, || unsafe {
                    msg_send![self, removeObserver: observer, forKeyPath: key, context: context]
                });
            }
            #[unsafe(method(removeObserver:forKeyPath:))]
            fn remove_observer(&self, observer: &AnyObject, key: &NSString) {
                as_before(self, || unsafe { msg_send![self, removeObserver: observer, forKeyPath: key] });
            }
        }
    );

    /// The NSWindow behind a window. Main thread only.
    fn ns(window: &WebviewWindow) -> Option<&NSWindow> {
        MainThreadMarker::new()?;
        let ptr = window.ns_window().ok()? as *const NSWindow;
        unsafe { ptr.as_ref() }
    }

    pub fn follow(window: &WebviewWindow, on: bool) {
        let Some(win) = ns(window) else { return };
        let class: &AnyClass = AsRef::<AnyObject>::as_ref(win).class();
        let is_panel = std::ptr::eq(class, NotePanel::class());
        if on && !is_panel {
            // Only the window class we know, and only while both take the same memory.
            let known = matches!(class.name().to_bytes(), b"TaoWindow" | b"NSKVONotifying_TaoWindow");
            if !known || NotePanel::class().instance_size() != class.instance_size() {
                return;
            }
            become_panel(win);
            win.setHidesOnDeactivate(false);
        }
        let mut mask = win.styleMask();
        mask.set(NSWindowStyleMask::NonactivatingPanel, on);
        if on || is_panel {
            win.setStyleMask(mask);
            // The window server only hears about the mask when a panel is created with it.
            if win.respondsToSelector(sel!(_setPreventsActivation:)) {
                let _: () = unsafe { msg_send![win, _setPreventsActivation: on] };
            }
        }
        win.setCollectionBehavior(if on {
            NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary
        } else {
            NSWindowCollectionBehavior::empty()
        });
    }

    /// Show without taking the keyboard away from what the user is doing.
    pub fn show_quietly(window: &WebviewWindow) {
        if let Some(win) = ns(window) {
            win.orderFrontRegardless();
        }
    }

    /// Show a note that follows the user and put the cursor in it, without switching to
    /// Pin Notes (that would leave the full screen app). False for ordinary windows.
    pub fn focus_in_place(window: &WebviewWindow) -> bool {
        let Some(win) = ns(window) else { return false };
        if !win.styleMask().contains(NSWindowStyleMask::NonactivatingPanel) {
            return false;
        }
        win.makeKeyAndOrderFront(None);
        true
    }
}

/// Whether notes on top should follow the user (menu bar setting, on by default).
fn wanted(app: &AppHandle) -> bool {
    app.state::<crate::settings::SettingsStore>().follow_spaces()
}

/// Make one note follow the user, or stay on its own desktop when it isn't kept on top.
pub fn apply(app: &AppHandle, window: &WebviewWindow, on_top: bool) {
    #[cfg(target_os = "macos")]
    {
        let (window, on) = (window.clone(), on_top && wanted(app));
        let _ = crate::window::on_main(app, move |_| mac::follow(&window, on));
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, window, on_top, wanted);
}

/// The setting changed: update every open note.
pub fn apply_all(app: &AppHandle) {
    for note in app.state::<crate::storage::NotesStorage>().get_all_notes().unwrap_or_default() {
        if let Some(window) = app.get_webview_window(&crate::window::note_label(&note.id)) {
            apply(app, &window, note.always_on_top);
        }
    }
}

/// Show a window. With `focus` the cursor goes into it; without, the user keeps typing
/// where they were.
pub fn show(app: &AppHandle, window: &WebviewWindow, focus: bool) {
    #[cfg(target_os = "macos")]
    {
        let win = window.clone();
        let done = crate::window::on_main(app, move |_| {
            if !focus {
                mac::show_quietly(&win);
                    return true;
            }
            mac::focus_in_place(&win)
        });
        if done == Ok(true) {
            return;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    let _ = window.show();
    if focus {
        let _ = window.set_focus();
    }
}
