/**
 * Get it out of your head (calm plan §3): one field, a quiet line that says what will happen and changes it when it is
 * pressed, Task | Note | Expense, and Save. The keyboard is up from the first moment (`openCapture` primes it).
 *
 * Save closes and says "Added to Inbox" with Undo. Return saves and stays, and the line says it, so it is never silent.
 * Nothing asks "Discard?": what was typed waits for the next time (draft.ts).
 */
import { ChevronDown, Image as ImageIcon, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTagWords } from './tags';
import { useToday } from '@/features/lifeapps/views';
import { localDay } from '@/features/lifeapps/cells';
import { registerFlush } from '@/stores/flush';
import { notify } from '@/stores/toasts';
import { useUndo } from '@/stores/undo';
import { useWorkspace } from '@/stores/workspace';
import { Icon } from '../kit/icon';
import type { CaptureKind as OpenAs } from '../kit/overlays';
import { actionSheet } from '../kit/overlays';
import { PhoneButton } from '../kit/PhoneButton';
import { PhoneSheet } from '../kit/Sheet';
import { haptic } from '../native';
import { appIdOf } from '../nav/routes';
import { topRoute, usePhoneNav } from '../nav/store';
import { ChoiceKey, DayChoices, keepFocus, PickerKey } from '../tasks/DayChoices';
import { dayLabel } from '../tasks/dayWords';
import { draftNow, keepDraft, keepPhoto, photoNow, readDraft } from './draft';
import { ExpenseForm } from './ExpenseForm';
import { loadGrammar, useGrammar, type Grammar } from './grammar';
import { useMoneySetup } from './money';
import { documentWriter, noteWriter } from './photo';
import { phoneKv } from '../nav/bridge';
import { expenseFrom, isEmptyDraft, NO_DRAFT, pickOf, readExpense, readText, taskLine, whenWords, type CaptureKind, type DayPick, type Draft, type Expense, type Good, type NoteTo } from './read';
import { recordAdded, save, sayAdded, writer, type Saved } from './save';
import { captureDay } from './startDay';
import './capture.css';

const KIND: Record<OpenAs, CaptureKind> = { todo: 'task', note: 'note', photo: 'note', expense: 'money' };

/** kv `ui.phone`: where notes went last. */
const NOTE_TO = 'noteTo';
let noteTo: NoteTo | null = null;
const NOTE_PLACES: Record<NoteTo, string> = { today: 'Today’s note', document: 'New document' };

/** Where you are decides what is likely: Money starts on an expense, Calendar on a task for the day being looked at. */
function startsAs(): { kind: CaptureKind; day: string | null } {
  const r = topRoute();
  if (r.t === 'app' && appIdOf(r.instanceId) === 'money-hq') return { kind: 'money', day: null };
  if (r.t === 'calendar') return { kind: 'task', day: captureDay() };
  return { kind: 'task', day: null };
}

const parser = (g: Grammar, money: boolean) => (text: string, o: { dates: boolean }) => g.parseCapture(text, new Date(), { plain: true, money, dates: o.dates });

export default function CaptureSheet({ kind, text: given, onClose }: { kind?: OpenAs; text?: string; onClose(): void }) {
  const tasks = useWorkspace((s) => s.lifeapps.some((a) => a.appId === 'life-os' && !a.detached));
  const money = useWorkspace((s) => s.lifeapps.some((a) => a.appId === 'money-hq' && !a.detached));
  const today = useToday();
  const g = useGrammar();

  const [start] = useState(() => {
    const s = kind ? { kind: KIND[kind], day: null } : startsAs();
    return s.kind === 'money' && !money ? { kind: 'task' as const, day: null } : s;
  });
  const [draft, setDraft] = useState<Draft>(() => {
    const picked = kind ? start.kind : null;
    if (given !== undefined) return { ...NO_DRAFT, text: given, picked };
    const kept = draftNow();
    if (kept) return picked ? { ...kept, picked } : kept;
    return { ...NO_DRAFT, picked, pick: start.day ? { t: 'day', day: start.day } : null };
  });
  const [photo, setPhoto] = useState<File | null>(() => (start.kind === 'note' && given === undefined ? photoNow() : null));
  /** It came back from last time: "Clear" is offered until something is typed. */
  const [returned, setReturned] = useState(() => given === undefined && !!draftNow());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<NoteTo>(noteTo ?? 'today');
  useEffect(() => {
    if (noteTo) return;
    phoneKv.get(NOTE_TO).then(
      (v) => {
        noteTo ??= v === 'document' ? 'document' : 'today';
        setTo(noteTo);
      },
      () => undefined,
    );
  }, []);
  const [added, setAdded] = useState<{ saved: Saved; back: Draft; photo: File | null } | null>(null);

  const field = useRef<HTMLTextAreaElement>(null);
  const amount = useRef<HTMLInputElement>(null);

  const change = (next: Partial<Draft>) => {
    setReturned(false);
    setAdded(null);
    setDraft((d) => {
      const n = { ...d, ...next };
      // An empty field starts over: a day kept as text or chosen for the last sentence does not wait for the next one.
      if (next.text === '' && d.text) n.pick = null;
      return n;
    });
  };

  // The draft of an earlier launch arrives a moment after the sheet, unless typing was faster.
  useEffect(() => {
    if (given !== undefined || draftNow() !== undefined) return;
    let live = true;
    void readDraft().then((d) => {
      if (!live || !d) return;
      setDraft((now) => {
        if (!isEmptyDraft(now)) return now;
        setReturned(true);
        return kind ? { ...d, picked: now.picked } : d;
      });
    });
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { text, picked, pick, expense } = draft;
  const read = (grammar: Grammar) => readText(text, picked, pick, parser(grammar, money), money);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is made of the values listed
  const typed = useMemo(() => (g && text.trim() ? read(g) : null), [g, text, picked, pick, money]);
  const typedKind = typed ? (typed.kind === 'error' ? typed.target : typed.kind) : null;
  /** The form is up when an expense was meant before anything was typed; "−4.50 coffee" stays a line. */
  const form = money && (picked === 'money' || (!picked && start.kind === 'money' && !text));
  const now: CaptureKind = form ? 'money' : (picked ?? typedKind ?? 'task');
  const setup = useMoneySetup(g, now === 'money' && money);
  const categories = setup ? setup.target.categories : [];
  const category = categories.find((c) => c.id === expense.category);
  const account = setup ? (setup.target.accounts.find((a) => a.id === expense.account) ?? setup.account) : null;
  const tag = useTagWords(g, typed?.kind === 'task' && tasks ? typed.tags : []);

  const capture = form ? readExpense(expense, category?.name ?? null, today) : typed;
  const nowhere = capture?.kind === 'money' && (!money || (setup && !account));
  const ready = photo && now === 'note' ? true : !!capture && capture.kind !== 'error' && !nowhere;

  // ─────────────────────────────────────────────── keeping and closing

  const kept = useRef({ draft, photo });
  kept.current = { draft, photo };
  const keep = () => {
    keepPhoto(kept.current.photo);
    return keepDraft(kept.current.draft);
  };
  useEffect(() => registerFlush(() => keepDraft(kept.current.draft)), []);
  const close = () => {
    void keep();
    onClose();
  };
  const clear = () => {
    setReturned(false);
    setPhoto(null);
    setDraft({ ...NO_DRAFT, picked });
    void keepDraft(null);
    (form ? amount : field).current?.focus({ preventScroll: true });
  };

  // ─────────────────────────────────────────────── saving

  const submit = async (stay: boolean) => {
    if (busy || (!ready && g)) return;
    setBusy(true);
    try {
      // Pressed before the parser had arrived: it still saves what was typed.
      const grammar = g ?? (await loadGrammar());
      const c = form ? capture : read(grammar);
      const words = c?.kind === 'note' ? c.text : now === 'note' ? text : '';
      const good: Good | null = now === 'note' && (words.trim() || photo) ? { kind: 'note', text: words } : c && c.kind !== 'error' ? c : null;
      if (!good) return;
      const own = good.kind === 'note' && to === 'document';
      const make = good.kind === 'note' ? (own ? documentWriter(good.text, photo) : noteWriter(grammar, good.text, photo)) : writer(grammar, good, account?.id ?? null, good.kind === 'money' && form ? expense.category : null);
      const saved = await save(good, make, tasks, own ? 'Added as a document' : undefined);
      haptic('success');
      const back = { saved, back: draft, photo };
      setPhoto(null);
      keepPhoto(null);
      void keepDraft(null);
      if (!stay) {
        sayAdded(saved);
        onClose();
        return;
      }
      recordAdded(saved);
      setOpen(false);
      setReturned(false);
      setDraft({ ...NO_DRAFT, picked: draft.picked, expense: { ...NO_DRAFT.expense, account: expense.account } });
      setAdded(back);
      (form ? amount : field).current?.focus({ preventScroll: true });
    } catch (e) {
      haptic('warning');
      notify.fromError(e, 'Couldn’t save that');
    } finally {
      setBusy(false);
    }
  };

  const takeBack = async () => {
    if (!added) return;
    const { saved, back, photo: was } = added;
    if (!(await useUndo.getState().undoCommand(saved.command))) return;
    // The words come back too, unless new ones were typed meanwhile.
    setAdded(null);
    setDraft((d) => (isEmptyDraft(d) ? back : d));
    setPhoto((p) => p ?? was);
  };

  // ─────────────────────────────────────────────── the kind

  const choose = (k: CaptureKind) => {
    const next: Partial<Draft> = { picked: k };
    if (k === 'money' && !form && g) next.expense = expenseFrom(readText(text, 'money', null, parser(g, money), money), text, expense, categories, g.matchName, today);
    if (k !== 'money' && form && !text) next.text = expense.payee;
    // In one step with the press: iOS gives the keyboard only to a focus made inside it.
    flushSync(() => {
      setOpen(false);
      setAdded(null);
      setDraft((d) => ({ ...d, ...next }));
    });
    (k === 'money' ? amount : field).current?.focus({ preventScroll: true });
  };

  // ─────────────────────────────────────────────── what will happen

  const line = (): string => {
    if (now === 'note') return to === 'document' ? 'A new document, named by its first line' : 'Goes to today’s note';
    if (now === 'money') {
      if (!money) return 'Set up Money to record expenses';
      if (setup === false) return 'Money didn’t open. Press to try again.';
      if (!setup) return ' ';
      if (!account) return 'Add an account in Money first';
      if (form) {
        const words = `${expense.income ? 'Money in, ' : ''}${lowerFirst(dayLabel(expense.day ?? today, today), expense.income)}, ${account.name}`;
        return words;
      }
      if (typed?.kind !== 'money') return typed?.kind === 'error' ? typed.message : '';
      return `Expense, ${lowerFirst(whenWords(typed.date, false, today), true)}, ${account.name}`;
    }
    const c = typed?.kind === 'task' ? typed : pick?.t === 'day' ? { due: new Date(`${pick.day}T12:00:00`), hasTime: false, tags: [] } : null;
    return taskLine(c, { tasks, today, repeat: g?.describeRecurrence, tag });
  };
  const task = typed?.kind === 'task' ? typed : null;
  // A day in the middle of the sentence stays in the words, and is offered.
  const seen = g && now === 'task' && task && !task.due && !pick ? g.seenDay(text) : null;
  // The offer beside it needs the room.
  const words = seen ? (tasks ? 'To Inbox' : 'To today’s note') : line();
  const day = task?.due ? localDay(task.due) : pick?.t === 'day' ? pick.day : null;
  const setPick = (p: DayPick | null) => {
    setAdded(null);
    setReturned(false);
    setDraft((d) => ({ ...d, pick: p }));
  };
  const chooseNote = (t: NoteTo) => {
    noteTo = t;
    setTo(t);
    setOpen(false);
    void phoneKv.set(NOTE_TO, t).catch(() => undefined);
  };
  const setExpense = (e: Partial<Expense>) => change({ expense: { ...expense, ...e } });

  const pressLine = () => {
    if (now === 'money') {
      if (!money || (setup && !account)) {
        const to = money ? topMoney() : null;
        close();
        usePhoneNav.getState().open(to ?? { t: 'lifeapps', appId: 'money-hq' });
        return;
      }
      if (!form) return choose('money');
    }
    setOpen((v) => !v);
  };

  const accounts = () =>
    setup &&
    actionSheet({
      title: 'Account',
      actions: setup.target.accounts.map((a) => ({ label: a.name, onPress: () => setExpense({ account: a.id }) })),
    });

  // With a day waiting for its first word, the choices are what the person came for.
  const placeholder = now === 'note' ? 'The gate code is 4417' : tasks ? 'Call the bank tomorrow 3pm' : 'Water the plants';
  const label = now === 'note' ? 'Note' : tasks ? 'Task' : 'To-do';

  return (
    <PhoneSheet
      open
      onClose={close}
      footer={
        <div className="ph-capture-foot">
          <div className="ph-capture-kinds" role="radiogroup" aria-label="What you are adding" {...keepFocus}>
            {([['task', tasks ? 'Task' : 'To-do'], ['note', 'Note'], ...(money ? [['money', 'Expense']] : [])] as [CaptureKind, string][]).map(([k, name]) => (
              <button key={k} type="button" role="radio" aria-checked={k === now} onClick={() => choose(k)}>
                {name}
              </button>
            ))}
          </div>
          <div className="ph-capture-save" {...keepFocus}>
            <PhoneButton onPress={() => void submit(false)} disabled={!!g && !ready} busy={busy}>
              Save
            </PhoneButton>
          </div>
        </div>
      }
    >
      <h2 className="ph-sr">New</h2>
      {form ? (
        <ExpenseForm value={expense} onChange={setExpense} setup={setup} onReturn={() => void submit(true)} amountRef={amount} />
      ) : (
        <Field
          ref={field}
          value={text}
          onChange={(v) => change({ text: v })}
          label={label}
          placeholder={placeholder}
          lines={now === 'note'}
          onReturn={() => void submit(true)}
          autoFocus={kind !== 'photo'}
          trailing={now === 'note' ? <PhotoKey photo={photo} onPick={(f) => { setAdded(null); setPhoto(f); }} wide={kind === 'photo' && !photo && !text} /> : null}
        />
      )}
      {now === 'note' && photo ? <Picture photo={photo} onRemove={() => setPhoto(null)} /> : null}
      <div className="ph-capture-says" aria-live="polite">
        {added ? (
          <p>
            <span>{added.saved.said}</span>
            <button type="button" className="ph-capture-word" onClick={() => void takeBack()} {...keepFocus}>
              Undo
            </button>
          </p>
        ) : (
          <button type="button" className="ph-capture-line" onClick={pressLine} aria-expanded={open} {...keepFocus}>
            <span>{words}</span>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
          </button>
        )}
        {seen && !added ? (
          <button type="button" className="ph-capture-word" onClick={() => setPick(pickOf(seen))} {...keepFocus}>
            Use {lowerFirst(whenWords(seen.due, seen.hasTime, today), true)}
          </button>
        ) : returned && !added ? (
          <button type="button" className="ph-capture-word" onClick={clear} {...keepFocus}>
            Clear
          </button>
        ) : null}
      </div>
      {open && now === 'note' ? (
        <div className="ph-tasks-choices" role="radiogroup" aria-label="Where the note goes" {...keepFocus}>
          {(['today', 'document'] as const).map((t) => (
            <ChoiceKey key={t} label={NOTE_PLACES[t]} on={to === t} onPress={() => chooseNote(t)} />
          ))}
        </div>
      ) : null}
      {open && now === 'task' ? (
        <DayChoices day={day} today={today} onDay={(d) => setPick(d ? { t: 'day', day: d } : { t: 'none' })}>
          {task?.typed || pick?.t === 'text' ? <ChoiceKey label="Keep as text" on={pick?.t === 'text'} onPress={() => setPick(pick?.t === 'text' ? null : { t: 'text' })} /> : null}
        </DayChoices>
      ) : null}
      {open && form ? (
        <div className="ph-tasks-choices" {...keepFocus}>
          <PickerKey label={dayLabel(expense.day ?? today, today)} name="Date">
            {(p) => <input {...p} type="date" max={undefined} value={expense.day ?? today} onChange={(e) => e.target.value && setExpense({ day: e.target.value === today ? null : e.target.value })} />}
          </PickerKey>
          {setup && setup.target.accounts.length > 1 ? (
            <button type="button" className="ph-chip" onClick={accounts}>
              {account?.name ?? 'Account'}
            </button>
          ) : null}
          <button type="button" className="ph-chip" aria-pressed={expense.income} onClick={() => setExpense({ income: !expense.income, category: null })}>
            {expense.income ? 'Money out' : 'Money in'}
          </button>
        </div>
      ) : null}
    </PhoneSheet>
  );
}

const lowerFirst = (s: string, when: boolean) => (when && /^(Today|Tomorrow|Yesterday)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

function topMoney() {
  const inst = useWorkspace.getState().lifeapps.find((a) => a.appId === 'money-hq' && !a.detached);
  return inst ? ({ t: 'app', instanceId: inst.id, tab: 'accounts' } as const) : null;
}

interface FieldProps {
  ref: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange(v: string): void;
  label: string;
  placeholder: string;
  /** Return is a new line (a note), not Save. */
  lines: boolean;
  onReturn(): void;
  autoFocus: boolean;
  trailing: React.ReactNode;
}

/** The well you type into: one line that grows to four, then scrolls. An unseen copy of the text gives it its height. */
function Field({ ref, value, onChange, label, placeholder, lines, onReturn, autoFocus, trailing }: FieldProps) {
  // The caret goes to the end of a draft, not in front of it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && value) el.setSelectionRange(value.length, value.length);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ph-capture-field">
      <div className="ph-capture-grow" data-text={`${value || placeholder} `}>
        <textarea
          ref={ref}
          rows={1}
          value={value}
          placeholder={placeholder}
          aria-label={label}
          autoFocus={autoFocus}
          autoCapitalize="sentences"
          enterKeyHint={lines ? 'enter' : 'next'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || lines || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onReturn();
          }}
        />
      </div>
      {trailing}
    </div>
  );
}

/** The iPhone's photo chooser, under a real file input: it opens for a press and for nothing else. */
function PhotoKey({ photo, onPick, wide }: { photo: File | null; onPick(f: File): void; wide: boolean }) {
  return (
    <label className="ph-capture-photo" data-wide={wide ? '' : undefined}>
      <Icon icon={ImageIcon} size={22} />
      {wide ? <span>Choose a photo</span> : null}
      <input
        type="file"
        accept="image/*"
        aria-label={photo ? 'Choose another photo' : 'Add a photo'}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onPick(f);
        }}
      />
    </label>
  );
}

function Picture({ photo, onRemove }: { photo: File; onRemove(): void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return (
    <div className="ph-capture-picture">
      {url ? <img src={url} alt="The photo you chose" /> : null}
      <button type="button" onClick={onRemove} aria-label="Remove the photo" {...keepFocus}>
        <X size={16} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}
