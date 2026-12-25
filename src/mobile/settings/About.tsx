/** About: the version, who made what is inside, and a word on where everything is kept. */
import { Copy } from 'lucide-react';
import { LICENCES } from '@/features/settings/licences';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { AppMark } from '@/features/vault/AppMark';
import { openSheet, PhoneSheet, Row, Section } from '../kit';

export default function About() {
  const info = useSettings((s) => s.appInfo);
  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(`Ultranote ${info.version} (${info.commit}), iPhone, ${info.webview}`);
      notify.success('Version copied');
    } catch (e) {
      notify.fromError(e, 'Couldn’t copy');
    }
  };
  return (
    <>
      <div className="ph-settings-about">
        <AppMark size={52} />
        <p>Ultranote</p>
        <p>Everything you write stays on this iPhone.</p>
      </div>
      <Section>
        <Row title="Version" detail={info?.version ?? ''} trailing={<Copy size={18} strokeWidth={1.75} aria-hidden />} onPress={() => void copy()} />
        <Row title="Open-source licenses" chevron onPress={() => openSheet((close) => <Licences onClose={close} />)} />
      </Section>
    </>
  );
}

function Licences({ onClose }: { onClose(): void }) {
  return (
    <PhoneSheet open onClose={onClose} title="Open-source licenses" detents={['medium', 'large']}>
      {LICENCES.map((l) => (
        <div key={l.name} className="ph-settings-licence">
          {l.name}
          <span>
            {l.licence}, {l.by}
          </span>
        </div>
      ))}
    </PhoneSheet>
  );
}
