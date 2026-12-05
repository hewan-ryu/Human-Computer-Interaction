/** 오른쪽 칸: Bloex 대화창 (DESIGN.md 5-5 "오른쪽: 대화창", 시안 design/Write.dc.html) */
import { useEffect, useRef } from 'react';
import { BloexMark } from '../../components/BloexLogo';
import { Feature } from '../../components/Feature';
import { ChatItem, type Handlers } from './ChatItems';
import { Composer } from './Composer';
import { PhotoQuestionCard } from './Photos';
import type { WriteSession } from './useWriteSession';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  ws: WriteSession;
  width: number;
  onSend: () => void;
  renderStarter?: Handlers['renderStarter'];
  renderStarterAction?: Handlers['renderStarterAction'];
  startPlaceholder?: string;
};

export function ChatPane({ ws, width, onSend, renderStarter, renderStarterAction, startPlaceholder }: Props) {
  const state = ws.state!;
  const paused = state.finished;
  const logRef = useRef<HTMLDivElement>(null);

  // 새 메시지가 오면 맨 아래로
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ws.timeline.length, ws.failure, ws.pending?.slow, ws.pending?.current]);

  return (
    <section aria-label={t('Bloex 대화')} className={styles.chat} style={{ flex: `0 0 ${width}px` }}>
      <div className={styles.chatHead}>
        <div className={styles.chatHeadLeft}>
          <span aria-hidden="true" className={styles.avatar}>
            <BloexMark className={styles.avatarMark} />
          </span>
          <span className={styles.chatName}>
            <strong>Bloex</strong>
            {/* 질문 중일 때는 상태 문구를 두지 않는다. 멈췄을 때만 알려 준다 */}
            {paused && (
              <span className={styles.statusPaused}>
                {state.finish_reason === 'complete' ? t('글 완성') : t('질문 멈춤 · 부탁만 들어요')}
              </span>
            )}
          </span>
        </div>
        {/* [질문 멈추기]는 뺐다. 질문이 끝난 뒤(글 완성 · 질문 다 함)에만 [질문 다시 받기]를 보여 준다 */}
        {paused && (
          <Feature name="pauseQuestions">
            <button type="button" className={styles.pill} disabled={ws.busy} onClick={() => void ws.resume()}>
              {t('질문 다시 받기')}
            </button>
          </Feature>
        )}
      </div>

      <div role="log" ref={logRef} className={styles.log}>
        {ws.timeline.map((item) => (
          <ChatItem key={item.key} item={item} h={{ onSkip: () => void ws.skip(), onUndo: ws.undo, busy: ws.busy, renderStarter, renderStarterAction }} />
        ))}
        {paused && (state.photo_questions ?? []).some((q) => q.status === 'open') && (
          <div className={styles.photoQList}>
            <p className={styles.photoQHead}>{t('글에 못 넣은 사진이 있어요. 그때 이야기를 들려주면 사진과 함께 넣을게요.')}</p>
            {(state.photo_questions ?? [])
              .filter((q) => q.status === 'open')
              .map((q) => (
                <PhotoQuestionCard
                  key={q.photo_id}
                  q={q}
                  busy={ws.photoQBusy === q.photo_id}
                  onAnswer={(a) => ws.answerPhoto(q.photo_id, a)}
                  onSkip={() => ws.skipPhoto(q.photo_id)}
                />
              ))}
          </div>
        )}
        {ws.failure && (
          <div className={styles.failure} role="alert">
            <span>{ws.failure.message}</span>
            <button type="button" className={styles.linkBtn} onClick={ws.failure.retry}>
              {t('다시 보내기')}
            </button>
          </div>
        )}
      </div>

      <Composer
        value={ws.input}
        onChange={ws.setInput}
        onSend={onSend}
        busy={ws.busy}
        paused={paused}
        startPlaceholder={startPlaceholder}
        onPickPhotos={(files) => void ws.uploadPhotos(files)}
        uploading={ws.uploading}
      />
    </section>
  );
}
