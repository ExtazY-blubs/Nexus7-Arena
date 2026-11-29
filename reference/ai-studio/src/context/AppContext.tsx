import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut, User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { Language, PortalMode, ThemeMode, UserProfile } from '../types/nexus.ts';

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  firebaseUser: User | null;
  user: UserProfile | null;
  isStaff: boolean;
  permissions: string[];
  authLoading: boolean;
  portal: PortalMode;
  setPortal: (mode: PortalMode) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  lang: Language;
  toggleLang: () => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  apiFetch: <T = unknown>(url: string, options?: RequestInit) => Promise<T>;
  toast: (text: string, type?: 'success' | 'error' | 'info') => void;
  toasts: ToastMessage[];
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isStaff, setIsStaff] = useState(false);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [portal, setPortal] = useState<PortalMode>('public');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [lang, setLang] = useState<Language>('en');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toast = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleLang = useCallback(() => {
    setLang((prev) => (prev === 'en' ? 'bn' : 'en'));
  }, []);

  const apiFetch = useCallback(
    async <T = unknown>(url: string, options: RequestInit = {}): Promise<T> => {
      const headers = new Headers(options.headers || {});
      if (!headers.has('Content-Type') && options.body) {
        headers.set('Content-Type', 'application/json');
      }
      const currentFb = auth.currentUser;
      if (currentFb) {
        const idToken = await currentFb.getIdToken();
        headers.set('Authorization', `Bearer ${idToken}`);
      }
      const res = await fetch(url, { ...options, headers });
      const contentType = res.headers.get('content-type') || '';
      let data: Record<string, unknown> | null = null;
      if (contentType.includes('application/json')) {
        data = await res.json().catch(() => null);
      } else {
        const text = await res.text().catch(() => '');
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = null;
        }
      }
      if (!res.ok) {
        const errMsg =
          data && typeof data.error === 'string'
            ? data.error
            : `Request failed (${res.status})`;
        throw new Error(errMsg);
      }
      if (data === null) {
        throw new Error('Invalid server response. Please retry.');
      }
      return data as T;
    },
    []
  );

  const refreshProfile = useCallback(async () => {
    const currentFb = auth.currentUser;
    if (!currentFb) {
      setUser(null);
      setIsStaff(false);
      setPermissions([]);
      return;
    }
    try {
      const data = await apiFetch<{
        user: UserProfile;
        isStaff: boolean;
        permissions: string[];
      }>('/api/auth/me');
      setUser(data.user);
      setIsStaff(data.isStaff);
      setPermissions(data.permissions);
    } catch (error) {
      console.error('Failed to sync profile:', error);
    }
  }, [apiFetch]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        await refreshProfile();
      } else {
        setUser(null);
        setIsStaff(false);
        setPermissions([]);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, [refreshProfile]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
      await refreshProfile();
      toast('Signed in to NEXUS 7', 'success');
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Sign-in cancelled or failed';
      toast(msg, 'error');
    }
  }, [refreshProfile, toast]);

  const signOut = useCallback(async () => {
    await fbSignOut(auth);
    setUser(null);
    setIsStaff(false);
    setPermissions([]);
    setPortal('public');
    toast('Signed out successfully', 'info');
  }, [toast]);

  return (
    <AppContext.Provider
      value={{
        firebaseUser,
        user,
        isStaff,
        permissions,
        authLoading,
        portal,
        setPortal,
        theme,
        toggleTheme,
        lang,
        toggleLang,
        signInWithGoogle,
        signOut,
        refreshProfile,
        apiFetch,
        toast,
        toasts,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
