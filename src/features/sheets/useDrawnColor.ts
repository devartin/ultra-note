/** Sheet colors are stored as Excel has them and drawn for the theme (GridCanvas): this gives the drawn one to the page. */
import { useRootAttr } from '@/ui/motion/useReducedEffects';
import { adaptFill, adaptText } from './GridCanvas';

export function useDrawnColor(as: 'fill' | 'text'): (hex?: string) => string | undefined {
  const theme = useRootAttr('data-theme');
  const dark = theme === 'dark' || theme === 'midnight';
  return (hex) => (hex ? (as === 'fill' ? adaptFill : adaptText)(hex, dark) : undefined);
}
