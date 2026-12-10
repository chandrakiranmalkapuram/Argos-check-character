import React from 'react';
import { OriginalLogo } from './OriginalLogo.tsx';

import type { AuthUser } from '../voiceConfusion/types.ts';

export type AppTab = 'calculator' | 'voice-confusion';

interface HeaderProps {
  /** Null on the admin page, where neither section is open. */
  activeTab: AppTab | null;
  onTabChange: (tab: AppTab) => void;
  onOpenInfo: () => void;
  currentUser?: AuthUser | null;
  onSignOut?: () => void;
  isAdminPage?: boolean;
  /** Reports waiting for approval, shown on the Admin link. */
  waitingCount?: number;
}

const TABS: { id: AppTab; label: string; icon: React.ReactNode }[] = [
  {
    id: 'calculator',
    label: 'Calculator',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="2" width="16" height="20" rx="2" />
        <line x1="8" y1="6" x2="16" y2="6" />
        <line x1="8" y1="11" x2="8.01" y2="11" />
        <line x1="12" y1="11" x2="12.01" y2="11" />
        <line x1="16" y1="11" x2="16.01" y2="11" />
        <line x1="8" y1="15" x2="8.01" y2="15" />
        <line x1="12" y1="15" x2="12.01" y2="15" />
        <line x1="16" y1="15" x2="16" y2="18" />
        <line x1="8" y1="18.5" x2="12" y2="18.5" />
      </svg>
    )
  },
  {
    id: 'voice-confusion',
    label: 'Voice reference',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <line x1="12" y1="19" x2="12" y2="23" />
        <line x1="8" y1="23" x2="16" y2="23" />
      </svg>
    )
  }
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  onOpenInfo,
  currentUser,
  onSignOut,
  isAdminPage = false,
  waitingCount = 0
}) => {
  return (
    <header className="app-header">
      <div className="header-content">
        <a href="#home" className="header-brand">
          <OriginalLogo size={36} />
          <div className="brand-title">
            <span>Check Character</span>
            <span className="brand-sub">by Chandra</span>
          </div>
        </a>

        {/* Main sections: in the header on wide screens, a fixed bottom bar on phones. Never moves. */}
        <nav className="app-nav" role="tablist" aria-label="Main sections">
          {TABS.map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`app-nav-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => onTabChange(tab.id)}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="header-actions">
          {currentUser?.isModerator && (
            <a
              href="#admin"
              className={`header-admin-link ${isAdminPage ? 'active' : ''}`}
              aria-current={isAdminPage ? 'page' : undefined}
              aria-label={waitingCount > 0 ? `Admin, ${waitingCount} waiting` : 'Admin'}
            >
              Admin
              {waitingCount > 0 && <span className="header-admin-count">{waitingCount > 99 ? '99+' : waitingCount}</span>}
            </a>
          )}
          {currentUser && (
            <div className="header-user">
              <span className="header-user-email" title={currentUser.email}>
                {currentUser.email}
              </span>
              {onSignOut && (
                <button
                  type="button"
                  className="header-icon-btn"
                  onClick={onSignOut}
                  title={`Sign out (${currentUser.email})`}
                  aria-label="Sign Out"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                </button>
              )}
            </div>
          )}

          {/* Only admins have accounts, so the label says who it is for */}
          {!currentUser && (
            <a
              href="#admin"
              className={`header-admin-link header-login ${isAdminPage ? 'active' : ''}`}
              aria-current={isAdminPage ? 'page' : undefined}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              Admin login
            </a>
          )}

          <button
            type="button"
            className="header-icon-btn"
            onClick={onOpenInfo}
            aria-label="Algorithm Guide & Documentation"
            title="Algorithm Guide & Documentation"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
};
