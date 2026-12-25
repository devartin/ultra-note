/** The first screen of an app that is still being set up: its own place already, with its name, until the app is there. */
import { appName } from '@/features/lifeapps/identity';
import { retrySetup, useSetup } from '@/features/vault/Onboarding/setup';
import { addApp, useAdding } from '../browse/addApp';
import { Empty, RowsLoading, Screen } from '../kit';

export default function ComingScreen({ appId }: { appId: string }) {
  const adding = useAdding(appId);
  const first = useSetup((s) => s.rows.some((r) => r.appId === appId && r.state === 'error'));
  const name = appName(appId);
  if (adding?.state === 'failed')
    return (
      <Screen title={name} large>
        <Empty title={`${name} did not finish setting up`} body={adding.error || 'Nothing is lost. Try once more.'} action={{ label: 'Try again', onPress: () => void (first ? retrySetup() : addApp(appId)) }} />
      </Screen>
    );
  return (
    <Screen title={name} large subtitle={`Setting up ${name}`}>
      <RowsLoading count={5} />
    </Screen>
  );
}
