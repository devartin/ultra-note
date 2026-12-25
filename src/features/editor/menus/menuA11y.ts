/**
 * The "/" and "@" menus are lists that open while the caret stays in the text. The text says which list is open and
 * which line is highlighted, so a screen reader follows along (a11y-dark-security #8).
 */
import { useEffect } from 'react';

export function useMenuA11y(dom: HTMLElement, listId: string, active: number): void {
  useEffect(() => {
    dom.setAttribute('aria-haspopup', 'listbox');
    dom.setAttribute('aria-controls', listId);
    return () => {
      for (const a of ['aria-haspopup', 'aria-controls', 'aria-activedescendant']) dom.removeAttribute(a);
    };
  }, [dom, listId]);
  useEffect(() => {
    dom.setAttribute('aria-activedescendant', `${listId}-${active}`);
  }, [dom, listId, active]);
}
