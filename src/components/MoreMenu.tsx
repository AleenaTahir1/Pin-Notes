import { motion } from 'framer-motion';
import { useI18n } from '../store/i18n';
import type { ExportFormat } from '../editor/exportNote';

interface MoreMenuProps {
  fontSize: number;
  onSave: (format: ExportFormat) => void;
  onSmaller: () => void;
  onLarger: () => void;
}

type LabelKey = 'more.pdf' | 'more.docx' | 'more.html' | 'more.md' | 'more.txt';

// One line per format: icon, name, extension. Colors follow the usual file-type colors.
const FORMATS: { format: ExportFormat; labelKey: LabelKey; color: string }[] = [
  { format: 'pdf', labelKey: 'more.pdf', color: '#e5534b' },
  { format: 'docx', labelKey: 'more.docx', color: '#3b78e7' },
  { format: 'html', labelKey: 'more.html', color: '#f08c2e' },
  { format: 'md', labelKey: 'more.md', color: '#8a63d2' },
  { format: 'txt', labelKey: 'more.txt', color: '#8d8a84' },
];

function FileIcon({ color }: { color: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" fill={`${color}1f`} />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  );
}

/** The ⋯ menu: Save as (PDF, Word, web page, Markdown, plain text) and text size. */
export function MoreMenu({ fontSize, onSave, onSmaller, onLarger }: MoreMenuProps) {
  const { t } = useI18n();
  const mod = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  return (
    <motion.div
      className="more-menu"
      role="menu"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      initial={{ opacity: 0, y: -6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.97 }}
      transition={{ duration: 0.12 }}
    >
      <div className="more-menu-label">{t('more.saveAs')}</div>
      {FORMATS.map(({ format, labelKey, color }) => (
        <button key={format} type="button" role="menuitem" className="more-menu-item" onClick={() => onSave(format)}>
          <FileIcon color={color} />
          <span className="more-menu-title">{t(labelKey)}</span>
          <span className="more-menu-ext">.{format}</span>
        </button>
      ))}
      <div className="more-menu-divider" />
      <div className="more-menu-row">
        <span className="more-menu-row-label">{t('more.textSize')}</span>
        <div className="more-menu-stepper">
          <button type="button" className="more-menu-step" onClick={onSmaller} title={`${t('note.smallerText')} (${mod}−)`} aria-label={t('note.smallerText')}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
              <path d="M5 12h14" />
            </svg>
          </button>
          <span className="more-menu-size-value" aria-live="polite">{fontSize}</span>
          <button type="button" className="more-menu-step" onClick={onLarger} title={`${t('note.largerText')} (${mod}+)`} aria-label={t('note.largerText')}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      </div>
    </motion.div>
  );
}
