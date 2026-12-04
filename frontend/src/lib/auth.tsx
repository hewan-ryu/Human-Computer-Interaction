/** 작업 공간의 비밀 토큰은 현재 탭에만 보관한다. 이전 기록은 블로그 ID + 비밀번호 4자리로 다시 연다 (features/entry). */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import * as authApi from '../api/auth';
import { ApiError, setToken, setUnauthorizedHandler } from '../api/client';
import type { AuthResponse, User } from '../api/types';
import type { EntryState } from '../features/entry/service';
import { readJSON, removeKey, writeJSON } from './storage';

type AuthValue = {
  user: User | null; guest: boolean; ready: boolean; entry: EntryState | null;
  accept: (result: AuthResponse & { entry: EntryState }) => void;
  updateEntry: (entry: EntryState) => void;
  logout: () => Promise<void>;
  restoreError: string; restore: () => Promise<void>;
};
const AuthContext = createContext<AuthValue | null>(null);
const KEY = 'entry-session';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [entry, setEntry] = useState<EntryState | null>(null);
  const updateEntry = useCallback((next: EntryState) => setEntry(previous => previous ? next : previous), []);
  const [ready, setReady] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const clear = useCallback(() => {
    removeKey(KEY, 'session'); setToken(null); setUser(null); setEntry(null); setRestoreError('');
  }, []);
  const restore = useCallback(async () => {
    setRestoreError(''); setReady(false);
    const saved = readJSON<{ token: string } | null>(KEY, null, 'session');
    if (!saved) { setReady(true); return; }
    setToken(saved.token);
    try { const r = await authApi.me(); setUser(r.user); setEntry(r.entry); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) clear();
      else setRestoreError(t('작업 세션을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.'));
    } finally { setReady(true); }
  }, [clear]);
  useEffect(() => {
    removeKey('auth', 'local'); removeKey('auth', 'session');
    setUnauthorizedHandler(clear);
    void restore();
    return () => setUnauthorizedHandler(null);
  }, [clear, restore]);
  const accept = useCallback((r: AuthResponse & { entry: EntryState }) => {
    writeJSON(KEY, { token: r.token }, 'session');
    setToken(r.token); setUser(r.user); setEntry(r.entry);
  }, []);
  const value = useMemo<AuthValue>(() => ({
    // 게스트 = 블로그 ID 없이 들어온 사람. ID를 넣었지만 글이 부족해 기본 문체를 고른 사람은 게스트가 아니다
    user, entry, ready, restoreError, restore, guest: entry?.source === 'default' && !entry.blog_id && !user?.blog_url, accept, updateEntry,
    logout: async () => { try { await authApi.logout(); } finally { clear(); } },
  }), [user, entry, ready, restoreError, restore, accept, clear]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth는 AuthProvider 안에서만 쓸 수 있어요');
  return value;
}
