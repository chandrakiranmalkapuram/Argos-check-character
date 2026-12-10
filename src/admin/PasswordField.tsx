import React, { useState } from 'react';

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
}

export const PasswordField: React.FC<PasswordFieldProps> = ({ id, label, value, onChange, autoComplete }) => {
  const [isVisible, setIsVisible] = useState(false);
  return (
    <>
      <label htmlFor={id} className="admin-field-label">{label}</label>
      <div className="admin-password">
        <input
          id={id}
          type={isVisible ? 'text' : 'password'}
          className="vc-input"
          autoComplete={autoComplete}
          value={value}
          onChange={e => onChange(e.target.value)}
          required
        />
        <button
          type="button"
          className="admin-password-toggle"
          aria-label={isVisible ? 'Hide password' : 'Show password'}
          onClick={() => setIsVisible(v => !v)}
        >
          {isVisible ? 'Hide' : 'Show'}
        </button>
      </div>
    </>
  );
};
