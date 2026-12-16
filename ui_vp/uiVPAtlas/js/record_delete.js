/*
    record_delete.js — confirm, then delete a pool / visit / survey on the
    server. Shared by the pool, visit and survey pages.

    Deleting needs the server, so offline is answered calmly up front
    (OFFLINE_CONTRACT.md: isOnline(), never bare navigator.onLine) rather
    than letting a fetch fail. Server refusals (403 not allowed, 409 pool
    still has visits/surveys/reviews) come back as { message } and are
    shown as-is: the server's wording says what to do next.

    confirmAndDelete({ confirmText, run, onDone })
      confirmText  question shown in the confirm dialog
      run          async () => server call that deletes
      onDone       (result) => called after a successful delete
    Resolves true if the record was deleted.
*/
import { isOnline } from './net_status.js';

export async function confirmAndDelete({ confirmText, run, onDone }) {
    if (!confirm(confirmText)) return false;
    if (!(await isOnline())) {
        alert("You're offline. Nothing was deleted; try again when you're back online.");
        return false;
    }
    try {
        let result = await run();
        if (onDone) onDone(result);
        return true;
    } catch (e) {
        console.error('record_delete: delete failed', e);
        let text = (e && (e.message || e.detail)) || '';
        if (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(text)) {
            alert("Couldn't reach the server. Nothing was deleted; try again when you're back online.");
            return false;
        }
        alert(`Not deleted: ${text || (typeof e === 'string' ? e : JSON.stringify(e))}`);
        return false;
    }
}
