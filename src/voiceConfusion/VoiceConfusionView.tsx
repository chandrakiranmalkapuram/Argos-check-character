import React, { useState, useEffect } from 'react';
import { ReportSearch } from './components/ReportSearch.tsx';
import { ReportSubmissionForm } from './components/ReportSubmissionForm.tsx';
import { UnreferencedZoneLookup } from './components/UnreferencedZoneLookup.tsx';
import { MyReportsView } from './components/MyReportsView.tsx';
import { ModeratorView } from './components/ModeratorView.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { getCurrentUser, onAuthStateChange } from './service.ts';
import type { AuthUser } from './types.ts';

interface VoiceConfusionViewProps {
  onSelectLocation?: (location: string) => void;
  initialLocationQuery?: string;
  /** Real shelf to prefill alongside the voiced code (e.g. from a predicted mix-up). */
  initialFoundLocation?: string;
  /** Opens a specific sub-tab, e.g. 'submit' from the calculator's "Found it?" link. */
  initialTab?: SubTab;
}

export type SubTab = 'search' | 'submit' | 'lookup' | 'my-reports' | 'moderator';

const SECTIONS: { id: SubTab; label: string; hint: string }[] = [
  { id: 'search', label: 'Reported mix-ups', hint: 'Search what pickers reported' },
  { id: 'submit', label: 'Report a mix-up', hint: 'Headset took the wrong code' },
  { id: 'lookup', label: 'Code not found', hint: 'Find the real shelf' },
  { id: 'my-reports', label: 'My reports', hint: 'What you have shared' },
  { id: 'moderator', label: 'Moderation', hint: 'Review reports' }
];

export const VoiceConfusionView: React.FC<VoiceConfusionViewProps> = ({
  onSelectLocation,
  initialLocationQuery = '',
  initialFoundLocation = '',
  initialTab = 'search'
}) => {
  const [activeTab, setActiveTab] = useState<SubTab>(initialTab);
  // Voiced code to prefill in the submission form
  const [prefillVoiced, setPrefillVoiced] = useState(initialTab === 'submit' ? initialLocationQuery : '');
  const [prefillFound, setPrefillFound] = useState(initialTab === 'submit' ? initialFoundLocation : '');
  const openSubmit = (voiced?: string, found?: string) => {
    setPrefillVoiced(voiced ?? '');
    setPrefillFound(found ?? '');
    setActiveTab('submit');
  };
  // After a report is saved, show it in the list with a thank-you note
  const [searchSeed, setSearchSeed] = useState<{ query: string; notice?: string; n: number }>({ query: initialLocationQuery, n: 0 });
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<string | undefined>(undefined);

  useEffect(() => {
    getCurrentUser().then(setCurrentUser);

    const unsubscribe = onAuthStateChange(user => {
      setCurrentUser(user);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const handleOpenAuth = (prompt?: string) => {
    setAuthPrompt(prompt);
    setIsAuthModalOpen(true);
  };

  return (
    <div className="vc-container fade-in">
      {/* Short intro: what this page is for, in one line */}
      <div className="vr-intro">
        <h1 className="vr-title">Voice reference</h1>
        <p className="vr-lead">
          Locations the headset mixes up, reported by pickers. Search a code, or report a new mix-up.
        </p>
      </div>

      {/* Sections */}
      <div className="vr-tabs" role="tablist" aria-label="Voice reference sections">
        {SECTIONS.filter(sec => (sec.id === 'my-reports' ? Boolean(currentUser) : sec.id === 'moderator' ? Boolean(currentUser?.isModerator) : true)).map(sec => (
          <button
            key={sec.id}
            type="button"
            role="tab"
            aria-selected={activeTab === sec.id}
            className={`vr-tab ${activeTab === sec.id ? 'active' : ''}`}
            onClick={() => setActiveTab(sec.id)}
          >
            <span className="vr-tab-label">{sec.label}</span>
            <span className="vr-tab-hint">{sec.hint}</span>
          </button>
        ))}
      </div>

      {/* Sub-view Content */}
      {activeTab === 'search' && (
        <ReportSearch
          key={searchSeed.n}
          initialQuery={searchSeed.query}
          initialNotice={searchSeed.notice}
          onSelectLocation={onSelectLocation}
          onRequestSubmitNew={(voiced, found) => openSubmit(voiced, found)}
        />
      )}

      {activeTab === 'submit' && (
        <ReportSubmissionForm
          key={`${prefillVoiced}|${prefillFound}`}
          initialVoicedLocation={prefillVoiced}
          initialFoundLocation={prefillFound}
          currentUser={currentUser}
          onOpenAuth={() => handleOpenAuth('Sign in with your email to track your submitted reports.')}
          onSuccessSubmission={(voiced, found) => {
            setSearchSeed(prev => ({
              query: voiced,
              notice: `Thanks! ${voiced} → ${found} is now shared with everyone.`,
              n: prev.n + 1
            }));
            setActiveTab('search');
          }}
        />
      )}

      {activeTab === 'lookup' && (
        <UnreferencedZoneLookup
          initialCode={initialLocationQuery}
          onSelectLocation={onSelectLocation}
          onRequestShareCorrection={code => openSubmit(code)}
        />
      )}

      {activeTab === 'my-reports' && (
        <MyReportsView
          currentUser={currentUser}
          onOpenAuth={() => handleOpenAuth('Sign in with your email to view your submitted reports.')}
          onRequestSubmitNew={() => setActiveTab('submit')}
        />
      )}

      {activeTab === 'moderator' && (
        <ModeratorView
          currentUser={currentUser}
          onOpenAuth={() => handleOpenAuth('Sign in with an authorized administrator or moderator account.')}
        />
      )}

      {/* Auth Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        promptMessage={authPrompt}
        onSuccess={() => {}}
      />
    </div>
  );
};
