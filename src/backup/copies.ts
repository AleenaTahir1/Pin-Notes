import { invoke } from '@tauri-apps/api/core';
import { writeNoteFile, type ExportFormat } from '../editor/exportNote';

interface Job {
  id: string;
  path: string;
  format: ExportFormat;
  content: string;
  color: string;
}

/**
 * Runs in a hidden window: saves one note after another into the backup folder, until
 * the app (src-tauri/src/copies.rs) has nothing left and closes the window.
 */
export async function saveCopies() {
  let done: string | null = null;
  let ok = true;
  for (;;) {
    const job: Job | null = await invoke<Job | null>('next_copy', { done, ok });
    if (!job) return;
    done = job.id;
    try {
      await writeNoteFile(job.path, job.format, job.content, job.color);
      ok = true;
    } catch (error) {
      console.error('[Pin Notes] Backup copy failed:', error);
      ok = false;
    }
  }
}
