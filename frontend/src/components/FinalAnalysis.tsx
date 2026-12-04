import { useEffect, useState } from 'react';
import { getFinalAnalysis, startFinalAnalysis, type FinalAnalysisResult } from '../api/sessions';
import type { BackendArticle } from '../api/types';
import { t } from '../i18n';
import styles from './FinalAnalysis.module.css';

/** onSettled: 분석이 끝나면(성공이든 실패든) 한 번 알린다. 완성 화면이 그때까지 "마무리하는 중" 패널을 띄운다. */
type Props = { id: string; article: BackendArticle; onSettled?: () => void };
export function FinalAnalysis({ id, article, onSettled }: Props) {
  const [feedback, setFeedback] = useState<FinalAnalysisResult | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!loading) onSettled?.();
  }, [loading, onSettled]);
  // 추천 제목을 확정해도 기존 평가를 유지하고, 본문이 바뀔 때만 다시 조회한다.
  const revision = JSON.stringify(article.blocks.map(b => b.text));
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setFeedback(null); setLoading(true);
    const apply = (result: FinalAnalysisResult) => {
      if (!alive) return;
      if (result.status === 'ready') {
        setFeedback(result); setLoading(false);
      } else if (result.status === 'running' && attempts++ < 150) {
        timer = setTimeout(() => { void poll(); }, 1000);
      } else {
        setLoading(false);
      }
    };
    const poll = async () => {
      try { apply(await getFinalAnalysis(id)); }
      catch { if (alive) setLoading(false); }
    };
    void startFinalAnalysis(id).then(apply).catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; clearTimeout(timer); };
  }, [id, revision]);
  return <section className={styles.feedback} aria-label={t('완성 글 분석')} aria-live="polite">
    {loading ? <p role="status">{t('완성된 글의 특성을 살펴보고 있어요…')}</p> : !feedback ?
      <p role="status">{t('글은 저장됐어요. 현재 분석 결과를 표시할 수 없어요.')}</p> : <>
        {/* 박스 1: 글의 장점 + 보완할 점 */}
        <div className={styles.card}>
          <h3>{t('글의 장점')}</h3>
          <h4>{t('차별성 장점')}</h4>
          <p>{feedback.differentiation_strength ?? t('전하고 싶은 내용을 한 편의 글로 정리해 독자와 나눌 수 있는 바탕을 만들었어요.')}</p>
          <h4>{t('경험성 장점')}</h4>
          <p>{feedback.experiential_strength ?? t('글로 남긴 내용은 나중에 다시 돌아보며 기억과 생각을 정리하는 데 도움이 될 수 있어요.')}</p>
          {feedback.improvement && <div className={styles.improvement}>
            <h3>{t('보완할 점')}</h3><p>{feedback.improvement}</p>
          </div>}
        </div>
        {/* 박스 2: 글 유형 (장소 · 음식을 가로로) */}
        {feedback.classification && <div className={styles.card}>
          <h3>{t('글 유형')}</h3>
          <dl className={styles.types}>
            <div><dt>{t('장소 유형')}</dt><dd>{t(feedback.classification.where)}</dd></div>
            <div><dt>{t('음식 유형')}</dt><dd>{feedback.classification.what.map(value => t(value)).join(', ')}</dd></div>
          </dl>
        </div>}
      </>}
  </section>;
}
