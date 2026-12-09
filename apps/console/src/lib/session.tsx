import {
  roleHasPermission,
  type MembershipSummary,
  type Permission,
  type SessionUser,
} from '@dinegrid/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError } from './api';

export type Me = {
  user: SessionUser;
  session: { expiresAt: number };
  activeTenantId: string | null;
  memberships: MembershipSummary[];
};

type SessionState = {
  me: Me | null;
  loading: boolean;
  /** true after an explicit sign-out (no "return to" page on the sign-in screen). */
  signedOut: boolean;
  /** The membership of the active restaurant, if any. */
  active: MembershipSummary | null;
  refresh: () => Promise<Me | null>;
  signOut: () => Promise<void>;
  can: (permission: Permission) => boolean;
  isSuperAdmin: boolean;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await api.get<Me>('/auth/me');
      setMe(next);
      setSignedOut(false);
      return next;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        return null;
      }
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => setLoading(false));
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setSignedOut(true);
    setMe(null);
  }, []);

  const value = useMemo<SessionState>(() => {
    const active = me?.memberships.find((m) => m.tenantId === me.activeTenantId) ?? null;
    return {
      me,
      loading,
      signedOut,
      active,
      refresh,
      signOut,
      can: (permission) => (active ? roleHasPermission(active.role, permission) : false),
      isSuperAdmin: me?.user.platformRole === 'super_admin',
    };
  }, [me, loading, signedOut, refresh, signOut]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession() outside SessionProvider');
  return value;
}
