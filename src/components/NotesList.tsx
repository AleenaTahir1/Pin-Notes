import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { noteListTitle, openFileAsNote, renameNote } from '../editor/importNote';
import { formatReminder, shortReminder } from '../editor/reminders';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { Note, NoteTemplate, NOTE_TEMPLATES, applyTemplatePlaceholders } from '../types';
import { UpdateChecker } from './UpdateChecker';
import { WhatsNew } from './WhatsNew';
import { ListLoader } from './Loader';
import { Presence } from './Presence';
import { useTheme, toggleTheme } from '../store/theme';
import { useI18n } from '../store/i18n';

export function NotesList() {
  // null until the first load, so "No notes yet" never flashes up while loading.
  const [loaded, setLoaded] = useState<Note[] | null>(null);
  const notes = useMemo(() => loaded ?? [], [loaded]);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [vaultPath, setVaultPath] = useState<string | null>(null);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [vaultTemplates, setVaultTemplates] = useState<NoteTemplate[]>([]);
  const theme = useTheme();
  const { t, lang } = useI18n();

  // Load whether an Obsidian vault is connected
  useEffect(() => {
    invoke<string | null>('get_sync_status')
      .then(setVaultPath)
      .catch(() => {});
  }, []);

  const toastTimer = useRef(0);
  const showToast = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 8000 : 3500);
  }, []);

  // Set opaque background so no gaps show at window edges (theme-aware)
  useEffect(() => {
    const bg = theme === 'dark' ? '#0e0e0f' : '#e4e4e4';
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
  }, [theme]);

  // Keep the OS window title in the active language.
  useEffect(() => {
    getCurrentWindow().setTitle(t('app.listTitle')).catch(() => {});
  }, [lang, t]);

  const loadNotes = useCallback(async () => {
    try {
      const allNotes = await invoke<Note[]>('get_all_notes');
      setLoaded(allNotes);
    } catch (error) {
      console.error('[Pin Notes] Failed to load notes:', error);
    }
  }, []);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  // Refresh when window gets focus
  useEffect(() => {
    const refresh = () => loadNotes();
    const onVisible = () => {
      if (!document.hidden) loadNotes();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadNotes]);

  // The app tells the list when notes were saved, so it stays current without polling.
  // Minimized, it waits until it is looked at again.
  useEffect(() => {
    const unlisten = listen('notes-changed', () => {
      if (!document.hidden) loadNotes();
    });
    return () => {
      unlisten.then((un) => un()).catch(() => {});
    };
  }, [loadNotes]);

  // Filter by search, then sort: pinned first, then by updated_at
  const filteredNotes = useMemo(() => {
    let result = notes;

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((note) => {
        const clean = note.content
          .replace(/==\{\w+\}/g, '')
          .replace(/==/g, '')
          .toLowerCase();
        return clean.includes(q);
      });
    }

    result = [...result].sort((a, b) => {
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      return b.updated_at - a.updated_at;
    });

    return result;
  }, [notes, search]);

  const handleCreate = async (content?: string) => {
    setShowNewMenu(false);
    try {
      await invoke('create_note', { content: content ?? null });
      // Minimize the list after creating a note — don't close it, so it stays one click away
      const win = getCurrentWindow();
      await win.minimize();
    } catch (error) {
      console.error('[Pin Notes] Failed to create note:', error);
    }
  };

  const toggleNewMenu = async () => {
    const next = !showNewMenu;
    setShowNewMenu(next);
    if (next) {
      // Refresh templates from the connected vault's Templates/ folder each time
      try {
        setVaultTemplates(await invoke<NoteTemplate[]>('get_vault_templates'));
      } catch {
        setVaultTemplates([]);
      }
    }
  };

  // Close the new-note menu on any outside click
  useEffect(() => {
    if (!showNewMenu) return;
    const close = () => setShowNewMenu(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [showNewMenu]);

  const handleOpenNote = async (id: string) => {
    try {
      await invoke('open_note', { id });
    } catch (error) {
      console.error('[Pin Notes] Failed to open note:', error);
    }
  };

  const handleDeleteNote = async (id: string) => {
    try {
      await invoke('delete_note', { id });
      loadNotes();
      showToast(t('notesList.deleted'), () => {
        invoke('restore_note', { id })
          .then(loadNotes)
          .catch((err) => console.error('[Pin Notes] Undo failed:', err));
      });
    } catch (error) {
      console.error('[Pin Notes] Failed to delete note:', error);
    }
  };

  // Rename: the pencil turns the title into a text box; Enter saves, Esc cancels.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  // Closing the box also takes the focus away; only the first of the two counts, or Esc
  // would still save.
  const renameOpen = useRef(false);
  const startRename = (id: string, content: string) => {
    renameOpen.current = true;
    setRenamingId(id);
    setRenameText(noteListTitle(content));
  };
  const finishRename = async (save: boolean) => {
    if (!renameOpen.current) return;
    renameOpen.current = false;
    const id = renamingId;
    setRenamingId(null);
    if (!save || !id) return;
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    const content = renameNote(note.content, renameText);
    if (content === note.content) return;
    try {
      await invoke('set_note_content', { id, content });
      loadNotes();
    } catch (error) {
      console.error('[Pin Notes] Failed to rename note:', error);
    }
  };

  // Open a saved file (.pdf, .docx, .html, .md, .txt) as a new note.
  const handleOpenFile = async () => {
    try {
      if (await openFileAsNote()) loadNotes();
    } catch (error) {
      console.error('[Pin Notes] Failed to open file:', error);
      showToast(typeof error === 'string' ? error : t('notesList.openFailed'));
    }
  };

  const handleTogglePin = async (id: string) => {
    try {
      await invoke('toggle_pin_note', { id });
      loadNotes();
    } catch (error) {
      console.error('[Pin Notes] Failed to toggle pin:', error);
    }
  };

  const handleConnectObsidian = async () => {
    try {
      const dir = await open({
        directory: true,
        title: t('notesList.chooseVault'),
      });
      if (typeof dir !== 'string') return; // cancelled
      const count = await invoke<number>('set_obsidian_vault', { dir });
      setVaultPath(dir);
      loadNotes();
      showToast(count === 1 ? t('notesList.syncOne') : t('notesList.syncOther', { count }));
    } catch (error) {
      console.error('[Pin Notes] Failed to connect Obsidian vault:', error);
      showToast(t('notesList.connectFailed'));
    }
  };

  const handleDisconnectObsidian = async () => {
    try {
      await invoke('disconnect_obsidian');
      setVaultPath(null);
      showToast(t('notesList.disconnected'));
    } catch (error) {
      console.error('[Pin Notes] Failed to disconnect:', error);
    }
  };

  const handleMinimize = async () => {
    try {
      const win = getCurrentWindow();
      await win.minimize();
    } catch (error) {
      console.error('[Pin Notes] Failed to minimize:', error);
    }
  };

  const handleClose = async () => {
    try {
      const win = getCurrentWindow();
      await win.close();
    } catch (error) {
      console.error('[Pin Notes] Failed to close:', error);
    }
  };

  const handleDrag = async (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if ((e.target as HTMLElement).closest('input')) return;
    try {
      const win = getCurrentWindow();
      await win.startDragging();
    } catch (err) {
      console.warn('Drag failed:', err);
    }
  };

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp * 1000);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const mins = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (mins < 1) return t('notesList.justNow');
    if (mins < 60) return t('notesList.minutesAgo', { count: mins });
    if (hours < 24) return t('notesList.hoursAgo', { count: hours });
    if (days < 7) return t('notesList.daysAgo', { count: days });
    return date.toLocaleDateString();
  };

  const getPreview = (content: string) => {
    const firstLine = content
      .replace(/!\[[^\]]*\]\([^)\s]+\)/g, t('notesList.image'))
      .split('\n')
      .find(line => line.trim() !== '');
    if (!firstLine) return t('notesList.emptyNote');
    const clean = firstLine
      .replace(/==\{\w+\}/g, '')
      .replace(/==/g, '')
      .replace(/[#*_~`]/g, '')
      .trim();
    return clean || t('notesList.emptyNote');
  };

  return (
    <div className="notes-list-window">
      <div className="notes-list-header" onMouseDown={handleDrag}>
        <span className="notes-list-title">{t('notesList.title')}</span>
        <div className="notes-list-actions">
          <button
            className={`notes-list-theme-btn obsidian-btn ${vaultPath ? 'connected' : ''}`}
            onClick={vaultPath ? handleDisconnectObsidian : handleConnectObsidian}
            title={vaultPath ? t('notesList.disconnectObsidian') : t('notesList.connectObsidian')}
          >
            {vaultPath ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 17H7A5 5 0 0 1 7 7h2" />
                <path d="M15 7h2a5 5 0 0 1 0 10h-2" />
                <line x1="8" y1="12" x2="16" y2="12" />
                <line x1="3" y1="3" x2="21" y2="21" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 17H7A5 5 0 0 1 7 7h2" />
                <path d="M15 7h2a5 5 0 0 1 0 10h-2" />
                <line x1="8" y1="12" x2="16" y2="12" />
              </svg>
            )}
          </button>
          <button
            className="notes-list-theme-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? t('notesList.switchToLight') : t('notesList.switchToDark')}
          >
            {theme === 'dark' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4.5" />
                <line x1="12" y1="2" x2="12" y2="4" />
                <line x1="12" y1="20" x2="12" y2="22" />
                <line x1="2" y1="12" x2="4" y2="12" />
                <line x1="20" y1="12" x2="22" y2="12" />
                <line x1="4.9" y1="4.9" x2="6.3" y2="6.3" />
                <line x1="17.7" y1="17.7" x2="19.1" y2="19.1" />
                <line x1="4.9" y1="19.1" x2="6.3" y2="17.7" />
                <line x1="17.7" y1="6.3" x2="19.1" y2="4.9" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
          <button
            className="notes-list-theme-btn open-file-btn"
            onClick={handleOpenFile}
            title={t('notesList.openFile')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1" />
              <path d="M3 7v11a2 2 0 0 0 2 2h12.5a2 2 0 0 0 1.94-1.5l1.5-6A1.5 1.5 0 0 0 19.5 11H7.4a2 2 0 0 0-1.94 1.5L3 20" />
            </svg>
          </button>
          <div className="new-note-wrap">
            <button
              className="notes-list-add-btn"
              onClick={(e) => {
                e.stopPropagation();
                toggleNewMenu();
              }}
              title={t('notesList.newNoteTitle')}
            >
              +
            </button>
            <Presence show={showNewMenu}>
                <div
                  className="new-note-menu"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button className="new-note-item" onClick={() => handleCreate()}>
                    <span className="new-note-item-icon">+</span> {t('notesList.blankNote')}
                  </button>
                  <div className="new-note-divider">{t('notesList.templates')}</div>
                  {NOTE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.nameKey}
                      className="new-note-item"
                      onClick={() => handleCreate(applyTemplatePlaceholders(tpl.content[lang]))}
                    >
                      <span className="new-note-item-icon">▤</span> {t(tpl.nameKey)}
                    </button>
                  ))}
                  <div className="new-note-divider">{t('notesList.fromVault')}</div>
                  {vaultTemplates.length > 0 ? (
                    vaultTemplates.map((t) => (
                      <button
                        key={`v-${t.name}`}
                        className="new-note-item"
                        onClick={() => handleCreate(applyTemplatePlaceholders(t.content))}
                      >
                        <span className="new-note-item-icon">◆</span> {t.name}
                      </button>
                    ))
                  ) : vaultPath ? (
                    <div className="new-note-hint">
                      {t('notesList.vaultHintStart')}<b>.md</b>{t('notesList.vaultHintMiddle')}<b>Templates</b>{t('notesList.vaultHintEnd')}
                    </div>
                  ) : (
                    <button
                      className="new-note-hint new-note-hint-btn"
                      onClick={() => {
                        setShowNewMenu(false);
                        handleConnectObsidian();
                      }}
                    >
                      {t('notesList.connectVaultCta')}
                    </button>
                  )}
                </div>
            </Presence>
          </div>
          <button
            className="notes-list-minimize-btn"
            onClick={handleMinimize}
            title={t('notesList.minimize')}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button
            className="notes-list-close-btn"
            onClick={handleClose}
            title={t('notesList.close')}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="notes-list-search-bar">
        <svg className="notes-list-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" />
        </svg>
        <input
          className="notes-list-search-input"
          type="text"
          placeholder={t('notesList.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearch('');
          }}
          aria-label={t('notesList.searchPlaceholder')}
          spellCheck={false}
        />
        {search && (
          <button
            className="notes-list-search-clear"
            onClick={() => setSearch('')}
            title={t('notesList.clearSearch')}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      <div className="notes-list-content">
        {!loaded ? (
          <ListLoader />
        ) : filteredNotes.length === 0 ? (
          <div className="notes-list-empty">
            {notes.length === 0 ? (
              <>
                <svg className="notes-list-empty-icon" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 13V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7z" />
                  <path d="M13 20v-5a2 2 0 0 1 2-2h5" />
                  <path d="M8 9h8M8 12.5h3" />
                </svg>
                <span className="notes-list-empty-title">{t('notesList.noNotes')}</span>
                <button type="button" className="notes-list-empty-btn" onClick={() => handleCreate()}>
                  {t('notesList.newNote')}
                </button>
              </>
            ) : (
              <>
                <svg className="notes-list-empty-icon" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="6.5" />
                  <path d="M20 20l-4.2-4.2" />
                </svg>
                <span className="notes-list-empty-title">{t('notesList.noMatchesFor', { query: search.trim() })}</span>
                <button type="button" className="notes-list-empty-btn" onClick={() => setSearch('')}>
                  {t('notesList.clearSearch')}
                </button>
              </>
            )}
          </div>
        ) : (
            filteredNotes.map((note) => (
              <div
                key={note.id}
                className={`notes-list-item ${note.is_pinned ? 'pinned' : ''}`}
                style={{
                  '--item-glow': `linear-gradient(90deg, ${note.color}, transparent)`,
                  '--item-color': note.color,
                } as React.CSSProperties}
                onClick={() => handleOpenNote(note.id)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    handleOpenNote(note.id);
                  }
                }}
              >
                <button
                  className={`notes-list-item-pin ${note.is_pinned ? 'pinned' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePin(note.id);
                  }}
                  title={note.is_pinned ? t('notesList.unpin') : t('notesList.pin')}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill={note.is_pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 17v5" />
                    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1h.5a.5.5 0 0 0 .5-.5v-1a.5.5 0 0 0-.5-.5h-9a.5.5 0 0 0-.5.5v1a.5.5 0 0 0 .5.5H8a1 1 0 0 1 1 1z" />
                  </svg>
                </button>
                <div className="notes-list-item-body">
                  {renamingId === note.id ? (
                    <input
                      className="notes-list-rename-input"
                      value={renameText}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') finishRename(true);
                        else if (e.key === 'Escape') finishRename(false);
                      }}
                      onBlur={() => finishRename(true)}
                      placeholder={t('notesList.renamePlaceholder')}
                      aria-label={t('notesList.rename')}
                      spellCheck={false}
                    />
                  ) : (
                    <div className="notes-list-item-preview">
                      {getPreview(note.content)}
                    </div>
                  )}
                  <div className="notes-list-item-date">
                    {note.is_pinned && <span className="notes-list-pin-label">{t('notesList.pinned')}</span>}
                    {note.reminder_at ? (
                      <span
                        className="notes-list-reminder"
                        title={t('remind.badge', { when: formatReminder(note.reminder_at, new Date(), lang, { today: t('remind.today'), tomorrow: t('remind.tomorrowShort') }) })}
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" fill="none" stroke="currentColor" strokeWidth="2.4" />
                        </svg>
                        {shortReminder(note.reminder_at, new Date(), lang)}
                      </span>
                    ) : null}
                    {formatDate(note.updated_at)}
                  </div>
                </div>
                <button
                  className="notes-list-item-delete notes-list-item-rename"
                  onClick={(e) => {
                    e.stopPropagation();
                    startRename(note.id, note.content);
                  }}
                  title={t('notesList.rename')}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
                  </svg>
                </button>
                <button
                  className="notes-list-item-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteNote(note.id);
                  }}
                  title={t('notesList.delete')}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            ))
        )}
      </div>
      <Presence show={!!toast} ms={180}>
        <div className="notes-list-toast" role="status">
          <span>{toast?.text}</span>
          {toast?.undo && (
            <button
              type="button"
              className="notes-list-toast-undo"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              {t('notesList.undo')}
            </button>
          )}
        </div>
      </Presence>
      <WhatsNew />
      <UpdateChecker />
    </div>
  );
}
