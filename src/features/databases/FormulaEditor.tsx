/**
 * Formula editor (§14.6): syntax-highlighted input with error spans, property and function palettes with docs,
 * and a live preview of the first rows through `db_formula_check` (debounced; stale responses dropped).
 */
import { ChevronRight, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, latestRequest } from '@/backend';
import type { FormulaCheckResult, Id, Property } from '@/backend/types';
import { cn } from '@/lib/cn';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { SearchField } from '@/ui/SearchField';
import { FUNCTIONS, highlight, toDisplay } from './engine/formula';
import { TYPE_META } from './engine/schema';
import { TypeIcon } from './properties/meta';

/** Function groups a person opened, for as long as the app runs. */
const openGroups = new Set<string>();

export interface FormulaEditorProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  databaseId: Id;
  properties: Property[];
  /** Storage form (`prop("#id")`) or display form. */
  expression: string;
  propertyId?: Id;
  title?: string;
  /** `resultType`: what the last check said the formula returns (number, money, text …), when it knew. */
  onSave: (displayExpression: string, resultType?: string) => void;
}

const KIND_LABEL: Record<string, string> = { number: 'Number', money: 'Money', text: 'Text', bool: 'Checkbox', date: 'Date', list: 'List' };

const EXAMPLES: { label: string; expr: string }[] = [
  { label: 'Days until a date', expr: 'dateBetween(prop("Date"), today(), "days")' },
  { label: 'Status label', expr: 'if(prop("Done"), "Done", "Open")' },
  { label: 'Linked total', expr: 'prop("Related").map(current.prop("Amount")).sum()' },
  { label: 'Monthly payment', expr: 'round(pmt(0.05 / 12, 360, 250000), 2)' },
];

function Highlighted({ text, error }: { text: string; error?: { from: number; to: number } }) {
  const toks = useMemo(() => highlight(text), [text]);
  const out: ReactNode[] = [];
  let pos = 0;
  toks.forEach((t, i) => {
    if (t.from > pos) out.push(<span key={`g${i}`}>{text.slice(pos, t.from)}</span>);
    const isErr = error && t.from < error.to && t.to > error.from;
    out.push(
      <span key={i} className={cn(`edb-fx-${t.cls}`, isErr && 'edb-fx-err')}>
        {text.slice(t.from, t.to)}
      </span>,
    );
    pos = t.to;
  });
  if (pos < text.length) out.push(<span key="tail">{text.slice(pos)}</span>);
  if (error && error.from >= text.length) out.push(<span key="eof" className="edb-fx-err edb-fx-eof"> </span>);
  return <>{out}{'\n'}</>;
}

export function FormulaEditor({ open, onOpenChange, databaseId, properties, expression, propertyId, title = 'Formula', onSave }: FormulaEditorProps) {
  const [text, setText] = useState(() => toDisplay(expression, properties));
  const [res, setRes] = useState<FormulaCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [q, setQ] = useState('');
  const [hover, setHover] = useState<{ sig: string; doc: string } | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const latest = useMemo(() => latestRequest(), []);

  useEffect(() => {
    if (open) setText(toDisplay(expression, properties));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!text.trim()) {
      setRes(null);
      return;
    }
    setChecking(true);
    const id = latest.next();
    const h = setTimeout(() => {
      api.db
        .formulaCheck({ databaseId, expression: text })
        .then((r) => latest.isLatest(id) && setRes(r))
        .catch(() => undefined)
        .finally(() => latest.isLatest(id) && setChecking(false));
    }, 180);
    return () => clearTimeout(h);
  }, [text, open, databaseId, latest]);

  // The caret after an insertion is applied in the same commit as the new text, so fast typing never lands at the
  // end of the field in between.
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ta.current;
    if (caretAfter.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  }, [text]);
  const insert = (s: string, caretBack = 0) => {
    const el = ta.current;
    if (!el) return setText((t) => t + s);
    const a = el.selectionStart;
    const b = el.selectionEnd;
    const next = text.slice(0, a) + s + text.slice(b);
    caretAfter.current = a + s.length - caretBack;
    setText(next);
  };

  // What a line on the right does, while the pointer or the keyboard is on it.
  const explain = (h: { sig: string; doc: string }) => ({ onMouseEnter: () => setHover(h), onFocus: () => setHover(h) });
  // The function groups start closed (75 functions); a search opens them, and one opened stays open.
  const [shown, setShown] = useState<ReadonlySet<string>>(openGroups);
  const toggle = (g: string) => {
    if (openGroups.has(g)) openGroups.delete(g);
    else openGroups.add(g);
    setShown(new Set(openGroups));
  };
  const others = properties.filter((p) => p.id !== propertyId && p.type !== 'secret');
  const s = q.trim().toLowerCase();
  const propList = others.filter((p) => !s || p.name.toLowerCase().includes(s));
  const groups = useMemo(() => {
    const g = new Map<string, [string, (typeof FUNCTIONS)[string]][]>();
    for (const [name, spec] of Object.entries(FUNCTIONS)) {
      if (s && !name.toLowerCase().includes(s)) continue;
      const list = g.get(spec.group) ?? [];
      list.push([name, spec]);
      g.set(spec.group, list);
    }
    return [...g.entries()];
  }, [s]);

  const err = res && !res.ok ? res.error : undefined;
  const preview = (res?.preview ?? []).map((p) => p.split('\u0000') as [string, string]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={title}
      description="Worked out from the other properties of the same row."
      bodyClassName="!pt-2"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!!err || !text.trim()} onClick={() => onSave(text, res?.ok ? res.type : undefined)} kbd="mod+enter">
            Save formula
          </Button>
        </>
      }
    >
      <div className="edb-fx">
        <div className="edb-fx-main">
          <div className={cn('edb-fx-code', err && 'is-error')}>
            <pre ref={pre} aria-hidden className="edb-fx-pre">
              <Highlighted text={text} error={err ?? undefined} />
            </pre>
            <textarea
              ref={ta}
              className="edb-fx-input"
              value={text}
              spellCheck={false}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              onScroll={(e) => {
                if (pre.current) pre.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop;
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  if (!err && text.trim()) onSave(text, res?.ok ? res.type : undefined);
                } else if ((e.key === ')' || e.key === '"') && ta.current && ta.current.selectionStart === ta.current.selectionEnd && text[ta.current.selectionStart] === e.key) {
                  // Typing the closer that was auto-inserted steps over it.
                  e.preventDefault();
                  const p = ta.current.selectionStart + 1;
                  ta.current.setSelectionRange(p, p);
                } else if ((e.key === '(' || e.key === '"') && !e.metaKey && !e.ctrlKey && ta.current) {
                  // Auto-close only before whitespace, a closer or the end (never in the middle of a word).
                  const at = ta.current.selectionStart;
                  const next = text[at] ?? '';
                  const prev = text[at - 1] ?? '';
                  if (ta.current.selectionStart !== ta.current.selectionEnd || !(next === '' || /[\s),]/.test(next))) return;
                  if (e.key === '"' && /[\w"]/.test(prev)) return;
                  e.preventDefault();
                  insert(e.key === '(' ? '()' : '""', 1);
                }
              }}
              placeholder='e.g. prop("Price") * prop("Quantity")'
              aria-label="Formula"
              aria-invalid={!!err || undefined}
            />
          </div>
          <div className="edb-fx-status" role="status" aria-live="polite">
            {!text.trim() ? (
              <span className="text-tertiary">Type a formula, or start from an example below.</span>
            ) : err ? (
              <span className="text-loss-text flex items-center gap-1.5">
                <AlertCircle size={14} aria-hidden /> {err.message}
              </span>
            ) : res?.ok ? (
              <span className="flex items-center gap-1.5 text-secondary">
                <CheckCircle2 size={14} className="text-gain-text" aria-hidden />{' '}
                {/* A result whose kind depends on the row ("any") gets no label rather than jargon (DB-29). */}
                {KIND_LABEL[res.type ?? 'text'] ? (
                  <>
                    Returns <b className="text-primary font-medium">{KIND_LABEL[res.type ?? 'text']}</b>
                  </>
                ) : (
                  'The formula works'
                )}
                {checking ? <span className="text-tertiary"> · checking…</span> : null}
              </span>
            ) : (
              <span className="text-tertiary">Checking…</span>
            )}
          </div>
          {preview.length ? (
            <div className="edb-fx-preview">
              <div className="emp-menu-header !px-0">Preview</div>
              {preview.map(([title, value], i) => (
                <div key={i} className="edb-fx-prow">
                  <span className="truncate text-secondary">{title}</span>
                  <span className="truncate tabular-nums text-primary font-medium">{value || <span className="text-tertiary">Empty</span>}</span>
                </div>
              ))}
            </div>
          ) : !text.trim() ? (
            <div className="edb-fx-examples">
              {EXAMPLES.map((x) => (
                <button key={x.label} type="button" className="edb-fx-example" onClick={() => setText(x.expr)}>
                  <span className="text-body-sm font-medium">{x.label}</span>
                  <code>{x.expr}</code>
                </button>
              ))}
            </div>
          ) : null}
          {hover ? (
            <div className="edb-fx-doc">
              <code className="text-primary">{hover.sig}</code>
              <span className="text-secondary">{hover.doc}</span>
            </div>
          ) : null}
        </div>
        <aside className="edb-fx-side">
          <SearchField value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a property or function" shortcut={null} size="sm" />
          <div className="edb-fx-list">
            {propList.length ? <div className="emp-menu-header">Properties</div> : null}
            {propList.map((p) => (
              <button key={p.id} type="button" className="emp-menu-item w-full" onClick={() => insert(`prop("${p.name.replace(/"/g, '\\"')}")`)} {...explain({ sig: `prop("${p.name}")`, doc: `${TYPE_META[p.type].label} property.` })}>
                <span className="emp-menu-icon">
                  <TypeIcon type={p.type} size={14} />
                </span>
                <span className="emp-menu-label">{p.name}</span>
              </button>
            ))}
            {groups.map(([g, fns]) => (
              <div key={g}>
                <button type="button" className="edb-fx-group" aria-expanded={!!s || shown.has(g)} onClick={() => toggle(g)} disabled={!!s}>
                  <ChevronRight size={12} aria-hidden /> {g}
                  <span className="tabular-nums">{fns.length}</span>
                </button>
                {(s || shown.has(g) ? fns : []).map(([name, spec]) => (
                  <button key={name} type="button" className="emp-menu-item w-full font-mono" onClick={() => insert(spec.max === 0 ? `${name}()` : `${name}()`, spec.max === 0 ? 0 : 1)} {...explain({ sig: spec.sig, doc: spec.doc })}>
                    <span className="emp-menu-label text-body-sm">{name}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </Dialog>
  );
}

export default FormulaEditor;
