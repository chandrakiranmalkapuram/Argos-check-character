import React, { useCallback, useEffect, useState } from 'react';
import { addAdmin, listAdmins, removeAdmin } from '../voiceConfusion/service.ts';
import type { AdminAccount } from '../voiceConfusion/types.ts';
import { ChangePasswordForm } from './ChangePasswordForm.tsx';

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function describe(admin: AdminAccount): string {
  if (admin.is_owner) return 'Owner. Can remove other admins.';
  const day = admin.added_at ? ` on ${formatDay(admin.added_at)}` : '';
  return admin.added_by ? `Added by ${admin.added_by}${day}` : day ? `Added${day}` : '';
}

/** One person with access. The owner also gets a way to remove them, confirmed in place. */
const AdminRow: React.FC<{
  admin: AdminAccount;
  isYou: boolean;
  canRemove: boolean;
  onRemoved: (email: string) => void;
}> = ({ admin, isYou, canRemove, onRemoved }) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRemove = async () => {
    setError(null);
    setIsRemoving(true);
    const res = await removeAdmin(admin.email);
    setIsRemoving(false);
    if (res.success) onRemoved(admin.email);
    else setError(res.error || 'The admin was not removed. Try again.');
  };

  return (
    <li>
      <div className="admins-person">
        <span className="admins-email">
          {admin.email}
          {isYou && ' (you)'}
        </span>
        <span className="admins-origin">{describe(admin)}</span>
      </div>
      {canRemove && !isConfirming && (
        <button
          type="button"
          className="vc-btn vc-btn-secondary"
          aria-label={`Remove ${admin.email}`}
          onClick={() => setIsConfirming(true)}
        >
          Remove
        </button>
      )}
      {canRemove && isConfirming && (
        <div className="admins-confirm" role="group" aria-label={`Remove ${admin.email}?`}>
          <p>
            They lose access straight away and their account is deleted. Reports they reviewed stay as they are. You can
            add them again later.
          </p>
          {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}
          <div className="admins-confirm-actions">
            <button type="button" className="vc-btn vc-btn-danger" disabled={isRemoving} onClick={handleRemove}>
              {isRemoving ? 'Removing…' : 'Remove admin'}
            </button>
            <button
              type="button"
              className="vc-btn vc-btn-secondary"
              autoFocus
              disabled={isRemoving}
              onClick={() => {
                setIsConfirming(false);
                setError(null);
              }}
            >
              Keep
            </button>
          </div>
        </div>
      )}
    </li>
  );
};

/** Who has admin access, adding someone new, and the signed-in admin's own password. */
export const AdminsPanel: React.FC<{ currentEmail: string }> = ({ currentEmail }) => {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [removedEmail, setRemovedEmail] = useState<string | null>(null);
  const isOwner = admins?.some(admin => admin.is_owner && isSame(admin.email, currentEmail)) ?? false;

  const load = useCallback(
    () =>
      listAdmins()
        .then(list => {
          setAdmins(list);
          setLoadError(null);
        })
        .catch(err => setLoadError(err instanceof Error ? err.message : 'Could not load the admins.')),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setIsBusy(true);
    const res = await addAdmin(email);
    setIsBusy(false);
    if (!res.success || !res.email || !res.password) {
      setAddError(res.error || 'The admin was not added. Try again.');
      return;
    }
    setAdded({ email: res.email, password: res.password });
    setRemovedEmail(null);
    setCopyState('idle');
    setEmail('');
    void load();
  };

  const handleRemoved = (email: string) => {
    setAdmins(list => list?.filter(admin => admin.email !== email) ?? null);
    setRemovedEmail(email);
    // Their starting password no longer works, so stop showing it
    setAdded(current => (current && isSame(current.email, email) ? null : current));
    void load();
  };

  const copyDetails = async () => {
    if (!added) return;
    const address = `${window.location.origin}${window.location.pathname}#admin`;
    try {
      await navigator.clipboard.writeText(`Admin page: ${address}\nEmail: ${added.email}\nStarting password: ${added.password}`);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div className="admins">
      <section aria-labelledby="admins-list-title">
        <h2 id="admins-list-title" className="admin-subtitle">Who has access</h2>
        <p className="admins-removed" role="status">{removedEmail && `${removedEmail} is no longer an admin.`}</p>
        {loadError ? (
          <div className="review-empty" role="alert">
            <p>{loadError}</p>
            <button type="button" className="vc-btn vc-btn-secondary" onClick={() => void load()}>Try again</button>
          </div>
        ) : !admins ? (
          <p className="admin-hint">Loading admins…</p>
        ) : (
          <ul className="admins-list">
            {admins.map(admin => (
              <AdminRow
                key={admin.email}
                admin={admin}
                isYou={isSame(admin.email, currentEmail)}
                canRemove={isOwner && !admin.is_owner}
                onRemoved={handleRemoved}
              />
            ))}
          </ul>
        )}
      </section>

      <div className="admins-side">
        <section aria-labelledby="admins-add-title">
          <h2 id="admins-add-title" className="admin-subtitle">Add an admin</h2>
          <p className="admin-hint">They can approve and reject reports, and add more admins.</p>

          {added ? (
            <div className="admins-added" role="status">
              <p><strong>{added.email}</strong> is now an admin. Their starting password:</p>
              <p className="admins-password">{added.password}</p>
              <p>Send it to them privately. It is shown only once, and they choose their own when they first sign in.</p>
              {copyState === 'failed' && <p>Copying is blocked in this browser. Select the password and copy it.</p>}
              <div className="admins-added-actions">
                <button type="button" className="vc-btn vc-btn-primary" onClick={copyDetails}>
                  {copyState === 'copied' ? 'Copied' : 'Copy sign-in details'}
                </button>
                <button type="button" className="vc-btn vc-btn-secondary" onClick={() => setAdded(null)}>Done</button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleAdd} noValidate>
              <label htmlFor="new-admin-email" className="admin-field-label">Their email</label>
              <input
                id="new-admin-email"
                type="email"
                className="vc-input"
                autoComplete="off"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
              {addError && <p className="admin-message admin-message--error" role="alert">{addError}</p>}
              <button type="submit" className="vc-btn vc-btn-primary admin-submit" disabled={isBusy}>
                {isBusy ? 'Adding…' : 'Add admin'}
              </button>
            </form>
          )}
        </section>

        <details className="admins-own-password">
          <summary>Change my password</summary>
          <ChangePasswordForm email={currentEmail} />
        </details>
      </div>
    </div>
  );
};
