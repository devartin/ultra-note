/**
 * Settings (calm plan §3): five places by name, and one line for what is on the Mac. Each place shows what most people
 * change; everything saves as it is chosen.
 */
import { Info, Palette, Send, Settings2, ShieldCheck } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { SECTION_ALIASES } from '@/features/settings/meta';
import { useSettings } from '@/stores/settings';
import { Icon, Row, RowsLoading, Screen, Section, type IconComponent } from '../kit';
import { usePhoneNav } from '../nav/store';
import './settings.css';

const Appearance = lazy(() => import('./Appearance'));
const Privacy = lazy(() => import('./Privacy'));
const General = lazy(() => import('./General'));
const About = lazy(() => import('./About'));
const Transfer = lazy(() => import('./TransferScreen'));

const PLACES: { id: string; title: string; icon: IconComponent }[] = [
  { id: 'appearance', title: 'Appearance', icon: Palette },
  { id: 'security', title: 'Privacy', icon: ShieldCheck },
  { id: 'transfer', title: 'Backups and moving data', icon: Send },
  { id: 'general', title: 'General', icon: Settings2 },
  { id: 'about', title: 'About', icon: Info },
];
const TITLE: Record<string, string> = { ...Object.fromEntries(PLACES.map((p) => [p.id, p.title])), data: 'Backups and moving data' };

/** `section` as links write it: "general", "security:integrity", or an older name for one of them. */
export default function SettingsScreen({ section }: { section: string }) {
  const id = section.split(':')[0];
  const at = SECTION_ALIASES[id] ?? id;
  if (!TITLE[at]) return <Root />;
  return (
    <Suspense fallback={<Screen title={TITLE[at]} busy />}>
      <At id={at} />
    </Suspense>
  );
}

function At({ id }: { id: string }) {
  const ready = useSettings((s) => !!s.device && !!s.vault);
  if (id === 'data' || id === 'transfer') return <Transfer />;
  return (
    <Screen title={TITLE[id]} busy={!ready}>
      {ready ? id === 'appearance' ? <Appearance /> : id === 'security' ? <Privacy /> : id === 'general' ? <General /> : <About /> : <RowsLoading count={4} />}
    </Screen>
  );
}

function Root() {
  return (
    <Screen title="Settings" large>
      <Section>
        {PLACES.map((p) => (
          <Row key={p.id} leading={<Icon icon={p.icon} />} title={p.title} chevron onPress={() => usePhoneNav.getState().open({ t: 'settings', section: p.id })} />
        ))}
      </Section>
      <p className="ph-settings-foot">On your Mac: Google, market data, import and export, and everything rarely changed.</p>
    </Screen>
  );
}
