/** The recovery key typed or pasted into one field: 24 boxes would be 24 presses on a phone. */
import { useId } from 'react';
import './setup.css';

/** The words in a pasted or typed key; numbers ("12. apple"), commas and line breaks are left out. */
export function wordsIn(text: string): string[] {
  return text.toLowerCase().match(/[a-z]+/g) ?? [];
}

export function WordsInput({ value, onChange, error, autoFocus }: { value: string; onChange(v: string): void; error?: string; autoFocus?: boolean }) {
  const id = useId();
  const n = wordsIn(value).length;
  return (
    <div className="ph-setup-field" data-error={error ? '' : undefined}>
      <label htmlFor={id}>Your 24 words, in order</label>
      <textarea
        id={id}
        className="ph-setup-area"
        rows={5}
        value={value}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-note`}
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}-note`} role={error ? 'alert' : undefined}>
        {error ?? (n ? `${n} of 24 words` : 'Paste the key or type it with a space between words.')}
      </p>
    </div>
  );
}
