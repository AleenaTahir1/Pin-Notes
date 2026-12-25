/** The end of a folder's path, short enough for the notes list: "Dropbox › Pin Notes". */
export function folderLabel(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const label = parts.slice(-2).map((p) => (p === 'com~apple~CloudDocs' ? 'iCloud Drive' : p));
  // Straight inside the home folder or a drive, the parent's name says nothing useful.
  const parentIsPlain = parts.length <= 3 && /^(Users|home|[A-Za-z]:)$/.test(parts[Math.max(0, parts.length - 3)] ?? '');
  return (parentIsPlain ? label.slice(-1) : label).join(' › ');
}
