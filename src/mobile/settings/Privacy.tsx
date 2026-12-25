/** Privacy: the password and what comes with it, or the way to one; hiding numbers; working without the internet. */
import { ArrowRight } from 'lucide-react';
import { api } from '@/backend';
import type { AutoLock, VaultSettings } from '@/backend/types';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { useVault } from '@/stores/vault';
import { Icon, openSheet, Row, Section, SelectField, SwitchRow } from '../kit';
import { native } from '../native';
import { biometryName, useBiometry } from '../setup/useBiometry';
import { ChangePasswordSheet, ConfirmSheet, LockSheet, withKeyboard } from './PasswordSheets';

/** Minutes away from the app before it locks (`onBlurMinutes`); 0 locks on leaving. */
const AFTER = [
  { value: '0', label: 'At once' },
  { value: '1', label: '1 minute' },
  { value: '5', label: '5 minutes' },
  { value: '15', label: '15 minutes' },
  { value: '60', label: '1 hour' },
];
/** What the app does when nobody chose (`phone.rs`). */
const DEFAULT_AFTER = 5;

export default function Privacy() {
  const status = useVault((s) => s.status);
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setVault = useSettings((s) => s.setVault);
  const [bio, setBio] = useBiometry();
  const kind = bio?.kind ?? 'none';
  const face = biometryName(kind);
  const again = () => void native.biometric().then(setBio);

  const setAfter = async (min: number) => {
    const now = useVault.getState().status?.autoLock;
    if (!now) return;
    const next: AutoLock = { ...now, onBlurMinutes: min };
    try {
      useVault.getState().setStatus(await api.vault.setAutoLock(next));
    } catch (e) {
      notify.fromError(e, 'Couldn’t change when it locks');
    }
  };
  const after = String(status?.autoLock.onBlurMinutes ?? DEFAULT_AFTER);

  return (
    <>
      {status?.encrypted ? (
        <Section title="Password">
          {kind !== 'none' ? (
            <SwitchRow
              label={`Open with ${face}`}
              checked={!!bio?.enabled}
              onChange={(on) => {
                if (on) return withKeyboard(() => openSheet((close) => <ConfirmSheet ask="face" kind={kind} onClose={close} onDone={again} />))();
                void native.setBiometric(false).then(setBio, (e: unknown) => notify.fromError(e, `Couldn’t turn ${face} off`));
              }}
            />
          ) : null}
          <SelectField label="Lock after" value={after} onChange={(v) => void setAfter(Number(v))} options={AFTER.some((a) => a.value === after) ? AFTER : [...AFTER, { value: after, label: `${after} minutes` }]} />
          <Row title="Change password" onPress={withKeyboard(() => openSheet((close) => <ChangePasswordSheet kind={kind} faceOn={!!bio?.enabled} onClose={close} />))} />
          <Row title="New recovery key" detail={status.recoveryConfirmed ? undefined : 'Not saved yet'} onPress={withKeyboard(() => openSheet((close) => <ConfirmSheet ask="key" kind={kind} onClose={close} />))} />
          <Row title="Remove the password" onPress={withKeyboard(() => openSheet((close) => <ConfirmSheet ask="remove" kind={kind} onClose={close} onDone={again} />))} />
        </Section>
      ) : (
        <Section>
          <Row title="Lock with a password" meta={kind === 'none' ? 'Encrypts everything on this iPhone' : `Encrypts everything, and opens with ${face}`} chevron onPress={withKeyboard(() => openSheet((close) => <LockSheet kind={kind} onClose={close} onFace={again} />))} />
        </Section>
      )}
      <Section title="On screen">
        <SwitchRow label="Hide numbers when opening" hint="The eye in Money shows them" checked={vault.hideNumbersOnLaunch} onChange={(v) => void setVault({ hideNumbersOnLaunch: v })} />
        <SwitchRow label="Work offline" hint="Ultranote never connects to the internet" checked={vault.offline} onChange={(v) => void setVault({ offline: v })} />
      </Section>
      {status?.encrypted ? (
        <Section>
          <Row title="Lock now" trailing={<Icon icon={ArrowRight} />} onPress={() => void useVault.getState().lock().catch((e: unknown) => notify.fromError(e, 'Couldn’t lock'))} />
        </Section>
      ) : null}
      <p className="ph-settings-foot">On your Mac: the security checklist, request log and integrity check.</p>
    </>
  );
}
