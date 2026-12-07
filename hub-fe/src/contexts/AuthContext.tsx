import React, { createContext, useContext, useEffect, useState } from 'react';
import type { User as HubUser, SiteConfig } from '@payload-types';
import { User } from 'firebase/auth';
import { notifications } from '@mantine/notifications';
import { auth } from '../firebase/config'; // We'll create this next
import { ApiError, apiFetch } from '../utils/api';

export const UPLOADS_DISABLED_MESSAGE = 'Uploading currently disabled';
export const SIGNIN_DISABLED_MESSAGE = 'Login and sign up currently disabled';
export const LOGIN_TO_UPLOAD_MESSAGE = 'Log in to upload items';

// The account from /api/register (depth 0, so `thumbnail` is an id)
type PayloadUser = HubUser & {
  // The profile picture's address, looked up from `thumbnail` after login
  thumbnailUrl?: string | null;
};

interface AuthContextType {
  user: User | null;
  payloadUser: PayloadUser | null;
  // Unset switches count as on, except allowImport, which is off unless true
  siteConfig: SiteConfig | null;
  // site-config's `upload` switch (admins can always upload); mirrors the API's check
  uploadsEnabled: boolean;
  // site-config's `signin` switch for logging in / signing up (signed-in users stay signed in)
  signinEnabled: boolean;
  // site-config's `showFavoriteCounts` switch for the number on the favorite hearts
  showFavoriteCounts: boolean;
  // site-config's `showDownloadCounts` switch for the download count on the item detail page
  showDownloadCounts: boolean;
  // site-config's `allowImport` switch for the Import-to-OpenSpace buttons (off unless set to true)
  allowImport: boolean;
  loading: boolean;
  error: string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

// /api/register is rate-limited (60/min/IP), so a burst of page loads can 429 it, and 5xx
// and network failures are transient too. Only a 4xx says the login itself is invalid
// (e.g. a 409: the email belongs to an account this login can't claim)
const isTransientSyncError = (err: unknown): boolean =>
  err instanceof ApiError ? err.status === 429 || err.status >= 500 : true;

// Tries the sync up to `maxAttempts` times, retrying transient failures with a short backoff
const syncWithRetries = async (user: User, maxAttempts: number): Promise<PayloadUser> => {
  for (let attempt = 1; ; attempt++) {
    try {
      const token = await user.getIdToken();
      return await apiFetch<PayloadUser>('/api/register', {
        method: 'POST',
        body: { idToken: token },
      });
    } catch (err) {
      if (attempt >= maxAttempts || !isTransientSyncError(err)) {
        throw err;
      }
      // A 429 or a network blip shouldn't log the user out; wait and try again
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [payloadUser, setPayloadUser] = useState<PayloadUser | null>(null);
  const [siteConfig, setSiteConfig] = useState<SiteConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch site configuration
  useEffect(() => {
    const fetchSiteConfig = async () => {
      try {
        setSiteConfig(await apiFetch<SiteConfig>('/api/globals/site-config'));
      } catch (err) {
        console.error('Error fetching site configuration:', err);
      }
    };

    fetchSiteConfig();
  }, []);

  const syncUserWithPayload = async (user: User) => {
    let userData: PayloadUser;
    try {
      userData = await syncWithRetries(user, 3);
    } catch (err) {
      console.error('Error syncing with Payload:', err);
      const message = err instanceof Error ? err.message : 'Failed to sync with Payload CMS';
      setError(message);
      if (isTransientSyncError(err)) {
        // A 429 or a network blip: keep the Firebase session, the next page load will sync again
        notifications.show({
          title: 'Connection problem',
          message:
            'You are still logged in, but the Hub could not be reached. Reload the page to try again.',
          color: 'yellow',
        });
      } else {
        notifications.show({ title: 'Login failed', message, color: 'red', autoClose: false });
        // Without a Hub account the Firebase session is useless, so don't leave it half logged in
        await auth.signOut();
      }
      return;
    }
    // The user may have logged out during the sync (or its retries); don't resurrect their account
    if (auth.currentUser?.uid !== user.uid) {
      return;
    }
    setPayloadUser(userData);
    // The account only has the picture's id, so look up its address for the menu's avatar
    if (typeof userData.thumbnail === 'string') {
      try {
        const { url } = await apiFetch<{ url: string }>(`/api/media/${userData.thumbnail}?depth=0`);
        setPayloadUser((current) =>
          current && current.id === userData.id ? { ...current, thumbnailUrl: url } : current
        );
      } catch (err) {
        console.error('Error loading the profile picture:', err);
      }
    }
  };

  const logout = async () => {
    try {
      await auth.signOut();
      setUser(null);
      setPayloadUser(null);
    } catch (err) {
      console.error('Error logging out:', err);
      setError('Failed to logout');
    }
  };

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(
      async (user) => {
        setUser(user);
        if (user) {
          await syncUserWithPayload(user);
        } else {
          setPayloadUser(null);
        }
        setLoading(false);
      },
      (error) => {
        setError(error.message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const value = {
    user,
    payloadUser,
    siteConfig,
    uploadsEnabled: siteConfig?.upload !== false || Boolean(payloadUser?.role?.includes('admin')),
    signinEnabled: siteConfig?.signin !== false,
    showFavoriteCounts: siteConfig?.showFavoriteCounts !== false,
    showDownloadCounts: siteConfig?.showDownloadCounts !== false,
    allowImport: siteConfig?.allowImport === true,
    loading,
    error,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
