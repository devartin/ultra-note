/** "Show on Today": which of its parts are there. Callable from Today's More menu and by name from Search. */
import { PhoneSheet, Section, SwitchRow } from '../kit';
import { openSheet } from '../kit/overlays';
import { PART_NAME, PARTS, useTodayPrefs } from './data';

export const openParts = (): void => void openSheet((close) => <PartsSheet onClose={close} />);

function PartsSheet({ onClose }: { onClose(): void }) {
  const [prefs, show] = useTodayPrefs();
  return (
    <PhoneSheet open onClose={onClose} title="Show on Today">
      <Section>
        {PARTS.map((p) => (
          <SwitchRow key={p} label={PART_NAME[p]} checked={!prefs?.hidden.has(p)} disabled={!prefs} onChange={(v) => show(p, v)} />
        ))}
      </Section>
    </PhoneSheet>
  );
}
