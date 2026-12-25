/** "Add a task to this project", asked by name while the project is open. */
const NAME = "emp:project-add-task";

export function projectRequest(projectId: string | null): void {
  if (projectId) window.dispatchEvent(new CustomEvent<string>(NAME, { detail: projectId }));
}

/** Calls `fn` when it is asked for this project; returns how to stop. */
export function onProjectRequest(projectId: string, fn: () => void): () => void {
  const h = (e: Event) => (e as CustomEvent<string>).detail === projectId && fn();
  window.addEventListener(NAME, h);
  return () => window.removeEventListener(NAME, h);
}
