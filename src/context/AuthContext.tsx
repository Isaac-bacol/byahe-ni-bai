import React, { createContext, useContext, useState, useEffect } from 'react';
import type { AuthError } from '@supabase/supabase-js';
import type { UserProfile, UserRole, UserType, UserRegistrationPayload } from '../types';
import { removeSavedAccounts } from '../lib/deviceRecords';
import { loadFromStorage, saveToStorage } from '../lib/storage';
import { AUTH_STORAGE_KEY, fetchAllRows, getSupabaseClient } from '../lib/supabase';

// The old app saved every account and password in the browser. Remove them before anything else runs.
removeSavedAccounts(localStorage);

const PROFILE_KEY = 'byahe_profile';
// Always name the columns: until the database is locked, '*' would also download old passwords.
const PROFILE_COLUMNS =
  'id,name,email,user_type,role,avatar_url,phone_number,municipality,created_at,terms_accepted_at,privacy_accepted_at';

const NOT_CONNECTED = 'Could not connect. Check your internet connection and try again.';

export interface AuthResult {
  success: boolean;
  message: string;
}

interface AuthContextType {
  currentUser: UserProfile | null;
  userType: UserType | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  /** True until we know whether someone is signed in. */
  isLoading: boolean;
  /** True after opening a password reset link, until a new password is saved. */
  isPasswordRecovery: boolean;
  /** A problem to show on the sign-in page, such as an expired link. */
  authNotice: string | null;
  /** Everyone for admins; otherwise only the signed-in person. */
  allUsers: UserProfile[];
  signIn: (email: string, password: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  registerUser: (payload: UserRegistrationPayload) => Promise<AuthResult>;
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  updateProfile: (updated: Partial<UserProfile>) => Promise<AuthResult>;
  acceptTermsAndPrivacy: () => Promise<void>;
  theme: 'light' | 'dark';
  isDarkMode: boolean;
  toggleTheme: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const pageUrl = () => `${window.location.origin}${window.location.pathname}`;

/** A saved or downloaded role is only a label. Only the database's is_admin() check makes someone an admin. */
function withRole(profile: UserProfile, isAdmin: boolean): UserProfile {
  if (isAdmin) return { ...profile, role: 'admin', user_type: 'admin' };
  return { ...profile, role: 'user', user_type: profile.user_type === 'admin' ? 'motorist' : profile.user_type };
}

function explain(error: AuthError): string {
  if (error.name === 'AuthRetryableFetchError') return NOT_CONNECTED;
  switch (error.code) {
    case 'invalid_credentials':
      return 'Wrong email or password. First time since the update? Choose "Forgot password?" to set a new one.';
    case 'email_not_confirmed':
      return 'Please open the confirmation link we emailed you, then sign in.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Too many tries. Please wait a few minutes, then try again.';
    case 'same_password':
      return 'Please choose a password you have not used for this account.';
    default:
      return error.message;
  }
}

/** Drivers can open the app without signal. Admins cannot: their access must be checked online each time. */
function rememberProfile(profile: UserProfile) {
  if (profile.role === 'admin') localStorage.removeItem(PROFILE_KEY);
  else saveToStorage(PROFILE_KEY, profile);
}

async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const client = getSupabaseClient();
  if (!client) throw new Error(NOT_CONNECTED);
  const [profile, admin] = await Promise.all([
    client.from('users').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle<UserProfile>(),
    client.rpc('is_admin'),
  ]);
  if (profile.error) throw profile.error;
  if (admin.error) throw admin.error;
  return profile.data && withRole(profile.data, admin.data === true);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // undefined = not known yet, null = signed out
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  // False when offline with a saved sign-in that cannot be refreshed yet.
  const [hasSession, setHasSession] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [everyone, setEveryone] = useState<UserProfile[]>([]);
  const [linkError] = useState(() =>
    window.location.hash.includes('error_code=')
      ? 'That link has expired or was already used. Choose "Forgot password?" to get a new one.'
      : null
  );

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('byahe_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const currentUser = profile && profile.id === userId ? profile : null;
  const isAdmin = currentUser?.role === 'admin';

  // Follow Supabase's sign-in state. Never call Supabase inside this callback: it can freeze the sign-in.
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setUserId(null);
      return;
    }
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setIsPasswordRecovery(true);
      if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
        localStorage.removeItem(PROFILE_KEY);
      }
      setHasSession(Boolean(session));
      if (session) {
        setUserId(session.user.id);
      } else if (event === 'INITIAL_SESSION' && localStorage.getItem(AUTH_STORAGE_KEY)) {
        // No signal to refresh the saved sign-in: keep showing the records on this device.
        setUserId(loadFromStorage<UserProfile | null>(PROFILE_KEY, null)?.id ?? null);
      } else {
        setUserId(null);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const reload = () => setReloadCount(count => count + 1);
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;

    const showSavedProfile = () => {
      const saved = loadFromStorage<UserProfile | null>(PROFILE_KEY, null);
      if (saved?.id !== userId) return false;
      setProfile(current => (current?.id === userId ? current : withRole(saved, false)));
      setLoadError(null);
      return true;
    };
    const showProblem = () => {
      if (!showSavedProfile()) {
        setLoadError('Could not load your account. Check your internet connection, then reload this page.');
      }
    };

    const load = async () => {
      try {
        const loaded = hasSession ? await fetchProfile(userId) : undefined;
        if (!active) return;
        if (loaded) {
          setProfile(loaded);
          setLoadError(null);
          rememberProfile(loaded);
        } else if (loaded === null) {
          setLoadError('This sign-in has no Byahe ni Bai profile. Please contact the administrator.');
        } else {
          showProblem();
        }
      } catch (error) {
        console.warn('Could not load the profile:', error);
        if (active) showProblem();
      }
    };
    showSavedProfile(); // Right away, so a weak signal does not keep a driver waiting.
    void load();
    return () => {
      active = false;
    };
  }, [userId, hasSession, reloadCount]);

  // Admins see every account. The database refuses this for everyone else.
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !isAdmin) return;
    let active = true;

    const load = async () => {
      try {
        const rows = await fetchAllRows<UserProfile>((from, to) =>
          client.from('users').select(PROFILE_COLUMNS).order('created_at').order('id').range(from, to)
            .overrideTypes<UserProfile[], { merge: false }>()
        );
        if (active) setEveryone(rows);
      } catch (error) {
        console.warn('Could not load the account list:', error);
      }
    };
    void load();

    const channel = client
      .channel('admin-users')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, () => void load())
      .subscribe();
    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [isAdmin]);

  useEffect(() => {
    localStorage.setItem('byahe_theme', theme);
    const isDark = theme === 'dark';

    // Synchronize HTML & Body classes, data-theme attribute and CSS color-scheme
    document.documentElement.classList.toggle('dark', isDark);
    if (document.body) {
      document.body.classList.toggle('dark', isDark);
    }
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;

    // Synchronize native mobile browser theme-color bar
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', isDark ? '#070d18' : '#f8fafc');
    }
  }, [theme]);

  // Synchronize OS-level color scheme changes if user hasn't explicitly set preference
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      const saved = localStorage.getItem('byahe_theme');
      if (!saved) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    mediaQuery.addEventListener('change', handleSystemThemeChange);

    // Cross-tab theme synchronization
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'byahe_theme' && (e.newValue === 'light' || e.newValue === 'dark')) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorageChange);

    return () => {
      mediaQuery.removeEventListener('change', handleSystemThemeChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  const signIn = async (email: string, password: string): Promise<AuthResult> => {
    const client = getSupabaseClient();
    if (!client) return { success: false, message: NOT_CONNECTED };
    setLoadError(null);
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return { success: false, message: explain(error) };
    setReloadCount(count => count + 1); // Tries again if this person's profile did not load before.
    return { success: true, message: '' };
  };

  const logout = async () => {
    await getSupabaseClient()?.auth.signOut({ scope: 'local' });
    // Signing out can fail without signal, so always clear this device too.
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(PROFILE_KEY);
    setIsPasswordRecovery(false);
    setHasSession(false);
    setLoadError(null);
    setUserId(null);
  };

  const registerUser = async (payload: UserRegistrationPayload): Promise<AuthResult> => {
    const client = getSupabaseClient();
    if (!client) return { success: false, message: NOT_CONNECTED };
    const { password, email, ...details } = payload;
    // The database creates the profile and vehicle from these details, and always as a normal user.
    const { data, error } = await client.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { emailRedirectTo: pageUrl(), data: details },
    });
    if (error) {
      return {
        success: false,
        message: error.code === 'unexpected_failure'
          ? 'We could not create this account. If you already have one, choose "Forgot password?" instead.'
          : explain(error),
      };
    }
    return {
      success: true,
      message: data.session
        ? ''
        : 'Check your email and open the link to finish. If you already have an account, use "Forgot password?" instead.',
    };
  };

  const requestPasswordReset = async (email: string): Promise<AuthResult> => {
    const client = getSupabaseClient();
    if (!client) return { success: false, message: NOT_CONNECTED };
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: pageUrl() });
    if (error) return { success: false, message: explain(error) };
    // The same answer whether or not the account exists, so nobody can check who has one.
    return {
      success: true,
      message: 'If that email has an account, we sent it a link. Check your inbox and spam folder. No email? Contact the administrator.',
    };
  };

  const updatePassword = async (newPassword: string): Promise<AuthResult> => {
    const client = getSupabaseClient();
    if (!client) return { success: false, message: NOT_CONNECTED };
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) return { success: false, message: explain(error) };
    setIsPasswordRecovery(false);
    // Anyone else still signed in to this account has to use the new password.
    const others = await client.auth.signOut({ scope: 'others' });
    return {
      success: true,
      message: others.error
        ? 'Password changed, but other devices may still be signed in.'
        : 'Password changed. Other devices were signed out.',
    };
  };

  const updateProfile = async (updated: Partial<UserProfile>): Promise<AuthResult> => {
    const client = getSupabaseClient();
    if (!client || !currentUser) return { success: false, message: NOT_CONNECTED };

    const { name, phone_number, municipality, user_type, terms_accepted_at, privacy_accepted_at } = updated;
    const fields = { name, phone_number, municipality, user_type, terms_accepted_at, privacy_accepted_at };
    const { data, error } = await client
      .from('users')
      .update(fields) // Fields left undefined are not sent.
      .eq('id', currentUser.id)
      .select(PROFILE_COLUMNS)
      .maybeSingle<UserProfile>();
    if (error || !data) {
      console.warn('Could not save the profile:', error?.message);
      return { success: false, message: 'Your changes were not saved. Check your internet connection and try again.' };
    }
    const saved = withRole(data, isAdmin);
    setProfile(saved);
    rememberProfile(saved);

    const newEmail = updated.email?.trim().toLowerCase();
    if (newEmail && newEmail !== currentUser.email.toLowerCase()) {
      const change = await client.auth.updateUser({ email: newEmail }, { emailRedirectTo: pageUrl() });
      if (change.error) return { success: false, message: `Your other changes were saved. ${explain(change.error)}` };
      return { success: true, message: 'Saved. To change your email, open the link we sent. Check both your old and new inbox.' };
    }
    return { success: true, message: 'Profile updated.' };
  };

  const acceptTermsAndPrivacy = async () => {
    const now = new Date().toISOString();
    const result = await updateProfile({ terms_accepted_at: now, privacy_accepted_at: now });
    if (!result.success) alert(result.message);
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userType: currentUser ? currentUser.user_type : null,
        role: currentUser ? currentUser.role : null,
        isAuthenticated: Boolean(currentUser),
        isAdmin,
        isLoading: userId === undefined || Boolean(userId && !currentUser && !loadError),
        isPasswordRecovery,
        authNotice: loadError ?? linkError,
        allUsers: isAdmin ? everyone : currentUser ? [currentUser] : [],
        signIn,
        logout,
        registerUser,
        requestPasswordReset,
        updatePassword,
        updateProfile,
        acceptTermsAndPrivacy,
        theme,
        isDarkMode: theme === 'dark',
        toggleTheme,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
