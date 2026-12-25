import { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import Dashboard from './pages/Dashboard';
import Layout from './components/Layout';
import { I18nProvider, useI18n } from './context/I18nContext';
import { SettingsProvider } from './context/SettingsContext';
import { ConfirmProvider } from './context/ConfirmContext';
import MotionProvider from './components/ui/MotionProvider';
import ErrorBoundary from './components/ui/ErrorBoundary';
import LoadError from './components/ui/LoadError';
import lazyPage from './lib/lazyPage';

// Most visits open on the dashboard, already signed in; every other page, sign-in included, is
// fetched on first visit (the service worker has them stored by then, so they also open offline).
const SignIn = lazyPage(() => import('./pages/SignIn'));
const Categories = lazyPage(() => import('./pages/Categories'));
const Subscriptions = lazyPage(() => import('./pages/Subscriptions'));
const Savings = lazyPage(() => import('./pages/Savings'));
const Income = lazyPage(() => import('./pages/Income'));
const Expenses = lazyPage(() => import('./pages/Expenses'));
const Insights = lazyPage(() => import('./pages/Insights'));
const Settings = lazyPage(() => import('./pages/Settings'));
const Loans = lazyPage(() => import('./pages/Loans'));

// Signed out goes to the sign-in page at once, even while One Tap is still trying: the form is
// usable, and a silent sign-in that lands brings the person to the page they asked for.
function PrivateRoute({ children }) {
  const { isAuthenticated } = useAuth();
  const { pathname, search, hash } = useLocation();
  return isAuthenticated ? children : <Navigate to="/login" replace state={{ from: pathname + search + hash }} />;
}

// Redirects already-authenticated users away from /login back to the app.
// Needed on iOS PWA: the OS reopens at the last URL, which may be /login,
// even when a valid token is in localStorage.
function PublicRoute({ children }) {
  const { isAuthenticated } = useAuth();
  const { state } = useLocation();
  return isAuthenticated ? <Navigate to={state?.from || '/'} replace /> : children;
}

function SignInPage() {
  const { t } = useI18n();
  return (
    <ErrorBoundary fallback={<LoadError title={t('page_err')} onRetry={() => window.location.reload()} />}>
      <Suspense fallback={null}><SignIn /></Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
      <AuthProvider>
        <ThemeProvider>
          <I18nProvider>
            {/* Inside AuthProvider: the settings fetch is authenticated. */}
            <SettingsProvider>
            <MotionProvider>
            <ConfirmProvider>
            <BrowserRouter>
              <Routes>
              <Route path="/login" element={<PublicRoute><SignInPage /></PublicRoute>} />
              <Route path="/" element={<PrivateRoute><Layout /></PrivateRoute>}>
                <Route index element={<Dashboard />} />
                <Route path="categories" element={<Categories />} />
                <Route path="subscriptions" element={<Subscriptions />} />
                <Route path="savings" element={<Savings />} />
                <Route path="income" element={<Income />} />
                <Route path="loans" element={<Loans />} />
                <Route path="expenses" element={<Expenses />} />
                <Route path="insights" element={<Insights />} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </BrowserRouter>
            </ConfirmProvider>
            </MotionProvider>
            </SettingsProvider>
          </I18nProvider>
        </ThemeProvider>
      </AuthProvider>
  );
}
