import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';

/** Shown after someone opens the reset link from their email. */
export const NewPasswordPage: React.FC = () => {
  const { updatePassword, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmation) {
      setError('The passwords do not match.');
      return;
    }
    setError(null);
    setIsBusy(true);
    const result = await updatePassword(password);
    setIsBusy(false);
    if (!result.success) setError(result.message);
  };

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[#f3f4f5] dark:bg-[#111418] text-slate-900 dark:text-slate-100">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-4 p-6 rounded-2xl border bg-white dark:bg-[#1b2027] border-[#e3e6ea] dark:border-[#2a3038]"
      >
        <div>
          <h1 className="text-xl font-bold">Choose a new password</h1>
          <p className="text-xs text-muted mt-1">Use at least 8 characters. Do not reuse your old password.</p>
        </div>

        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

        <div>
          <label htmlFor="new-password" className="block text-xs font-bold mb-1">New password</label>
          <input
            id="new-password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            className="glass-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          />
        </div>
        <div>
          <label htmlFor="confirm-password" className="block text-xs font-bold mb-1">Confirm new password</label>
          <input
            id="confirm-password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={confirmation}
            onChange={e => setConfirmation(e.target.value)}
            className="glass-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          />
        </div>

        <button type="submit" disabled={isBusy} className="btn btn-primary w-full">
          {isBusy ? 'Saving…' : 'Save New Password'}
        </button>
        <button type="button" onClick={() => void logout()} className="btn btn-secondary w-full">
          Cancel
        </button>
      </form>
    </main>
  );
};
