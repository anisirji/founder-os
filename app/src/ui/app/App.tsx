import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/query';
import GoalsPage from '../pages/Goals';
import InboxPage from '../pages/Inbox';
import JobsPage from '../pages/Jobs';
import SettingsPage from '../pages/Settings';
import TimelinePage from '../pages/Timeline';
import HomePage from '../pages/Home';
import QuickCheckin from '../mini/QuickCheckin';
import QuickCapture from '../mini/QuickCapture';
import { FirstRunGate } from '../pages/Onboarding/FirstRunGate';
import ReviewPage from '../pages/Timeline/review/ReviewPage';
import { Shell } from './Shell';
import { ThemeSync } from './ThemeSync';

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeSync />
      <HashRouter>
        <Routes>
          <Route path="/mini/checkin" element={<QuickCheckin />} />
          <Route path="/quick-capture" element={<QuickCapture />} />
          <Route
            element={
              <FirstRunGate>
                <Shell />
              </FirstRunGate>
            }
          >
            <Route path="/" element={<HomePage />} />
            {/* Today's sections now live in Home's right rail (DECISIONS §24); /today stays as an alias. */}
            <Route path="/today" element={<Navigate to="/" replace />} />
            <Route path="/inbox" element={<InboxPage />} />
            <Route path="/timeline" element={<TimelinePage />} />
            <Route path="/timeline/review" element={<ReviewPage />} />
            <Route path="/goals" element={<GoalsPage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </QueryClientProvider>
  );
}
