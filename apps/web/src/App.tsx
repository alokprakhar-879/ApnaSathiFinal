import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { SiteFooter } from './components/layout/SiteFooter.js';
import { SiteHeader } from './components/layout/SiteHeader.js';
import { AccessibilityProvider } from './context/AccessibilityContext.js';
import { AuthProvider } from './context/AuthContext.js';
import { AdminDashboardPage } from './pages/AdminDashboardPage.js';
import { AuthCallbackPage } from './pages/AuthCallbackPage.js';
import { BookingFlowPage } from './pages/BookingFlowPage.js';
import { BookingStatusPage } from './pages/BookingStatusPage.js';
import { LandingPage } from './pages/LandingPage.js';
import { LegalDocumentPage } from './pages/LegalPages.js';
import { LoginPage } from './pages/LoginPage.js';
import { MyBookingsPage } from './pages/MyBookingsPage.js';
import { PostLoginPage } from './pages/PostLoginPage.js';
import { PrivacyAndHealthPage } from './pages/PrivacyAndHealthPage.js';
import { VolunteerActiveVisitPage } from './pages/VolunteerActiveVisitPage.js';
import { VolunteerDashboardPage } from './pages/VolunteerDashboardPage.js';
import { VolunteerEarningsPage } from './pages/VolunteerEarningsPage.js';
import { VolunteerOnboardingPage } from './pages/VolunteerOnboardingPage.js';

export function AppShell() {
  return (
    <AccessibilityProvider>
      <AuthProvider>
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
          <SiteHeader />
          <div style={{ flex: 1 }}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/auth/callback" element={<AuthCallbackPage />} />
              <Route path="/welcome" element={<PostLoginPage />} />
              <Route path="/book" element={<BookingFlowPage />} />
              <Route path="/bookings" element={<MyBookingsPage />} />
              <Route path="/bookings/:id" element={<BookingStatusPage />} />
              <Route path="/share/:token" element={<BookingStatusPage sharedMode />} />
              <Route path="/volunteer/onboarding" element={<VolunteerOnboardingPage />} />
              <Route path="/volunteer/dashboard" element={<VolunteerDashboardPage />} />
              <Route path="/volunteer/visit/:id" element={<VolunteerActiveVisitPage />} />
              <Route path="/volunteer/earnings" element={<VolunteerEarningsPage />} />
              <Route path="/admin" element={<AdminDashboardPage />} />
              <Route path="/privacy" element={<PrivacyAndHealthPage />} />
              <Route path="/legal/terms" element={<LegalDocumentPage docType="terms" />} />
              <Route path="/legal/privacy" element={<LegalDocumentPage docType="privacy" />} />
              <Route path="/legal/volunteer-agreement" element={<LegalDocumentPage docType="volunteer" />} />
            </Routes>
          </div>
          <SiteFooter />
        </div>
      </AuthProvider>
    </AccessibilityProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}

export default App;
