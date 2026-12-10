import React, { useState } from 'react';
import { changePassword, MIN_PASSWORD_LENGTH } from '../voiceConfusion/service.ts';
import { PasswordField } from './PasswordField.tsx';

/** Sets the signed-in admin's password. */
export const ChangePasswordForm: React.FC<{ email: string }> = ({ email }) => {
  const [password, setPassword] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setIsBusy(true);
    const res = await changePassword(password);
    setIsBusy(false);
    if (res.success) setPassword('');
    setMessage(
      res.success
        ? { ok: true, text: 'Password changed.' }
        : { ok: false, text: res.error || 'The password was not changed. Try again.' }
    );
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      {/* Lets password managers save the new password against the right account */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <PasswordField id="new-password" label="New password" value={password} onChange={setPassword} autoComplete="new-password" />
      <p className="admin-hint">At least {MIN_PASSWORD_LENGTH} characters.</p>
      {message && (
        <p className={`admin-message ${message.ok ? 'admin-message--ok' : 'admin-message--error'}`} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
      <button type="submit" className="vc-btn vc-btn-primary admin-submit" disabled={isBusy}>
        {isBusy ? 'Please wait…' : 'Save password'}
      </button>
    </form>
  );
};
