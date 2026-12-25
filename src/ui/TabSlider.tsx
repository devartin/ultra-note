/**
 * @deprecated The sliding underline is gone (LOOK.md §6): a tab row is a groove (`.emp-tabs-groove`) and the current tab
 * (`.emp-tab[data-state="active"]`) is the raised key in it, drawn by CSS alone. This renders nothing, measures nothing and
 * will be deleted once databases/ViewTabs.tsx no longer mounts it.
 */
export function TabSlider(_: { active: unknown; selector?: string }): null {
  return null;
}
