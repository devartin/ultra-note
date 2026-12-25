/**
 * Apps: the ones you have and the ones you can add, on one screen. "Add an app" (this file's default) lists what is left
 * to add first; "Apps" lists yours first. An app is made with its defaults, and its row shows how far it is.
 */
import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/backend';
import type { LifeAppSummary } from '@/backend/types';
import { appName } from '@/features/lifeapps/identity';
import { useWorkspace } from '@/stores/workspace';
import { Empty, Row, RowsLoading, Screen, Section } from '../kit';
import type { PhoneRoute } from '../nav/routes';
import { usePhoneNav } from '../nav/store';
import { addApp, useAdding } from './addApp';
import { appIcon, Glyph } from './glyphs';
import { appPlaces, byAppOrder } from './pages';
import './browse.css';

type Loaded = LifeAppSummary[] | { error: string } | null;

/** Spreadsheet Studio makes spreadsheets, which is work for a Mac: adding it here would show nothing. */
const ON_PHONE = (a: LifeAppSummary) => a.v1 && a.id !== 'spreadsheet-studio';

const go = usePhoneNav.getState;

export default function AddAppScreen(_: { appId?: string }) {
  return <Apps title="Add an app" />;
}

export function AppsScreen() {
  return <Apps title="Apps" yoursFirst />;
}

function Apps({ title, yoursFirst }: { title: string; yoursFirst?: boolean }) {
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const [list, setList] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setList(null);
    api.lifeapp.list({}).then(
      (r) => live && setList(r),
      (e) => live && setList({ error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (!Array.isArray(list))
    return (
      <Screen title={title} large busy={!list}>
        {list ? <Empty title="The apps didn’t load" body={list.error} action={{ label: 'Try again', onPress: () => setAttempt((n) => n + 1) }} /> : <RowsLoading />}
      </Screen>
    );

  const mine = appPlaces(lifeapps);
  const have = new Set(lifeapps.filter((a) => !a.detached).map((a) => a.appId));
  const left = list.filter((a) => ON_PHONE(a) && !have.has(a.id)).sort((a, b) => byAppOrder(a.id, b.id));

  const yours = mine.length ? (
    <Section key="yours" title={yoursFirst || !left.length ? undefined : 'Yours'}>
      {mine.map((p) => (
        <Mine key={p.appId} appId={p.appId} route={p.route} />
      ))}
    </Section>
  ) : null;
  const more = left.length ? (
    <Section key="more" title={yoursFirst && mine.length ? 'Add an app' : undefined}>
      {left.map((a) => (
        <NewApp key={a.id} app={a} />
      ))}
    </Section>
  ) : null;

  return (
    <Screen title={title} large subtitle={left.length ? undefined : 'You have every app'}>
      {yoursFirst ? [yours, more] : [more, yours]}
      <p className="ph-browse-foot">On your Mac: Spreadsheet Studio, change how an app is set up, remove one.</p>
    </Screen>
  );
}

function Mine({ appId, route }: { appId: string; route: PhoneRoute }) {
  return <Row leading={<Glyph icon={appIcon(appId)} />} title={appId === 'markets' ? 'Markets' : appName(appId)} chevron onPress={() => go().open(route)} />;
}

function NewApp({ app }: { app: LifeAppSummary }) {
  const adding = useAdding(app.id);
  const name = appName(app.id);
  const building = adding?.state === 'building';
  return (
    <Row
      leading={<Glyph icon={appIcon(app.id)} />}
      title={name}
      meta={building ? 'Setting up' : adding?.state === 'failed' ? `That didn’t work. ${adding.error ?? ''}` : app.tagline.replace(/\.$/, '')}
      trailing={
        building ? (
          <span className="ph-browse-bar" role="progressbar" aria-label={`Setting up ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(adding.progress * 100)}>
            <i style={filled(adding.progress)} />
          </span>
        ) : (
          <button type="button" className="ph-browse-key" aria-label={adding ? `Try ${name} again` : `Add ${name}`} onClick={() => void addApp(app.id)}>
            {adding ? 'Try again' : 'Add'}
          </button>
        )
      }
    />
  );
}

const filled = (n: number) => ({ transform: `scaleX(${Math.max(0.04, n)})` });
