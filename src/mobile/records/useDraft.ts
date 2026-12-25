/**
 * Text being typed into a record. It is saved when the field loses the focus, when the screen goes away (WebKit sends no
 * blur for a field that is removed) and when the app leaves the screen, and only if it changed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { registerFlush } from '@/stores/flush';

export function useDraft(saved: string, save: (text: string) => void): { text: string; set(v: string): void; commit(): void } {
  const [text, setText] = useState(saved);
  const live = useRef({ text, saved, save });
  live.current.saved = saved;
  live.current.save = save;

  // The value changed somewhere else and nothing is being typed.
  const last = useRef(saved);
  if (last.current !== saved) {
    if (live.current.text === last.current) {
      live.current.text = saved;
      setText(saved);
    }
    last.current = saved;
  }

  const set = useCallback((v: string) => {
    live.current.text = v;
    setText(v);
  }, []);
  const commit = useCallback(() => {
    const d = live.current;
    if (d.text === d.saved) return;
    const typed = d.text;
    // The next commit compares with this one, also before the save has come back.
    d.saved = typed;
    last.current = typed;
    d.save(typed);
  }, []);
  useEffect(() => {
    const off = registerFlush(commit);
    return () => {
      off();
      commit();
    };
  }, [commit]);
  return { text, set, commit };
}
