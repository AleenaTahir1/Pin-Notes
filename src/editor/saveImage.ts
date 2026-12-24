import { invoke } from '@tauri-apps/api/core';

// On its own so the notes list (Open file) doesn't load the editor with it.
/** Save picture bytes into the notes' images folder; returns the `images/<file>` path. */
export function saveImageBytes(bytes: Uint8Array, ext: string): Promise<string> {
  return invoke<string>('save_image', bytes, { headers: { 'x-ext': ext } });
}
