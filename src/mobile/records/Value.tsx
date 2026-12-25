/** How one value of a record is written on its page. Words and colours only; editing is in Facts.tsx. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AssetDTO, CellValue, Id, Property } from '@/backend/types';
import { cachedAsset, loadAsset } from '@/features/editor/lib/assets';
import { formatCell } from '@/features/databases/engine/format';
import { isEmptyCell, optionById } from '@/features/databases/engine/values';
import { relationCache } from '@/features/databases/store';
import { Sensitive } from '@/ui/Sensitive';
import { computedText } from './describe';

/** Titles of linked records, as they arrive. */
export function useLinkTitles(prop: Property, ids: readonly Id[]): { id: Id; title: string; gone: boolean }[] {
  useSyncExternalStore(relationCache.subscribe, relationCache.getVersion, relationCache.getVersion);
  const key = ids.join();
  // Every render, not only when the ids change: a title a failed call dropped is asked for again.
  useEffect(() => relationCache.want(prop, key ? key.split(',') : []));
  return ids.map((id) => {
    const gone = relationCache.isGone(prop.id, id);
    return { id, title: relationCache.title(prop.id, id)?.title || (gone ? 'Deleted' : relationCache.title(prop.id, id) ? 'Untitled' : ''), gone };
  });
}

export function Links({ prop, ids }: { prop: Property; ids: readonly Id[] }) {
  const titles = useLinkTitles(prop, ids).map((t) => t.title).filter(Boolean);
  // A space keeps the line's height while the titles are on their way.
  return <>{titles.join(', ') || '\u00a0'}</>;
}

function Picture({ id, name }: { id: Id; name: string }) {
  const [asset, setAsset] = useState<AssetDTO | null | undefined>(() => cachedAsset(id));
  useEffect(() => {
    let live = true;
    void loadAsset(id).then((a) => live && setAsset(a));
    return () => {
      live = false;
    };
  }, [id]);
  return asset?.mime.startsWith('image/') ? <img className="ph-rec-picture" src={asset.url} alt={name} draggable={false} /> : <span>{name}</span>;
}

/** Web addresses without what every one of them has. */
export const shortUrl = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

export function Value({ prop, cell, props }: { prop: Property; cell: CellValue | undefined; props: readonly Property[] }) {
  if (!cell || isEmptyCell(cell)) return <span className="ph-rec-none">Empty</span>;
  switch (cell.t) {
    case 'select':
    case 'status': {
      const o = optionById(prop, cell.v);
      return o ? (
        <span className="ph-rec-tag" data-color={o.color}>
          {o.name}
        </span>
      ) : null;
    }
    case 'multi':
      return (
        <span className="ph-rec-tags">
          {cell.v.map((id) => {
            const o = optionById(prop, id);
            return o ? (
              <span key={id} className="ph-rec-tag" data-color={o.color}>
                {o.name}
              </span>
            ) : null;
          })}
        </span>
      );
    case 'relation':
      return <Links prop={prop} ids={cell.v} />;
    case 'files':
      return (
        <span className="ph-rec-tags">
          {cell.v.map((f) => (
            <Picture key={f.assetId} id={f.assetId} name={f.name} />
          ))}
        </span>
      );
    case 'url':
      return <>{shortUrl(cell.v ?? '')}</>;
    case 'computed':
      return cell.v.kind === 'number' || cell.v.kind === 'money' ? <Sensitive>{computedText(prop, cell, props)}</Sensitive> : <>{computedText(prop, cell, props)}</>;
    case 'money':
    case 'number':
    case 'progress':
      return <Sensitive>{formatCell(cell, prop)}</Sensitive>;
    default:
      return <>{formatCell(cell, prop)}</>;
  }
}
