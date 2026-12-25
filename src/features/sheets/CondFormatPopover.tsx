/**
 * Color rules (Excel's conditional formatting; §11.3 `sheet_cond_format_set`): highlights, color scales and bars for
 * the selection, plus the list of rules on the sheet. Highlight rules carry their look inline as `colors: [fill, text]`.
 */
import { AnimatePresence, m } from 'motion/react';
import { Paintbrush, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CondFormatRule, Rect } from '@/backend/types';
import { cn } from '@/lib/cn';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Input } from '@/ui/Input';
import { Popover, PopoverAnchor, PopoverContent } from '@/ui/Popover';
import { Segmented } from '@/ui/Segmented';
import { Select } from '@/ui/Select';
import { Tooltip } from '@/ui/Tooltip';
import { spring } from '@/ui/motion/tokens';
import { MAX_COLS, MAX_ROWS, rectName, rectsIntersect } from './engine/addr';
import { useGridSelector, type GridController } from './GridController';
import { backToGrid } from './menuFocus';
import { useDrawnColor } from './useDrawnColor';
import { BAR_PRESETS, gradientCss, HIGHLIGHT_PRESETS, SCALE_PRESETS } from './palette';

type Kind = 'scale' | 'bars' | 'highlight';
type Op = NonNullable<CondFormatRule['op']>;

const OPS: { value: Op; label: string }[] = [
  { value: 'gt', label: 'Greater than' },
  { value: 'lt', label: 'Less than' },
  { value: 'between', label: 'Between' },
  { value: 'eq', label: 'Equal to' },
  { value: 'text_contains', label: 'Text contains' },
];

export interface CondFormatPopoverProps {
  ctrl: GridController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where to point the popover when its toolbar key is collapsed into the toolbar's "More" menu. */
  fallbackAnchor?: RefObject<HTMLElement | null>;
  /** Asked for with a right-click: open beside the active cell, not under the toolbar. */
  at?: 'key' | 'cell';
  /** No key of its own: More opens it. */
  hideKey?: boolean;
}

function describe(rule: CondFormatRule): string {
  const where = rectName(rule.rect);
  switch (rule.kind) {
    case 'color_scale':
      return `Color scale · ${where}`;
    case 'data_bar':
      return `Bars · ${where}`;
    case 'formula':
      return `Formula ${rule.formula ?? ''} · ${where}`;
    default: {
      const op = OPS.find((o) => o.value === rule.op)?.label ?? 'Rule';
      const v = rule.op === 'between' ? `${rule.values?.[0] ?? ''} and ${rule.values?.[1] ?? ''}` : rule.values?.[0] ?? '';
      return `${op} ${v} · ${where}`;
    }
  }
}

export function CondFormatPopover({ ctrl, open, onOpenChange, fallbackAnchor, at = 'key', hideKey }: CondFormatPopoverProps) {
  // Closed it is just a toolbar key: don't follow every selection move.
  useGridSelector(ctrl, (c) => (open ? c.version : -1));
  const [kind, setKind] = useState<Kind>('highlight');
  const [op, setOp] = useState<Op>('gt');
  const [v1, setV1] = useState('');
  const [v2, setV2] = useState('');
  const [look, setLook] = useState(0);
  const [othersOpen, setOthersOpen] = useState(false);
  const keyRef = useRef<HTMLButtonElement | null>(null);
  const valueRef = useRef<HTMLInputElement | null>(null);
  const drawnFill = useDrawnColor('fill');
  const drawnText = useDrawnColor('text');
  const where = useRef(at);
  where.current = at;
  // Anchor on the toolbar key, or on "More" while the key is collapsed (an inert, invisible group).
  const anchor = useRef({
    getBoundingClientRect: (): DOMRect => {
      const grid = where.current === 'cell' ? document.querySelector('.emp-sheet-grid:has(.emp-sheet-scroll)') : null;
      if (grid) {
        const g = grid.getBoundingClientRect();
        const p = ctrl.rectPx({ r0: ctrl.active.r, c0: ctrl.active.c, r1: ctrl.active.r, c1: ctrl.active.c });
        return new DOMRect(g.x + p.x, g.y + p.y, p.w, p.h);
      }
      const key = keyRef.current;
      const el = key && !key.closest('[data-collapsed]') ? key : (fallbackAnchor?.current ?? key);
      return el ? el.getBoundingClientRect() : new DOMRect();
    },
  });
  useEffect(() => {
    if (!open) return;
    setV1('');
    setV2('');
  }, [open]);

  const target = (): Rect => {
    const p = ctrl.primary;
    const maxR = ctrl.sheet?.maxRow ?? p.r0;
    const maxC = ctrl.sheet?.maxCol ?? p.c0;
    return { r0: p.r0, c0: p.c0, r1: p.r1 >= MAX_ROWS - 1 ? Math.max(p.r0, maxR) : p.r1, c1: p.c1 >= MAX_COLS - 1 ? Math.max(p.c0, maxC) : p.c1 };
  };
  const rules = ctrl.cf;
  const here = rules.filter((r) => rectsIntersect(r.rect, target()));
  const others = rules.filter((r) => !here.includes(r));
  // Colors are stored as Excel has them and drawn for the theme, here as in the cells.
  const lookOf = (r: CondFormatRule) => {
    const style = ctrl.style(r.styleId);
    const fill = style.fill ?? r.colors?.[0];
    const text = style.font?.color ?? r.colors?.[1];
    return { background: drawnFill(fill), color: drawnText(text) };
  };
  const add = (rule: Omit<CondFormatRule, 'rect'>) => void ctrl.setCondFormats([...rules, { ...rule, rect: target() }]);
  const remove = (rule: CondFormatRule) => void ctrl.setCondFormats(rules.filter((r) => r !== rule));

  const addHighlight = () => {
    const preset = HIGHLIGHT_PRESETS[look];
    if (!v1 && op !== 'text_contains') return;
    add({ kind: 'cell', op, values: op === 'between' ? [v1, v2] : [v1], colors: [preset.fill, preset.text] });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) window.setTimeout(() => backToGrid(ctrl), 0);
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      {hideKey ? null : (
        <Tooltip content="Color rules (conditional formatting)">
          <button ref={keyRef} type="button" className="emp-tb-icon-menu" aria-label="Color rules" data-active={open ? '' : undefined} onClick={() => onOpenChange(!open)}>
            <Paintbrush size={16} aria-hidden />
          </button>
        </Tooltip>
      )}
      <PopoverContent form className="emp-cf-pop" align={at === 'cell' ? 'start' : 'end'} onOpenAutoFocus={(e) => (e.preventDefault(), valueRef.current?.focus())}>
        <div className="emp-cf-head">
          <span className="emp-cf-title">Color rules</span>
          <span className="emp-cf-range">{rectName(target())}</span>
        </div>
        <Segmented<Kind>
          block
          size="sm"
          value={kind}
          onValueChange={setKind}
          aria-label="Rule type"
          options={[
            { value: 'highlight', label: 'Highlight' },
            { value: 'scale', label: 'Color scale' },
            { value: 'bars', label: 'Bars' },
          ]}
        />
        <div className="emp-cf-body">
          {kind === 'scale' ? (
            <div className="emp-cf-grid">
              {SCALE_PRESETS.map((p) => (
                <button key={p.name} type="button" className="emp-cf-scale" onClick={() => add({ kind: 'color_scale', colors: p.colors })} aria-label={p.name} title={p.name}>
                  <span className="emp-cf-scale-swatch" style={{ background: gradientCss(p.colors) }} />
                  <span className="emp-cf-scale-label">{p.name}</span>
                </button>
              ))}
            </div>
          ) : kind === 'bars' ? (
            <div className="emp-cf-grid">
              {BAR_PRESETS.map((p) => (
                <button key={p.name} type="button" className="emp-cf-scale" onClick={() => add({ kind: 'data_bar', colors: [p.color] })} aria-label={`${p.name} data bars`}>
                  <span className="emp-cf-bars" aria-hidden>
                    {[0.85, 0.45, 0.65, 0.25].map((w, i) => (
                      <span key={i} style={{ width: `${w * 100}%`, background: p.color }} />
                    ))}
                  </span>
                  <span className="emp-cf-scale-label">{p.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="emp-cf-form">
              <Select<Op> size="sm" value={op} onValueChange={setOp} options={OPS} />
              <div className="emp-cf-values">
                <Input ref={valueRef} size="sm" placeholder={op === 'text_contains' ? 'Text' : 'Value'} value={v1} onChange={(e) => setV1(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addHighlight()} />
                {op === 'between' ? <Input size="sm" placeholder="and" value={v2} onChange={(e) => setV2(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addHighlight()} /> : null}
              </div>
              <div className="emp-cf-looks" role="radiogroup" aria-label="Style">
                {HIGHLIGHT_PRESETS.map((p, i) => (
                  <button
                    key={p.name}
                    type="button"
                    role="radio"
                    aria-checked={look === i}
                    className={cn('emp-cf-look', look === i && 'is-active')}
                    style={{ background: drawnFill(p.fill), color: drawnText(p.text) }}
                    onClick={() => setLook(i)}
                  >
                    Aa
                  </button>
                ))}
              </div>
              <Button size="sm" variant="primary" onClick={addHighlight} disabled={!v1}>
                Add rule
              </Button>
            </div>
          )}
        </div>
        {rules.length ? (
          <div className="emp-cf-rules relative">
            {here.length ? <div className="emp-cf-rules-title">Rules on these cells</div> : null}
            {/* DESIGN §1.6: rows rise in at full size; removals pop out of flow and the rest glide (layout="position"). */}
            <AnimatePresence initial={false} mode="popLayout">
              {[...here, ...(othersOpen ? others : [])].map((r) => (
                <m.div
                  key={r.id ?? describe(r)}
                  className="emp-cf-rule"
                  layout="position"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0, transition: { opacity: { duration: 0.16 }, y: spring.settle } }}
                  exit={{ opacity: 0, transition: { duration: 0.12 } }}
                  transition={spring.layout}
                >
                  <span
                    className="emp-cf-rule-chip"
                    style={
                      r.kind === 'color_scale'
                        ? { background: gradientCss(r.colors?.length ? r.colors : ['#F8696B', '#FFEB84', '#63BE7B']) }
                        : r.kind === 'data_bar'
                          ? { background: `linear-gradient(90deg, ${r.colors?.[0] ?? 'var(--accent-solid)'} 60%, transparent 60%)` }
                          : lookOf(r)
                    }
                  >
                    {r.kind === 'cell' || r.kind === 'formula' ? 'Aa' : null}
                  </span>
                  <span className="emp-cf-rule-text">{describe(r)}</span>
                  <IconButton size="xs" icon={Trash2} label="Remove rule" onClick={() => remove(r)} />
                </m.div>
              ))}
            </AnimatePresence>
            {others.length ? (
              <Button size="sm" variant="ghost" className="emp-cf-others" aria-expanded={othersOpen} onClick={() => setOthersOpen((o) => !o)}>
                {othersOpen ? 'Hide the other rules' : `${others.length} ${here.length ? 'more' : others.length === 1 ? 'rule' : 'rules'} ${here.length ? '' : 'elsewhere '}on this sheet`}
              </Button>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export default CondFormatPopover;
