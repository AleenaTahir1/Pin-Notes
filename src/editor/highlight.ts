import { ensureSyntaxTree } from '@codemirror/language';
import { ChangeSpec, EditorState, TransactionSpec } from '@codemirror/state';
import type { HighlighterColor } from '../types';

interface Span {
  from: number;
  to: number;
}

const INLINE = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'InlineCode']);

/**
 * Highlight nodes (`==…==`) that touch [from, to], plus bold / italic / strike / code
 * spans the range cuts through (a highlight must not start inside `*…*` and end outside).
 */
function highlightsIn(state: EditorState, from: number, to: number): Span[] {
  const tree = ensureSyntaxTree(state, to, 500);
  const out: Span[] = [];
  tree?.iterate({
    from,
    to,
    enter: (n) => {
      if (n.name === 'Highlight') out.push({ from: n.from, to: n.to });
      // Markdown ignores marks inside `code`, so a highlight there takes the whole code.
      else if (n.name === 'InlineCode' && (n.from < from || n.to > to)) out.push({ from: n.from, to: n.to });
      else if (INLINE.has(n.name)) {
        // Holds the span's closing mark but not its opening one, or the other way round.
        const cutsStart = n.from < from && n.to > from && n.to <= to;
        const cutsEnd = n.from >= from && n.from < to && n.to > to;
        if (cutsStart || cutsEnd) out.push({ from: n.from, to: n.to });
      }
    },
  });
  return out;
}

// Highlight markers, including broken stacks like `===={green}{blue}` left by older
// versions, so selecting such text and picking a colour (or the eraser) repairs it.
const COLORS = '(?:yellow|pink|green|blue|purple)';
const stripMarks = (s: string) =>
  s.replace(/={2,}(\{\w+\})*/g, '').replace(new RegExp(`\\{${COLORS}\\}`, 'g'), '');

const MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark']);

/**
 * Widen [from, to] so it never cuts through a `==` / `=={colour}` marker, or through
 * a `**` / `~~` / backtick mark (selecting one `*` of `**` takes the whole `**`).
 */
function snapToMarkers(state: EditorState, lineText: string, lineFrom: number, from: number, to: number): [number, number] {
  ensureSyntaxTree(state, lineFrom + lineText.length, 500)?.iterate({
    from: lineFrom,
    to: lineFrom + lineText.length,
    enter: (n) => {
      if (!MARKS.has(n.name)) return;
      if (from > n.from && from < n.to) from = n.from;
      if (to > n.from && to < n.to) to = n.to;
    },
  });
  for (const m of lineText.matchAll(/={2,}(\{\w+\})*/g)) {
    const a = lineFrom + (m.index ?? 0);
    const b = a + m[0].length;
    if (from > a && from < b) from = a;
    if (to > a && to < b) to = b;
  }
  return [from, to];
}

/**
 * Wrap the selection in a highlight of `color`. Multi-line selections get one highlight
 * per line, and existing highlights the selection overlaps are replaced, not nested.
 */
export function applyHighlight(state: EditorState, color: HighlighterColor): TransactionSpec | null {
  const sel = state.selection.main;
  if (sel.empty) return null;
  const changes: ChangeSpec[] = [];
  const first = state.doc.lineAt(sel.from).number;
  const last = state.doc.lineAt(sel.to).number;
  let endOld = -1; // where the last highlight ends, in the text before the change
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    // Never into the line's "- [ ] " / "# " / "> " marker: that would break the checkbox.
    const start = line.from + (/^(\s*([-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?|#{1,6}\s+))*/.exec(line.text)?.[0].length ?? 0);
    let [from, to] = snapToMarkers(state, line.text, line.from, Math.max(sel.from, start), Math.min(sel.to, line.to));
    if (to <= from) continue;
    // Grow over any highlight we cut into so its markers are removed cleanly.
    for (const h of highlightsIn(state, from, to)) {
      // Only real overlaps: a highlight that merely touches the range stays as it is.
      if (h.to <= line.from || h.from >= line.to || h.to <= from || h.from >= to) continue;
      from = Math.min(from, h.from);
      to = Math.max(to, h.to);
    }
    const raw = state.sliceDoc(from, to);
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    const inner = stripMarks(raw.trim());
    if (!inner) continue;
    const insert = `=={${color}}${inner}==`;
    changes.push({ from: from + lead, to: to - trail, insert });
    endOld = to - trail;
  }
  if (!changes.length) return null;
  // Put the caret after the last new highlight (mapped through every line's change).
  const set = state.changes(changes);
  return { changes: set, selection: { anchor: set.mapPos(endOld, 1) }, userEvent: 'input.highlight' };
}

/** Remove every highlight the selection (or the cursor) touches, keeping the text. */
export function removeHighlight(state: EditorState): TransactionSpec | null {
  const sel = state.selection.main;
  // A selection: take every marker out of it (this also cleans up broken markup).
  if (!sel.empty) {
    const changes: ChangeSpec[] = [];
    const first = state.doc.lineAt(sel.from).number;
    const last = state.doc.lineAt(sel.to).number;
    for (let n = first; n <= last; n++) {
      const line = state.doc.line(n);
      let [from, to] = snapToMarkers(state, line.text, line.from, Math.max(sel.from, line.from), Math.min(sel.to, line.to));
      for (const h of highlightsIn(state, from, to)) {
        // Only real overlaps: a highlight that merely touches the range stays as it is.
      if (h.to <= line.from || h.from >= line.to || h.to <= from || h.from >= to) continue;
        from = Math.min(from, h.from);
        to = Math.max(to, h.to);
      }
      const raw = state.sliceDoc(from, to);
      const clean = stripMarks(raw);
      if (clean !== raw) changes.push({ from, to, insert: clean });
    }
    return changes.length ? { changes, userEvent: 'delete.highlight' } : null;
  }
  const spans = highlightsIn(state, sel.from, sel.to).filter((h) => h.from <= sel.to && h.to >= sel.from);
  if (!spans.length) return null;
  const changes: ChangeSpec[] = [];
  for (const h of spans) {
    const tag = /^==(\{\w+\})?/.exec(state.sliceDoc(h.from, h.from + 24));
    changes.push({ from: h.from, to: h.from + (tag ? tag[0].length : 2) });
    changes.push({ from: h.to - 2, to: h.to });
  }
  return { changes, userEvent: 'delete.highlight' };
}
