import { lazy, Suspense, useState, useMemo, useEffect, useRef } from 'react';
import { Header, type AppTab } from './components/Header.tsx';
import { CalculatorInput } from './components/CalculatorInput.tsx';
import { ResultCard } from './components/ResultCard.tsx';
import { VoiceConfusionPanel } from './components/VoiceConfusionPanel.tsx';
import { ReverseLookupView } from './components/ReverseLookupView.tsx';
import { SearchHistory } from './components/SearchHistory.tsx';
import { InfoModal } from './components/InfoModal.tsx';
import { VoiceConfusionView, type SubTab } from './voiceConfusion/VoiceConfusionView.tsx';
import { getCurrentUser, onAuthStateChange, signOutUser } from './voiceConfusion/service.ts';
import type { AuthUser } from './voiceConfusion/types.ts';
import { evaluateQuery } from './logic/index.ts';
import type { CheckMode } from './logic/types.ts';
import { useSearchHistory } from './hooks/useSearchHistory.ts';
import { useReviewCounts } from './admin/useReviewCounts.ts';
import { UsageNote } from './usage/UsageNote.tsx';
import { usage } from './usage/usage.ts';
import './styles/app.css';
import './styles/voiceConfusion.css';
import './styles/workspace.css';

// Only admins open this page, so pickers never download it
const AdminView = lazy(() => import('./admin/AdminView.tsx').then(m => ({ default: m.AdminView })));

const ADMIN_HASH = '#admin';

/** Shown when the page opens, so it doesn't count as a code someone checked. */
const EXAMPLE_LOCATION = '10AK';

/** The admin page has its own address (#admin) so it can be bookmarked. */
function useAdminRoute() {
  const [isAdminPage, setIsAdminPage] = useState(() => window.location.hash === ADMIN_HASH);

  useEffect(() => {
    const sync = () => {
      setIsAdminPage(window.location.hash === ADMIN_HASH);
      if (window.location.hash === ADMIN_HASH) window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  const leaveAdminPage = () => {
    if (window.location.hash !== ADMIN_HASH) return;
    window.history.pushState(null, '', window.location.pathname + window.location.search);
    setIsAdminPage(false);
  };

  return { isAdminPage, leaveAdminPage };
}

/**
 * Phones: while the location box is focused the on-screen keyboard covers about
 * half the screen. Mark <html> with "is-typing" so CSS can switch to a compact
 * layout that fits above the keyboard; the roomy layout returns on Done/blur.
 */
function useTypingMode() {
  useEffect(() => {
    const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const isLocationInput = (el: EventTarget | null) => el instanceof HTMLElement && el.id === 'location-query-input';
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const onFocusIn = (e: FocusEvent) => {
      if (!isLocationInput(e.target) || !isTouch()) return;
      clearTimeout(clearTimer);
      document.documentElement.classList.add('is-typing');
      // The browser scrolls the focused field into view while the keyboard animates in;
      // the compact layout fits from the top, so bring it back to the top afterwards.
      for (const delay of [0, 350]) timers.push(setTimeout(() => window.scrollTo({ top: 0 }), delay));
    };

    const onFocusOut = (e: FocusEvent) => {
      if (!isLocationInput(e.target)) return;
      // Let a tap that closed the keyboard land before the layout grows back
      clearTimer = setTimeout(() => document.documentElement.classList.remove('is-typing'), 150);
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      clearTimeout(clearTimer);
      timers.forEach(clearTimeout);
      document.documentElement.classList.remove('is-typing');
    };
  }, []);
}

export function App() {
  const [query, setQuery] = useState(EXAMPLE_LOCATION);
  const [activeMode, setActiveMode] = useState<CheckMode>('auto');
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const { isAdminPage, leaveAdminPage } = useAdminRoute();
  const reviewCounts = useReviewCounts(Boolean(currentUser?.isModerator));

  useEffect(() => {
    getCurrentUser().then(user => {
      setCurrentUser(user);
      setIsAuthReady(true);
    });
    const unsubscribe = onAuthStateChange(user => {
      setCurrentUser(user);
    });

    return () => unsubscribe();
  }, []);

  useTypingMode();

  const { history, addSearch, removeSearch, clearHistory } = useSearchHistory();
  const lastRecordedQueryRef = useRef<string>('');

  // Evaluate query whenever query or mode changes
  const evaluation = useMemo(() => {
    return evaluateQuery(query, activeMode);
  }, [query, activeMode]);

  // Record valid searches in history with debounce
  useEffect(() => {
    const trimmed = query.trim().toUpperCase();
    if (!trimmed || !evaluation.hasResults) return;

    const timer = setTimeout(() => {
      if (lastRecordedQueryRef.current !== trimmed) {
        const isOpeningExample = !lastRecordedQueryRef.current && trimmed === EXAMPLE_LOCATION;
        lastRecordedQueryRef.current = trimmed;
        if (!isOpeningExample) usage.countCheck();

        let primarySummary = '';
        let spokenSummary = '';

        if (evaluation.reverseResult) {
          primarySummary = `${evaluation.reverseResult.totalMatches} locs`;
          spokenSummary = evaluation.reverseResult.checkChar;
        } else if (evaluation.storeResult && evaluation.rfcResult) {
          primarySummary = `${evaluation.storeResult.checkChar} / ${evaluation.rfcResult.checkChar}`;
          spokenSummary = evaluation.storeResult.spokenText;
        } else if (evaluation.storeResult) {
          primarySummary = evaluation.storeResult.checkChar;
          spokenSummary = evaluation.storeResult.spokenText;
        } else if (evaluation.rfcResult) {
          primarySummary = evaluation.rfcResult.checkChar;
          spokenSummary = evaluation.rfcResult.spokenText;
        }

        if (primarySummary && primarySummary !== 'NULL' && primarySummary !== 'N/A') {
          addSearch(trimmed, primarySummary, spokenSummary, activeMode);
        }
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [query, evaluation, activeMode, addSearch]);

  const [activeAppTab, setActiveAppTab] = useState<AppTab>('calculator');
  useEffect(() => {
    if (activeAppTab === 'voice-confusion') usage.countVisit();
  }, [activeAppTab]);

  const [voiceConfusionQuery, setVoiceConfusionQuery] = useState('');
  const [voiceConfusionFound, setVoiceConfusionFound] = useState('');

  const handleSelectQuery = (newQuery: string) => {
    setQuery(newQuery);
    setActiveAppTab('calculator');
  };

  const [voiceConfusionTab, setVoiceConfusionTab] = useState<SubTab>('search');

  const handleOpenVoiceConfusionForLocation = (loc?: string) => {
    setVoiceConfusionQuery(loc || query);
    setVoiceConfusionTab('search');
    setActiveAppTab('voice-confusion');
  };

  // "Found it? Report where the item really was" opens the form with the voiced code filled in
  const handleReportFoundLocation = (voiced: string, found = '') => {
    setVoiceConfusionQuery(voiced);
    setVoiceConfusionFound(found);
    setVoiceConfusionTab('submit');
    setActiveAppTab('voice-confusion');
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <Header
        activeTab={isAdminPage ? null : activeAppTab}
        onTabChange={tab => {
          leaveAdminPage();
          setActiveAppTab(tab);
          window.scrollTo({ top: 0 });
        }}
        onOpenInfo={() => setIsInfoOpen(true)}
        currentUser={currentUser}
        onSignOut={signOutUser}
        isAdminPage={isAdminPage}
        waitingCount={reviewCounts?.waiting ?? 0}
      />

      <main className={`app-container ${!isAdminPage && activeAppTab === 'calculator' ? 'app-container--workspace' : ''}`}>
        {isAdminPage ? (
          <Suspense fallback={null}>
            <AdminView key={currentUser?.id ?? 'signed-out'} currentUser={currentUser} isAuthReady={isAuthReady} counts={reviewCounts} />
          </Suspense>
        ) : activeAppTab === 'calculator' ? (
          <>
            <div className="calculator-sticky-stack">
              <div className="calc-primary">
                <CalculatorInput
                  query={query}
                  onQueryChange={setQuery}
                  activeMode={activeMode}
                  onModeChange={setActiveMode}
                  guidanceText={evaluation.guidance}
                  isResultReady={evaluation.hasResults}
                />

                {!evaluation.reverseResult && (
                  <>
                    {/* Dual Store & RFC Results (e.g. for 4-letter locations like ABCD) */}
                    {evaluation.storeResult && evaluation.rfcResult ? (
                      <div className="dual-results-wrapper">
                        <div className="dual-results-banner" role="status">
                          <div className="dual-banner-badge">Dual System Comparison</div>
                          <p className="dual-banner-text">
                            <strong>4-Letter Location Detected:</strong> This code is used in both systems with different check character algorithms.
                            <strong> Store</strong> uses a NATO word (e.g. <em>{evaluation.storeResult.checkChar}</em>), while <strong>RFC</strong> uses two spoken digits (e.g. <em>{evaluation.rfcResult.checkChar}</em>).
                          </p>
                        </div>
                        <div className="dual-results-grid">
                          <ResultCard result={evaluation.storeResult} />
                          <ResultCard result={evaluation.rfcResult} />
                        </div>
                      </div>
                    ) : evaluation.storeResult ? (
                      <ResultCard result={evaluation.storeResult} />
                    ) : evaluation.rfcResult ? (
                      <ResultCard result={evaluation.rfcResult} />
                    ) : null}
                  </>
                )}

                {/* Recent searches: left column on wide screens, last on phones */}
                <SearchHistory
                  history={history}
                  onSelectQuery={handleSelectQuery}
                  onRemoveItem={removeSearch}
                  onClearHistory={clearHistory}
                />

                <p className="workspace-disclaimer">
                  Independent stockroom tool. Not affiliated with Argos or J Sainsbury plc. Calculations run in your browser.{' '}
                  <UsageNote />
                </p>
              </div>

              {/* Right-hand column on wide screens: always present, so the layout never jumps */}
              <div className="calc-analysis">
                {evaluation.reverseResult ? (
                  <ReverseLookupView
                    result={evaluation.reverseResult}
                    onSelectLocation={handleSelectQuery}
                  />
                ) : (
                  <VoiceConfusionPanel
                    currentLocation={query}
                    onSelectLocation={handleSelectQuery}
                    onOpenVoiceConfusionReports={handleOpenVoiceConfusionForLocation}
                    onReportFoundLocation={handleReportFoundLocation}
                    onReportMixUp={handleReportFoundLocation}
                  />
                )}

                {!query.trim() && (
                  <div className="calc-analysis-empty">
                    <strong>Voice confusion risk</strong>
                    <span>Type a shelf location on the left to see which codes the headset could mix it up with.</span>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <VoiceConfusionView
            onSelectLocation={handleSelectQuery}
            initialLocationQuery={voiceConfusionQuery}
            initialFoundLocation={voiceConfusionFound}
            initialTab={voiceConfusionTab}
          />
        )}
      </main>

      <footer className="app-footer">
        <div>
          <strong>Check Character by Chandra</strong> &bull; Version 1.1.0
        </div>
        <p className="footer-disclaimer">
          Independent stockroom verification utility. Not affiliated with, endorsed by, or associated with Argos or J Sainsbury plc. Calculations execute 100% locally in your browser.
        </p>
        <p className="footer-disclaimer">
          <UsageNote />
        </p>
      </footer>

      <InfoModal isOpen={isInfoOpen} onClose={() => setIsInfoOpen(false)} />
    </>
  );
}

export default App;
