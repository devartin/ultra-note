import type { CellValue, Property } from '@/backend/types';
import { NO_VALUE } from '../engine/group';

/** The cell value that puts a row into group `key` (for "New" in a group and board drops). */
export function groupCellValue(p: Property, key: string): CellValue | null | undefined {
  const none = key === NO_VALUE;
  switch (p.type) {
    case 'select':
      return { t: 'select', v: none ? null : key };
    case 'status':
      if (key === 'todo' || key === 'in_progress' || key === 'complete') {
        const opt = ((p.config.options as { id: string; group?: string }[]) ?? []).find((o) => (o.group ?? 'todo') === key);
        return { t: 'status', v: opt?.id ?? null };
      }
      return { t: 'status', v: none ? null : key };
    case 'multi_select':
      return { t: 'multi', v: none ? [] : [key] };
    case 'checkbox':
      return { t: 'check', v: key === 'true' };
    case 'relation':
      return { t: 'relation', v: none ? [] : [key] };
    case 'text':
    case 'title':
      return none ? null : { t: 'text', v: [{ text: key.replace(/^v:/, '') }] };
    default:
      return undefined;
  }
}

