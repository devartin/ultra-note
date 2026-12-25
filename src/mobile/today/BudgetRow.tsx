import { Wallet } from 'lucide-react';
import type { Id } from '@/backend/types';
import { Icon, Row } from '../kit';
import { usePhoneNav } from '../nav/store';

/** Money without a budget has nothing to have left: its first step. */
export const BudgetRow = ({ instanceId }: { instanceId: Id }) => <Row leading={<Icon icon={Wallet} />} title="Set a budget" chevron onPress={() => usePhoneNav.getState().open({ t: 'app', instanceId, tab: 'budget' })} />;
