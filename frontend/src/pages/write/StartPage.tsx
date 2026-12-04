/**
 * 글쓰기 첫 화면 "어떻게 시작할까요?" (DESIGN.md 5-3).
 * 맨 위 이어 쓰기 바 한 줄 → 시작 방법 카드 3개 (아이콘 + 제목 + 설명 + 화살표).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listMemos } from '../../api/memos';
import type { Memo } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { savedAgo } from '../../lib/date';
import { usePosts } from '../../lib/posts';
import ui from '../../components/ui.module.css';
import styles from './Start.module.css';
import { t } from '../../i18n';

type Card = { to: string | null; icon: 'pin' | 'memo' | 'question'; tone: string; title: string; text: string };

export function StartPage() {
  const { user } = useAuth();
  const { posts } = usePosts(String(user?.id ?? ''));
  const [memos, setMemos] = useState<Memo[] | null>(null);
  useEffect(() => {
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, []);

  const noMemo = memos !== null && memos.length === 0;
  const latest = (posts ?? []).find((p) => p.status === 'draft');

  const cards: Card[] = [
    { to: '/write/new?start=free', icon: 'pin', tone: styles.toneGreen, title: '쓰고 싶은 내용이 있어요', text: t('생각나는 대로 적으면, Bloex가 빠진 부분을 물어봐요') },
    {
      to: noMemo ? null : '/write/new?start=memo',
      icon: 'memo',
      tone: styles.toneSand,
      title: '메모에서 고를래요',
      text: noMemo ? t('메모가 아직 없어요') : t('남겨 둔 메모 중 하나로 시작해요'),
    },
    { to: '/write/new?start=idle', icon: 'question', tone: styles.toneLilac, title: '아직 못 정했어요', text: t('떠올리기 쉬운 질문부터 같이 시작해요') },
  ];

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div aria-hidden="true" className={ui.blobLow} />
      <div className={`${ui.columnFull} ${styles.column}`}>
        <div className={styles.hero}>
          <h1 className={ui.title}>{t('어떻게 시작할까요?')}</h1>
          <p className={styles.heroSub}>{t('하나만 고르면 바로 Bloex와 이야기를 시작해요.')}</p>
        </div>

        {latest && (
          <Link to={`/write/${latest.id}`} className={styles.resume}>
            <span aria-hidden="true" className={styles.resumeIcon}>
              <Icon name="write" size={16} strokeWidth={1.8} />
            </span>
            <b>{t('이어서 쓸래요')}</b>
            <span className={styles.resumeTitle}>
              {latest.title || t('제목 없는 글')} · {savedAgo(latest.updatedAt)}
            </span>
            <Icon name="arrow" size={18} />
          </Link>
        )}

        <div className={styles.cards}>
          {cards.map((c) => {
            const body = (
              <>
                {/* 위: 아이콘(왼쪽) · 화살표(오른쪽), 아래: 제목 · 설명 */}
                <span className={styles.cardTop}>
                  <span aria-hidden="true" className={`${styles.icon} ${c.tone}`}>
                    <Icon name={c.icon} size={20} strokeWidth={1.8} />
                  </span>
                  <Icon name="arrow" size={18} />
                </span>
                <span className={styles.cardBottom}>
                  <b>{t(c.title)}</b>
                  <span className={styles.cardText}>{c.text}</span>
                </span>
              </>
            );
            return c.to ? (
              <Link key={c.title} to={c.to} className={styles.card}>
                {body}
              </Link>
            ) : (
              <div key={c.title} className={`${styles.card} ${styles.cardOff}`} aria-disabled="true">
                {body}
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
