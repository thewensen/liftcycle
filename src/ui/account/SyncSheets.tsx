import { useState } from 'react';
import { syncController } from '../../sync/controller';
import type { SyncUi } from '../../sync/controller';
import { kindCount } from '../../sync/copy';
import { Button, Sheet } from '../components';

/** The cloud copy would lose many records because they were deleted here: ask before sending that. */
export function DeletesSheet({ ui }: { ui: SyncUi }) {
  const d = ui.deletes!;
  const [busy, setBusy] = useState(false);
  const items = Object.entries(d.byKind).filter(([, n]) => n > 0);
  return (
    <Sheet title="Delete these from your account too?" onClose={() => syncController.closeDeletes()} cancelLabel="Cancel"
      actions={<>
        <Button variant="danger" block loading={busy} onClick={async () => { setBusy(true); await syncController.confirmDeletes(); setBusy(false); }}>Confirm and delete {d.count} from my account</Button>
        <Button block onClick={() => syncController.restoreDeleted()}>Restore deleted</Button>
      </>}>
      <p className="muted">{d.count} of the {d.total} items in your account were removed from this phone. That's a lot at once, so we're checking it wasn't a mistake. If you confirm, they're deleted from your account too.</p>
      {items.length > 0 && <ul className="plain-list mt12">{items.map(([k, n]) => <li key={k}>{kindCount(k, n)}</li>)}</ul>}
      <p className="muted mt12"><b>Restore deleted</b> keeps your account's copy and brings those items back onto this phone. Cancel leaves everything as it is, and new training isn't saved to your account until you choose.</p>
    </Sheet>
  );
}

export function SyncSheets({ ui }: { ui: SyncUi }) {
  return ui.deletes && ui.deletesOpen ? <DeletesSheet ui={ui} /> : null;
}
