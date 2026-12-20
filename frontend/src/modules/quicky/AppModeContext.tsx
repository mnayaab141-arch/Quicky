import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export type AppMode = 'shop' | 'services';

interface AppModeContextValue {
  /** Null until the user picks Shop or Services in the current app session (resets on every fresh app entry). */
  appMode: AppMode | null;
  /** Choose initial mode from the entry screen and navigate to the matching experience. */
  chooseMode: (mode: AppMode) => void;
  /** Switch between Shop (goods) and Services modes at any time. */
  switchMode: (mode: AppMode) => void;
  /** Toggle between Shop and Services modes. */
  toggleMode: () => void;
}

const AppModeContext = createContext<AppModeContextValue | null>(null);

const EXEMPT_PATH_PREFIXES = [
  '/seller',
  '/city-admin',
  '/super-admin',
  '/delivery-partner',
  '/delivery',
  '/rider-status',
  '/admin',
  '/sign-in',
  '/signin',
  '/complete-profile',
];

export function isRouteExemptFromAppMode(pathname: string): boolean {
  return EXEMPT_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isServicesRoute(pathname: string): boolean {
  return pathname === '/services' || pathname === '/category/services';
}

export function AppModeProvider({ children }: { children: ReactNode }) {
  const [appMode, setAppMode] = useState<AppMode | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const chooseMode = useCallback(
    (mode: AppMode) => {
      setAppMode(mode);
      if (mode === 'services') {
        if (!isServicesRoute(location.pathname)) {
          navigate('/services', { replace: true });
        }
      } else {
        if (isServicesRoute(location.pathname)) {
          navigate('/', { replace: true });
        }
      }
    },
    [location.pathname, navigate],
  );

  const switchMode = useCallback(
    (mode: AppMode) => {
      setAppMode(mode);
      if (mode === 'services') {
        navigate('/services');
      } else {
        navigate('/');
      }
    },
    [navigate],
  );

  const toggleMode = useCallback(() => {
    switchMode(appMode === 'services' ? 'shop' : 'services');
  }, [appMode, switchMode]);

  const value = useMemo(
    () => ({ appMode, chooseMode, switchMode, toggleMode }),
    [appMode, chooseMode, switchMode, toggleMode],
  );

  return <AppModeContext.Provider value={value}>{children}</AppModeContext.Provider>;
}

export function useAppMode(): AppModeContextValue {
  const ctx = useContext(AppModeContext);
  if (!ctx) {
    throw new Error('useAppMode must be used within an AppModeProvider');
  }
  return ctx;
}
