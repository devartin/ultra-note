/** Appearance: the theme, drawn as the phone it gives you, the accent, and less motion. */
import { useMemo, type CSSProperties } from 'react';
import type { DeviceSettings } from '@/backend/types';
import { ACCENTS } from '@/features/settings/sections/Appearance';
import { useSettings } from '@/stores/settings';
import { haptic, Section, SwitchRow } from '../kit';

type Theme = DeviceSettings['theme'];
const THEMES: { id: Theme; name: string }[] = [
  { id: 'system', name: 'Match iPhone' },
  { id: 'light', name: 'Light' },
  { id: 'dark', name: 'Dark' },
  { id: 'midnight', name: 'Midnight' },
];

/** One accent can be lighter in the dark (Steel): both are handed to the css, which picks. */
const swatch = (a: (typeof ACCENTS)[number]) => ({ '--on-light': a.light, '--on-dark': a.dark }) as CSSProperties;

export default function Appearance() {
  const device = useSettings((s) => s.device) as DeviceSettings;
  const set = useSettings((s) => s.setDevice);
  const system = useMemo(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const pick = (p: Partial<DeviceSettings>) => {
    haptic('tick');
    void set(p);
  };
  return (
    <>
      <Section title="Theme">
        <div className="ph-settings-themes" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={device.theme === t.id} className="ph-settings-theme" onClick={() => device.theme !== t.id && pick({ theme: t.id })}>
              <span className="ph-settings-mini" aria-hidden>
                {t.id === 'system' ? (
                  <>
                    <Phone theme="light" />
                    <Phone theme="dark" />
                  </>
                ) : (
                  <Phone theme={t.id} />
                )}
              </span>
              {t.name}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Accent" note={ACCENTS.find((a) => a.id === device.accent)?.name}>
        <div className="ph-settings-accents" role="radiogroup" aria-label="Accent">
          {ACCENTS.map((a) => (
            <button key={a.id} type="button" role="radio" aria-checked={device.accent === a.id} aria-label={a.name} className="ph-settings-accent" onClick={() => device.accent !== a.id && pick({ accent: a.id })}>
              <i style={swatch(a)} />
            </button>
          ))}
        </div>
      </Section>
      <Section>
        <SwitchRow
          label="Reduce motion"
          hint={system ? 'Your iPhone asks for it' : 'Screens change without sliding'}
          disabled={system}
          checked={system || device.motion === 'reduced'}
          onChange={(on) => void set({ motion: on ? 'reduced' : 'system' })}
        />
      </Section>
    </>
  );
}

/** A title, three rows and the bar, in the theme's own colours whatever the app is in. */
function Phone({ theme }: { theme: 'light' | 'dark' | 'midnight' }) {
  return (
    <span data-theme-preview={theme}>
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
