/** Which dropdown list a cell has. Kept apart from the engine: the desktop grid loads only this. */
import type { SheetList } from '@/backend/types';
import { rectContains } from './addr';

export const listAt = (lists: SheetList[] | undefined, r: number, c: number): SheetList | undefined => lists?.find((l) => rectContains(l.rect, r, c));
