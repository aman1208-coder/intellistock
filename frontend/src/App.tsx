import { useEffect, useState } from 'react';
import Dashboard from './Dashboard';
import ChangePassword from './ChangePassword';
import Login from './Login';
import SolarSystem from './SolarSystem';
import { clearToken, getToken } from './api';
import type { UserRole } from './api';

const USERNAME_STORAGE_KEY = 'intellistock_username';
const ROLE_STORAGE_KEY = 'intellistock_role';
const PASSWORD_CHANGE_STORAGE_KEY = 'intellistock_must_change_password';

function readStoredRole(): UserRole {
  const role = localStorage.getItem(ROLE_STORAGE_KEY);
  return role === 'ADMIN' || role === 'WAREHOUSE_MANAGER' ? role : 'STAFF';
}

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(Boolean(getToken()));
  const [username, setUsername] = useState(() => localStorage.getItem(USERNAME_STORAGE_KEY) ?? 'Signed-in user');
  const [role, setRole] = useState<UserRole>(readStoredRole);
  const [mustChangePassword, setMustChangePassword] = useState(
    () => localStorage.getItem(PASSWORD_CHANGE_STORAGE_KEY) === 'true',
  );

  useEffect(() => {
    const handleLogout = () => {
      setIsAuthenticated(false);
      setUsername('');
      localStorage.removeItem(USERNAME_STORAGE_KEY);
      localStorage.removeItem(ROLE_STORAGE_KEY);
      localStorage.removeItem(PASSWORD_CHANGE_STORAGE_KEY);
      setRole('STAFF');
      setMustChangePassword(false);
    };
    const handlePasswordChangeRequired = () => {
      localStorage.setItem(PASSWORD_CHANGE_STORAGE_KEY, 'true');
      setMustChangePassword(true);
    };

    window.addEventListener('intellistock:logout', handleLogout);
    window.addEventListener('intellistock:password-change-required', handlePasswordChangeRequired);
    return () => {
      window.removeEventListener('intellistock:logout', handleLogout);
      window.removeEventListener('intellistock:password-change-required', handlePasswordChangeRequired);
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    const landingSection = role === 'ADMIN' ? 'banker' : role === 'WAREHOUSE_MANAGER' ? 'forecast' : 'overview';
    window.location.hash = landingSection;
  }, [isAuthenticated, role]);

  const handleLogout = () => {
    clearToken();
    localStorage.removeItem(USERNAME_STORAGE_KEY);
    localStorage.removeItem(ROLE_STORAGE_KEY);
    localStorage.removeItem(PASSWORD_CHANGE_STORAGE_KEY);
    setIsAuthenticated(false);
    setUsername('');
    setRole('STAFF');
    setMustChangePassword(false);
    window.dispatchEvent(new Event('intellistock:logout'));
  };

  return (
    <div className="app-shell">
      <SolarSystem />
      <div className="app-layer">
        {isAuthenticated && mustChangePassword ? (
          <ChangePassword
            onLogout={handleLogout}
            onChanged={() => {
              localStorage.removeItem(PASSWORD_CHANGE_STORAGE_KEY);
              setMustChangePassword(false);
            }}
          />
        ) : isAuthenticated ? (
          <Dashboard username={username || 'Signed-in user'} role={role} onLogout={handleLogout} />
        ) : (
          <Login
            onDone={(signedInUsername, signedInRole, needsPasswordChange) => {
              localStorage.setItem(USERNAME_STORAGE_KEY, signedInUsername);
              localStorage.setItem(ROLE_STORAGE_KEY, signedInRole);
              if (needsPasswordChange) {
                localStorage.setItem(PASSWORD_CHANGE_STORAGE_KEY, 'true');
              } else {
                localStorage.removeItem(PASSWORD_CHANGE_STORAGE_KEY);
              }
              setUsername(signedInUsername);
              setRole(signedInRole);
              setMustChangePassword(needsPasswordChange);
              setIsAuthenticated(true);
            }}
          />
        )}
      </div>
    </div>
  );
}
