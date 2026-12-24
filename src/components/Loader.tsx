/** Shown while a window loads: a quiet outline of what is coming. */
export function NoteLoader() {
  return (
    <div className="note-window note-loading" role="status" aria-label="Loading">
      <div className="skeleton-bar" />
      <div className="skeleton-lines">
        <span style={{ width: '55%' }} />
        <span style={{ width: '82%' }} />
        <span style={{ width: '68%' }} />
      </div>
    </div>
  );
}

export function ListLoader() {
  return (
    <div className="list-loading" role="status" aria-label="Loading">
      <span />
      <span />
      <span />
    </div>
  );
}
