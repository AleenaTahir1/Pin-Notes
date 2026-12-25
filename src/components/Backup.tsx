import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import type { ExportFormat } from '../editor/exportNote';
import { folderLabel } from '../store/folderLabel';
import { useI18n } from '../store/i18n';
import { Presence } from './Presence';

const CloudIcon = ({ size, done }: { size: number; done: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 19a5 5 0 0 1-.6-9.96A6.5 6.5 0 0 1 19 10.6 4.25 4.25 0 0 1 18 19z" />
    {done ? <path d="M9.2 13.8l2.1 2.1 3.8-4" /> : <path d="M12 16v-5m0 0l-2.2 2.2M12 11l2.2 2.2" />}
  </svg>
);

const FORMATS: ExportFormat[] = ['md', 'pdf', 'docx', 'txt', 'html'];

interface Progress {
  left: number;
  failed: number;
}

interface Props {
  /** The backup folder, or null when backup is off. */
  path: string | null;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** The folder is known or was changed; `message` says what just happened. */
  onChanged: (path: string | null, message?: string) => void;
}

/** The backup button in the notes list's title bar, and its popup. */
export function Backup({ path, open: isOpen, onOpen, onClose, onChanged }: Props) {
  const { t } = useI18n();
  const [reachable, setReachable] = useState(true);
  const [error, setError] = useState('');
  const [format, setFormat] = useState<ExportFormat>('md');
  const [progress, setProgress] = useState<Progress>({ left: 0, failed: 0 });
  // A picked folder that already holds other text files, waiting for a decision.
  const [busyFolder, setBusyFolder] = useState<{ dir: string; count: number } | null>(null);

  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    invoke<{ path: string | null; format: ExportFormat; progress: Progress }>('backup_status')
      .then((s) => {
        setFormat(s.format);
        setProgress(s.progress);
        changed.current(s.path);
      })
      .catch(() => {});
    const unlisten = listen<Progress>('backup-progress', (e) => setProgress(e.payload));
    return () => {
      unlisten.then((un) => un()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!path) return setReachable(true);
    const check = () => {
      invoke<boolean>('backup_folder_ok').then(setReachable).catch(() => {});
    };
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [path, isOpen]);

  const close = useCallback(() => {
    setBusyFolder(null);
    setError('');
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, close]);

  const failed = (err: unknown) => {
    console.error('[Pin Notes] Backup folder failed:', err);
    setBusyFolder(null);
    setError(t('backup.failed'));
  };

  const use = async (dir: string, subfolder: boolean, type = format) => {
    try {
      const count = await invoke<number>('set_obsidian_vault', { dir, subfolder, format: type });
      const now = await invoke<{ path: string | null; progress: Progress }>('backup_status');
      setReachable(true);
      setProgress(now.progress);
      const name = t(`backup.type.${type}`);
      onChanged(
        now.path ?? dir,
        type !== 'md'
          ? t('backup.saving', { type: name })
          : count === 1 ? t('backup.doneOne') : t('backup.doneOther', { count }),
      );
      return true;
    } catch (err) {
      failed(err);
      return false;
    }
  };

  const useAndClose = async (dir: string, subfolder: boolean) => {
    if (await use(dir, subfolder)) close();
  };

  const choose = async () => {
    setError('');
    try {
      const dir = await open({ directory: true, title: t('backup.choose') });
      if (typeof dir !== 'string') return; // cancelled
      const found = await invoke<{ other_notes: number; subfolder: boolean }>('check_backup_folder', { dir, format });
      if (found.other_notes > 0) setBusyFolder({ dir, count: found.other_notes });
      else await useAndClose(dir, found.subfolder);
    } catch (err) {
      failed(err);
    }
  };

  const pickFormat = async (type: ExportFormat) => {
    if (type === format) return;
    const before = format;
    setError('');
    setFormat(type);
    // With backup on, the folder switches to the new file type right away.
    if (path && !(await use(path, false, type))) setFormat(before);
  };

  const stop = async () => {
    try {
      await invoke('disconnect_obsidian');
      onChanged(null, t('backup.stopped'));
      close();
    } catch (err) {
      console.error('[Pin Notes] Failed to stop backup:', err);
    }
  };

  const missing = !!path && !reachable;
  const state = missing ? 'missing' : path ? 'on' : '';
  const label = missing ? t('backup.missing') : path ? t('backup.on', { folder: folderLabel(path) }) : t('backup.title');
  const working = path && !missing && format !== 'md' ? progress : null;

  // One line under the rows: a problem, what is going on, or what this file type does.
  const note = error ? { text: error, kind: 'error' }
    : missing ? { text: t('backup.missingText'), kind: '' }
    : working && working.left > 0 ? { text: t('backup.left', { count: working.left }), kind: 'busy' }
    : working && working.failed > 0 ? { text: t('backup.someFailed', { count: working.failed }), kind: 'error' }
    : { text: format === 'md' ? t('backup.hintSync') : t('backup.hintCopy'), kind: '' };

  return (
    <>
      <button
        type="button"
        className={`notes-list-theme-btn backup-btn ${state}`}
        onClick={onOpen}
        title={label}
        aria-label={label}
      >
        <CloudIcon size={16} done={!!path && !missing} />
      </button>

      <Presence show={isOpen} ms={180}>
        <div className="pn-overlay" onClick={close} onMouseDown={(e) => e.stopPropagation()}>
          <div className="pn-sheet backup-sheet" role="dialog" aria-modal="true" aria-labelledby="pn-backup-title" onClick={(e) => e.stopPropagation()}>
            <div className={`backup-head ${state}`}>
              <CloudIcon size={19} done={!!path && !missing} />
              <h3 id="pn-backup-title">
                {busyFolder ? t('backup.busyTitle') : missing ? t('backup.missing') : path ? t('backup.onTitle') : t('backup.title')}
              </h3>
              <button type="button" className="backup-close" onClick={close} aria-label={t('notesList.close')}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            {busyFolder ? (
              <>
                <p className="backup-note">
                  {busyFolder.count === 1 ? t('backup.busyOne') : t('backup.busyOther', { count: busyFolder.count })}
                </p>
                <button className="pn-btn primary" autoFocus onClick={() => useAndClose(busyFolder.dir, true)}>{t('backup.makeFolder')}</button>
                <div className="pn-sheet-links">
                  <button className="pn-link" onClick={() => useAndClose(busyFolder.dir, false)}>{t('backup.useAnyway')}</button>
                  ·
                  <button className="pn-link" onClick={() => setBusyFolder(null)}>{t('backup.back')}</button>
                </div>
              </>
            ) : (
              <>
                <div className="backup-rows">
                  {path && (
                    <div className="backup-row">
                      <span>{t('backup.folder')}</span>
                      <b title={path}>{folderLabel(path)}</b>
                    </div>
                  )}
                  {!missing && (
                    <label className="backup-row">
                      <span>{t('backup.saveAs')}</span>
                      <select value={format} onChange={(e) => pickFormat(e.target.value as ExportFormat)}>
                        {FORMATS.map((f) => <option key={f} value={f}>{t(`backup.type.${f}`)}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                <p className={`backup-note ${note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>
                {(!path || missing) && (
                  <button className="pn-btn primary" autoFocus onClick={choose}>{t('backup.choose')}</button>
                )}
                {path && (
                  <div className="pn-sheet-links">
                    {!missing && (
                      <>
                        <button className="pn-link" onClick={() => revealItemInDir(path).catch(() => setReachable(false))}>{t('backup.show')}</button>
                        ·
                        <button className="pn-link" onClick={choose}>{t('backup.change')}</button>
                        ·
                      </>
                    )}
                    <button className="pn-link" onClick={stop}>{t('backup.stop')}</button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </Presence>
    </>
  );
}
