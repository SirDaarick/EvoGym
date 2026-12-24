import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { queryClient as defaultQueryClient } from '../../app/queryClient';
import { AdminAuthClient } from '../../api/adminAuthApi';
import {
  authorizeReceptionStation, changeProfileInitialPin, enterEmployeeProfile, getAdminProfileChoices, getPairedProfileChoices, logoutEmployeeProfileSession, logoutProfileAccess, OFFLINE_SESSION_PREFIX, ProfileAccessApiError,
  pairWithCode, type AuthorizedDevice, type PairedProfileChoices, type ProfileEntryOutcome, type ProfileEntrySession, type ProfileIdentityChoice,
} from '../../api/profileAccessApi';
import { adminEntry } from './adminEntry';
import { AdminSessionProvider, useAdminSession } from './AdminSessionProvider';
import { getReceptionConfig } from '../../api/receptionApi';
import { openLocalDb } from '../../offline/db';
import { renewOfflineGrant, suspendOfflineGrant, verifyOfflineKey } from '../../offline/offlineKey';
import { isOnlineHint } from '../../offline/connectivity';
import { classifyRequest, isAllowedOffline, OnlineOnlyError } from '../../offline/capabilities';

export type OperatingPrincipal =
  | { kind: 'admin'; identity: ProfileIdentityChoice }
  | { kind: 'employee'; identity: ProfileIdentityChoice; branch: ProfileIdentityChoice['branch_profiles'][number]; session: ProfileEntrySession };

interface ProductAccessValue {
  loading: boolean;
  identities: ProfileIdentityChoice[];
  currentIdentityId: string | null;
  principal: OperatingPrincipal | null;
  /** What an Admin authorized this browser to be; `null` when it was never authorized. */
  device: AuthorizedDevice | null;
  canUnlinkPairedDevice: boolean;
  /** Reception asks for the PIN again. Kept here so that navigating cannot drop it; only an accepted PIN clears it. */
  locked: boolean;
  lock(): void;
  error: string;
  request(path: string, init?: RequestInit): Promise<Response>;
  reload(): Promise<void>;
  pair(code: string): Promise<void>;
  enter(identity: ProfileIdentityChoice, branch: ProfileIdentityChoice['branch_profiles'][number], pin: string): Promise<ProfileEntryOutcome | undefined>;
  changeInitialPin(identity: ProfileIdentityChoice, branch: ProfileIdentityChoice['branch_profiles'][number], currentPin: string, newPin: string): Promise<void>;
  authorizeStation(branchId: string): Promise<void>;
  leaveProfile(): Promise<void>;
  unlinkPairedDevice(): Promise<void>;
  exit(): Promise<void>;
}

const ProductAccessContext = createContext<ProductAccessValue | null>(null);

function safeMessage(reason: unknown): string {
  if (reason instanceof Error && reason.message === 'An API origin is required for Admin authentication.') {
    return 'El acceso no está configurado. Contacta a tu administrador.';
  }
  return 'No se pudo completar el acceso. Revisa tu conexión e intenta de nuevo.';
}

function ProductAccessState({ children, apiOrigin, fetchImpl, queryClient }: { children: ReactNode; apiOrigin?: string; fetchImpl?: typeof fetch; queryClient: QueryClient }) {
  const admin = useAdminSession();
  const [loading, setLoading] = useState(true);
  const [identities, setIdentities] = useState<ProfileIdentityChoice[]>([]);
  const [currentIdentityId, setCurrentIdentityId] = useState<string | null>(null);
  const [device, setDevice] = useState<AuthorizedDevice | null>(null);
  // Only an Admin may take a computer out of reception.
  const canUnlinkPairedDevice = device?.kind === 'phone' && identities.some(identity => identity.kind === 'employee');
  const [principal, setPrincipal] = useState<OperatingPrincipal | null>(null);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const lock = useCallback(() => setLocked(true), []);
  const generation = useRef(0);
  const mounted = useRef(true);
  const exitInFlight = useRef<Promise<void> | null>(null);
  const unlinkInFlight = useRef<Promise<void> | null>(null);
  const cleanupTokens = useRef(new Set<string>());
  const suppressAutomaticDiscovery = useRef(false);
  const previousAdminStatus = useRef(admin.status);

  const cleanupPendingSessions = useCallback(async () => {
    let complete = true;
    for (const token of [...cleanupTokens.current]) {
      try {
        await logoutEmployeeProfileSession(token, { apiOrigin, fetchImpl });
        cleanupTokens.current.delete(token);
      } catch {
        complete = false;
      }
    }
    return complete;
  }, [apiOrigin, fetchImpl]);

  // Cache isolation: any change of the active principal (sign-in, profile switch,
  // leaveProfile, sign-out, session expiry) drops cached data. The employee access
  // token is deliberately NOT part of the key: rotating the token of the same
  // principal must not wipe the cache. Runs in a layout effect so it precedes the
  // passive effects (fetch starts) of children mounting in the same commit; inactive
  // queries are removed and active ones are reset and refetched so no observer stays pending.
  const principalKey = principal ? `${principal.kind}:${principal.identity.id}:${principal.kind === 'employee' ? principal.branch.profile_id : ''}` : '';
  const previousPrincipalKey = useRef(principalKey);
  useLayoutEffect(() => {
    if (previousPrincipalKey.current === principalKey) return;
    previousPrincipalKey.current = principalKey;
    queryClient.removeQueries({ type: 'inactive' });
    void queryClient.resetQueries({ type: 'active' });
  }, [principalKey, queryClient]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1; }; }, []);

  const showPaired = useCallback((paired: PairedProfileChoices) => {
    setDevice(paired.device);
    setIdentities(paired.identities);
    setCurrentIdentityId(null);
  }, []);

  const reload = useCallback(async () => {
    if (admin.status === 'restoring') return;
    const current = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const paired = await getPairedProfileChoices({ apiOrigin, fetchImpl });
      if (!mounted.current || generation.current !== current) return;
      if (admin.status !== 'authenticated') {
        showPaired(paired);
        setPrincipal(null);
        return;
      }
      if (paired.device && !adminEntry.isMarked()) {
        // Left open on an authorized device: end it. The status change runs this discovery again.
        await admin.logout();
        return;
      }
      const choices = await getAdminProfileChoices(admin.request);
      if (!mounted.current || generation.current !== current) return;
      setDevice(paired.device);
      setIdentities(choices.identities);
      setCurrentIdentityId(choices.currentIdentityId);
      const own = choices.identities.find(identity => identity.kind === 'admin' && identity.id === choices.currentIdentityId);
      setPrincipal(own && adminEntry.isMarked() ? { kind: 'admin', identity: own } : null);
    } catch (reason) {
      if (!mounted.current || generation.current !== current) return;
      setIdentities([]);
      setDevice(null);
      setCurrentIdentityId(null);
      setPrincipal(null);
      setError(safeMessage(reason));
    } finally {
      if (mounted.current && generation.current === current) setLoading(false);
    }
  }, [admin.logout, admin.request, admin.status, apiOrigin, fetchImpl, showPaired]);

  const request = useCallback(async (path: string, init?: RequestInit) => {
    if (!principal) throw new Error('Elige un perfil para continuar.');
    const cmd = classifyRequest(init?.method || 'GET', path);
    if (cmd && !isAllowedOffline(cmd) && typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new OnlineOnlyError(cmd);
    }
    if (principal.kind === 'admin') return admin.request(path, init);
    const { apiOrigin: origin } = getReceptionConfig();
    let response: Response;
    try {
      response = await (fetchImpl ?? globalThis.fetch.bind(globalThis))(`${origin}${path}`, {
        ...init,
        headers: {
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${principal.session.accessToken}`,
          ...init?.headers,
        },
      });
    } catch {
      throw new Error('No se pudo completar la solicitud. Revisa tu conexión e intenta de nuevo.');
    }
    if (response.status === 401 && principal.session.accessToken.startsWith(OFFLINE_SESSION_PREFIX)) {
      // The connection is back and this session only existed on this device: the server must check the PIN.
      setPrincipal(null);
      setError('Volvió la conexión. Ingresa tu PIN de nuevo para continuar.');
    }
    return response;
  }, [admin.request, fetchImpl, principal]);

  useEffect(() => {
    const previous = previousAdminStatus.current;
    previousAdminStatus.current = admin.status;
    if (exitInFlight.current) return;
    if (suppressAutomaticDiscovery.current) {
      if (admin.status !== 'authenticated' || previous === 'authenticated') return;
      suppressAutomaticDiscovery.current = false;
    }
    void reload();
  }, [admin.status, reload]);

  useEffect(() => {
    if (principal?.kind !== 'employee') return;
    const rawDelay = principal.session.expiresAt - Date.now();
    if (rawDelay <= 0) {
      setPrincipal(null);
      setError('Tu sesión venció. Ingresa tu PIN de nuevo para continuar.');
      return;
    }
    // Browser setTimeout overflows 32-bit signed integer (> 24.8 days) and fires immediately
    if (rawDelay > 2147483647) return;
    const timer = window.setTimeout(() => {
      if (!mounted.current) return;
      ++generation.current;
      setPrincipal(null);
      setError('Tu sesión venció. Ingresa tu PIN de nuevo para continuar.');
    }, rawDelay);
    return () => window.clearTimeout(timer);
  }, [principal]);

  const pair = useCallback(async (code: string) => {
    const current = ++generation.current;
    setError(''); setLoading(true);
    try {
      await pairWithCode(code, { apiOrigin, fetchImpl });
      const choices = await getPairedProfileChoices({ apiOrigin, fetchImpl });
      if (!mounted.current || generation.current !== current) return;
      showPaired(choices); setPrincipal(null);
    } catch (reason) {
      if (mounted.current && generation.current === current) setError(safeMessage(reason));
      throw reason;
    } finally {
      if (mounted.current && generation.current === current) setLoading(false);
    }
  }, [apiOrigin, fetchImpl, showPaired]);

  const enter = useCallback(async (identity: ProfileIdentityChoice, branch: ProfileIdentityChoice['branch_profiles'][number], pin: string): Promise<ProfileEntryOutcome | undefined> => {
    if (identity.kind !== 'employee') throw new ProfileAccessApiError();
    if (!(await cleanupPendingSessions())) {
      setError('No se pudo cerrar la sesión anterior. Intenta de nuevo antes de entrar.');
      throw new ProfileAccessApiError();
    }
    const current = ++generation.current;
    setError(''); setLoading(true);
    try {
      // Without internet `pin` is the longer offline key, which never travels to the server.
      if (!isOnlineHint()) throw new TypeError('offline');
      const outcome = await enterEmployeeProfile({ identityId: identity.id, profileId: branch.profile_id, branchId: branch.branch_id, pin,
        adminRequest: admin.status === 'authenticated' ? admin.request : undefined }, { apiOrigin, fetchImpl });
      if (outcome.kind === 'setup_required') {
        if (!mounted.current || generation.current !== current) return undefined;
        return outcome;
      }
      if (!mounted.current || generation.current !== current) {
        try { await logoutEmployeeProfileSession(outcome.accessToken, { apiOrigin, fetchImpl }); }
        catch {
          cleanupTokens.current.add(outcome.accessToken);
          if (mounted.current) setError('No se pudo cerrar la sesión anterior. Intenta de nuevo antes de continuar.');
        }
        return;
      }
      renewOfflineGrant(openLocalDb(), identity.id).catch(() => {});
      setPrincipal({ kind: 'employee', identity, branch, session: outcome });
      setLocked(false);
      if (principal?.kind === 'employee') {
        // Unlocking opens a new session; drop the one it replaces (a station already did it on the server).
        const replaced = principal.session.accessToken;
        logoutEmployeeProfileSession(replaced, { apiOrigin, fetchImpl }).catch(() => { cleanupTokens.current.add(replaced); });
      }
      return outcome;
    } catch (reason) {
      if (!isOnlineHint()) {
        try {
          const offlineRes = await verifyOfflineKey(openLocalDb(), identity.id, pin);
          if (offlineRes.success) {
            // Unlocking during an outage keeps the live server session, so work goes on when the connection returns.
            const held = principal?.kind === 'employee' && principal.identity.id === identity.id
              && principal.branch.profile_id === branch.profile_id ? principal.session : null;
            const offlineSession: ProfileEntrySession = held ?? {
              accessToken: `${OFFLINE_SESSION_PREFIX}${identity.id}`,
              expiresAt: offlineRes.expiresAt,
              purpose: 'employee_profile',
              identityId: identity.id,
              profileId: branch.profile_id,
              branchId: branch.branch_id,
            };
            if (mounted.current && generation.current === current) {
              setPrincipal({ kind: 'employee', identity, branch, session: offlineSession });
              setLocked(false);
            }
            return offlineSession;
          } else {
            const msg = offlineRes.error === 'locked'
              ? 'Clave bloqueada por demasiados intentos. Entra con tu PIN cuando vuelva el internet.'
              : offlineRes.error === 'expired'
              ? 'Tu clave sin internet venció. Entra con tu PIN cuando vuelva la conexión.'
              : offlineRes.error === 'not_enrolled'
              ? 'Todavía no creas tu clave sin internet en este equipo.'
              : `Clave incorrecta (${offlineRes.remainingAttempts} intentos restantes).`;
            if (mounted.current && generation.current === current) setError(msg);
            throw new Error(msg);
          }
        } catch (offlineErr) {
          if (mounted.current && generation.current === current) setError((offlineErr as Error).message || safeMessage(reason));
          throw offlineErr;
        }
      }
      // The server refused this PIN, so the offline key must not work either.
      if (reason instanceof ProfileAccessApiError && reason.status === 401) suspendOfflineGrant(openLocalDb(), identity.id).catch(() => {});
      if (mounted.current && generation.current === current) setError(safeMessage(reason));
      throw reason;
    } finally {
      if (mounted.current && generation.current === current) setLoading(false);
    }
  }, [admin.request, admin.status, apiOrigin, cleanupPendingSessions, fetchImpl, principal]);

  const changeInitialPin = useCallback(async (identity: ProfileIdentityChoice, branch: ProfileIdentityChoice['branch_profiles'][number], currentPin: string, newPin: string) => {
    if (identity.kind !== 'employee') throw new ProfileAccessApiError();
    const current = ++generation.current;
    setError(''); setLoading(true);
    try {
      await changeProfileInitialPin({ identityId: identity.id, profileId: branch.profile_id, branchId: branch.branch_id,
        pin: currentPin, newPin, adminRequest: admin.status === 'authenticated' ? admin.request : undefined }, { apiOrigin, fetchImpl });
      if (!mounted.current || generation.current !== current) return;
    } catch (reason) {
      if (mounted.current && generation.current === current) setError(safeMessage(reason));
      throw reason;
    } finally {
      if (mounted.current && generation.current === current) setLoading(false);
    }
  }, [admin.request, admin.status, apiOrigin, fetchImpl]);

  const leaveProfile = useCallback(async () => {
    if (exitInFlight.current) return exitInFlight.current;
    const currentPrincipal = principal;
    const current = ++generation.current;
    suppressAutomaticDiscovery.current = true;
    adminEntry.clear();
    setLoading(true); setError(''); setPrincipal(null);
    const flight = (async () => {
      try {
        const pendingCleanupComplete = await cleanupPendingSessions();
        if (currentPrincipal?.kind === 'employee') {
          try { await logoutEmployeeProfileSession(currentPrincipal.session.accessToken, { apiOrigin, fetchImpl }); }
          catch {
            cleanupTokens.current.add(currentPrincipal.session.accessToken);
            throw new ProfileAccessApiError();
          }
        }
        if (!pendingCleanupComplete) throw new ProfileAccessApiError();
        if (!mounted.current || generation.current !== current) return;
        await reload();
      } catch (reason) {
        if (mounted.current && generation.current === current) {
          setError('No se pudo confirmar el cierre de la sesión. Intenta de nuevo antes de continuar.');
          setLoading(false);
        }
        throw reason;
      }
    })();
    exitInFlight.current = flight;
    try { await flight; }
    finally { if (exitInFlight.current === flight) exitInFlight.current = null; }
  }, [apiOrigin, cleanupPendingSessions, fetchImpl, principal, reload]);

  const unlinkPairedDevice = useCallback(() => {
    if (unlinkInFlight.current) return unlinkInFlight.current;
    if (!canUnlinkPairedDevice && (principal?.kind !== 'employee' || principal.session.purpose !== 'phone')) {
      return Promise.reject(new ProfileAccessApiError());
    }
    const current = ++generation.current;
    setLoading(true); setError('');
    const flight = (async () => {
      try {
        await logoutProfileAccess({ apiOrigin, fetchImpl });
        openLocalDb().offline_credentials.clear().catch(() => {});
        if (!mounted.current) return;
        // Invalidate any choice discovery started while the revocation was in flight.
        ++generation.current;
        suppressAutomaticDiscovery.current = true;
        setDevice(null);
        setPrincipal(null); setIdentities([]); setCurrentIdentityId(null); setLoading(false);
      } catch (reason) {
        if (mounted.current && generation.current === current) {
          setError('No se pudo desvincular el dispositivo. Intenta de nuevo.');
          setLoading(false);
        }
        throw reason;
      }
    })();
    unlinkInFlight.current = flight;
    void flight.finally(() => {
      if (unlinkInFlight.current === flight) unlinkInFlight.current = null;
    }).catch(() => undefined);
    return flight;
  }, [apiOrigin, canUnlinkPairedDevice, fetchImpl, principal]);

  const exit = useCallback(() => {
    if (exitInFlight.current) return exitInFlight.current;
    const current = ++generation.current;
    suppressAutomaticDiscovery.current = true;
    setLoading(true); setError(''); setPrincipal(null); setDevice(null); setIdentities([]); setCurrentIdentityId(null);
    const flight = (async () => {
      let failure: unknown = (await cleanupPendingSessions()) ? undefined : new ProfileAccessApiError();
      if (admin.status === 'authenticated' || admin.status === 'error' || admin.status === 'pendingapproval') {
        try { await admin.logout(); } catch (reason) { failure = reason; }
      }
      try {
        const choices = await getPairedProfileChoices({ apiOrigin, fetchImpl });
        if (mounted.current && generation.current === current) showPaired(choices);
      } catch (reason) {
        if (!(reason instanceof ProfileAccessApiError && reason.status === 401)) failure ??= reason;
      }
      if (!mounted.current || generation.current !== current) return;
      setError(failure ? 'No se pudo confirmar el cierre de la sesión. Intenta de nuevo antes de continuar.' : '');
      setLoading(false);
      if (failure) throw new Error('No se pudo confirmar el cierre de la sesión. Intenta de nuevo antes de continuar.');
    })();
    exitInFlight.current = flight;
    void flight.finally(() => {
      if (exitInFlight.current === flight) exitInFlight.current = null;
    }).catch(() => undefined);
    return flight;
  }, [admin, apiOrigin, cleanupPendingSessions, fetchImpl, showPaired]);

  const authorizeStation = useCallback(async (branchId: string) => {
    if (admin.status !== 'authenticated') throw new ProfileAccessApiError(401);
    await authorizeReceptionStation(admin.request, branchId);
    // The server already ended this Admin session; the computer is reception from here on.
    await exit();
  }, [admin.request, admin.status, exit]);

  const value = useMemo(() => ({ loading, identities, currentIdentityId, principal, device, canUnlinkPairedDevice, locked, lock, error, request, reload, pair, enter, changeInitialPin, authorizeStation, leaveProfile, unlinkPairedDevice, exit }),
    [loading, identities, currentIdentityId, principal, device, canUnlinkPairedDevice, locked, lock, error, request, reload, pair, enter, changeInitialPin, authorizeStation, leaveProfile, unlinkPairedDevice, exit]);
  return <ProductAccessContext.Provider value={value}>{children}</ProductAccessContext.Provider>;
}

export function ProductAccessProvider({ children, apiOrigin, client, fetchImpl, queryClient = defaultQueryClient }: {
  children: ReactNode; apiOrigin?: string; client?: AdminAuthClient; fetchImpl?: typeof fetch; queryClient?: QueryClient;
}) {
  const [created] = useState(() => {
    if (client) return { value: client, error: '' };
    try { return { value: new AdminAuthClient({ apiOrigin }), error: '' }; }
    catch { return { value: null, error: 'El acceso no está configurado. Contacta a tu administrador.' }; }
  });
  if (!created.value) return <main role="alert">{created.error}</main>;
  return <AdminSessionProvider client={created.value}>
    <ProductAccessState apiOrigin={apiOrigin} fetchImpl={fetchImpl} queryClient={queryClient}>{children}</ProductAccessState>
  </AdminSessionProvider>;
}

export function useProductAccess(): ProductAccessValue {
  const value = useContext(ProductAccessContext);
  if (!value) throw new Error('useProductAccess must be used within ProductAccessProvider.');
  return value;
}
