import { useEffect, useState, useCallback, lazy, Suspense, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { Seo } from './components/Seo';
import { clearStoredAuthTokens, readStoredUser, USER_STORAGE_KEY } from './lib/auth';
import { backendApi, sanitizeRedirectUrl, type AuthUser } from './lib/backendApi';
import { getInvitationToken } from './utils/invitationActivation';
import { usePersistentSession } from './hooks/usePersistentSession';

import { templates } from './data/templates';
import type { TemplateItem } from './types';

const HomePage = lazy(() => import('./pages/HomePage').then(m => ({ default: m.HomePage })));
const ResumeBuilderPage = lazy(() => import('./pages/BuilderPage').then(m => ({ default: m.ResumeBuilderPage })));
const TemplatesPage = lazy(() => import('./pages/TemplatesPage').then(m => ({ default: m.TemplatesPage })));
const CoverLetterPage = lazy(() => import('./pages/CoverLetterPage').then(m => ({ default: m.CoverLetterPage })));
const ResumeExamplesHubPage = lazy(() => import('./pages/ResumeExamplesHubPage').then(m => ({ default: m.ResumeExamplesHubPage })));
const RoleGuideDetailPage = lazy(() => import('./pages/RoleGuideDetailPage').then(m => ({ default: m.RoleGuideDetailPage })));
const JobFinderPage = lazy(() => import('./pages/JobFinderPage').then(m => ({ default: m.JobFinderPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then(m => ({ default: m.LoginPage })));
const SetupPasswordPage = lazy(() => import('./pages/SetupPasswordPage').then(m => ({ default: m.SetupPasswordPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then(m => ({ default: m.ContactPage })));
const LegalPage = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.LegalPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then(m => ({ default: m.AdminPage })));
const PublicResumePage = lazy(() => import('./pages/PublicResumePage').then(m => ({ default: m.PublicResumePage })));
const InterviewSetupPage = lazy(() => import('./pages/InterviewSetupPage').then(m => ({ default: m.InterviewSetupPage })));
const InterviewSessionPage = lazy(() => import('./pages/InterviewSessionPage').then(m => ({ default: m.InterviewSessionPage })));
const InterviewReportPage = lazy(() => import('./pages/InterviewReportPage').then(m => ({ default: m.InterviewReportPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then(m => ({ default: m.AboutPage })));
const EnterpriseDashboardPage = lazy(() => import('./pages/EnterpriseDashboardPage'));

const RouteUiEffects = () => {
  const location = useLocation();
  const [isTransitioning, setIsTransitioning] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    setIsTransitioning(true);
    const timer = window.setTimeout(() => setIsTransitioning(false), 280);
    document.dispatchEvent(new Event('prerender-ready'));
    return () => window.clearTimeout(timer);
  }, [location.pathname]);

  return (
    <>
      {isTransitioning && <div className="fixed left-0 top-0 z-[90] h-1 w-full animate-pulse bg-primary/80" />}
      {isTransitioning && (
        <div className="pointer-events-none fixed right-4 top-[78px] z-[90] rounded-full border border-zinc-200 bg-white/95 px-3 py-1.5 text-xs font-semibold text-zinc-600 shadow-sm dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200">
          Loading...
        </div>
      )}
    </>
  );
};

const LoginRoute = ({
  currentUser,
  onLoginSuccess,
}: {
  currentUser: AuthUser | null;
  onLoginSuccess: (user: AuthUser) => void;
}) => {
  const location = useLocation();
  const portal = new URLSearchParams(location.search).get('portal');
  const isFaculty = currentUser?.role === 'college_main_faculty' || currentUser?.role === 'college_faculty';

  // Invitation bearer tokens must reach the activation UI even if another
  // account is currently signed in on this browser.
  if (getInvitationToken(location.search)) {
    return <LoginPage onLoginSuccess={onLoginSuccess} />;
  }

  if (currentUser) {
    // If student/candidate explicitly accesses enterprise portal login, allow them to enter faculty credentials
    if (portal === 'enterprise' && !isFaculty) {
      return <LoginPage onLoginSuccess={onLoginSuccess} />;
    }
    const rawRedirect = new URLSearchParams(location.search).get('redirect');
    const defaultPath = isFaculty ? '/enterprise' : '/dashboard';
    const safeRedirect = sanitizeRedirectUrl(rawRedirect, defaultPath);
    return <Navigate to={safeRedirect} replace />;
  }

  return <LoginPage onLoginSuccess={onLoginSuccess} />;
};

const EnterpriseRoute = ({
  currentUser,
  children,
}: {
  currentUser: AuthUser | null;
  children: ReactNode;
}) => {
  const location = useLocation();
  if (!currentUser) {
    const currentPath = sanitizeRedirectUrl(location.pathname + location.search, '/enterprise');
    return <Navigate to={`/login?portal=enterprise&redirect=${encodeURIComponent(currentPath)}`} replace />;
  }
  if (currentUser.role !== 'college_main_faculty' && currentUser.role !== 'college_faculty') {
    // Student or candidate cannot access enterprise campus portal -> redirect to candidate dashboard
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
};

const ProtectedRoute = ({ isAuthenticated, children }: { isAuthenticated: boolean; children: ReactNode }) => {
  const location = useLocation();
  if (!isAuthenticated) {
    const currentPath = sanitizeRedirectUrl(location.pathname + location.search, '/dashboard');
    return <Navigate to={`/login?redirect=${encodeURIComponent(currentPath)}`} replace />;
  }
  return <>{children}</>;
};

interface AppShellProps {
  currentUser: AuthUser | null;
  handleLogout: () => void;
  darkMode: boolean;
  setDarkMode: Dispatch<SetStateAction<boolean>>;
  handleUseTemplate: (template: TemplateItem) => void;
  selectedTemplate: TemplateItem;
  selectedExample: string | null;
  setSelectedTemplate: Dispatch<SetStateAction<TemplateItem>>;
  handleUserUpdated: (user: AuthUser) => void;
  isAuthenticated: boolean;
  isAdmin: boolean;
}

const AppShell = ({
  currentUser,
  handleLogout,
  darkMode,
  setDarkMode,
  handleUseTemplate,
  selectedTemplate,
  selectedExample,
  setSelectedTemplate,
  handleUserUpdated,
  isAuthenticated,
  isAdmin,
}: AppShellProps) => {
  const location = useLocation();
  const isEnterprise = location.pathname.startsWith('/enterprise');
  const token = typeof window !== 'undefined' ? (window.localStorage.getItem('redresumes_access_token') || '') : '';

  return (
    <div className={`min-h-screen flex flex-col ${isEnterprise ? 'bg-[#070a12]' : 'bg-white dark:bg-zinc-950'}`}>
      {!isEnterprise && (
        <a 
          href="#main-content" 
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:text-primary focus:p-4 focus:border focus:border-primary focus:rounded focus:m-4"
        >
          Skip to main content
        </a>
      )}

      {/* Hide consumer student Header when on enterprise dashboard */}
      {!isEnterprise && (
        <Header
          currentUser={currentUser}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        />
      )}
      
      <main id="main-content" className="flex-1">
        <Suspense fallback={<div className="min-h-[60vh] flex items-center justify-center text-zinc-500">Loading...</div>}>
          <Routes>
            {/* Public Routes */}
            <Route path="/" element={
              <HomePage 
                onUseTemplate={handleUseTemplate} 
              />
            } />
            <Route path="/templates" element={
              <TemplatesPage onUseTemplate={handleUseTemplate} />
            } />
            
            {/* Note: Builder is now fully public */}
            <Route path="/builder" element={
              <ResumeBuilderPage 
                selectedTemplate={selectedTemplate} 
                selectedExample={selectedExample} 
                onSelectTemplate={setSelectedTemplate} 
                currentUser={currentUser} 
              />
            } />
            
            <Route path="/cover-letter" element={<CoverLetterPage />} />
            <Route path="/pricing" element={<Navigate to="/" replace />} />

            {/* Resume Examples Hub and Dynamic Role Detail Guides */}
            <Route path="/resume-examples" element={<ResumeExamplesHubPage />} />
            <Route path="/resume-examples/:slug" element={<RoleGuideDetailPage />} />

            {/* 301 / SEO Redirects from old /blog and /examples routes */}
            <Route path="/examples" element={<Navigate to="/resume-examples" replace />} />
            <Route path="/blog" element={<Navigate to="/resume-examples" replace />} />
            <Route path="/blog/*" element={<Navigate to="/resume-examples" replace />} />

            <Route path="/job-finder" element={<JobFinderPage currentUser={currentUser} />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/r/:resumeId" element={<PublicResumePage />} />
            <Route path="/privacy" element={<LegalPage title="Privacy Policy" />} />
            <Route path="/terms" element={<LegalPage title="Terms of Service" />} />
            
            {/* Auth Routes */}
            <Route path="/login" element={
              <LoginRoute currentUser={currentUser} onLoginSuccess={(user) => handleUserUpdated(user)} />
            } />
            <Route path="/setup-password" element={
              <SetupPasswordPage onLoginSuccess={(user) => handleUserUpdated(user)} />
            } />

            {/* Enterprise Multi-Tenant Campus Routes - 100% Dedicated & Isolated */}
            <Route path="/enterprise" element={
              <EnterpriseRoute currentUser={currentUser}>
                <EnterpriseDashboardPage user={currentUser!} token={token} onLogout={handleLogout} />
              </EnterpriseRoute>
            } />
            <Route path="/faculty-dashboard" element={<Navigate to="/enterprise" replace />} />
            <Route path="/college-dashboard" element={<Navigate to="/enterprise" replace />} />

            {/* Protected Routes */}
            <Route path="/dashboard" element={
              <ProtectedRoute isAuthenticated={isAuthenticated}>
                <DashboardPage 
                  currentUser={currentUser!} 
                  onLogout={handleLogout} 
                  onUserUpdated={handleUserUpdated} 
                />
              </ProtectedRoute>
            } />
            
            <Route path="/interview/setup" element={
              <ProtectedRoute isAuthenticated={isAuthenticated}>
                <InterviewSetupPage currentUser={currentUser} onUserUpdated={handleUserUpdated} />
              </ProtectedRoute>
            } />
            <Route path="/interview/session/:id" element={
              <ProtectedRoute isAuthenticated={isAuthenticated}>
                <InterviewSessionPage currentUser={currentUser} />
              </ProtectedRoute>
            } />
            <Route path="/interview/report/:id" element={
              <ProtectedRoute isAuthenticated={isAuthenticated}>
                <InterviewReportPage />
              </ProtectedRoute>
            } />
            <Route path="/interview-report/:id" element={
              <ProtectedRoute isAuthenticated={isAuthenticated}>
                <InterviewReportPage />
              </ProtectedRoute>
            } />
            
            {/* Admin Route */}
            <Route path="/admin" element={
              isAdmin ? <AdminPage /> : <Navigate to="/" replace />
            } />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      
      {/* Hide consumer student Footer when on enterprise dashboard */}
      {!isEnterprise && <Footer currentUser={currentUser} />}
    </div>
  );
};

export const App = () => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => readStoredUser());
  usePersistentSession(setCurrentUser);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateItem>(() => {
    if (typeof window === 'undefined') return templates[0];
    const storedTemplateId = window.localStorage.getItem('redresumes_selected_template_id');
    const storedTemplate = templates.find((item) => item.id === storedTemplateId);
    return storedTemplate ?? templates[0];
  });
  const [selectedExample, setSelectedExample] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const stored = window.localStorage.getItem('redresumes_theme');
    if (stored === 'dark') return true;
    if (stored === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    setCurrentUser(readStoredUser());
  }, []);

  useEffect(() => {
    window.localStorage.setItem('redresumes_selected_template_id', selectedTemplate.id);
  }, [selectedTemplate.id]);

  useEffect(() => {
    const gaMeasurementId = import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined;
    if (!gaMeasurementId || window.document.getElementById('ga-script')) return;

    const script = window.document.createElement('script');
    script.id = 'ga-script';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId}`;
    window.document.head.appendChild(script);

    const inlineScript = window.document.createElement('script');
    inlineScript.id = 'ga-inline-script';
    inlineScript.text = `
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', '${gaMeasurementId}');
    `;
    window.document.head.appendChild(inlineScript);
  }, []);
  
  useEffect(() => {
    const root = window.document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('redresumes_theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('redresumes_theme', 'light');
    }
  }, [darkMode]);

  const handleLogout = useCallback(() => {
  // Clear locally stored authentication first
  clearStoredAuthTokens();
  window.localStorage.removeItem(USER_STORAGE_KEY);

  // Prevent stale frontend authentication
  setCurrentUser(null);

  // Attempt server-side session termination (fire-and-forget)
  void backendApi.logout().catch((error) => {
    console.error('Logout request failed:', error);
  });

  // Navigate to login, replacing history so the user can't go back to dashboard
  window.location.replace('/login');
}, []);

  const handleUserUpdated = useCallback((updatedUser: AuthUser) => {
    window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(updatedUser));
    setCurrentUser(updatedUser);
  }, []);

  const isAuthenticated = Boolean(currentUser);
  const isAdmin = currentUser?.role === 'admin';
  const handleUseTemplate = (template: TemplateItem) => {
    setSelectedTemplate(template);
    setSelectedExample(null);
  };

  return (
    <BrowserRouter>
      <Seo />
      <RouteUiEffects />
      <AppShell
        currentUser={currentUser}
        handleLogout={handleLogout}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        handleUseTemplate={handleUseTemplate}
        selectedTemplate={selectedTemplate}
        selectedExample={selectedExample}
        setSelectedTemplate={setSelectedTemplate}
        handleUserUpdated={handleUserUpdated}
        isAuthenticated={isAuthenticated}
        isAdmin={isAdmin}
      />
    </BrowserRouter>
  );
};

export default App;
