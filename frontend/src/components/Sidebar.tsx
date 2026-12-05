/**
 * 공통 사이드바 (design/DESIGN.md 4-1, 시안 Sidebar.dc.html).
 * 메뉴 순서는 홈 → 글쓰기 → 분석 → 내 글 → 메모 → 프로필 (홈 화면이 첫 채팅창 → 분석 대시보드 순이라서).
 * 기본은 접힘(아이콘만 72px), 맨 위 버튼으로 펼침(240px: 이름 + 임시저장 글 3개 + 언어·로그아웃).
 * 펼침 상태는 브라우저에 저장하고, 글쓰기 대화(/write/:id)에서는 늘 접는다. 좁은 화면에서는 하단 탭바.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { listSessions } from '../api/sessions';
import type { SessionSummary } from '../api/types';
import { t, useLang } from '../i18n';
import { useAuth } from '../lib/auth';
import { doneIds, savedMarks } from '../lib/postMeta';
import { readJSON, writeJSON } from '../lib/storage';
import { BloexMark, BloexWordmark } from './BloexLogo';
import { Icon } from './Icon';
import styles from './Sidebar.module.css';

type Item = { id: string; label: string; to: string; icon: Parameters<typeof Icon>[0]['name'] };
const ITEMS: Item[] = [
  { id: 'home', label: '홈', to: '/', icon: 'home' },
  { id: 'write', label: '글쓰기', to: '/write', icon: 'write' },
  { id: 'insight', label: '분석', to: '/#insight', icon: 'insight' },
  { id: 'posts', label: '내 글', to: '/posts', icon: 'posts' },
  { id: 'memo', label: '메모', to: '/memo', icon: 'memo' },
  { id: 'profile', label: '프로필', to: '/profile', icon: 'person' },
];

function activeId(pathname: string, hash: string): string {
  if (pathname === '/') return hash === '#insight' ? 'insight' : 'home';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/memo')) return 'memo';
  if (pathname.startsWith('/posts')) return 'posts';
  if (pathname.startsWith('/write')) return 'write';
  return '';
}

export function Sidebar() {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [lang, setLang] = useLang();
  const inSession = /^\/write\/(?!new$)[^/]+$/.test(pathname);
  const [saved, setSaved] = useState(() => readJSON<boolean>('sidebarOpen', false));
  const [openHere, setOpenHere] = useState(false); // 글쓰기 대화에서 잠깐 펼친 경우 (저장하지 않음)
  const open = inSession ? openHere : saved;
  const active = activeId(pathname, hash);

  useEffect(() => setOpenHere(false), [pathname]);

  const toggle = () => {
    if (inSession) return setOpenHere(!openHere);
    setSaved(!saved);
    writeJSON('sidebarOpen', !saved);
  };

  // 임시저장 글 최근 3개 (펼쳤을 때만 불러온다)
  const [drafts, setDrafts] = useState<SessionSummary[]>([]);
  const userKey = String(user?.id ?? '');
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    const bump = () => setSavedTick((n) => n + 1);
    window.addEventListener('drafts-change', bump);
    return () => window.removeEventListener('drafts-change', bump);
  }, []);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const done = new Set(doneIds(userKey));
    const saved = savedMarks(userKey); // [임시저장]한 글만
    listSessions()
      .then(
        (r) =>
          alive &&
          setDrafts(
            r.sessions
              .filter((s) => saved[s.id] && !done.has(s.id))
              .sort((a, b) => saved[b.id].at.localeCompare(saved[a.id].at))
              .slice(0, 3),
          ),
      )
      .catch(() => alive && setDrafts([]));
    return () => {
      alive = false;
    };
  }, [open, pathname, userKey, savedTick]);

  return (
    <nav aria-label={t('주요 메뉴')} className={open ? styles.navOpen : styles.nav}>
      <div className={styles.top}>
        {open && (
          <Link to="/" className={styles.logo}>
            <BloexWordmark />
          </Link>
        )}
        {/* 접힌 상태: 버튼 자리에 마크만. 올리거나 포커스하면 펼치기 아이콘으로 바뀐다 */}
        <button type="button" className={open ? styles.toggle : styles.toggleMark} onClick={toggle} aria-expanded={open} aria-label={open ? t('메뉴 접기') : t('메뉴 펼치기')}>
          {!open && <BloexMark className={styles.markIcon} />}
          <Icon name="panel" size={20} strokeWidth={1.8} className={open ? undefined : styles.panelIcon} />
        </button>
      </div>

      <div className={styles.items}>
        {ITEMS.map((it) => (
          <Link
            key={it.id}
            to={it.to}
            title={t(it.label)}
            aria-label={t(it.label)}
            aria-current={active === it.id ? 'page' : undefined}
            className={active === it.id ? styles.itemOn : styles.item}
          >
            <Icon name={it.icon} size={22} strokeWidth={1.8} />
            <span className={styles.label}>{t(it.label)}</span>
          </Link>
        ))}
      </div>

      {open && (
        <>
          <div className={styles.drafts}>
            {drafts.map((d) => (
              <Link key={d.id} to={`/write/${d.id}`} className={styles.draft}>
                {d.title || t('제목 없는 글')}
              </Link>
            ))}
          </div>

          <div className={styles.bottom}>
            <button type="button" className={styles.lang} onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} aria-label={t('언어 바꾸기')}>
              <span className={lang === 'ko' ? styles.langOn : undefined}>한국어</span>
              <span aria-hidden="true">|</span>
              <span className={lang === 'en' ? styles.langOn : undefined}>English</span>
            </button>
            <button
              type="button"
              className={styles.logout}
              onClick={async () => {
                await logout().catch(() => {});
                navigate('/login', { replace: true });
              }}
            >
              {t('로그아웃')}
            </button>
          </div>
        </>
      )}
    </nav>
  );
}
