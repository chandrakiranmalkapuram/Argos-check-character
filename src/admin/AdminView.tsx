import React, { useState } from 'react';
import type { AuthUser } from '../voiceConfusion/types.ts';
import { signOutUser, type ReviewCounts } from '../voiceConfusion/service.ts';
import { AdminSignIn } from './AdminSignIn.tsx';
import { AdminsPanel } from './AdminsPanel.tsx';
import { ChangePasswordForm } from './ChangePasswordForm.tsx';
import { ReviewDesk } from './ReviewDesk.tsx';
import './admin.css';

interface AdminViewProps {
  currentUser: AuthUser | null;
  /** False until the saved session has been checked, so the sign-in form does not flash. */
  isAuthReady: boolean;
  counts: ReviewCounts | null;
}

/**
 * Admin page (#admin). What is shown here is a convenience only: the database
 * decides who may read or change unpublished reports.
 */
export const AdminView: React.FC<AdminViewProps> = ({ currentUser, isAuthReady, counts }) => {
  const [section, setSection] = useState<'reports' | 'admins'>('reports');

  if (!isAuthReady) {
    return <p className="admin-loading" role="status">Checking your sign-in…</p>;
  }

  if (!currentUser) return <AdminSignIn />;

  if (!currentUser.isModerator) {
    return (
      <div className="admin-denied">
        <h1 className="admin-title">This account can’t review reports</h1>
        <p className="admin-lead">
          You are signed in as <strong>{currentUser.email}</strong>, which has no admin access. Sign out and use an admin account.
        </p>
        <button type="button" className="vc-btn vc-btn-primary" onClick={() => void signOutUser()}>Sign out</button>
      </div>
    );
  }

  if (currentUser.mustChangePassword) {
    return (
      <div className="admin-denied">
        <h1 className="admin-title">Choose your own password</h1>
        <p className="admin-lead">You signed in with a starting password that another admin has seen. Replace it to continue.</p>
        <ChangePasswordForm email={currentUser.email} />
      </div>
    );
  }

  const isAdminsOpen = section === 'admins' && currentUser.isAdmin;

  return (
    <div className="admin-page">
      <div className="admin-head">
        <div>
          <h1 className="admin-title">{isAdminsOpen ? 'Admins' : 'Review reports'}</h1>
          <p className="admin-lead">
            {isAdminsOpen
              ? 'Admins are the only people who sign in to this site.'
              : 'Approved reports are visible to everyone and used in suggestions.'}
          </p>
        </div>
        {currentUser.isAdmin && (
          <button type="button" className="vc-btn vc-btn-secondary" onClick={() => setSection(isAdminsOpen ? 'reports' : 'admins')}>
            {isAdminsOpen ? 'Back to reports' : 'Manage admins'}
          </button>
        )}
      </div>
      {isAdminsOpen ? <AdminsPanel currentEmail={currentUser.email} /> : <ReviewDesk counts={counts} />}
    </div>
  );
};
