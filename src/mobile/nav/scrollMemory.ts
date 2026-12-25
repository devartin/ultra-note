/** Scroll offsets of screens that are unmounted while deeper ones are open (Stack.tsx keeps only the top two). */
import { phoneKey, type PhoneRoute } from './routes';

const offsets = new Map<string, number>();

export const scrollKey = (tab: string, depth: number, r: PhoneRoute): string => `${tab}/${depth}/${phoneKey(r)}`;
export const rememberScroll = (key: string, top: number): void => void offsets.set(key, top);
export const scrollFor = (key: string): number => offsets.get(key) ?? 0;
export function forgetScroll(tab: string, depth: number, r: PhoneRoute): void {
  offsets.delete(scrollKey(tab, depth, r));
}
