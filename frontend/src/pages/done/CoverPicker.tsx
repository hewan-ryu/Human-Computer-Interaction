/**
 * 완성 화면의 대표 사진 추천: 글에 들어간 사진 중 썸네일로 쓸 한 장과 이유.
 * 글·사진이 바뀌면 다시 묻는다 (서버가 그대로면 저장된 추천을 돌려준다). 다른 사진을 눌러 직접 고를 수 있다.
 * 서버가 Bloex 추천 사진(recommended_id)을 기억한다: 직접 골랐어도 그 사진이면 "Bloex 추천"이 뜬다.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { chooseCover, recommendCover } from '../../api/photos';
import type { SessionState } from '../../api/types';
import { usePhotoUrl } from '../../lib/photoUrl';
import { t } from '../../i18n';
import styles from './Done.module.css';

type Props = { sessionId: string; state: SessionState; onState: (s: SessionState) => void; disabled?: boolean };

export function CoverPicker({ sessionId, state, onState, disabled }: Props) {
  const placed = [...new Set(state.article.blocks.flatMap((b) => (b.kind === 'image' ? b.image_ids ?? [] : [])))];
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const cover = state.cover && placed.includes(state.cover.photo_id) ? state.cover : null;
  const isBloexPick = !!cover && (cover.chosen_by === 'bloex' || cover.photo_id === cover.recommended_id);
  // 글 내용·사진이 바뀔 때만 다시 묻는다
  const revision = JSON.stringify([state.article.title, state.article.blocks.map((b) => b.text), placed]);

  useEffect(() => {
    if (disabled || placed.length === 0) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    recommendCover(sessionId)
      .then((r) => alive && onState(r.state))
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision이 글·사진을 대신한다
  }, [sessionId, revision, disabled]);

  if (placed.length === 0) return null;

  const dialog = useRef<HTMLDialogElement>(null);
  const pick = async (photoId: string) => {
    if (saving) return;
    if (photoId === cover?.photo_id) return dialog.current?.close();
    setSaving(photoId);
    try {
      onState((await chooseCover(sessionId, photoId)).state);
      dialog.current?.close();
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };

  // 다른 후보(추천 순) 먼저, 그다음 글에 들어간 나머지 사진
  const others = cover ? [...cover.alternatives, ...placed].filter((id, i, xs) => id !== cover.photo_id && placed.includes(id) && xs.indexOf(id) === i) : [];

  return (
    <section className={styles.cover} aria-label={t('대표 사진 추천')}>
      <h3 className={styles.panelLabel}>{t('대표 사진 추천')}</h3>
      {!cover ? (
        <p className={styles.coverNote} role="status">
          {failed && !loading && !disabled ? t('대표 사진을 고르지 못했어요.') : t('썸네일로 쓸 사진을 고르는 중…')}
        </p>
      ) : (
        <>
          {/* 대표 사진(크게) + 오른쪽 [대표 사진 바꾸기] 패널: 누르면 창이 떠서 사진을 고른다 */}
          <div className={styles.coverBody}>
            <div className={styles.coverMain}>
              <CoverThumb id={cover.photo_id} size="full" />
              <span className={styles.coverBadge}>{isBloexPick ? t('Bloex 추천') : t('직접 고름')}</span>
            </div>
            {others.length > 0 && (
              <button type="button" className={styles.coverChange} onClick={() => dialog.current?.showModal()} disabled={disabled} aria-haspopup="dialog">
                <span className={styles.coverStack} aria-hidden="true">
                  {others.slice(0, 3).map((pid) => (
                    <span key={pid} className={styles.coverStackItem}>
                      <CoverThumb id={pid} size="thumb" />
                    </span>
                  ))}
                </span>
                <span className={styles.coverChangeText}>{t('대표 사진 바꾸기')}</span>
                <span className={styles.coverChangeSub}>{t('다른 사진 {n}장', { n: others.length })}</span>
              </button>
            )}
          </div>
          <dialog ref={dialog} className={styles.coverDialog} aria-labelledby={`cover-dialog-${sessionId}`}>
            <div className={styles.guideHeader}>
              <h2 id={`cover-dialog-${sessionId}`}>{t('대표 사진 고르기')}</h2>
              <button type="button" className={styles.dialogClose} onClick={() => dialog.current?.close()} aria-label={t('닫기')} title={t('닫기')}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className={styles.coverGrid}>
              {[cover.photo_id, ...others].map((pid) => {
                const current = pid === cover.photo_id;
                return (
                  <button
                    key={pid}
                    type="button"
                    className={current ? `${styles.coverOption} ${styles.coverOptionOn}` : styles.coverOption}
                    onClick={() => void pick(pid)}
                    disabled={!!saving}
                    aria-pressed={current}
                    aria-label={current ? t('지금 대표 사진') : t('이 사진을 대표 사진으로')}
                  >
                    <CoverThumb id={pid} size="thumb" />
                    {(current || pid === cover.recommended_id) && (
                      <span className={styles.coverOptionTag}>
                        {current && <Icon name="check" size={12} strokeWidth={2.6} />}
                        {current ? t('지금 대표') : t('Bloex 추천')}
                      </span>
                    )}
                    {saving === pid && <span className={styles.coverSaving} />}
                  </button>
                );
              })}
            </div>
          </dialog>
          {cover.reason && <p className={styles.coverNote}>{cover.reason}</p>}
          {failed && <p className={styles.coverHint}>{t('대표 사진을 바꾸지 못했어요. 다시 눌러 주세요.')}</p>}
        </>
      )}
    </section>
  );
}

function CoverThumb({ id, size }: { id: string; size: 'thumb' | 'full' }) {
  const url = usePhotoUrl(id, size);
  return url ? <img src={url} alt={t('올린 사진')} /> : <div className={styles.photoLoading} aria-label={t('올린 사진')} />;
}
