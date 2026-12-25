/** A habit's own icon as a key to press, 44 px, beside its name. */
import type { HabitView } from '@/backend/types';
import { isDone } from '@/features/lifeapps/habits';
import { useLucide } from '@/features/shell/icons';
import { HabitCheck } from '../kit';
import { partOf } from './data';
import { habitGlyph, habitHue } from './tint';

export function HabitKey({ habit: h, onPress }: { habit: HabitView; onPress(): void }) {
  const icon = useLucide(habitGlyph(h));
  return <HabitCheck compact icon={icon} name={h.name} checked={isDone(h.today)} part={partOf(h)} color={habitHue(h)} onPress={onPress} />;
}
