import { useState } from 'react';
import type { FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ApiError, changePassword } from './api';
import BrandMark from './components/BrandMark';
import './polish.css';

export default function ChangePassword({
  onChanged,
  onLogout,
}: {
  onChanged: () => void;
  onLogout: () => void;
}) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const calm = Boolean(useReducedMotion());

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (form.newPassword !== form.confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    if (form.newPassword === form.currentPassword) {
      setError('Choose a new password different from your temporary password.');
      return;
    }

    setBusy(true);
    try {
      await changePassword(form.currentPassword, form.newPassword);
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      onChanged();
    } catch (requestError) {
      setError(requestError instanceof ApiError
        ? requestError.message
        : requestError instanceof Error ? requestError.message : 'The password could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="lg-page">
      <motion.section
        className="lg-card"
        initial={calm ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="lg-pitch">
          <div className="lg-brand">
            <BrandMark size={44} />
            <div><small>ACCOUNT SECURITY</small><h1>IntelliStock</h1></div>
          </div>
          <p>Your administrator provided a temporary password. Change it before continuing.</p>
        </div>

        <form className="lg-form" onSubmit={(event) => void submit(event)}>
          <small>FIRST SIGN-IN REQUIRED</small>
          <h2>Change your password</h2>
          <label htmlFor="current-password">Current password</label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={(event) => setForm((current) => ({ ...current, currentPassword: event.target.value }))}
            required
          />
          <label htmlFor="new-password">New password (at least 12 characters)</label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={72}
            value={form.newPassword}
            onChange={(event) => setForm((current) => ({ ...current, newPassword: event.target.value }))}
            required
          />
          <label htmlFor="confirm-password">Confirm new password</label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={72}
            value={form.confirmPassword}
            onChange={(event) => setForm((current) => ({ ...current, confirmPassword: event.target.value }))}
            required
          />
          {error ? <p className="lg-error" role="alert">{error}</p> : null}
          <button className="lg-primary" disabled={busy}>
            {busy ? 'Updating password…' : 'Update password'}
          </button>
          <button type="button" className="lg-ghost" onClick={onLogout} disabled={busy}>
            Sign out
          </button>
        </form>
      </motion.section>
    </main>
  );
}
