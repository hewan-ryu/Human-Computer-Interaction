/** 대화 목록의 메시지 종류 (DESIGN.md 5-5): 내 말풍선, Bloex 질문 카드, 진행 표시, 결과 카드, 일반 안내 */
import { useState, type ReactNode } from 'react';
import type { Starter, ViewItem } from '../../api/convert';
import { BloexMark } from '../../components/BloexLogo';
import { Feature } from '../../components/Feature';
import { isOn } from '../../features';
import styles from './Write.module.css';
import { t } from '../../i18n';

const DONE_LABEL: Record<string, string> = { '읽는 중': '읽었어요', '글에 반영하는 중': '반영했어요' };

export type Handlers = {
  onSkip: () => void;
  onUndo: (key: string) => void;
  busy: boolean;
  /** 시작 방법별 첫 메시지 아래 내용 (힌트 단어, 메모 목록, 떠올리기 질문) */
  renderStarter?: (s: Starter) => ReactNode;
  /** 시작 방법별 첫 메시지 옆 작은 버튼 (떠올리기 질문 새로고침) */
  renderStarterAction?: (s: Starter) => ReactNode;
};

export function ChatItem({ item, h }: { item: ViewItem; h: Handlers }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className={styles.userWrap}>
          {(item.target || item.tag) && <span className={styles.userTag}>{item.target ?? item.tag}</span>}
          <div className={styles.userBubble}>{item.text}</div>
        </div>
      );
    case 'question':
      return <QuestionCard item={item} h={h} />;
    case 'note':
      return (
        <div className={styles.bot}>
          <span role="img" aria-label="Bloex" className={styles.botName}><BloexMark className={styles.botMark} /></span>
          <p className={styles.bubble}>{item.text}</p>
        </div>
      );
    case 'result':
      return (
        <div className={styles.result}>
          <span>{item.text}</span>
          {item.canUndo && (
            <Feature name="undo">
              <button type="button" className={styles.linkBtn} disabled={h.busy} onClick={() => h.onUndo(item.key)}>
                {t('되돌리기')}
              </button>
            </Feature>
          )}
        </div>
      );
    case 'progress':
      return <Progress item={item} />;
  }
}

function QuestionCard({ item, h }: { item: Extract<ViewItem, { kind: 'question' }>; h: Handlers }) {
  const [open, setOpen] = useState(false); // 질문 이유는 눌러야 펼쳐진다
  const showReason = item.last && !!item.reason && isOn('questionReason');
  return (
    <div className={item.last ? styles.botLast : styles.bot}>
      {item.lead && <p className={styles.lead}>{item.lead}</p>}
      <span role="img" aria-label="Bloex" className={styles.botName}><BloexMark className={styles.botMark} /></span>
      {/* 마지막 질문만 세이지 테두리 + [질문 이유][건너뛰기] */}
      <div className={item.last ? styles.cardLast : styles.bubble}>
        {item.starter && item.last && h.renderStarterAction?.(item.starter) ? (
          <div className={styles.cardTextRow}>
            <p className={styles.cardText}>{item.text}</p>
            {h.renderStarterAction(item.starter)}
          </div>
        ) : (
          <p className={styles.cardText}>{item.text}</p>
        )}
        {item.sub && <p className={styles.cardSub}>{item.sub}</p>}
        {item.starter && item.last && h.renderStarter?.(item.starter)}
        {showReason && open && <p className={styles.reason}>{item.reason}</p>}
      </div>
      {item.last && !item.starter && (
        // 힌트 단어는 백엔드가 주지 않아서 줄을 숨긴다 (questionHints 꺼짐)
        <div className={styles.cardBtns}>
          {showReason && (
            <button type="button" aria-pressed={open} className={open ? styles.miniOn : styles.mini} onClick={() => setOpen(!open)}>
              {t('질문 이유')}
            </button>
          )}
          <Feature name="skipQuestion">
            <button type="button" className={styles.mini} disabled={h.busy} onClick={h.onSkip}>
              {t('건너뛰기')}
            </button>
          </Feature>
        </div>
      )}
    </div>
  );
}

function Progress({ item }: { item: Extract<ViewItem, { kind: 'progress' }> }) {
  if (!isOn('progressStream')) {
    return (
      <div className={styles.progress} role="status">
        <span className={styles.step}>
          <span className={styles.spinner} aria-hidden="true" />
          {t('Bloex가 쓰는 중…')}
        </span>
        {item.slow && <span className={styles.slow}>{t('조금 오래 걸리고 있어요')}</span>}
      </div>
    );
  }
  return (
    <div className={styles.progress} role="status">
      <div className={styles.steps}>
        {item.steps.map((s, i) =>
          i > item.current ? null : (
            <span key={s} className={styles.step}>
              {i > 0 && (
                <span aria-hidden="true" className={styles.stepDot}>
                  ·
                </span>
              )}
              {i < item.current ? (
                t(DONE_LABEL[s] ?? '끝났어요')
              ) : (
                <>
                  <span className={styles.spinner} aria-hidden="true" />
                  {t(s)}
                </>
              )}
            </span>
          ),
        )}
      </div>
      {item.slow && (
        <span className={styles.slow}>
          {item.verySlow ? t('평소보다 오래 걸리고 있어요. 조금만 더 기다려 주세요') : t('조금 오래 걸리고 있어요')}
        </span>
      )}
    </div>
  );
}
