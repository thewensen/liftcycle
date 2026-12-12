import { useAccount } from '../../account/client';
import { useSyncUi } from '../../sync/controller';
import { storedInAccount } from './SyncPanel';

/** True when a signed-in user's training has really been stored in their account (so "only on this phone" would be wrong). */
export function useStoredInAccount(): boolean {
  const acct = useAccount();
  const sync = useSyncUi();
  return acct.status === 'signed-in' && storedInAccount(sync);
}
