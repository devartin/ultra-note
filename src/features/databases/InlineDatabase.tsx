/** Inline / linked database inside a doc (§7.1 `databaseView` block): compact title row + tabs + toolbar + view. */
import { ArrowUpRight, Database } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Id } from '@/backend/types';
import { navigate } from '@/app/router';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { IconButton } from '@/ui/IconButton';
import { DatabaseView } from './DatabaseView';
import { PageGlyph } from '@/ui/icons/Icon';

export interface InlineDatabaseProps {
  databaseId: Id;
  viewId?: Id;
}

export default function InlineDatabase({ databaseId, viewId }: InlineDatabaseProps) {
  const meta = useTree((s) => s.byId.get(databaseId));
  const [view, setView] = useState(viewId);
  return (
    <div className="edb-inline" onKeyDown={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()} contentEditable={false} suppressContentEditableWarning>
      <DatabaseView
        databaseId={databaseId}
        viewId={view}
        inline
        onViewChange={setView}
        title={(schema) => {
          const icon = meta?.icon ?? schema.database.icon;
          return (
            <div className="edb-inline-title">
              {icon ? <PageGlyph icon={icon} context="row" fallback="none" /> : <Database size={16} aria-hidden />}
              <Name id={databaseId} title={meta?.title ?? schema.database.title} />
              <IconButton size="xs" icon={ArrowUpRight} label="Open as full page" className="edb-inline-open" onClick={() => navigate({ t: 'db', id: databaseId, viewId: view })} />
            </div>
          );
        }}
      />
    </div>
  );
}

/** The name is renamed where it stands: click it, type, Enter. */
function Name({ id, title }: { id: Id; title: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const save = () => {
    const next = draft?.trim();
    setDraft(null);
    if (next === undefined || next === title) return;
    void Promise.resolve(useTree.getState().updateMeta(id, { title: next })).catch((e: unknown) => notify.fromError(e, "Couldn’t rename the database"));
  };
  if (!editing) {
    return (
      <button type="button" className="edb-inline-name truncate" title="Rename" onClick={() => setDraft(title)}>
        {title || 'Untitled'}
      </button>
    );
  }
  return (
    <input
      ref={input}
      autoFocus
      className="edb-inline-name-input"
      value={draft}
      size={Math.max(8, draft.length)}
      placeholder="Untitled"
      aria-label="Database name"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save();
        else if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}
