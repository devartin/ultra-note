import { describe, expect, test } from 'vitest';
import { parseCapture } from '@/features/search/capture';
import { mostUsed } from './money';
import { seenDay } from './seen';
import { addedWords, expenseFrom, isEmptyDraft, NO_DRAFT, NO_EXPENSE, pickOf, readExpense, readText, taskLine, toDraft, type Good } from './read';

const NOW = new Date('2026-11-26T10:30:00');
const TODAY = '2026-11-26';
const parse = (t: string, o: { dates: boolean }) => parseCapture(t, NOW, { plain: true, money: true, dates: o.dates });
const task = (t: string, pick: Parameters<typeof readText>[2] = null) => {
  const c = readText(t, null, pick, parse, true);
  if (c?.kind !== 'task') throw new Error(`not a task: ${c?.kind}`);
  return c;
};
const say = (t: string, pick: Parameters<typeof readText>[2] = null) => taskLine(task(t, pick), { tasks: true, today: TODAY });

describe('a typed task and the line that says what will happen', () => {
  test('"Call the bank tomorrow 3pm"', () => {
    expect(task('Call the bank tomorrow 3pm').title).toBe('Call the bank');
    expect(say('Call the bank tomorrow 3pm')).toBe('Tomorrow 3:00 PM');
  });
  test('without a day it goes to the Inbox; without Tasks, to today’s note', () => {
    expect(say('Buy milk')).toBe('Goes to your Inbox');
    expect(taskLine(null, { tasks: false, today: TODAY })).toBe('Goes to today’s note as a to-do');
  });
  test('a day chosen by hand wins and keeps the hour that was typed', () => {
    expect(say('Call the bank tomorrow 3pm', { t: 'day', day: TODAY })).toBe('Today 3:00 PM');
    expect(say('Call the bank tomorrow 3pm', { t: 'none' })).toBe('Goes to your Inbox');
  });
  test('"Keep as text" puts the sentence back as it was typed', () => {
    expect(task('Call the bank tomorrow 3pm', { t: 'text' }).title).toBe('Call the bank tomorrow 3pm');
  });
});

describe('a day that is not at the end of the sentence', () => {
  test.each([
    ['Dentist on Friday at 3 with Jonas', 'Fri 27 15:00'],
    ['Call Sam tomorrow about the rent', 'Fri 27'],
    ['Tomorrow call Sam', 'Fri 27'],
    ['Pay rent on the 1st', 'Tue 1'],
  ])('%s is offered, and the words stay', (text, when) => {
    expect(say(text)).toBe('Goes to your Inbox');
    const seen = seenDay(text, NOW);
    expect(seen).not.toBeNull();
    const c = task(text, pickOf(seen!));
    expect(c.title).toBe(text);
    const d = c.due!;
    expect(`${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}${c.hasTime ? ` ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : ''}`).toBe(when);
  });
  test('words that are no day offer nothing', () => {
    for (const s of ['Buy milk', 'Read chapter 4', 'Meet at 5 Main Street', 'Plan March budget']) expect(seenDay(s, NOW), s).toBeNull();
  });
});

describe('a priority at the end', () => {
  test('is read without a day, and never costs the day before it', () => {
    expect(task('Buy milk !high')).toMatchObject({ title: 'Buy milk', priority: 'high' });
    expect(task('Buy milk !2')).toMatchObject({ title: 'Buy milk', priority: 'med' });
    expect(task('Call Sam tomorrow 5pm !1')).toMatchObject({ title: 'Call Sam', priority: 'high', hasTime: true });
    expect(say('Buy milk !high')).toBe('High priority, in your Inbox');
    expect(task('Buy milk !high', { t: 'text' }).title).toBe('Buy milk !high');
  });
});

describe('the categories offered for an expense', () => {
  const all = [
    { id: 'pay', name: 'Paycheck', group: 'Income' },
    { id: 'rent', name: 'Rent / Mortgage', group: 'Bills' },
    { id: 'food', name: 'Groceries', group: 'Everyday' },
    { id: 'cafe', name: 'Coffee', group: 'Fun' },
  ];
  const row = (amount: string, c: string) => ({ id: amount + c, values: { a: { t: 'money', v: amount, cur: 'USD' }, c: { t: 'relation', v: [c] } } }) as never;
  test('with no history the everyday ones come first, and never a paycheck', () => {
    expect(mostUsed([], 'a', 'c', all).out).toEqual(['food', 'cafe', 'rent']);
    expect(mostUsed([], 'a', 'c', all).in[0]).toBe('pay');
  });
  test('what was used comes before them', () => {
    expect(mostUsed([row('-900', 'rent')], 'a', 'c', all).out).toEqual(['rent', 'food', 'cafe']);
  });
});

describe('an expense', () => {
  test('"−4.50 coffee" is one, and fills the form', () => {
    const c = readText('−4.50 coffee', null, null, parse, true);
    expect(c?.kind).toBe('money');
    expect(expenseFrom(c, '−4.50 coffee', NO_EXPENSE, [], () => null, TODAY)).toMatchObject({ amount: '4.50', payee: 'coffee', income: false, day: null });
  });
  test('says what is missing, and signs what is there', () => {
    expect(readExpense(NO_EXPENSE, null, TODAY)).toMatchObject({ kind: 'error', message: 'Type an amount' });
    // An amount alone is enough: Review asks for the rest.
    expect(readExpense({ ...NO_EXPENSE, amount: '12' }, null, TODAY)).toMatchObject({ kind: 'money', amount: '-12', payee: 'Expense' });
    expect(readExpense({ ...NO_EXPENSE, amount: '12' }, 'Groceries', TODAY)).toMatchObject({ kind: 'money', amount: '-12', payee: 'Groceries' });
    expect(readExpense({ ...NO_EXPENSE, amount: '12', payee: 'Acme', income: true }, null, TODAY)).toMatchObject({ amount: '12' });
  });
});

test('the toast says when, or where when there is no day', () => {
  expect(addedWords(task('Buy milk') as Good, true, TODAY)).toBe('Added to Inbox');
  expect(addedWords(task('Buy milk tomorrow') as Good, true, TODAY)).toBe('Added for tomorrow');
  expect(addedWords(task('Buy milk tomorrow 5pm') as Good, true, TODAY)).toBe('Added for tomorrow, 5 PM');
  expect(addedWords(task('Buy milk') as Good, false, TODAY)).toBe('Added to today’s note');
});

test('a stored draft comes back; anything else is no draft', () => {
  const d = { ...NO_DRAFT, text: 'Call', pick: { t: 'day' as const, day: TODAY } };
  expect(toDraft(JSON.parse(JSON.stringify(d)))).toEqual(d);
  for (const bad of [null, 'x', 3, {}, { text: '  ' }, { pick: { t: 'day' } }]) expect(toDraft(bad)).toBeNull();
  expect(isEmptyDraft(NO_DRAFT)).toBe(true);
});
