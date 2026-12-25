/** The command registry: a screen's command stands in front of the general one with the same id, never deletes it. */
import { afterEach, describe, expect, test } from 'vitest';
import { commandTitle, disabledReason, getCommand, getCommands, isHere, openScopes, registerCommand, registerCommands, runCommand, type AppCommand, type CommandScope } from './commands';

const cmd = (id: string, title: string, more: Partial<AppCommand> = {}): AppCommand => ({ id, title, section: 'Test', run: () => undefined, ...more });
const offs: (() => void)[] = [];
const on = (off: () => void) => (offs.push(off), off);
const titleOf = (id: string) => {
  const c = getCommand(id);
  return c && commandTitle(c);
};

afterEach(() => {
  for (const off of offs.splice(0)) off();
});

describe('registering', () => {
  test('leaving a page brings the general command back', () => {
    on(registerCommand(cmd('t.rename', 'Rename this page')));
    const leave = registerCommand(cmd('t.rename', 'Rename this document'));
    expect(titleOf('t.rename')).toBe('Rename this document');
    expect(getCommands().filter((c) => c.id === 't.rename')).toHaveLength(1);
    leave();
    expect(titleOf('t.rename')).toBe('Rename this page');
    expect(getCommands().filter((c) => c.id === 't.rename')).toHaveLength(1);
  });

  test('two screens at once (a page and one at the side) may leave in any order', () => {
    on(registerCommand(cmd('t.a', 'general')));
    const main = registerCommand(cmd('t.a', 'main'));
    const side = registerCommand(cmd('t.a', 'side'));
    main();
    expect(titleOf('t.a')).toBe('side');
    side();
    expect(titleOf('t.a')).toBe('general');
  });

  test('taking one out twice, or the same object registered twice, takes out one each', () => {
    const c = cmd('t.b', 'b');
    const one = registerCommand(c);
    const two = registerCommand(c);
    one();
    one();
    expect(getCommand('t.b')).toBeDefined();
    two();
    expect(getCommand('t.b')).toBeUndefined();
    expect(getCommands().some((x) => x.id === 't.b')).toBe(false);
  });

  test('general commands that load late go under what a screen has registered already', () => {
    const leave = registerCommand(cmd('t.c', 'the page’s own'));
    on(registerCommands([cmd('t.c', 'general')], { general: true }));
    expect(titleOf('t.c')).toBe('the page’s own');
    leave();
    expect(titleOf('t.c')).toBe('general');
  });
});

describe('what a command says', () => {
  test('a title may change with the state', () => {
    let hidden = false;
    on(registerCommand(cmd('t.d', '', { title: () => (hidden ? 'Show numbers' : 'Hide numbers') })));
    expect(titleOf('t.d')).toBe('Hide numbers');
    hidden = true;
    expect(titleOf('t.d')).toBe('Show numbers');
  });

  test('a disabled one gives its reason and does not run', async () => {
    let ran = 0;
    const c = cmd('t.e', 'Move the row', { disabled: () => 'Turn off sorting first', run: () => void ran++ });
    on(registerCommand(c));
    expect(disabledReason(c)).toBe('Turn off sorting first');
    expect(runCommand('t.e')).toBe(true);
    await Promise.resolve();
    expect(ran).toBe(0);
  });

  test('one that is not available does not run', () => {
    on(registerCommand(cmd('t.f', 'x', { when: () => false })));
    expect(runCommand('t.f')).toBe(false);
  });
});

describe('where a command belongs', () => {
  test('the open screen', () => {
    expect([...openScopes({ t: 'home' })]).toEqual(['home']);
    expect([...openScopes({ t: 'db', id: 'x' })]).toEqual(['page', 'database']);
    expect([...openScopes({ t: 'sheet', id: 'x' })]).toEqual(['page', 'sheet']);
    expect([...openScopes({ t: 'page', id: 'x' })]).toEqual(['page', 'doc']);
    expect([...openScopes({ t: 'settings', section: 'general' })]).toEqual([]);
  });

  test('one scope or several; none is never here', () => {
    const open = new Set<CommandScope>(['page', 'database']);
    expect(isHere({ scope: 'database' }, open)).toBe(true);
    expect(isHere({ scope: ['calendar', 'page'] }, open)).toBe(true);
    expect(isHere({ scope: 'sheet' }, open)).toBe(false);
    expect(isHere({}, open)).toBe(false);
  });
});
