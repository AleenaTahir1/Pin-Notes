import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Compartment, EditorState, TransactionSpec } from '@codemirror/state';
import { EditorView, keymap, placeholder, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, selectAll } from '@codemirror/commands';
import { HighlighterColor } from '../types';
import { noteMarkdown } from '../editor/markdown';
import { livePreview, previewFacet } from '../editor/livePreview';
import { applyHighlight, removeHighlight } from '../editor/highlight';
import { dropImages } from '../editor/images';
import { noteClipboard } from '../editor/clipboard';
import { findInNote, toggleFind } from '../editor/find';
import { useI18n, type MessageKey } from '../store/i18n';

interface NoteEditorProps {
  content: string;
  onContentChange: (content: string) => void;
  onBlur?: () => void;
  font?: string;
  fontSize?: number;
  previewMode?: boolean;
}

// Solid swatch colors for the selection popover dots (the stored highlight uses the
// softer translucent HIGHLIGHTER_COLORS; these are just the picker chips).
const HL_SWATCH: Record<HighlighterColor, string> = {
  yellow: '#fff59d',
  pink: '#f8bbd9',
  green: '#a5d6a7',
  blue: '#90caf9',
  purple: '#ce93d8',
};
const HL_ORDER: HighlighterColor[] = ['yellow', 'pink', 'green', 'blue', 'purple'];

// Keep about a line and a half of room under the caret, so writing at the bottom of
// the note turns the page early instead of typing against (or past) the edge.
const scrollRoom = EditorView.scrollMargins.of((view) => ({ top: 8, bottom: Math.round(view.defaultLineHeight * 1.5) }));

// Preview is read-only but can still be focused, so Select all, Copy and Find work in it.
const editMode = (preview: boolean) => [
  previewFacet.of(preview),
  EditorView.editable.of(!preview),
  EditorState.readOnly.of(preview),
  preview ? EditorView.contentAttributes.of({ tabindex: '0' }) : [],
];

/**
 * The note editor. The document is the stored markdown itself (no HTML conversion),
 * so what you type is exactly what is saved. CodeMirror handles the caret, scrolling,
 * undo/redo and IME input; livePreview hides the markdown markers.
 */
export function NoteEditor({
  content,
  onContentChange,
  onBlur,
  font,
  fontSize,
  previewMode = false,
}: NoteEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modeRef = useRef(new Compartment());
  const placeholderRef = useRef(new Compartment());
  const { t, lang } = useI18n();
  // The latest text we emitted, so our own echo back through props isn't re-applied.
  const emitted = useRef(content);
  const onChangeRef = useRef(onContentChange);
  const onBlurRef = useRef(onBlur);
  onChangeRef.current = onContentChange;
  onBlurRef.current = onBlur;

  // Floating highlight strip — only shown while text is selected. Rendered through a
  // portal to <body> with viewport (fixed) coords so the note's overflow:hidden can't
  // clip it; positioned and clamped after it is measured.
  const [anchor, setAnchor] = useState<{ cx: number; top: number; bottom: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const updatePopover = (view: EditorView) => {
      const sel = view.state.selection.main;
      if (sel.empty || !view.hasFocus || view.state.facet(previewFacet)) {
        setAnchor(null);
        return;
      }
      const a = view.coordsAtPos(sel.from);
      const b = view.coordsAtPos(sel.to);
      if (!a || !b) {
        setAnchor(null);
        return;
      }
      const sameLine = Math.abs(a.top - b.top) < 2;
      const box = view.scrollDOM.getBoundingClientRect();
      setAnchor({
        cx: sameLine ? (a.left + b.right) / 2 : box.left + box.width / 2,
        top: Math.min(a.top, b.top),
        bottom: Math.max(a.bottom, b.bottom),
      });
    };

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: content,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          noteMarkdown(),
          livePreview,
          noteClipboard,
          dropImages,
          findInNote,
          scrollRoom,
          placeholderRef.current.of(placeholder(t('editor.placeholder'))),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', 'aria-label': 'Note text' }),
          modeRef.current.of(editMode(false)),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              const text = u.state.doc.toString();
              emitted.current = text;
              onChangeRef.current(text);
            }
            if (u.selectionSet || u.focusChanged || u.geometryChanged || u.docChanged) updatePopover(u.view);
            if (u.focusChanged && !u.view.hasFocus) onBlurRef.current?.();
          }),
          EditorView.domEventHandlers({
            scroll: (_e, v) => {
              if (!v.state.selection.main.empty) updatePopover(v);
            },
          }),
        ],
      }),
    });
    viewRef.current = view;

    // The title-bar magnifier, and Ctrl+F / Cmd+F even when the editor isn't focused.
    const onFind = () => toggleFind(view);
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || view.dom.contains(e.target as Node)) return;
      if ((e.target as HTMLElement).closest?.('input')) return;
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        toggleFind(view);
      } else if (key === 'a') {
        // Select the note's text, not the whole window (buttons and all).
        e.preventDefault();
        view.focus();
        selectAll(view);
      }
    };
    window.addEventListener('pinnotes:find', onFind);
    window.addEventListener('keydown', onKey);

    // Open with the caret at the end, ready to keep writing.
    view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
    view.focus();

    return () => {
      window.removeEventListener('pinnotes:find', onFind);
      window.removeEventListener('keydown', onKey);
      view.destroy();
      viewRef.current = null;
    };
    // The view is created once; later content changes come through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External changes (e.g. an edit pulled in from Obsidian): replace the document,
  // keeping the caret where it was as far as possible.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || content === emitted.current) return;
    emitted.current = content;
    const current = view.state.doc.toString();
    if (current === content) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: content },
      selection: { anchor: Math.min(view.state.selection.main.head, content.length) },
    });
  }, [content]);

  // Preview: read-only with every marker hidden.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: modeRef.current.reconfigure(editMode(previewMode)),
    });
    if (previewMode) setAnchor(null);
  }, [previewMode]);

  // Follow the UI language.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: placeholderRef.current.reconfigure(placeholder(t('editor.placeholder'))),
    });
  }, [lang, t]);

  // Re-measure after font changes so the caret and wrapping stay in sync.
  useEffect(() => {
    viewRef.current?.requestMeasure();
  }, [font, fontSize]);

  // Position the strip after it's measured: prefer above the selection, fall back to
  // below, and clamp inside the window on every edge so it's never clipped.
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || !anchor) return;
    const m = 8;
    const gap = 8;
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    const winW = window.innerWidth;
    const winH = window.innerHeight;

    let left = anchor.cx - pw / 2;
    left = Math.min(Math.max(left, m), Math.max(m, winW - pw - m));

    const aboveTop = anchor.top - gap - ph;
    const belowTop = anchor.bottom + gap;
    let top: number;
    if (aboveTop >= m) top = aboveTop;
    else if (belowTop + ph <= winH - m) top = belowTop;
    else top = Math.min(Math.max(aboveTop, m), Math.max(m, winH - ph - m));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = 'visible';
  }, [anchor]);

  const run = (make: (s: EditorState) => TransactionSpec | null) => {
    const view = viewRef.current;
    if (!view) return;
    const spec = make(view.state);
    if (spec) view.dispatch(spec);
    setAnchor(null);
    view.focus();
  };

  const typeStyle = {
    ...(font ? { '--editor-font': font } : {}),
    ...(fontSize ? { '--editor-size': `${fontSize}px` } : {}),
  } as React.CSSProperties;

  return (
    <div className={`note-editor ${previewMode ? 'is-preview' : ''}`} style={typeStyle}>
      <div className="note-editor-host" ref={hostRef} />
      {anchor && !previewMode && createPortal(
        <div
          ref={popoverRef}
          className="hl-popover"
          style={{ left: 0, top: 0, visibility: 'hidden' }}
          // Keep the editor's text selection alive while the strip is clicked.
          onMouseDown={(e) => e.preventDefault()}
        >
          {HL_ORDER.map((color) => (
            <button
              key={color}
              type="button"
              className="hl-popover-dot"
              style={{ backgroundColor: HL_SWATCH[color] }}
              title={t('editor.highlightTitle', { color: t(`highlight.${color}` as MessageKey) })}
              onClick={() => run((s) => applyHighlight(s, color))}
            />
          ))}
          <button
            type="button"
            className="hl-popover-eraser"
            title={t('editor.removeHighlight')}
            onClick={() => run(removeHighlight)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16.24 3.56l4.2 4.2a1.5 1.5 0 0 1 0 2.12L11 19.31a2 2 0 0 1-2.83 0l-4.2-4.2a1.5 1.5 0 0 1 0-2.12l9.44-9.44a1.5 1.5 0 0 1 2.12 0z" />
              <line x1="4" y1="21" x2="20" y2="21" />
            </svg>
          </button>
        </div>,
        document.body
      )}
    </div>
  );
}
