import { useState, useEffect, useCallback, useRef } from 'react';
import { ApiError } from './api';

export function displayError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return error.message;
    const summary = `${error.message}${error.code ? ` (${error.code})` : ''}`;
    const details = Object.entries(error.fields ?? {})
      .flatMap(([field, messages]) => messages.map((message) => `${field}: ${message}`))
      .join('; ');
    return details ? `${summary}: ${details}` : summary;
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

const EMPTY_DEPENDENCIES: unknown[] = [];

export function useLoad<T>(load: () => Promise<T>, dependencies: unknown[] = EMPTY_DEPENDENCIES): {
  data: T | null;
  error: string;
  loading: boolean;
  reload: (showLoading?: boolean) => Promise<void>;
  setData: (data: T) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const inFlightRef = useRef(false);
  const reload = useCallback(async (showLoading = true) => {
    if (!showLoading && inFlightRef.current) return;
    inFlightRef.current = true;
    if (showLoading) setLoading(true);
    setError('');
    try {
      setData(await load());
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      inFlightRef.current = false;
      if (showLoading) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}

export function useRefreshOnFocus(reload: (showLoading?: boolean) => Promise<void>, intervalMs = 30_000): void {
  const lastTriggeredRef = useRef(Date.now());
  useEffect(() => {
    const refresh = (minGapMs = 0) => {
      if (document.hidden) return;
      const now = Date.now();
      if (minGapMs > 0 && now - lastTriggeredRef.current < minGapMs) return;
      lastTriggeredRef.current = now;
      void reload(false);
    };
    const timer = window.setInterval(() => refresh(0), intervalMs);
    const onFocusOrVisible = () => refresh(10_000);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [reload, intervalMs]);
}
