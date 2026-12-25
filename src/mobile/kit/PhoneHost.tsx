/** Shows what `openSheet()` and `actionSheet()` ask for. MobileRoot, MobileLock and MobileOnboarding render one. */
import { Fragment, useEffect, useMemo, type ReactNode } from 'react';
import { ActionSheet } from './ActionSheet';
import { closeSheet, removeSheet, useOverlays, type HostedSheet } from './overlays';
import { HostedContext } from './Sheet';

export function PhoneHost() {
  const sheets = useOverlays((s) => s.sheets);
  const action = useOverlays((s) => s.action);
  return (
    <>
      {sheets.map((s) => (
        <Hosted key={s.id} sheet={s} />
      ))}
      {action ? <ActionSheet key={action.id} {...action} /> : null}
    </>
  );
}

function Hosted({ sheet }: { sheet: HostedSheet }) {
  const { id, render, closing } = sheet;
  const node: ReactNode = useMemo(() => render(() => closeSheet(id)), [id, render]);
  const ctx = useMemo(() => ({ closing, gone: () => removeSheet(id) }), [closing, id]);
  // Something that never rendered a PhoneSheet has no exit to wait for.
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => removeSheet(id), 1000);
    return () => clearTimeout(t);
  }, [closing, id]);
  return (
    <HostedContext.Provider value={ctx}>
      <Fragment>{node}</Fragment>
    </HostedContext.Provider>
  );
}
