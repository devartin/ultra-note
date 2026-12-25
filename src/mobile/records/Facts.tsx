/**
 * One property of a record: its value, and the way it is changed. Text and numbers are typed where they stand; a status,
 * tags, a date and linked records have a sheet; a checkbox turns at once. What the app works out says so.
 */
import { ArrowUpRight, Mail, Phone, Star } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/backend';
import type { CellValue, Id, Property } from '@/backend/types';
import { formatMoneyValue, moneyCurrency, numberConfig } from '@/features/databases/engine/format';
import { typedExamples } from '@/features/databases/engine/typed';
import { cellOptionIds, isEmptyCell, optionsOf, plainText, rt } from '@/features/databases/engine/values';
import { notify } from '@/stores/toasts';
import { Fact, SwitchRow, actionSheet, haptic, openSheet, primeKeyboard } from '../kit';
import { revealFocused } from '../kit/keyboard';
import { usePhoneNav } from '../nav/store';
import { DateSheet } from './DateSheet';
import { LinkSheet } from './LinkSheet';
import { flipSign, readTyped, typedOf } from './numbers';
import { PickSheet } from './PickSheet';
import { useDraft } from './useDraft';
import { Value, useLinkTitles } from './Value';

export interface FactRowProps {
  prop: Property;
  cell: CellValue | undefined;
  props: readonly Property[];
  onChange(id: Id, v: CellValue): void;
  /** Why nothing can be changed here (in Trash). */
  locked?: string;
}

/** Why a value cannot be changed on the phone. */
const WHY: Partial<Record<Property['type'], string>> = {
  formula: 'Worked out from other details',
  rollup: 'Worked out from linked records',
  computed: 'Kept up to date by the app',
  created_time: 'Set when the record was added',
  updated_time: 'Set when the record last changed',
  unique_id: 'Given when the record was added',
  files: 'Files are added and removed on your Mac',
  recurrence: 'Repeat is changed on your Mac',
  secret: 'Secrets open on your Mac',
};

const TYPED = new Set<Property['type']>(['text', 'number', 'money', 'progress', 'url', 'email', 'phone', 'ticker']);
const NUMERIC = new Set<Property['type']>(['number', 'money', 'progress']);

export function FactRow({ prop, cell, props, onChange, locked }: FactRowProps) {
  const [typing, setTyping] = useState(false);
  const save = (v: CellValue) => onChange(prop.id, v);
  const why = locked ?? WHY[prop.type];

  if (prop.type === 'checkbox' && !locked) return <SwitchRow label={prop.name} checked={cell?.t === 'check' && cell.v} onChange={(v) => save({ t: 'check', v })} />;
  if (prop.type === 'rating' && !locked) return <Fact label={prop.name} value={<Stars prop={prop} cell={cell} onChange={save} />} />;
  if (typing && !locked) {
    const Field = NUMERIC.has(prop.type) ? NumberLine : TextLine;
    return <Field prop={prop} cell={cell} onSave={save} onDone={() => setTyping(false)} />;
  }

  const press = why
    ? undefined
    : TYPED.has(prop.type)
      ? () => {
          primeKeyboard();
          setTyping(true);
        }
      : () => openSheet((close) => <EditSheet prop={prop} cell={cell} onSave={save} onClose={close} />);
  return <Fact label={prop.name} value={<Value prop={prop} cell={cell} props={props} />} onPress={press} why={why} trailing={<GoTo prop={prop} cell={cell} />} />;
}

function EditSheet({ prop, cell, onSave, onClose }: { prop: Property; cell: CellValue | undefined; onSave(v: CellValue): void; onClose(): void }) {
  const [ids, setIds] = useState(() => cellOptionIds(cell));
  if (prop.type === 'date') return <DateSheet title={prop.name} value={cell?.t === 'date' ? cell.v : null} onSave={(v) => onSave({ t: 'date', v })} onClose={onClose} />;
  if (prop.type === 'relation') return <LinkSheet prop={prop} value={cell?.t === 'relation' ? cell.v : []} onSave={(v) => onSave({ t: 'relation', v })} onClose={onClose} />;
  const many = prop.type === 'multi_select';
  const write = (next: Id[]) => {
    setIds(next);
    onSave(many ? { t: 'multi', v: next } : { t: prop.type as 'select' | 'status', v: next[0] ?? null });
  };
  return (
    <PickSheet
      title={prop.name}
      items={optionsOf(prop).map((o) => ({ value: o.id, label: o.name, color: o.color }))}
      value={ids}
      many={many}
      onPick={(id, on) => write(many ? (on ? [...ids, id] : ids.filter((x) => x !== id)) : [id])}
      clear={ids.length ? { label: 'Clear', onPress: () => write([]) } : undefined}
      empty="No choices yet"
      onClose={onClose}
    />
  );
}

/** The glyph at the right end: writes the email, calls, opens the page or the linked record. */
function GoTo({ prop, cell }: { prop: Property; cell: CellValue | undefined }) {
  if (!cell || isEmptyCell(cell)) return null;
  if (cell.t === 'relation') return <GoToLink prop={prop} ids={cell.v} />;
  if (cell.t !== 'url' && cell.t !== 'email' && cell.t !== 'phone') return null;
  const v = cell.v ?? '';
  const url = cell.t === 'email' ? `mailto:${v}` : cell.t === 'phone' ? `tel:${v.replace(/[^\d+]/g, '')}` : /^[a-z][\w+.-]*:/i.test(v) ? v : `https://${v}`;
  const [Glyph, label] = cell.t === 'email' ? ([Mail, `Write to ${v}`] as const) : cell.t === 'phone' ? ([Phone, `Call ${v}`] as const) : ([ArrowUpRight, `Open ${v}`] as const);
  return <GlyphButton icon={<Glyph size={20} strokeWidth={1.75} aria-hidden />} label={label} onPress={() => void api.open.external({ url }).catch((e: unknown) => notify.fromError(e, 'This didn’t open'))} />;
}

function GoToLink({ prop, ids }: { prop: Property; ids: readonly Id[] }) {
  const links = useLinkTitles(prop, ids).filter((l) => !l.gone);
  if (!links.length) return null;
  const go = (id: Id) => usePhoneNav.getState().open({ t: 'row', id });
  const press = () => (links.length === 1 ? go(links[0].id) : actionSheet({ title: `Open from ${prop.name}`, actions: links.slice(0, 12).map((l) => ({ label: l.title || 'Untitled', onPress: () => go(l.id) })) }));
  return <GlyphButton icon={<ArrowUpRight size={20} strokeWidth={1.75} aria-hidden />} label={links.length === 1 ? `Open ${links[0].title || 'the linked record'}` : `Open one of ${links.length} linked records`} onPress={press} />;
}

function GlyphButton({ icon, label, onPress }: { icon: ReactNode; label: string; onPress(): void }) {
  return (
    <button type="button" className="ph-icon ph-rec-go" aria-label={label} onClick={onPress}>
      {icon}
    </button>
  );
}

function Stars({ prop, cell, onChange }: { prop: Property; cell: CellValue | undefined; onChange(v: CellValue): void }) {
  const now = cell?.t === 'rating' ? (cell.v ?? 0) : 0;
  const max = Math.min(10, Math.max(1, Number(prop.config.max ?? 5)));
  return (
    <span className="ph-rec-stars" role="radiogroup" aria-label={prop.name}>
      {Array.from({ length: max }, (_, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={now === i + 1}
          aria-label={`${i + 1} of ${max}`}
          data-on={i < now ? '' : undefined}
          onClick={() => {
            haptic('tick');
            // The star that is set, pressed again, takes the rating away.
            onChange({ t: 'rating', v: now === i + 1 ? null : i + 1 });
          }}
        >
          <Star size={20} strokeWidth={1.75} aria-hidden />
        </button>
      ))}
    </span>
  );
}

// ───────────────────────────────────────────────────────────────────────────── typing in place

/** A value that is a field for the moment: the same place, the same size. */
function Line({ label, error, trailing, children }: { label: string; error?: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div className="ph-fact ph-rec-edit" data-error={error ? '' : undefined}>
      <div>
        <span className="ph-fact-label" aria-hidden>
          {label}
        </span>
        <span className="ph-fact-value">
          {children}
          {error ? (
            <span role="alert" className="ph-rec-error">
              {error}
            </span>
          ) : null}
        </span>
      </div>
      {trailing}
    </div>
  );
}

/** Focus at the end of the text, clear of the keyboard. */
function useTakesOver<T extends HTMLInputElement | HTMLTextAreaElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      // Email fields have no caret to place.
    }
    revealFocused();
  }, []);
  return ref;
}

interface LineProps {
  prop: Property;
  cell: CellValue | undefined;
  onSave(v: CellValue): void;
  onDone(): void;
}

const HINT: Partial<Record<Property['type'], string>> = { url: 'example.com', email: 'name@example.com', phone: '+1 555 0100', ticker: 'AAPL' };

function TextLine({ prop, cell, onSave, onDone }: LineProps) {
  const t = prop.type as 'text' | 'url' | 'email' | 'phone' | 'ticker';
  const saved = !cell ? '' : cell.t === 'text' ? plainText(cell.v) : cell.t === 'url' || cell.t === 'email' || cell.t === 'phone' ? (cell.v ?? '') : cell.t === 'ticker' ? (cell.v ?? '').split(':')[0] : '';
  const d = useDraft(saved, (text) => {
    const v = t === 'ticker' ? text.trim().toUpperCase() : text.trim();
    onSave(t === 'text' ? { t, v: rt(v) } : { t, v: v || null });
  });
  const ref = useTakesOver<HTMLTextAreaElement>();
  const fit = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(() => fit(ref.current), [d.text, fit, ref]);
  return (
    <Line label={prop.name}>
      <textarea
        ref={ref}
        rows={1}
        className="ph-rec-input"
        value={d.text}
        placeholder={HINT[t] ?? ''}
        aria-label={prop.name}
        inputMode={t === 'phone' ? 'tel' : t === 'url' ? 'url' : t === 'email' ? 'email' : undefined}
        autoCapitalize={t === 'text' ? 'sentences' : t === 'ticker' ? 'characters' : 'none'}
        autoCorrect={t === 'text' ? undefined : 'off'}
        spellCheck={t === 'text' ? undefined : false}
        enterKeyHint="done"
        onChange={(e) => d.set(t === 'text' ? e.target.value : e.target.value.replace(/\s/g, t === 'phone' ? ' ' : ''))}
        onBlur={() => {
          d.commit();
          onDone();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
        }}
      />
    </Line>
  );
}

function NumberLine({ prop, cell, onSave, onDone }: LineProps) {
  const [error, setError] = useState<string>();
  const percent = prop.type === 'progress' || numberConfig(prop).format === 'percent';
  const money = prop.type === 'money';
  const take = (text: string): boolean => {
    const v = readTyped(text, prop, cell);
    if (v) onSave(v);
    return !!v;
  };
  const d = useDraft(typedOf(cell, prop), (text) => {
    // Left behind by going away: what is no number is not saved, and says so.
    if (!take(text)) notify.warning('Not saved', { description: `“${text.trim().slice(0, 40)}” isn’t ${money ? 'an amount' : 'a number'}.` });
  });
  const ref = useTakesOver<HTMLInputElement>();
  const symbol = money ? formatMoneyValue(0, moneyCurrency(prop, cell)).replace(/[\d.,\s]/g, '') : '';
  return (
    <Line
      label={prop.name}
      error={error}
      trailing={
        prop.type === 'progress' ? null : (
          <button
            type="button"
            className="ph-icon ph-rec-sign"
            aria-label="Plus or minus"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => d.set(flipSign(d.text))}
          >
            ±
          </button>
        )
      }
    >
      <span className="ph-rec-number">
        {symbol ? <span aria-hidden>{symbol}</span> : null}
        <input
          ref={ref}
          className="ph-rec-input"
          inputMode="decimal"
          value={d.text}
          placeholder="0"
          aria-label={prop.name}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => {
            setError(undefined);
            d.set(e.target.value);
          }}
          onBlur={() => {
            d.commit();
            onDone();
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (d.text.trim() && !readTyped(d.text, prop, cell)) return setError(`Type ${money ? 'an amount' : 'a number'}, like ${typedExamples(money)}.`);
            e.currentTarget.blur();
          }}
        />
        {percent ? <span aria-hidden>%</span> : null}
      </span>
    </Line>
  );
}
