/**
 * "Bring your workspace from your Mac": choose the file, open it with its password, land on Today in it. Used by first
 * run, the lock screen, Settings, and a backup opened from AirDrop or Files (`grant` is there from the start then).
 *
 * Nothing here is replaced: what was on this iPhone stays as another workspace, and the sheet says so by name before
 * anything happens. A wrong password keeps the chosen file.
 */
import { useEffect, useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import type { FileGrant } from '@/backend/types';
import { readLockIdentity } from '@/features/vault/identity';
import { formatBytes } from '@/lib/format';
import { flushAll } from '@/stores/flush';
import { useVault } from '@/stores/vault';
import { useWorkspace } from '@/stores/workspace';
import { haptic } from '../native';
import { primeKeyboard } from '../kit/keyboard';
import { PhoneSheet } from '../kit/Sheet';
import { PasswordInput } from '../setup/PasswordInput';
import { WordsInput, wordsIn } from '../setup/WordsInput';
import { ProgressLine } from './ProgressLine';
import { AUTOMATIC_BACKUP, bringProblem, isAutomaticBackup, openArrived, pickBackup, TWO_COPIES, when, type BringProblem } from './transfer';
import { useJob } from './useJob';
import './settings.css';

export function BringSheet({ grant, onClose }: { grant?: FileGrant; onClose(): void }) {
  const [file, setFile] = useState<FileGrant | null>(grant && !isAutomaticBackup(grant.displayName) ? grant : null);
  const [by, setBy] = useState<'password' | 'words'>('password');
  const [password, setPassword] = useState('');
  const [words, setWords] = useState('');
  const [problem, setProblem] = useState<BringProblem | null>(grant && isAutomaticBackup(grant.displayName) ? { kind: 'file', text: AUTOMATIC_BACKUP } : null);
  const [opening, setOpening] = useState(false);
  const job = useJob();
  const here = useHere();
  const list = wordsIn(words);

  const choose = async () => {
    setProblem(null);
    // Inside the press, so the keyboard is there when the password field is.
    primeKeyboard();
    try {
      const g = await pickBackup();
      if (!g) return;
      if (isAutomaticBackup(g.displayName)) setProblem({ kind: 'file', text: AUTOMATIC_BACKUP });
      else setFile(g);
    } catch (e) {
      if (!hasCode(e, 'CANCELLED')) setProblem({ kind: 'file', text: errorMessage(e) || 'The file could not be opened.' });
    }
  };

  const bring = async () => {
    if (!file || job.progress) return;
    if (by === 'password' ? !password : list.length !== 24) return;
    setProblem(null);
    try {
      await flushAll(1500);
      await job.run('Checking the file', (onEvent) => api.backup.restore({ grantId: file.grantId, password: by === 'password' ? password : undefined, recoveryWords: by === 'words' ? list : undefined, onEvent }));
    } catch (e) {
      if (hasCode(e, 'CANCELLED')) return;
      const p = bringProblem(e, by);
      if (p.kind === 'file') setFile(null);
      if (p.kind === 'secret') haptic('warning');
      setProblem(p);
      return;
    }
    haptic('success');
    setOpening(true);
    setPassword('');
    setWords('');
    await openArrived().catch((e: unknown) => {
      setOpening(false);
      setProblem({ kind: 'file', text: errorMessage(e) || 'Your workspace is here, but it did not open. Close Ultranote and open it again.' });
    });
  };

  const busy = job.progress ?? (opening ? { part: 1, label: 'Opening it' } : null);
  const stays = here ? (
    <p className="ph-settings-quiet">
      What you added on this iPhone stays in {here.name} on this iPhone. It won’t be in the new one.{here.changed ? ` It last changed ${when(here.changed)}.` : ''}
    </p>
  ) : null;

  return (
    <PhoneSheet
      open
      onClose={() => {
        if (opening) return;
        job.cancel();
        onClose();
      }}
      title="Bring from your Mac"
      primary={
        file
          ? { label: 'Bring it here', onPress: () => void bring(), busy: !!busy, disabled: !busy && (by === 'password' ? !password : list.length !== 24) }
          : { label: 'Choose the file', onPress: () => void choose() }
      }
    >
      {busy ? (
        <ProgressLine title="Bringing your workspace here" progress={busy} />
      ) : file ? (
        <>
          <p className="ph-settings-file">
            <b>{file.displayName}</b>
            {file.size ? <span>{formatBytes(file.size)}</span> : null}
          </p>
          {grant ? (
            <>
              <p className="ph-settings-quiet">{TWO_COPIES}</p>
              {stays}
            </>
          ) : null}
          <div className="ph-setup-fields">
            {by === 'password' ? (
              <PasswordInput
                label="Password"
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  setProblem(null);
                }}
                autoFocus={!grant}
                enter="go"
                onEnter={() => void bring()}
                error={problem?.text}
                hint="Your workspace password, or the one you gave the file."
              />
            ) : (
              <WordsInput
                value={words}
                onChange={(v) => {
                  setWords(v);
                  setProblem(null);
                }}
                error={problem?.text}
              />
            )}
            <button
              type="button"
              className="ph-setup-text"
              onClick={() => {
                primeKeyboard();
                setProblem(null);
                setBy(by === 'password' ? 'words' : 'password');
              }}
            >
              {by === 'password' ? 'Use the recovery key' : 'Use the password'}
            </button>
          </div>
        </>
      ) : (
        <>
          {problem ? (
            <p className="ph-setup-error" role="alert">
              {problem.text}
            </p>
          ) : null}
          <ol className="ph-settings-steps">
            <li>On your Mac, open Settings, Backups & data, More options, and save a backup file.</li>
            <li>AirDrop it to this iPhone, or put it in iCloud Drive.</li>
            <li>Choose it here.</li>
          </ol>
          <p className="ph-settings-quiet">{TWO_COPIES}</p>
          {stays}
        </>
      )}
    </PhoneSheet>
  );
}

/** The workspace that is on this iPhone now, or null at first run. */
function useHere(): { name: string; changed: number | null } | null {
  const phase = useVault((s) => s.phase);
  const name = useWorkspace((s) => s.workspace?.name);
  const [changed, setChanged] = useState<number | null>(null);
  useEffect(() => {
    if (phase !== 'shell') return;
    let live = true;
    api.backup.vaults().then(
      (l) => live && setChanged(l.find((v) => v.current)?.modifiedAt ?? null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [phase]);
  if (phase === 'onboarding' || phase === 'booting') return null;
  return { name: name || readLockIdentity().workspaceName || 'your workspace', changed };
}
