import { useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { GoogleOAuthProvider, useGoogleOneTapLogin } from '@react-oauth/google';
import { AuthProvider, useAuth, isIOSStandalone } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Layout from './components/Layout';
import { I18nProvider } from './context/I18nContext';
import { SettingsProvider } from './context/SettingsContext';
import { ConfirmProvider } from './context/ConfirmContext';
import MotionProvider from './components/ui/MotionProvider';
import lazyPage from './lib/lazyPage';

// Sign-in and the dashboard are where people land; every other page is fetched on first visit
// (the service worker has them stored by then, so they also open offline).
const Categories = lazyPage(() => import('./pages/Categories'));
const Subscriptions = lazyPage(() => import('./pages/Subscriptions'));
const Savings = lazyPage(() => import('./pages/Savings'));
const Income = lazyPage(() => import('./pages/Income'));
const Expenses = lazyPage(() => import('./pages/Expenses'));
const Insights = lazyPage(() => import('./pages/Insights'));
const Settings = lazyPage(() => import('./pages/Settings'));
const Loans = lazyPage(() => import('./pages/Loans'));

// Attempts silent Google re-auth when no token in storage (e.g. iOS ITP cleared it)
function AutoGoogleAuth() {
  const { isAuthenticated, autoChecking, googleLogin, finishAutoCheck } = useAuth();
  const loginStarted = useRef(false);

  useGoogleOneTapLogin({
    disabled: isAuthenticated || !autoChecking || isIOSStandalone,
    auto_select: true,
    cancel_on_tap_outside: false,
    onSuccess: async (credentialResponse) => {
      loginStarted.current = true;
      try {
        await googleLogin(credentialResponse.credential);
      } catch {
        finishAutoCheck();
      }
    },
    onError: finishAutoCheck,
  });

  useEffect(() => {
    if (!autoChecking) return;
    // Fallback: if One Tap doesn't respond in 3s, proceed to login page
    const t = setTimeout(() => {
      if (!loginStarted.current) finishAutoCheck();
    }, 3000);
    return () => clearTimeout(t);
  }, [autoChecking, finishAutoCheck]);

  return null;
}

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

// Google's script is fetched by the provider, so it lives here and not around the whole app:
// someone already signed in makes no call to Google. Signed out always leads to this page,
// so the silent sign-in still runs whichever address was opened.
function SignIn() {
  return (
    <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID || ''}>
      <AutoGoogleAuth />
      <Login />
    </GoogleOAuthProvider>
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
              <Route path="/login" element={<PublicRoute><SignIn /></PublicRoute>} />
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
