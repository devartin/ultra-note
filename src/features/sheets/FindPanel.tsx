/**
 * Find & replace across the workbook (`sheet_find` / `sheet_replace`): a floating panel at the grid's top-right
 * with live results ("3 of 12"), ↵ / ⇧↵ to step; the caret opens replace and the options, in words.
 */
import { AnimatePresence, m } from 'motion/react';
import { ArrowDown, ArrowUp, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { presets } from '@/ui/motion/presets';
import { useGridSelector, type GridController } from './GridController';

const OPTIONS = [
  ['matchCase', 'Match case'],
  ['wholeCell', 'Whole cell'],
  ['inFormulas', 'In formulas'],
] as const;

export function FindPanel({ ctrl }: { ctrl: GridController }) {
  // Closed: nothing to show, so selection moves don't re-render the panel.
  useGridSelector(ctrl, (c) => (c.find.open ? c.version : -1));
  const f = ctrl.find;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!f.open) return;
    requestAnimationFrame(() => inputRef.current?.select());
    // Reopened with the previous query: search again so Replace and the counts work straight away.
    if (f.query && !f.results.length) void ctrl.runFind();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.open]);

  const schedule = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void ctrl.runFind(), 140);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const toggle = (k: 'matchCase' | 'wholeCell' | 'inFormulas') => {
    ctrl.setFind({ [k]: !f[k] });
    schedule();
  };
  const n = f.results.length;
  const options = OPTIONS.filter(([k]) => f[k]).length;
  const close = () => {
    ctrl.setFind({ open: false, results: [], index: -1 });
    ctrl.focusGrid?.();
  };
  const current = f.results[f.index];
  const elsewhere = current && current.sheetId !== ctrl.sheetId ? ctrl.sheets.find((s) => s.id === current.sheetId)?.name : null;

  return (
    <AnimatePresence>
      {f.open ? (
        <m.div className="emp-sheet-find" role="search" {...presets.menu} onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), close())}>
          <div className="emp-find-row">
            <IconButton size="xs" icon={ChevronRight} label={f.replace ? 'Hide replace and options' : 'Replace and options'} className={cn('emp-find-expand', f.replace && 'is-open')} onClick={() => ctrl.setFind({ replace: !f.replace })} />
            <div className="emp-find-field">
              <input
                ref={inputRef}
                className="emp-find-input"
                placeholder="Find in spreadsheet"
                aria-label="Find"
                value={f.query}
                onChange={(e) => {
                  ctrl.setFind({ query: e.target.value });
                  schedule();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void ctrl.stepFind(e.shiftKey ? -1 : 1);
                  }
                }}
              />
              <span className="emp-find-count" aria-live="polite">
                {f.query ? (n ? `${f.index + 1} of ${n}` : f.busy ? '…' : 'No results') : ''}
              </span>
              {!f.replace && options ? <span className="emp-find-on">{`${options} option${options > 1 ? 's' : ''} on`}</span> : null}
            </div>
            <IconButton size="xs" icon={ArrowUp} label="Previous" shortcut="shift+enter" disabled={!n} onClick={() => void ctrl.stepFind(-1)} />
            <IconButton size="xs" icon={ArrowDown} label="Next" shortcut="enter" disabled={!n} onClick={() => void ctrl.stepFind(1)} />
            <IconButton size="xs" icon={X} label="Close" shortcut="esc" onClick={close} />
          </div>
          {f.replace ? (
            <div className="emp-find-row">
              <span className="emp-find-spacer" />
              <div className="emp-find-field">
                <input
                  className="emp-find-input"
                  placeholder="Replace with"
                  aria-label="Replace with"
                  value={f.replacement}
                  onChange={(e) => ctrl.setFind({ replacement: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void ctrl.replace(e.metaKey || e.ctrlKey);
                    }
                  }}
                />
              </div>
              <Button size="xs" variant="secondary" disabled={!n} onClick={() => void ctrl.replace(false)}>
                Replace
              </Button>
              <Button size="xs" variant="ghost" disabled={!n} onClick={() => void ctrl.replace(true)}>
                All
              </Button>
            </div>
          ) : null}
          {f.replace ? (
            <div className="emp-find-row emp-find-opts" role="group" aria-label="Find options">
              <span className="emp-find-spacer" />
              {OPTIONS.map(([k, label]) => (
                <button key={k} type="button" className={cn('emp-find-word', f[k] && 'is-on')} aria-pressed={f[k]} onClick={() => toggle(k)}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          {elsewhere ? <div className="emp-find-note">On sheet “{elsewhere}”</div> : null}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}

export default FindPanel;
