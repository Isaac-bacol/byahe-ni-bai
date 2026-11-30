import React, { useState } from 'react';
import {
  Shield,
  Lock,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useAuth, type AuthResult } from '../../context/AuthContext';
import { ThemeToggleIcon } from '../common/ThemeToggleIcon';

export const AdminLoginPage: React.FC = () => {
  const { currentUser, isAdmin, authNotice, signIn, requestPasswordReset, isDarkMode, toggleTheme } = useAuth();

  const [mode, setMode] = useState<'signin' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<AuthResult | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsBusy(true);
    const result = await (mode === 'signin' ? signIn(email, password) : requestPasswordReset(email));
    setIsBusy(false);
    setPassword('');
    if (result.message) setFeedback(result);
  };

  const notAdmin = currentUser && !isAdmin ? 'This account does not have admin access. Sign in with an admin account.' : null;
  const notice = feedback ?? (notAdmin || authNotice ? { success: false, message: notAdmin ?? authNotice ?? '' } : null);

  return (
    <div className="admin-login-root min-h-screen bg-transparent text-slate-900 dark:text-slate-100 transition-colors flex flex-col selection:bg-blue-500 selection:text-white">
      {/* Top Navbar */}
      <header className="sticky top-0 z-50 glass-header border-b border-slate-200 dark:border-slate-700 dark:border-slate-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl overflow-hidden bg-slate-950 shrink-0 border border-slate-200 dark:border-slate-700">
              <img src="/logo.png?v=3" alt="Byahe ni Bai Logo" className="w-full h-full object-cover" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-lg font-bold tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
                  Byahe ni Bai
                </span>
                <span className="hidden sm:inline text-xs font-bold px-2 py-0.5 rounded-full bg-blue-500/15 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-400/30 ">
                  Admin
                </span>
              </div>
              <p className="text-xs text-blue-600 dark:text-blue-400 font-medium hidden sm:block">
                Provincial Benchmark Calibration & System Administration
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            {/* Light / Dark Mode Toggle */}
            <button
              onClick={toggleTheme}
              aria-label={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="size-10 flex items-center justify-center rounded-xl glass-btn text-slate-800 dark:text-slate-100 hover:text-slate-950 dark:hover:text-white cursor-pointer transition-all"
            >
              <ThemeToggleIcon isDarkMode={isDarkMode} className="w-4 h-4" />
            </button>

            {/* Link back to User Side */}
            <a
              href="/"
              className="btn btn-secondary px-3 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="sr-only sm:not-sr-only">Public site</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Administrative Security Gateway Section */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-xl">
          {/* Back link banner */}
          <div className="mb-4 flex items-center justify-between">
            <a
              href="/"
              className="text-xs font-bold text-muted hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center space-x-1 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Bohol Motorist App</span>
            </a>
            <span className="text-xs text-blue-600 dark:text-blue-400 font-semibold flex items-center gap-1">
              <Lock className="w-3 h-3" /> Secure Gateway
            </span>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-700">
            {/* Header / Crest */}
            <div className="p-6 sm:p-7 border-b border-slate-200 dark:border-slate-700">
              <div className="flex items-center space-x-3.5">
                <div className="w-12 h-12 shrink-0 rounded-2xl bg-blue-500/20 text-blue-600 dark:text-blue-300 flex items-center justify-center font-bold text-xl border border-slate-200 dark:border-slate-700 ">
                  <Shield className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>Administrator Console</span>
                  </h1>
                  <p className="text-xs text-muted dark:text-slate-300 mt-1">
                    Manage Bohol transport data, fuel prices, driver accounts, and system calibrations
                  </p>
                </div>
              </div>

            </div>

            <div className="p-6 sm:p-7">
              {notice && (
                <div
                  role={notice.success ? 'status' : 'alert'}
                  className={`mb-5 p-3.5 rounded-xl glass-panel-subtle border text-xs flex items-center space-x-2 animate-in fade-in ${
                    notice.success
                      ? 'border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-red-500/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  {notice.success ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{notice.message}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Admin Email Address
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    className="glass-input w-full px-3.5 py-2.5 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {mode === 'signin' && (
                  <div>
                    <label htmlFor="admin-password" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Password
                    </label>
                    <input
                      id="admin-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="glass-input w-full px-3.5 py-2.5 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}

                <button type="submit" disabled={isBusy} className="btn btn-primary w-full">
                  <span>{isBusy ? 'Please wait…' : mode === 'signin' ? 'Sign In' : 'Email Me a Reset Link'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === 'signin' ? 'forgot' : 'signin');
                    setFeedback(null);
                  }}
                  className="btn btn-secondary w-full"
                >
                  {mode === 'signin' ? 'Forgot password?' : 'Back to Sign In'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      {/* Admin footer */}
      <footer className="py-6 text-center text-xs text-muted ">
        <span>Byahe ni Bai Administrator Console • Bohol Transport & Fuel Intelligence</span>
      </footer>
    </div>
  );
};
