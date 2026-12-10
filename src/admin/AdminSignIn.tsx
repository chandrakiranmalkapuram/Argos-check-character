import React, { useState } from 'react';
import { signInWithPassword } from '../voiceConfusion/service.ts';
import { isSupabaseConfigured } from '../voiceConfusion/supabaseClient.ts';
import { PasswordField } from './PasswordField.tsx';
import { ShelfPair } from './ShelfPair.tsx';

export const AdminSignIn: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsBusy(true);
    // On success the auth listener in App swaps this screen for the review page
    const res = await signInWithPassword(email, password);
    setIsBusy(false);
    if (!res.success) setError(res.error || 'Could not sign in. Try again.');
  };

  return (
    <div className="admin-signin">
      <div className="admin-signin-form">
        <h1 className="admin-title">Admin sign in</h1>
        <p className="admin-lead">Only admins need to sign in. Everyone else can use the site and report mix-ups without an account.</p>

        {!isSupabaseConfigured && (
          <p className="admin-message admin-message--info">
            Demo mode: no database is connected. Use <strong>admin@stockroom.test</strong> with any password.
          </p>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <label htmlFor="admin-email" className="admin-field-label">Email</label>
          <input
            id="admin-email"
            type="email"
            className="vc-input"
            autoComplete="username"
            value={email}
            onChange={e => setEmail(e.target.value)}
            required
          />
          <PasswordField id="admin-password" label="Password" value={password} onChange={setPassword} autoComplete="current-password" />

          {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}

          <button type="submit" className="vc-btn vc-btn-primary admin-submit" disabled={isBusy}>
            {isBusy ? 'Please wait…' : 'Sign in'}
          </button>
        </form>
      </div>

      {/* What the job is, shown with the thing being reviewed */}
      <div className="admin-signin-aside" aria-hidden="true">
        <ShelfPair voiced="S2GH" found="21GH" />
        <p>Each report says which code the headset took and where the item really was. You decide if it goes live.</p>
      </div>
    </div>
  );
};
