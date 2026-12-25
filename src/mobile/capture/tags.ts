/** What a #tag in a typed task sets: Tasks' contexts, areas and lists, read the first time a tag is typed. */
import { useEffect, useState } from 'react';
import type { TaskTags } from '@/features/search/capture';
import type { Grammar } from './grammar';

const NAME = { context: '', area: 'Area ', list: 'List ' } as const;

export function useTagWords(g: Grammar | null, tags: readonly string[]): (tag: string) => string {
  const known = useTaskTags(g, tags.length > 0);
  return (t) => {
    const hit = g && known ? g.resolveTaskTag(known, t) : null;
    return hit ? `${NAME[hit.kind]}${hit.name}` : `#${t}`;
  };
}

function useTaskTags(g: Grammar | null, wanted: boolean): TaskTags | null {
  const [tags, setTags] = useState<TaskTags | null>(null);
  const ask = wanted && !!g && !tags;
  useEffect(() => {
    if (!ask || !g) return;
    let live = true;
    void g.loadTaskTags().then((t) => live && setTags(t));
    return () => {
      live = false;
    };
  }, [ask, g]);
  return tags;
}
