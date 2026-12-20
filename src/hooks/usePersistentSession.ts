import { useEffect } from 'react';
import { accessTokenNeedsRefresh, ACCESS_TOKEN_STORAGE_KEY, AUTH_TOKEN_STORAGE, getStoredAccessToken, readStoredUser, USER_STORAGE_KEY } from '../lib/auth';
import { backendApi, type AuthUser } from '../lib/backendApi';

export function usePersistentSession(onUserChanged: (user: AuthUser | null) => void) {
  useEffect(() => {
    const renew = () => {
      const token = getStoredAccessToken();
      if (readStoredUser() && (!token || accessTokenNeedsRefresh(token))) {
        // A temporary network failure must not discard a valid saved login.
        void backendApi.refresh().catch(() => {});
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === ACCESS_TOKEN_STORAGE_KEY || event.key === null) {
        // Drop this tab's legacy copy, especially after logout in another tab.
        AUTH_TOKEN_STORAGE.removeItem(ACCESS_TOKEN_STORAGE_KEY);
      }
      if (event.key === USER_STORAGE_KEY || event.key === null) onUserChanged(readStoredUser());
    };
    const onVisible = () => { if (!document.hidden) renew(); };
    renew();
    const interval = window.setInterval(onVisible, 30_000);
    window.addEventListener('focus', renew);
    window.addEventListener('online', renew);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', renew);
      window.removeEventListener('online', renew);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onUserChanged]);
}
