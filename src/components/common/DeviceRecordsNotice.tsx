import React from 'react';
import { useData } from '../../context/DataContext';

/** Tells the driver about records that are only on this device. */
export const DeviceRecordsNotice: React.FC = () => {
  const { pendingCount, syncError, isSyncing, supabaseConnected, syncWithSupabase, unclaimed, answerUnclaimed } = useData();
  // Retries can take a while on a weak signal, so warn during them too. Normal saves stay quiet.
  const isWaiting = isSyncing && supabaseConnected;
  const boxClass = 'mb-4 p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-sm space-y-3 print:hidden';

  return (
    <>
      {unclaimed && (
        <section className={boxClass} aria-label="Older records on this device">
          <p>
            This device has {unclaimed.count} older record(s) from <strong>{unclaimed.name || 'another account'}</strong>.
            Are they yours? Only choose yes if you made them.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => answerUnclaimed(true)} className="btn btn-primary">Yes, they are mine</button>
            <button type="button" onClick={() => answerUnclaimed(false)} className="btn btn-secondary">No</button>
          </div>
        </section>
      )}

      {(syncError || pendingCount > 0) && !isWaiting && (
        <section className={boxClass} role="status">
          {syncError && <p>{syncError}</p>}
          {pendingCount > 0 && (
            <p>{pendingCount} record(s) are saved only on this device. Do not clear your browser data until they upload.</p>
          )}
          <button type="button" onClick={() => void syncWithSupabase()} disabled={isSyncing} className="btn btn-secondary">
            {isSyncing ? 'Trying to connect…' : 'Try again'}
          </button>
        </section>
      )}
    </>
  );
};
