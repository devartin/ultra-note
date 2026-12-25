/**
 * Four places and the capture key (IPHONE.md §2.1). The key is the one accent object on a tab's first screen. Pressing the
 * tab you are on goes back to its first screen, then to the top.
 */
import { NotebookPen, Plus, Receipt, SquareCheck, Image as ImageIcon } from 'lucide-react';
import { memo, useCallback } from 'react';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, openCapture } from '../kit/overlays';
import { useHold } from '../kit/List';
import { haptic } from '../native';
import { coversTabBar, type TabId } from './routes';
import { usePhoneNav } from './store';
import { TabIcon } from './tabIcons';

const LABEL: Record<TabId, string> = { today: 'Today', tasks: 'Tasks', calendar: 'Calendar', money: 'Money', habits: 'Habits', search: 'Search', browse: 'Browse' };

export const TabBar = memo(function TabBar() {
  const tabs = usePhoneNav((s) => s.tabs);
  const tab = usePhoneNav((s) => s.tab);
  const covered = usePhoneNav((s) => s.stacks[s.tab].some((r, i) => i > 0 && coversTabBar(r)));
  const hasMoney = useWorkspace((s) => s.lifeapps.some((a) => a.appId === 'money-hq' && !a.detached));

  const choices = useCallback(() => {
    actionSheet({
      title: 'New',
      actions: [
        { label: 'Task', icon: SquareCheck, onPress: () => openCapture('todo') },
        { label: 'Note', icon: NotebookPen, onPress: () => openCapture('note') },
        ...(hasMoney ? [{ label: 'Expense', icon: Receipt, onPress: () => openCapture('expense') }] : []),
        { label: 'Photo', icon: ImageIcon, onPress: () => openCapture('photo') },
      ],
    });
  }, [hasMoney]);
  const hold = useHold(choices);

  const item = (t: TabId) => (
    <button key={t} type="button" className="ph-tabkey" aria-current={t === tab ? 'page' : undefined} onClick={() => usePhoneNav.getState().select(t)}>
      <TabIcon tab={t} on={t === tab} />
      <span>{LABEL[t]}</span>
    </button>
  );
  return (
    <nav className="ph-bar" aria-label="Main" inert={covered}>
      {tabs.slice(0, 2).map(item)}
      <button
        type="button"
        className="ph-capture"
        aria-label="New task, note or expense"
        {...hold}
        onClick={() => {
          haptic('press');
          openCapture();
        }}
      >
        <span aria-hidden>
          <Plus size={24} strokeWidth={2.1} />
        </span>
      </button>
      {tabs.slice(2).map(item)}
    </nav>
  );
});
