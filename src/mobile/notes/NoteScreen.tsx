/** A document: read it, fix a line. */
import type { Id } from '@/backend/types';
import { DocScreen } from './DocScreen';

export default function NoteScreen({ pageId, blockId }: { pageId: Id; blockId?: string }) {
  return <DocScreen key={pageId} pageId={pageId} blockId={blockId} placeholder="Write something" />;
}
