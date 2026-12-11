import React, { useState } from 'react';
import type { AuthUser } from '../voiceConfusion/types.ts';
import { signOutUser, type ReviewCounts } from '../voiceConfusion/service.ts';
import { AdminSignIn } from './AdminSignIn.tsx';
import { AdminsPanel } from './AdminsPanel.tsx';
import { ChangePasswordForm } from './ChangePasswordForm.tsx';
import { ReviewDesk } from './ReviewDesk.tsx';
import { UsagePanel } from './UsagePanel.tsx';
import './admin.css';

interface AdminViewProps {
  currentUser: AuthUser | null;
  /** False until the saved session has been checked, so the sign-in form does not flash. */
  isAuthReady: boolean;
  counts: ReviewCounts | null;
}

type Section = 'reports' | 'admins' | 'usage';

const SECTION_HEADINGS: Record<Section, { title: string; lead: string }> = {
  reports: { title: 'Review reports', lead: 'Approved reports are visible to everyone and used in suggestions.' },
  admins: { title: 'Admins', lead: 'Admins are the only people who sign in to this site.' },
  usage: { title: 'Usage', lead: 'How many devices use the site, and how many codes they check.' }
};

/**
 * Admin page (#admin). What is shown here is a convenience only: the database
 * decides who may read or change unpublished reports.
 */
export const AdminView: React.FC<AdminViewProps> = ({ currentUser, isAuthReady, counts }) => {
  const [section, setSection] = useState<Section>('reports');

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

  // Moderators only review reports
  const openSection: Section = currentUser.isAdmin ? section : 'reports';
  const { title, lead } = SECTION_HEADINGS[openSection];

  return (
    <div className="admin-page">
      <div className="admin-head">
        <div>
          <h1 className="admin-title">{title}</h1>
          <p className="admin-lead">{lead}</p>
        </div>
        {currentUser.isAdmin && (
          <div className="admin-sections">
            {openSection === 'reports' ? (
              <>
                <button type="button" className="vc-btn vc-btn-secondary" onClick={() => setSection('usage')}>Usage</button>
                <button type="button" className="vc-btn vc-btn-secondary" onClick={() => setSection('admins')}>Manage admins</button>
              </>
            ) : (
              <button type="button" className="vc-btn vc-btn-secondary" onClick={() => setSection('reports')}>Back to reports</button>
            )}
          </div>
        )}
      </div>
      {openSection === 'admins' && <AdminsPanel currentEmail={currentUser.email} />}
      {openSection === 'usage' && <UsagePanel />}
      {openSection === 'reports' && <ReviewDesk counts={counts} />}
    </div>
  );
};
