/** What "/" inserts, by name in the command palette too ("Insert table"), at the last place the caret was. */
import type { Editor } from '@tiptap/core';
import type { AppCommand } from '@/app/commands';
import { openSlashSub, SLASH_ITEMS } from './slashItems';

export function insertCommands(editor: () => Editor | null): AppCommand[] {
  return SLASH_ITEMS.filter((i) => !i.searchOnly || i.id === 'template').map((i) => ({
    id: `insert.${i.id}`,
    title: i.id === 'template' ? 'Insert a template here' : `Insert ${i.title.charAt(0).toLowerCase()}${i.title.slice(1)}`,
    section: 'Insert',
    scope: 'doc',
    searchOnly: true,
    icon: 'plus',
    shortcut: i.shortcut,
    keywords: [...(i.aliases ?? []), ...(i.keywords ?? [])].filter((k) => /^[a-z][a-z ]{2,}$/i.test(k)),
    when: () => !!editor(),
    run: () => {
      const e = editor();
      if (!e) return;
      e.commands.focus();
      if (i.submenu) openSlashSub(e, i.submenu);
      else void i.run?.(e);
    },
  }));
}
