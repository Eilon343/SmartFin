import { useEffect, useRef } from 'react';
import { GoogleOAuthProvider, useGoogleOneTapLogin } from '@react-oauth/google';
import { useAuth, isIOSStandalone } from '../context/AuthContext';
import Login from './Login';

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

// Google's script is fetched by the provider, so it lives here and not around the whole app:
// someone already signed in makes no call to Google. Signed out always leads to this page,
// so the silent sign-in still runs whichever address was opened.
export default function SignIn() {
  return (
    <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID || ''}>
      <AutoGoogleAuth />
      <Login />
    </GoogleOAuthProvider>
  );
}
