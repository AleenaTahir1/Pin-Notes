import { NOTE_COLORS } from '../types';
import { useI18n, type MessageKey } from '../store/i18n';

interface ColorPickerProps {
  currentColor: string;
  onColorChange: (color: string) => void;
  onClose: () => void;
}

export function ColorPicker({ currentColor, onColorChange, onClose }: ColorPickerProps) {
  const { t } = useI18n();
  return (
    <div className="color-picker" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <div className="color-picker-grid">
        {Object.entries(NOTE_COLORS).map(([name, color]) => (
          <button
            key={name}
            className={`color-option ${currentColor === color ? 'active' : ''}`}
            style={{ backgroundColor: color }}
            onClick={() => {
              onColorChange(color);
              onClose();
            }}
            title={t(`color.${name}` as MessageKey)}
            aria-pressed={currentColor === color}
          />
        ))}
      </div>
    </div>
  );
}
