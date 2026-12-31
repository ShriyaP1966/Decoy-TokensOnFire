import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Section } from '../../api/types';
import { SECTIONS } from '../../api/types';
import { SECTION_LABEL } from '../../lib/format';

interface FlagPickerProps {
  disabled: boolean;
  onConfirm: (section: Section) => void;
  onCancel: () => void;
}

/** Flagging always asks which part of the summary is wrong. */
export function FlagPicker({ disabled, onConfirm, onCancel }: FlagPickerProps) {
  const [section, setSection] = useState<Section | null>(null);
  const ref = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !disabled) onCancel();
  }

  return (
    <fieldset className="flag" ref={ref} tabIndex={-1} onKeyDown={onKeyDown} data-testid="flag-picker">
      <legend className="h2">Which part of the summary is wrong?</legend>
      <div className="flag__options">
        {SECTIONS.map((s) => (
          <label key={s} className={`flag__option${section === s ? ' flag__option--on' : ''}`}>
            <input
              type="radio"
              name="flagged-field"
              value={s}
              checked={section === s}
              onChange={() => setSection(s)}
              disabled={disabled}
            />
            <span>{SECTION_LABEL[s]}</span>
          </label>
        ))}
      </div>
      <div className="flag__actions">
        <button type="button" className="btn" onClick={onCancel} disabled={disabled}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary btn--lg"
          disabled={disabled || section === null}
          onClick={() => section && onConfirm(section)}
        >
          Confirm flag
        </button>
      </div>
      {section === null && <p className="hint">Choose a part to continue.</p>}
    </fieldset>
  );
}
