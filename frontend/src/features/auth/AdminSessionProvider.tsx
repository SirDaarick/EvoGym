import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AdminAuthClient,
  AdminAuthHttpError,
  AdminAuthReauthenticationRequired,
  type AdminPendingApproval,
  type AdminSessionCategory,
} from '../../api/adminAuthApi';
import { adminEntry } from './adminEntry';

export type AdminAuthStatus = 'restoring' | 'unauthenticated' | 'pendingapproval' | 'authenticated' | 'error';

export interface AdminSessionContextValue {
  status: AdminAuthStatus;
  approval: AdminPendingApproval | null;
  expiresAt: number | null;
  error: Error | null;
  signIn: (loginIdentifier: string, password: string, category?: AdminSessionCategory) => Promise<void>;
  pollApproval: () => Promise<void>;
  verifyTotpApproval: (code: string) => Promise<void>;
  cancelPendingApproval: () => void;
  logout: () => Promise<void>;
  /** Password typed in this page, handed over once so the authenticator setup does not ask for it again. */
  takeSignInPassword: () => string;
  request: (path: string, init?: RequestInit) => Promise<Response>;
}

const AdminSessionContext = createContext<AdminSessionContextValue | null>(null);

export interface AdminSessionProviderProps {
  client: AdminAuthClient;
  children: ReactNode;
}

export function AdminSessionProvider({ client, children }: AdminSessionProviderProps) {
  const [status, setStatus] = useState<AdminAuthStatus>('restoring');
  const [approval, setApproval] = useState<AdminPendingApproval | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const generation = useRef(0);
  const timer = useRef<number | null>(null);
  const signInPassword = useRef('');

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => {
    const current = ++generation.current;
    let active = true;
    setStatus('restoring');
    void client.restore().then(session => {
      if (!active || generation.current !== current) return;
      setApproval(null);
      setError(null);
      setExpiresAt(session?.expiresAt ?? null);
      if (!session) adminEntry.clear();
      setStatus(session ? 'authenticated' : 'unauthenticated');
    }).catch((reason: unknown) => {
      if (!active || generation.current !== current) return;
      adminEntry.clear(); // the login form is shown, so coming back needs the password
      client.clear();
      setApproval(null);
      setExpiresAt(null);
      setError(reason instanceof Error ? reason : new Error('No pudimos recuperar tu sesión.'));
      setStatus('error');
    });
    return () => {
      active = false;
      const disposedGeneration = ++generation.current;
      clearTimer();
      queueMicrotask(() => {
        if (generation.current === disposedGeneration) client.clear();
      });
    };
  }, [client, clearTimer]);

  useEffect(() => {
    if (status !== 'authenticated' || expiresAt === null) return;
    const current = generation.current;
    const delay = Math.max(0, expiresAt - Date.now() - 30_000);
    const renew = () => {
      if (generation.current !== current) return;
      // A computer that wakes up before its network must not lose the session: nothing is sent until it is back.
      if (!navigator.onLine) { window.addEventListener('online', renew, { once: true }); return; }
      void client.refresh().then(session => {
        if (generation.current !== current) return;
        setError(null);
        setExpiresAt(session.expiresAt);
      }).catch((reason: unknown) => {
        if (generation.current !== current) return;
        adminEntry.clear();
        client.clear();
        setApproval(null);
        setExpiresAt(null);
        setError(reason instanceof Error ? reason : new Error('Tu sesión terminó. Inicia sesión de nuevo.'));
        setStatus(reason instanceof AdminAuthHttpError && reason.status === 401 ? 'unauthenticated' : 'error');
      });
    };
    timer.current = window.setTimeout(renew, delay);
    return () => { clearTimer(); window.removeEventListener('online', renew); };
  }, [client, clearTimer, expiresAt, status]);

  const takeSignInPassword = useCallback(() => {
    const password = signInPassword.current;
    signInPassword.current = '';
    return password;
  }, []);

  const signIn = useCallback(async (loginIdentifier: string, password: string, category?: AdminSessionCategory) => {
    const current = ++generation.current;
    const hadSession = status === 'authenticated';
    signInPassword.current = '';
    clearTimer();
    setStatus('restoring');
    setApproval(null);
    setExpiresAt(null);
    setError(null);
    try {
      const result = await client.login(loginIdentifier, password, category);
      if (generation.current !== current) return;
      signInPassword.current = password;
      if (result.kind === 'pending') {
        setApproval(result);
        setStatus('pendingapproval');
      } else {
        adminEntry.mark();
        setApproval(null);
        setExpiresAt(result.expiresAt);
        setStatus('authenticated');
      }
    } catch (reason) {
      if (generation.current !== current) return;
      // A mistyped password must not drop the Admin session that reception was already relying on.
      const restored = hadSession ? await client.restore().catch(() => null) : null;
      if (generation.current !== current) return;
      setError(reason instanceof Error ? reason : new Error('No se pudo iniciar sesión.'));
      setExpiresAt(restored?.expiresAt ?? null);
      setStatus(restored ? 'authenticated' : 'error');
    }
  }, [client, clearTimer, status]);

  const pollApproval = useCallback(async () => {
    if (!approval) return;
    const current = ++generation.current;
    try {
      const result = await client.pollApproval(approval.approvalId, approval.pollToken);
      if (generation.current !== current) return;
      if (result.kind === 'pending') {
        setStatus('pendingapproval');
      } else {
        adminEntry.mark();
        setApproval(null);
        setError(null);
        setExpiresAt(result.expiresAt);
        setStatus('authenticated');
      }
    } catch (reason) {
      if (generation.current !== current) return;
      setError(reason instanceof Error ? reason : new Error('No pudimos revisar la autorización.'));
      setStatus('error');
    }
  }, [approval, client]);

  const verifyTotpApproval = useCallback(async (code: string) => {
    if (!approval) return;
    const current = ++generation.current;
    setError(null);
    try {
      const result = await client.verifyTotpApproval(approval.approvalId, approval.pollToken, code);
      if (generation.current !== current) return;
      adminEntry.mark();
      setApproval(null);
      setError(null);
      setExpiresAt(result.expiresAt);
      setStatus('authenticated');
    } catch (reason) {
      if (generation.current !== current) return;
      const failure = reason instanceof Error ? reason : new Error('El código de verificación no es válido.');
      setError(failure);
      setStatus('pendingapproval');
      throw failure;
    }
  }, [approval, client]);

  const clearLocalSession = useCallback(() => {
    generation.current += 1;
    signInPassword.current = '';
    adminEntry.clear();
    clearTimer();
    client.clear();
    setApproval(null);
    setExpiresAt(null);
    setError(null);
    setStatus('unauthenticated');
  }, [client, clearTimer]);

  const logout = useCallback(async () => {
    const current = ++generation.current;
    signInPassword.current = '';
    adminEntry.clear();
    clearTimer();
    client.clear();
    setApproval(null);
    setExpiresAt(null);
    setError(null);
    setStatus('restoring');
    try {
      await client.logout();
      if (generation.current === current) setStatus('unauthenticated');
    } catch (reason) {
      const failure = reason instanceof Error ? reason : new Error('No pudimos confirmar el cierre de sesión.');
      if (generation.current === current) {
        setError(failure);
        setStatus('error');
      }
      throw reason;
    }
  }, [client, clearTimer]);

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const current = generation.current;
    try {
      const response = await client.fetchAuthenticated(path, init);
      if (generation.current === current && !client.getAccessToken()) clearLocalSession();
      return response;
    } catch (reason) {
      if (generation.current === current && reason instanceof AdminAuthReauthenticationRequired) clearLocalSession();
      if (generation.current === current && !client.getAccessToken()) clearLocalSession();
      throw reason;
    }
  }, [client, clearLocalSession]);
  const value = useMemo(() => ({
    status, approval, expiresAt, error, signIn, pollApproval, verifyTotpApproval,
    cancelPendingApproval: clearLocalSession, logout, request, takeSignInPassword,
  }),
    [status, approval, expiresAt, error, signIn, pollApproval, verifyTotpApproval, clearLocalSession, logout, request, takeSignInPassword]);

  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>;
}

export function useAdminSession(): AdminSessionContextValue {
  const value = useContext(AdminSessionContext);
  if (!value) throw new Error('useAdminSession must be used within an AdminSessionProvider.');
  return value;
}

export function useOptionalAdminSession(): AdminSessionContextValue | null {
  return useContext(AdminSessionContext);
}
