import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getCurrentWindow, currentMonitor, LogicalSize, LogicalPosition } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useNoteStore } from '../store/noteStore';
import { NoteEditor } from './NoteEditor';
import { ColorPicker } from './ColorPicker';
import { MoreMenu } from './MoreMenu';
import { saveNoteAs, type ExportFormat } from '../editor/exportNote';
import { formatReminder } from '../editor/reminders';
import { NOTE_FONTS, toDarkPastel, lightenColor, isDarkColor, DEFAULT_FONT_SIZE, stepFontSize, hasMarkdown } from '../types';
import { useTheme } from '../store/theme';
import { useI18n } from '../store/i18n';

const LEFT_BUTTONS = ['list', 'color', 'font', 'preview'] as const;
const RIGHT_BUTTONS = ['bell', 'find', 'pin'] as const;

interface NoteWindowProps {
  noteId: string;
}

interface AppSettings {
  vault_path: string | null;
  edge_dock_enabled: boolean;
  auto_start: boolean;
}

interface SettingsChangedPayload {
  edge_dock_enabled: boolean;
  auto_start: boolean;
}

const EDGE_SNAP_DEBOUNCE_MS = 300;
const EDGE_AUTO_HIDE_DELAY_MS = 500;
const EDGE_MOVE_BUFFER_MS = 650;

export function NoteWindow({ noteId }: NoteWindowProps) {
  const {
    note,
    isLoading,
    loadNote,
    setContent,
    setColor,
    setFont,
    setFontSize,
    setSize,
    setOnTop,
    closeNote,
    save,
    pullExternal,
  } = useNoteStore();

  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [edgeDockEnabled, setEdgeDockEnabled] = useState(false);
  const dockedRef = useRef(false);
  const hiddenRef = useRef(false);
  const mouseInsideRef = useRef(false);
  const suppressMovedUntilRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The preview/edit (eye) toggle only applies to notes that actually contain markdown
  // or rendered template content — plain notes never show it.
  const canPreview = useMemo(() => (note ? hasMarkdown(note.content) : false), [note?.content]);
  // If the markdown is removed (or we load a plain note), drop back to edit mode.
  useEffect(() => {
    if (!canPreview && previewMode) setPreviewMode(false);
  }, [canPreview, previewMode]);

  // The note remembers its own font; derive the index from the stored value so it
  // restores on reopen. Falls back to the first font when unset/unknown.
  const fontIndex = useMemo(() => {
    const i = NOTE_FONTS.findIndex((f) => f.value === note?.font);
    return i >= 0 ? i : 0;
  }, [note?.font]);

  useEffect(() => {
    loadNote(noteId);
  }, [noteId, loadNote]);

  // Keep the OS window title in the active language.
  useEffect(() => {
    getCurrentWindow().setTitle(t('app.noteTitle')).catch(() => {});
  }, [lang, t]);

  // The window is created hidden (see create_note_window). Reveal it only once the note
  // has actually rendered, so it opens smoothly instead of flashing an empty window.
  useEffect(() => {
    if (isLoading) return;
    const win = getCurrentWindow();
    // Only notes the user just created/opened take focus; restored notes don't grab
    // the keyboard from whatever the user is typing in.
    const takeFocus = new URLSearchParams(window.location.search).get('focus') === '1';
    const raf = requestAnimationFrame(() => {
      win.show().catch(() => {});
      if (takeFocus) win.setFocus().catch(() => {});
    });
    return () => cancelAnimationFrame(raf);
  }, [isLoading]);

  // Persist the window size after the user finishes resizing (debounced). Covers both
  // the corner handle and any OS edge-resize. Tiny sizes (minimize transients) are ignored.
  useEffect(() => {
    const win = getCurrentWindow();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let factor = 1;
    win.scaleFactor().then((f) => { factor = f; }).catch(() => {});
    const unlistenP = win.onResized(({ payload }) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const w = payload.width / factor;
        const h = payload.height / factor;
        if (w < 80 || h < 62) return; // ignore minimize / transient sizes (below the min)
        // Not while the window is grown for the ⋯ menu, or being put back afterwards.
        if (menuGrowRef.current || performance.now() < restoringUntilRef.current) return;
        setSize(w, h);
      }, 400);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unlistenP.then((un) => un()).catch(() => {});
    };
  }, [setSize]);

  // Renamed from the notes list: show the new text straight away.
  useEffect(() => {
    const unlistenP = getCurrentWindow().listen<string>('note-content-changed', ({ payload }) => {
      useNoteStore.setState((s) => (s.note ? { note: { ...s.note, content: payload } } : {}));
    });
    return () => {
      unlistenP.then((un) => un()).catch(() => {});
    };
  }, []);

  // Only poll for external (Obsidian) edits when a vault is actually connected.
  // When it isn't (the common case) nothing external changes the note, so we skip
  // the per-window polling entirely to save CPU/battery.
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    let active = true;
    const check = () =>
      invoke<string | null>('get_sync_status')
        .then((v) => active && setSyncing(!!v))
        .catch(() => {});
    check();
    const id = setInterval(check, 20000); // re-check vault status occasionally (cheap)
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  // Pick up edits made to this note inside Obsidian. Only refresh while the user is
  // NOT typing in this note's editor, so we never clobber in-progress input.
  useEffect(() => {
    if (!syncing) return;
    const interval = setInterval(() => {
      const editingHere = !!document.activeElement?.closest('.cm-editor');
      if (!editingHere) pullExternal();
    }, 3000);
    return () => clearInterval(interval);
  }, [syncing, pullExternal]);

  useEffect(() => {
    const handleClickOutside = () => {
      if (showColorPicker) setShowColorPicker(false);
    };

    if (showColorPicker) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [showColorPicker]);

  // QQ-style edge docking: read the current setting, and react to tray toggles.
  // Turning the feature off reveals any hidden note immediately.
  useEffect(() => {
    let active = true;
    invoke<AppSettings>('get_settings')
      .then((settings) => {
        if (active) setEdgeDockEnabled(settings.edge_dock_enabled);
      })
      .catch(() => {});

    const unlistenP = listen<SettingsChangedPayload>('settings-changed', (event) => {
      setEdgeDockEnabled(event.payload.edge_dock_enabled);
      if (event.payload.edge_dock_enabled) return;
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (moveTimerRef.current) {
        clearTimeout(moveTimerRef.current);
        moveTimerRef.current = null;
      }
      if (hiddenRef.current) {
        hiddenRef.current = false;
        invoke('reveal_docked_note', { noteId }).catch(() => {});
      }
      dockedRef.current = false;
    });

    return () => {
      active = false;
      unlistenP.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [noteId]);

  const moveNoteToEdge = useCallback(async (autoHide: boolean) => {
    suppressMovedUntilRef.current = performance.now() + EDGE_MOVE_BUFFER_MS;
    if (autoHide) {
      // 正在编辑/输入，或鼠标已经回到窗口内时，绝不自动收起。
      // hasFocus() 保证只有窗口真正持有时才算“编辑中”，避免残留的 DOM 焦点
      // （点过一次编辑器后 activeElement 不会自动清空）把隐藏永久拦截掉。
      const editing =
        document.hasFocus() && !!document.activeElement?.closest('.note-editable');
      if (editing || mouseInsideRef.current) return false;
    }
    try {
      const edge = await invoke<string | null>('snap_note_to_edge', { noteId, autoHide });
      if (autoHide) {
        hiddenRef.current = edge != null;
      } else {
        hiddenRef.current = false;
        dockedRef.current = edge != null;
      }
      return edge != null;
    } catch {
      return false;
    }
  }, [noteId]);

  const revealDockedNote = useCallback(async () => {
    suppressMovedUntilRef.current = performance.now() + EDGE_MOVE_BUFFER_MS;
    try {
      const revealed = await invoke<boolean>('reveal_docked_note', { noteId });
      if (revealed) {
        hiddenRef.current = false;
        dockedRef.current = true;
      }
      return revealed;
    } catch {
      return false;
    }
  }, [noteId]);

  const scheduleAutoHide = useCallback(() => {
    if (!edgeDockEnabled || hiddenRef.current || !dockedRef.current) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      moveNoteToEdge(true);
    }, EDGE_AUTO_HIDE_DELAY_MS);
  }, [edgeDockEnabled, moveNoteToEdge]);

  useEffect(() => {
    const win = getCurrentWindow();
    const unlistenP = win.onMoved(() => {
      // Programmatic snap/reveal moves are buffered; only user drags schedule a snap.
      if (hiddenRef.current) return;
      if (performance.now() < suppressMovedUntilRef.current) return;
      if (moveTimerRef.current) clearTimeout(moveTimerRef.current);
      moveTimerRef.current = setTimeout(() => {
        moveNoteToEdge(false);
      }, EDGE_SNAP_DEBOUNCE_MS);
    });
    return () => {
      unlistenP.then((unlisten) => unlisten()).catch(() => {});
      if (moveTimerRef.current) clearTimeout(moveTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [moveNoteToEdge]);

  // 输入期间被跳过的那次隐藏，在焦点真正离开后补上（鼠标已不在窗口内时）。
  useEffect(() => {
    const win = getCurrentWindow();
    const unlistenP = win.onFocusChanged(({ payload: focused }) => {
      if (!focused && !mouseInsideRef.current) {
        scheduleAutoHide();
      }
    });
    return () => {
      unlistenP.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [scheduleAutoHide]);

  const handleMouseEnter = useCallback(() => {
    mouseInsideRef.current = true;
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (hiddenRef.current) {
      revealDockedNote();
    }
  }, [revealDockedNote]);

  const handleMouseLeave = useCallback(() => {
    mouseInsideRef.current = false;
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  const handleStartDrag = useCallback(async (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    // Grabbing a hidden note's edge strip reveals it first, so the drag starts
    // from the full window instead of fighting the reveal animation.
    if (hiddenRef.current) {
      hiddenRef.current = false;
      suppressMovedUntilRef.current = performance.now() + EDGE_MOVE_BUFFER_MS;
      try {
        await invoke<boolean>('reveal_docked_note', { noteId });
      } catch {
        // fall through and start dragging anyway
      }
    }
    // 开始拖动说明用户已离开编辑状态：清掉编辑器残留焦点，
    // 否则后续自动收起会被“正在编辑”误判一直拦截。
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('.note-editable')
    ) {
      document.activeElement.blur();
    }
    setIsDragging(true);
    try {
      const win = getCurrentWindow();
      await win.startDragging();
    } catch (err) {
      console.warn('Window drag failed:', err);
    } finally {
      setIsDragging(false);
    }
  }, [noteId]);

  const handleClose = useCallback(async () => {
    await closeNote();
  }, [closeNote]);

  // Notes have no taskbar button, so "minimize" hides the note; it comes back from the
  // notes list (click it) or the tray (Show All Notes).
  const handleMinimize = useCallback(async () => {
    try {
      await save();
      await getCurrentWindow().hide();
    } catch (err) {
      console.warn('Hide failed:', err);
    }
  }, [save]);

  const onTop = note?.always_on_top !== false;
  const handleToggleOnTop = useCallback(() => {
    setOnTop(!onTop);
  }, [onTop, setOnTop]);

  const handleOpenNotesList = useCallback(async () => {
    try {
      await invoke('open_notes_list');
    } catch (error) {
      console.error('[Pin Notes] Failed to open notes list:', error);
    }
  }, []);

  const handleCycleFont = useCallback(() => {
    const next = (fontIndex + 1) % NOTE_FONTS.length;
    setFont(NOTE_FONTS[next].value);
  }, [fontIndex, setFont]);

  // Per-note text size (persisted via note.font_size). Two buttons step the presets.
  const fontSize = note?.font_size && note.font_size > 0 ? note.font_size : DEFAULT_FONT_SIZE;
  const handleDecreaseFont = useCallback(() => {
    setFontSize(stepFontSize(fontSize, -1));
  }, [fontSize, setFontSize]);
  const handleIncreaseFont = useCallback(() => {
    setFontSize(stepFontSize(fontSize, 1));
  }, [fontSize, setFontSize]);

  // Drag the corner handle to resize the window. The final size is persisted by the
  // onResized listener below (the drag itself is handled by the OS).
  const handleResizeStart = useCallback(async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await getCurrentWindow().startResizeDragging('SouthEast');
    } catch (err) {
      console.warn('Resize failed:', err);
    }
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.ctrlKey && e.key === 'w') {
      e.preventDefault();
      handleClose();
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    // Ctrl/Cmd+S: Save as…   Ctrl/Cmd + / −: text size
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      setShowMore((v) => !v);
    } else if (e.key === '=' || e.key === '+') {
      e.preventDefault();
      handleIncreaseFont();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      handleDecreaseFont();
    }
  }, [handleClose, handleIncreaseFont, handleDecreaseFont]);

  // Close the ⋯ menu on any click outside it.
  useEffect(() => {
    if (!showMore) return;
    const close = () => setShowMore(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [showMore]);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Reminders: set from the ⋯ menu; when one fires (reminders.rs) the note pops up and
  // shows a banner until it is dismissed or snoozed.
  const reminderAt = note?.reminder_at ?? null;
  const ringing = !!note?.reminder_ringing;
  const reminderWords = useMemo(() => ({ today: t('remind.today'), tomorrow: t('remind.tomorrowShort') }), [t]);
  const setReminder = useCallback(async (at: number | null, toast = true) => {
    if (!note) return;
    setShowMore(false);
    try {
      await invoke('set_note_reminder', { id: note.id, at });
      useNoteStore.setState((s) => (s.note ? { note: { ...s.note, reminder_at: at, reminder_ringing: false } } : {}));
      if (toast) flash(at ? t('remind.setFor', { when: formatReminder(at, new Date(), lang, reminderWords) }) : t('remind.cleared'));
    } catch (err) {
      console.error('[Pin Notes] Could not set the reminder:', err);
    }
  }, [note, flash, t, lang, reminderWords]);
  const dismissReminder = useCallback(async () => {
    if (!note) return;
    useNoteStore.setState((s) => (s.note ? { note: { ...s.note, reminder_ringing: false } } : {}));
    await invoke('dismiss_reminder', { id: note.id }).catch(() => {});
  }, [note]);
  useEffect(() => {
    const unlistenP = getCurrentWindow().listen('note-reminder', () => {
      useNoteStore.setState((s) => (s.note ? { note: { ...s.note, reminder_at: null, reminder_ringing: true } } : {}));
    });
    return () => {
      unlistenP.then((un) => un()).catch(() => {});
    };
  }, []);

  const handleSave = useCallback(async (format: ExportFormat) => {
    setShowMore(false);
    if (!note) return;
    try {
      const name = await saveNoteAs(note.content, format, note.color);
      if (name) flash(t('more.saved', { name }));
    } catch (err) {
      console.error('[Pin Notes] Save as failed:', err);
      flash(t('more.saveFailed'));
    }
  }, [note, flash, t]);

  // ---- Title bar that fits any width ----
  // Each button is 24px + 4px gap; the bar has 6px padding each side. ⋯, hide and close
  // always stay; the rest are kept in this order of importance and the others move into ⋯.
  const [barWidth, setBarWidth] = useState(() => window.innerWidth);
  const menuGrowRef = useRef<{ w: number; h: number; x: number; y: number; moved: boolean } | null>(null);
  useEffect(() => {
    // While the window is grown for the menu, keep laying out for its real width.
    const onResize = () => setBarWidth(menuGrowRef.current ? menuGrowRef.current.w : window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  type TbKey = 'list' | 'color' | 'font' | 'preview' | 'bell' | 'find' | 'pin';
  const present = new Set<TbKey>(['list', 'color', 'font', 'find', 'pin']);
  if (canPreview) present.add('preview');
  if (reminderAt) present.add('bell');
  const KEEP_ORDER: TbKey[] = ['pin', 'find', 'list', 'color', 'bell', 'font', 'preview'];
  const slots = Math.max(0, Math.floor((barWidth - 12 - 8 + 4) / 28) - 3);
  const shown = new Set(KEEP_ORDER.filter((k) => present.has(k)).slice(0, slots));
  // The bell is only an indicator; the ⋯ menu shows the reminder anyway.
  const overflow = (['list', 'color', 'font', 'preview', 'find', 'pin'] as TbKey[]).filter((k) => present.has(k) && !shown.has(k));

  const tbButton = (k: TbKey, inMenu: boolean) => {
    const act = (fn: () => void) => (e: React.MouseEvent) => {
      e.stopPropagation();
      if (inMenu) setShowMore(false);
      fn();
    };
    switch (k) {
      case 'list':
        return (
          <button key={k} className="titlebar-btn menu-btn" onClick={act(handleOpenNotesList)} title={t('note.allNotes')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
          </button>
        );
      case 'color':
        return (
          <button key={k} className="titlebar-btn color-btn" onClick={act(() => setShowColorPicker((v) => !v))} title={t('note.changeColor')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4c3.1 0 5.6-2.5 5.6-5.6C23 5.8 18.1 2 12 2z" />
              <circle cx="8" cy="10" r="1.5" fill="currentColor" stroke="none" />
              <circle cx="12" cy="7" r="1.5" fill="currentColor" stroke="none" />
              <circle cx="16" cy="10" r="1.5" fill="currentColor" stroke="none" />
            </svg>
          </button>
        );
      case 'font':
        return (
          <button key={k} className="titlebar-btn font-btn" onClick={act(handleCycleFont)} title={t('note.font', { name: t(NOTE_FONTS[fontIndex].nameKey) })}>
            <span className="font-btn-label" style={{ fontFamily: currentFont }}>Aa</span>
          </button>
        );
      case 'preview':
        // Shows the action you'll get: eye = preview, pencil (highlighted) = back to editing.
        return (
          <button key={k} className={`titlebar-btn preview-btn ${previewMode ? 'active' : ''}`} onClick={act(() => setPreviewMode((v) => !v))} title={previewMode ? t('note.edit') : t('note.preview')}>
            {previewMode ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            )}
          </button>
        );
      case 'bell':
        return (
          <button key={k} className="titlebar-btn reminder-btn" onClick={act(() => setShowMore(true))} title={reminderAt ? t('remind.badge', { when: formatReminder(reminderAt, new Date(), lang, reminderWords) }) : ''}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" fill="none" />
            </svg>
          </button>
        );
      case 'find':
        return (
          <button key={k} className="titlebar-btn find-btn" onClick={act(() => window.dispatchEvent(new Event('pinnotes:find')))} title={`${t('note.find')} (${/Mac/.test(navigator.platform) ? '⌘F' : 'Ctrl+F'})`}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>
        );
      case 'pin':
        return (
          <button key={k} className={`titlebar-btn ontop-btn ${onTop ? 'active' : ''}`} onClick={act(handleToggleOnTop)} title={onTop ? t('note.keepingOnTop') : t('note.keepOnTop')} aria-pressed={onTop}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill={onTop ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 17v5" />
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
            </svg>
          </button>
        );
    }
  };

  // ---- ⋯ menu on a small note: grow the window to fit it, put it back after ----
  const moreWrapRef = useRef<HTMLDivElement>(null);
  const restoringUntilRef = useRef(0);
  // The menu stays mounted while it fades out; it must not grow the window again then.
  const showMoreRef = useRef(showMore);
  showMoreRef.current = showMore;
  const fitMenu = useCallback(async (menu: HTMLElement) => {
    const wrap = moreWrapRef.current;
    if (!wrap || !showMoreRef.current) return;
    const top = wrap.getBoundingClientRect().top + menu.offsetTop;
    const needH = Math.ceil(top + menu.offsetHeight + 10);
    // The menu's full width (CSS --menu-w), not the width it is squeezed to on a narrow note.
    const full = parseFloat(getComputedStyle(menu).getPropertyValue('--menu-w')) || menu.offsetWidth;
    const needW = Math.ceil(Math.max(full, menu.offsetWidth) + 16);
    const curW = window.innerWidth;
    const curH = window.innerHeight;
    if (needH <= curH && needW <= curW) return;
    const win = getCurrentWindow();
    try {
      const factor = await win.scaleFactor();
      const pos = await win.outerPosition();
      if (!showMoreRef.current) return;
      if (!menuGrowRef.current) {
        menuGrowRef.current = { w: curW, h: curH, x: pos.x / factor, y: pos.y / factor, moved: false };
      }
      const w = Math.max(curW, needW);
      const h = Math.max(curH, needH);
      await win.setSize(new LogicalSize(w, h));
      // Keep it on screen: if the taller window would run off the bottom, lift it.
      const mon = await currentMonitor();
      if (mon) {
        const area = mon.workArea ?? { position: mon.position, size: mon.size };
        const bottom = (area.position.y + area.size.height) / factor;
        const right = (area.position.x + area.size.width) / factor;
        const y = Math.min(pos.y / factor, bottom - h);
        const x = Math.min(pos.x / factor, right - w);
        if (y !== pos.y / factor || x !== pos.x / factor) {
          suppressMovedUntilRef.current = performance.now() + 1500;
          menuGrowRef.current.moved = true;
          await win.setPosition(new LogicalPosition(Math.max(area.position.x / factor, x), Math.max(area.position.y / factor, y)));
        }
      }
    } catch (err) {
      console.warn('[Pin Notes] Could not make room for the menu:', err);
    }
  }, []);
  useEffect(() => {
    if (showMore) return;
    const g = menuGrowRef.current;
    if (!g) return;
    menuGrowRef.current = null;
    restoringUntilRef.current = performance.now() + 900;
    const win = getCurrentWindow();
    win.setSize(new LogicalSize(g.w, g.h)).catch(() => {});
    if (g.moved) {
      suppressMovedUntilRef.current = performance.now() + 1500;
      win.setPosition(new LogicalPosition(g.x, g.y)).catch(() => {});
    }
  }, [showMore]);

  // In dark mode each note keeps its hue but becomes a dark, pastel-tinted surface.
  const displayColor = useMemo(() => {
    if (!note) return theme === 'dark' ? '#26262e' : '#fff9c4';
    return theme === 'dark' ? toDarkPastel(note.color) : note.color;
  }, [note?.color, theme]);

  const titlebarColor = useMemo(() => {
    if (!note) return displayColor;
    return theme === 'dark' ? lightenColor(displayColor, 0.04) : darkenColor(note.color, 0.02);
  }, [note?.color, theme, displayColor]);

  const currentFont = NOTE_FONTS[fontIndex].value;
  const isDarkBg = isDarkColor(displayColor);

  if (isLoading) {
    return (
      <div className="note-window loading">
        <div className="loading-spinner" />
      </div>
    );
  }

  if (!note) {
    return (
      <div className="note-window error">
        <p>{t('note.notFound')}</p>
      </div>
    );
  }

  return (
    <>
      <motion.div
        className={`note-window ${isDragging ? 'dragging' : ''} ${isDarkBg ? 'note-dark-bg' : ''}`}
        style={{
          backgroundColor: displayColor,
          '--note-font': currentFont,
        } as React.CSSProperties}
        // Flat (2D) on purpose: a 3D tilt blurs text and causes caret repaint glitches
        // in WebView2's transparent windows.
        initial={{ scale: 0.985, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.16, ease: 'easeOut' }}
        onKeyDown={handleKeyDown}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        tabIndex={-1}
      >
        <div
          className="note-titlebar"
          data-tauri-drag-region
          onMouseDown={handleStartDrag}
          style={{ backgroundColor: titlebarColor }}
        >
          {/* LEFT: all notes, color, font, preview. RIGHT: reminder bell, find, keep on
              top, ⋯, hide, close. Buttons that don't fit a narrow note move into ⋯. */}
          <div className="titlebar-left">
            {LEFT_BUTTONS.filter((k) => shown.has(k)).map((k) => tbButton(k, false))}
            <AnimatePresence>
              {showColorPicker && (
                <ColorPicker
                  key="color-picker"
                  currentColor={note.color}
                  onColorChange={setColor}
                  isOpen={showColorPicker}
                  onClose={() => setShowColorPicker(false)}
                />
              )}
            </AnimatePresence>
          </div>

          <div className="titlebar-right">
            {RIGHT_BUTTONS.filter((k) => shown.has(k)).map((k) => tbButton(k, false))}
            <div className="more-wrap" ref={moreWrapRef}>
              <button
                className={`titlebar-btn more-btn ${showMore ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setShowMore((v) => !v);
                }}
                title={`${t('note.more')} (${/Mac/.test(navigator.platform) ? '⌘S' : 'Ctrl+S'})`}
                aria-haspopup="menu"
                aria-expanded={showMore}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>
              <AnimatePresence>
                {showMore && (
                  <MoreMenu
                    key="more"
                    fontSize={fontSize}
                    reminderAt={reminderAt}
                    extraButtons={overflow.length ? overflow.map((k) => tbButton(k, true)) : null}
                    onSave={handleSave}
                    onRemind={(at) => setReminder(at)}
                    onSmaller={handleDecreaseFont}
                    onLarger={handleIncreaseFont}
                    onLayout={fitMenu}
                  />
                )}
              </AnimatePresence>
            </div>
            <button
              className="titlebar-btn minimize-btn"
              onClick={(e) => {
                e.stopPropagation();
                handleMinimize();
              }}
              title={t('note.hide')}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>

            <button
              className="titlebar-btn close-btn"
              onClick={handleClose}
              title={t('note.close')}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {ringing && (
            <motion.div
              className="reminder-banner"
              role="alert"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0, rotate: [0, -2, 2, -2, 2, 0] }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.5 }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              <span className="reminder-banner-text">{t('remind.ringing')}</span>
              <button type="button" className="reminder-banner-btn" onClick={() => setReminder(Math.floor(Date.now() / 1000) + 600)}>
                {t('remind.snooze')}
              </button>
              <button type="button" className="reminder-banner-btn primary" onClick={dismissReminder}>
                {t('remind.done')}
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="note-content">
          <NoteEditor
            content={note.content}
            onContentChange={setContent}
            onBlur={save}
            font={currentFont}
            fontSize={fontSize}
            previewMode={previewMode}
          />
        </div>

        <AnimatePresence>
          {toast && (
            <motion.div
              className="note-toast"
              role="status"
              // x keeps it centred: framer-motion owns `transform`, so CSS translateX is lost.
              initial={{ opacity: 0, y: 8, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, y: 8, x: '-50%' }}
              transition={{ duration: 0.15 }}
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>

        <div
          className="resize-handle"
          onMouseDown={handleResizeStart}
          title={t('note.resize')}
        />
      </motion.div>
    </>
  );
}

function darkenColor(hex: string, amount: number): string {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, (num >> 16) - Math.round(255 * amount));
  const g = Math.max(0, ((num >> 8) & 0x00FF) - Math.round(255 * amount));
  const b = Math.max(0, (num & 0x0000FF) - Math.round(255 * amount));
  return `#${(1 << 24 | r << 16 | g << 8 | b).toString(16).slice(1)}`;
}
