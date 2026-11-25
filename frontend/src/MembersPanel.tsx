import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ApiError,
  listManagedUsers,
  register,
  resetManagedUserPassword,
  setManagedUserActive,
  type ManagedUser,
} from './api';
import { getMemberLoginLink, isHttpUrl } from './utils/memberLink';

type MemberForm = {
  username: string;
  email: string;
  password: string;
};

type OneTimeCredential = {
  username: string;
  password: string;
  loginLink: string;
};

const EMPTY_FORM: MemberForm = { username: '', email: '', password: '' };
const PASSWORD_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%_-';

function randomIndex(maximum: number): number {
  const limit = Math.floor(0x100000000 / maximum) * maximum;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % maximum;
}

function generateStrongPassword(): string {
  const groups = [
    'abcdefghijkmnopqrstuvwxyz',
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    '23456789',
    '!@#$%_-',
  ];
  const characters = groups.map((group) => group[randomIndex(group.length)]);
  while (characters.length < 24) {
    characters.push(PASSWORD_ALPHABET[randomIndex(PASSWORD_ALPHABET.length)]);
  }
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join('');
}

function explainError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return error instanceof Error ? error.message : 'The request could not be completed.';
  }
  if (error.status === 401) {
    return 'Your session expired. Please sign in again.';
  }
  if (error.status === 403) {
    return 'Only an administrator can manage member accounts.';
  }
  if (error.status === 409) {
    return 'That username or email is already in use.';
  }
  if (error.status === 422) {
    return error.message || 'Check the account details and password requirements.';
  }
  return error.message || 'The request could not be completed.';
}

export default function MembersPanel({ currentUsername }: { currentUsername: string }) {
  const reduceMotion = Boolean(useReducedMotion());
  const [members, setMembers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<MemberForm>(EMPTY_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [oneTimeCredential, setOneTimeCredential] = useState<OneTimeCredential | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [credentialsSaved, setCredentialsSaved] = useState(false);
  const [showTemporaryPassword, setShowTemporaryPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);
  const loginLinkInputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const attemptCloseRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let active = true;
    listManagedUsers()
      .then((result) => {
        if (active) setMembers(result);
      })
      .catch((requestError: unknown) => {
        if (active) setError(explainError(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const closeDialog = () => {
    setDialogOpen(false);
    setForm(EMPTY_FORM);
    setShowPassword(false);
    setOneTimeCredential(null);
    setCredentialsSaved(false);
    setCopyMessage('');
    setError('');
  };
  const attemptClose = () => {
    if (oneTimeCredential && !credentialsSaved) {
      if (!window.confirm('These credentials have not been marked as saved. Close and discard them anyway?')) {
        return;
      }
    } else if (!oneTimeCredential && (form.username || form.email || form.password)) {
      if (!window.confirm('Discard the member details you entered?')) {
        return;
      }
    }
    closeDialog();
  };
  attemptCloseRef.current = attemptClose;

  useEffect(() => {
    if (!dialogOpen) return;

    const bodyOverflow = document.body.style.overflow;
    const appRoot = document.getElementById('root');
    const wasInert = appRoot?.inert ?? false;
    document.body.style.overflow = 'hidden';
    if (appRoot && 'inert' in appRoot) appRoot.inert = true;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        attemptCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !modalRef.current) return;

      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        modalRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !modalRef.current.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !modalRef.current.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = bodyOverflow;
      if (appRoot && 'inert' in appRoot) appRoot.inert = wasInert;
      if (createButtonRef.current?.isConnected) createButtonRef.current.focus();
    };
  }, [dialogOpen]);

  useEffect(() => {
    if (!dialogOpen) return;
    (oneTimeCredential ? loginLinkInputRef.current : usernameInputRef.current)?.focus();
  }, [dialogOpen, Boolean(oneTimeCredential)]);

  const createMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!/^[A-Za-z0-9._-]+$/.test(form.username)) {
      setError('Username may contain letters, digits, dots, underscores, and hyphens only.');
      return;
    }
    setSubmitting(true);
    try {
      const enteredPassword = form.password;
      const created = await register(form.email, form.username, enteredPassword);
      setMembers((current) => [...current, created].sort((a, b) => a.id - b.id));
      setOneTimeCredential({
        username: created.username,
        password: created.temporary_password ?? enteredPassword,
        loginLink: getMemberLoginLink(),
      });
      setCredentialsSaved(false);
      setShowTemporaryPassword(false);
      setCopyMessage('');
      setForm(EMPTY_FORM);
    } catch (requestError) {
      setError(explainError(requestError));
    } finally {
      setSubmitting(false);
    }
  };

  const updateMemberStatus = async (member: ManagedUser) => {
    setBusyUserId(member.id);
    setError('');
    try {
      const updated = await setManagedUserActive(member.id, !member.is_active);
      setMembers((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (requestError) {
      setError(explainError(requestError));
    } finally {
      setBusyUserId(null);
    }
  };

  const resetPassword = async (member: ManagedUser) => {
    if (!window.confirm(`Reset the password for ${member.username}?`)) return;
    setBusyUserId(member.id);
    setError('');
    try {
      const result = await resetManagedUserPassword(member.id);
      setForm(EMPTY_FORM);
      setCopyMessage('');
      setOneTimeCredential({
        username: member.username,
        password: result.temporary_password,
        loginLink: getMemberLoginLink(),
      });
      setCredentialsSaved(false);
      setShowTemporaryPassword(false);
      setDialogOpen(true);
    } catch (requestError) {
      setError(explainError(requestError));
    } finally {
      setBusyUserId(null);
    }
  };

  const copyValue = async (value: string, label: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(value);
    } catch {
      const fallback = document.createElement('textarea');
      let copied = false;
      try {
        fallback.value = value;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        fallback.remove();
      }
      if (!copied) {
        setCopyMessage('Clipboard unavailable. Select and copy the value manually.');
        return;
      }
    }
    setCopyMessage(`${label} copied.`);
  };

  const loginLinkValid = oneTimeCredential ? isHttpUrl(oneTimeCredential.loginLink) : false;
  const inviteMessage = oneTimeCredential
    ? `IntelliStock access\nLogin: ${oneTimeCredential.loginLink}\nUsername: ${oneTimeCredential.username}\nTemporary password: ${oneTimeCredential.password}\nPlease change your password after your first login.`
    : '';

  return (
    <motion.section
      className="glass-panel"
      id="members"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="section-heading">
        <div>
          <span className="eyebrow">Account administration</span>
          <h2>Members</h2>
        </div>
        <button
          ref={createButtonRef}
          type="button"
          className="primary"
          onClick={() => {
            setError('');
            setForm(EMPTY_FORM);
            setOneTimeCredential(null);
            setCredentialsSaved(false);
            setDialogOpen(true);
          }}
        >
          Create member
        </button>
      </div>

      {error ? <p className="api-error-inline" role="alert">{error}</p> : null}
      {loading ? <p className="empty-state">Loading accounts…</p> : null}
      {!loading && members.length === 0 ? <p className="empty-state">No accounts are available.</p> : null}
      {members.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Username</th><th>Email</th><th>Role</th><th>Active</th><th>Created</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <td>{member.username}</td>
                  <td>{member.email}</td>
                  <td>{member.role}</td>
                  <td>{member.is_active ? 'Active' : 'Inactive'}</td>
                  <td>{new Date(member.created_at).toLocaleString()}</td>
                  <td>
                    <div className="button-row">
                      <button
                        type="button"
                        disabled={busyUserId === member.id || (member.username === currentUsername && member.is_active)}
                        title={member.username === currentUsername ? 'You cannot deactivate your own account.' : undefined}
                        onClick={() => void updateMemberStatus(member)}
                      >
                        {member.username === currentUsername && member.is_active
                          ? 'Cannot deactivate self'
                          : member.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        disabled={busyUserId === member.id}
                        onClick={() => void resetPassword(member)}
                      >
                        Reset password
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {dialogOpen ? createPortal(
        <motion.div
          className="modal-backdrop"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) attemptCloseRef.current();
          }}
        >
          <motion.div
            ref={modalRef}
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="member-dialog-title"
            tabIndex={-1}
            initial={reduceMotion ? false : { scale: 0.98 }}
            animate={{ scale: 1 }}
            onClick={(event) => event.stopPropagation()}
          >
              <div className="modal-header">
                <div>
                  <span className="eyebrow">Administrator only</span>
                  <h3 id="member-dialog-title">{oneTimeCredential ? 'Member access ready' : 'Create member account'}</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={Boolean(oneTimeCredential) && !credentialsSaved}
                  onClick={oneTimeCredential ? closeDialog : attemptClose}
                >
                  Close
                </button>
              </div>

              {error ? <p className="api-error-inline" role="alert">{error}</p> : null}
              {oneTimeCredential ? (
                <div className="member-credentials">
                  <p className="member-security-warning" role="alert">
                    This password is shown only once. Share it privately (not in a public chat or screenshot).
                  </p>
                  <label>
                    Member login link
                    <input
                      ref={loginLinkInputRef}
                      type="url"
                      value={oneTimeCredential.loginLink}
                      aria-invalid={!loginLinkValid}
                      onChange={(event) => setOneTimeCredential((current) => current
                        ? { ...current, loginLink: event.target.value }
                        : current)}
                    />
                  </label>
                  {!loginLinkValid ? <p className="api-error-inline" role="alert">Enter a valid http(s) login link.</p> : null}
                  <div className="button-row">
                    <button type="button" disabled={!loginLinkValid} onClick={() => void copyValue(oneTimeCredential.loginLink, 'Login link')}>
                      Copy link
                    </button>
                    <a
                      className="primary"
                      href={loginLinkValid ? oneTimeCredential.loginLink : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-disabled={!loginLinkValid}
                      onClick={(event) => { if (!loginLinkValid) event.preventDefault(); }}
                    >
                      Open in new tab
                    </a>
                  </div>
                  <p><strong>Username:</strong> {oneTimeCredential.username}</p>
                  <button type="button" onClick={() => void copyValue(oneTimeCredential.username, 'Username')}>
                    Copy username
                  </button>
                  <label>
                    Temporary password
                    <input type={showTemporaryPassword ? 'text' : 'password'} readOnly value={oneTimeCredential.password} />
                  </label>
                  <div className="button-row">
                    <button type="button" onClick={() => setShowTemporaryPassword((visible) => !visible)}>
                      {showTemporaryPassword ? 'Hide password' : 'Show password'}
                    </button>
                    <button type="button" onClick={() => void copyValue(oneTimeCredential.password, 'Password')}>
                      Copy password
                    </button>
                    <button type="button" onClick={() => void copyValue(inviteMessage, 'Invite message')}>
                      Copy invite message
                    </button>
                  </div>
                  <span className="member-role-badge">Member (STAFF)</span>
                  {copyMessage ? <p role="status">{copyMessage}</p> : null}
                  <label className="member-saved-checkbox">
                    <input
                      type="checkbox"
                      checked={credentialsSaved}
                      onChange={(event) => setCredentialsSaved(event.target.checked)}
                    />
                    I have saved these credentials
                  </label>
                  <button type="button" className="primary" disabled={!credentialsSaved} onClick={closeDialog}>
                    Close
                  </button>
                </div>
              ) : (
                <form className="member-create-form" onSubmit={(event) => void createMember(event)}>
                  <label>
                    Username
                    <input
                      autoComplete="off"
                      minLength={3}
                      maxLength={32}
                      value={form.username}
                      ref={usernameInputRef}
                      onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))}
                      required
                    />
                  </label>
                  <label>
                    Email
                    <input
                      type="email"
                      autoComplete="off"
                      maxLength={255}
                      value={form.email}
                      onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                      required
                    />
                  </label>
                  <label>
                    Initial password (at least 12 characters)
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={72}
                      value={form.password}
                      onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                      required
                    />
                  </label>
                  <div className="button-row">
                    <button type="button" onClick={() => setShowPassword((visible) => !visible)}>
                      {showPassword ? 'Hide password' : 'Show password'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((current) => ({ ...current, password: generateStrongPassword() }))}
                    >
                      Generate strong password
                    </button>
                    <button type="submit" className="primary" disabled={submitting}>
                      {submitting ? 'Creating member…' : 'Create member'}
                    </button>
                  </div>
                </form>
              )}
          </motion.div>
        </motion.div>,
        document.body,
      ) : null}
    </motion.section>
  );
}
