/** 2-2 대화하며 쓰는 중 (/write/:id). 왼쪽 글 + 손잡이 + 오른쪽 대화창 (DESIGN.md 5-5) */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import type { Starter } from '../../api/convert';
import { deleteMemo, listMemos } from '../../api/memos';
import { isImageBlock, type Memo } from '../../api/types';
import { Feature } from '../../components/Feature';
import { ConfirmPanel } from '../../components/Panel';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { shortDate } from '../../lib/date';
import { articleSig, markDone, markSaved, savedMarks, saveStartMeta, startMeta } from '../../lib/postMeta';
import { readJSON, writeJSON } from '../../lib/storage';
import { ArticlePane } from './ArticlePane';
import { ChatPane } from './ChatPane';
import { useWriteSession } from './useWriteSession';
import ui from '../../components/ui.module.css';
import styles from './Write.module.css';
import { t } from '../../i18n';

const CHAT_MIN = 440;
const ARTICLE_MIN = 420; // 손잡이를 왼쪽 끝까지 끌어도 글 칸은 이만큼 남긴다
const SPLITTER = 12;
/** 대화창 너비: 최소 440px, 최대는 화면에서 글 칸 최소 너비를 뺀 만큼 */
const clampTo = (main: number) => (w: number) => Math.min(Math.max(CHAT_MIN, main - ARTICLE_MIN - SPLITTER), Math.max(CHAT_MIN, Math.round(w)));

/** 1-3 떠올리기 질문 (DESIGN.md 5-4). 3개씩 보여 주고 [다른 질문]을 누르면 다음 3개로 넘어간다 (12개를 다 돌면 처음부터). */
const IDLE_PROMPTS: { q: string; follow: string }[] = [
  { q: '최근에 줄 서서 먹은 곳이 있나요?', follow: '좋아요! 줄 서서 먹은 그곳 이야기를 들려주세요. 어디였는지, 뭘 먹었는지부터 편하게요.' },
  { q: '누군가에게 추천하고 싶은 가게가 있나요?', follow: '좋아요! 추천하고 싶은 그 가게는 어디예요? 무엇을 추천하고 싶은지도 같이 들려주세요.' },
  { q: '이번 주에 사진 찍어 둔 음식이 있나요?', follow: '좋아요! 사진 속 음식은 무엇이었고, 어디서 먹었는지 들려주세요.' },
  { q: '비 오는 날이나 추운 날 생각나서 먹은 음식이 있나요?', follow: '좋아요! 그날 무엇이 생각났고, 어디서 먹었는지 들려주세요.' },
  { q: '야식으로 먹은 것 중 괜찮았던 게 있나요?', follow: '좋아요! 어떤 야식이었는지, 어디서 먹거나 시켰는지 들려주세요.' },
  { q: '데이트나 기념일에 간 곳이 있나요?', follow: '좋아요! 어디였는지, 어떤 날이라 그곳을 골랐는지 들려주세요.' },
  { q: '기대 없이 갔는데 맛있었던 곳이 있나요?', follow: '좋아요! 어디였는지, 뭘 먹었는데 맛있었는지 들려주세요.' },
  { q: '편의점이나 마트에서 산 것 중 맛있었던 게 있나요?', follow: '좋아요! 어디서 산 무엇이었는지, 어떤 점이 맛있었는지 들려주세요.' },
  { q: '요즘 유행하는 음식 먹어 본 게 있나요?', follow: '좋아요! 어떤 음식이었고, 어디서 먹어 봤는지 들려주세요.' },
  { q: '요즘 빠져 있는 카페나 디저트가 있나요?', follow: '좋아요! 어느 카페였는지, 어떤 메뉴에 빠졌는지 들려주세요.' },
  { q: '배달시킨 것 중에 또 시키고 싶은 메뉴가 있나요?', follow: '좋아요! 어느 가게의 무슨 메뉴였는지 들려주세요.' },
  { q: '친구랑 같이 가서 즐거웠던 곳이 있나요?', follow: '좋아요! 어디였는지, 친구랑 뭘 먹었는지 들려주세요.' },
];
const IDLE_PAGE = 3;
/** 첫 답 전 입력칸 안내. 'free'는 예시 글 없이 기본 안내를 쓴다. */
const START_PLACEHOLDER: Partial<Record<Starter, string>> = {
  memo: '메모를 고르거나, 덧붙일 얘기를 적어 주세요',
  idle: '떠오르는 걸 적어 주세요',
};

/** 꺼진 기능을 말로 부탁한 경우 (DESIGN.md 4-5: 프런트에서 "준비 중"이라고 답한다). 짧은 부탁만 본다. */
const TITLE_REQUEST = /제목.{0,8}(추천|바꿔|바꾸|지어|골라)/;

export function WritePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  const navigate = useNavigate();
  const userKey = String(user?.id ?? 'anon');
  const meta = useMemo(() => startMeta(userKey, id), [userKey, id]);
  const ws = useWriteSession(id, userKey, meta?.mode ?? null);

  // ---- 1-2 메모에서 고를래요: 메모 목록, 홈·경험 메모에서 고른 메모는 입력칸에 미리 넣는다
  const [memos, setMemos] = useState<Memo[]>([]);
  const [pickedMemo, setPickedMemo] = useState<string | null>(null);
  const [idlePage, setIdlePage] = useState(0);   // 떠올리기 질문 몇째 묶음
  const prefilled = useRef(false);
  useEffect(() => {
    if (meta?.mode !== 'memo') return;
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, [meta?.mode]);
  const talked = !!ws.state?.conversation.some((m) => m.role === 'user' && m.kind !== 'skip');
  useEffect(() => {
    if (prefilled.current || !meta?.memoId || talked || memos.length === 0) return;
    const m = memos.find((x) => x.id === meta.memoId);
    if (m) {
      prefilled.current = true;
      ws.setInput(m.text);
      setPickedMemo(m.id);
    }
  }, [meta?.memoId, memos, talked, ws]);

  // 홈 입력창에 적은 첫 답: 글쓰기 화면이 열리면 한 번 보낸다
  const sentFirst = useRef(false);
  useEffect(() => {
    if (sentFirst.current || !meta?.first || !ws.state || talked || ws.busy) return;
    sentFirst.current = true;
    saveStartMeta(userKey, id, { ...meta, first: undefined });
    void ws.send(meta.first);
  }, [meta, ws, talked, userKey, id]);

  const [selectedId, setSelectedId] = useState<string | null>(null);

  // ---- [임시저장] (화면에서만): 누른 글만 내 글·사이드바·이어 쓰기에 보인다. 서버는 늘 저장한다
  const [savedTick, setSavedTick] = useState(0);
  const mark = useMemo(() => savedMarks(userKey)[id], [userKey, id, savedTick]);
  const st = ws.state;
  const sig = st ? articleSig(st.article, st.conversation.length) : '';
  const hasContent = !!st && (talked || st.article.blocks.some((b) => isImageBlock(b) || b.text.trim()));
  const dirty = hasContent && mark?.sig !== sig;
  const saveDraft = useCallback(() => {
    if (!sig) return;
    markSaved(userKey, id, sig);
    setSavedTick((n) => n + 1);
  }, [userKey, id, sig]);
  // 저장 안 한 채 다른 화면으로 가면 묻는다. [작성 완료]로 나갈 때는 묻지 않는다
  const leavingOk = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leavingOk.current && currentLocation.pathname !== nextLocation.pathname);
  // 탭을 닫거나 새로고침할 때는 브라우저 기본 확인창
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  // ---- 손잡이로 대화창 너비 조절 (기본 42%, 440px ~ 글 칸이 420px 남을 때까지)
  const mainRef = useRef<HTMLElement>(null);
  const clamp = (w: number) => clampTo(mainRef.current?.clientWidth ?? 1200)(w);
  const [chatWidth, setChatWidth] = useState<number>(() => readJSON<number>('chatWidth', 0));
  useEffect(() => {
    if (chatWidth === 0 && mainRef.current) setChatWidth(clamp(mainRef.current.clientWidth * 0.42));
  }, [chatWidth, ws.state]);
  useEffect(() => {
    if (chatWidth) writeJSON('chatWidth', chatWidth);
  }, [chatWidth]);
  const dragging = useRef(false);
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current || !mainRef.current) return;
    const rect = mainRef.current.getBoundingClientRect();
    setChatWidth(clamp(rect.right - e.clientX - 6)); // 6 = 손잡이 절반
  }, []);

  if (ws.loadError) {
    return (
      <main className={styles.main}>
        <div className={styles.center}>
          {ws.loadError}
          <Link to="/write" className={styles.ghost}>
            {t('글쓰기로 돌아가기')}
          </Link>
        </div>
      </main>
    );
  }
  if (!ws.state) {
    return (
      <main className={styles.main} ref={mainRef}>
        <div className={styles.center}>
          <span className={styles.spinner} aria-hidden="true" />
          {t('글을 불러오는 중…')}
        </div>
      </main>
    );
  }

  const onSend = () => {
    const text = ws.input.trim();
    if (!text || ws.busy) return;
    if (text.length <= 40 && TITLE_REQUEST.test(text)) {
      ws.localReply(text, '제목 추천은 아직 준비 중이에요.');
      ws.setInput('');
      return;
    }
    // 보내자마자 입력창을 비운다 (보낸 말은 대화에 바로 보인다). 실패하면 다시 고쳐 보낼 수 있게 되돌린다
    ws.setInput('');
    void ws.send(text).then((ok) => {
      if (!ok) {
        ws.setInput((cur) => (cur.trim() ? cur : text)); // 그사이 새로 쓴 말이 있으면 그대로 둔다
        return;
      }
      // 메모로 글을 시작했으면 그 메모는 할 일을 다 했으니 지운다 (실패해도 글쓰기는 그대로)
      if (pickedMemo) {
        const memoId = pickedMemo;
        deleteMemo(memoId)
          .then(() => setMemos((ms) => ms.filter((m) => m.id !== memoId)))
          .catch(() => {});
      }
      setPickedMemo(null);
    });
  };

  const renderStarter = (s: Starter) => {
    if (s === 'free') return null;
    if (s === 'memo') {
      if (memos.length === 0) return <p className={styles.cardSub}>{t('메모가 아직 없어요. 생각나는 대로 적어 주세요.')}</p>;
      return (
        <div className={styles.memoList}>
          {memos.map((m) => (
            <button
              key={m.id}
              type="button"
              className={pickedMemo === m.id ? styles.memoItemOn : styles.memoItem}
              onClick={() => {
                ws.setInput(m.text);
                setPickedMemo(m.id);
              }}
            >
              <span>{m.text}</span>
              <small>{shortDate(m.created_at)}</small>
            </button>
          ))}
        </div>
      );
    }
    return (
      <div>
        <div className={styles.idleList}>
          {IDLE_PROMPTS.slice(idlePage * IDLE_PAGE, idlePage * IDLE_PAGE + IDLE_PAGE).map((p) => (
            <button key={p.q} type="button" className={styles.idleBtn} onClick={() => ws.localReply(p.q, p.follow)}>
              {t(p.q)}
              <span aria-hidden="true">→</span>
            </button>
          ))}
        </div>
        <Feature name="photoPanel">
          <button type="button" className={styles.photoIdea}>
            <Icon name="camera" size={15} />
            {t('사진에서 떠올리기')}
          </button>
        </Feature>
      </div>
    );
  };

  /** '아직 못 정했어요' 첫 메시지 옆 새로고침: 다음 질문 3개 */
  const renderStarterAction = (s: Starter) =>
    s === 'idle' ? (
      <button type="button" className={styles.idleRefresh} aria-label={t('다른 질문 보기')} title={t('다른 질문 보기')}
        onClick={() => setIdlePage((n) => (n + 1) % Math.ceil(IDLE_PROMPTS.length / IDLE_PAGE))}>
        <Icon name="sync" size={17} />
      </button>
    ) : null;

  const onDone = () => {
    leavingOk.current = true;
    markSaved(userKey, id, sig); // [더 쓰러 가기]로 돌아와도 내 글에 남는다
    markDone(userKey, id);
    navigate(`/posts/${id}`, { state: { finishing: true } }); // 완성 화면이 "마무리하는 중" 패널을 띄운다
  };

  return (
    <main className={styles.main} ref={mainRef}>
      <ArticlePane
        article={ws.state.article}
        progress={ws.state.progress}
        suggestTopic={ws.state.suggest_topic}
        blogName={guest ? t('게스트') : user ? `blog.naver.com/${blogIdOf(user.blog_url)}` : ''}
        selectedId={selectedId}
        onSelect={setSelectedId}
        flashIds={ws.flashIds}
        freshMarks={ws.freshMarks}
        dirty={dirty}
        savedOnce={!!mark}
        onSaveDraft={saveDraft}
        busy={ws.busy}
        onSetParagraph={ws.setParagraph}
        onMergeParagraphs={ws.mergeParagraphs}
        onAddParagraph={ws.addParagraph}
        onTitle={(title) => void ws.setTitle(title)}
        onDone={onDone}
        photos={ws.photos}
        uploading={ws.uploading}
        photoErrors={ws.photoErrors}
        onDismissPhotoErrors={ws.dismissPhotoErrors}
        onUploadPhotos={(files) => void ws.uploadPhotos(files)}
        onInsertPhoto={(id, afterId) => ws.insertPhotos([id], afterId)}
        onMoveBlock={ws.moveBlock}
        onMoveBlockTo={ws.moveBlockTo}
        onInsertPhotoAt={ws.insertPhotoAt}
        onRemovePhoto={ws.removePhoto}
        onUnplacePhoto={ws.unplacePhoto}
        onExcludePhoto={ws.excludePhoto}
        analyzing={ws.analyzing}
        placing={ws.placing}
        onPlaceAll={ws.placeAll}
        onSwapPhoto={ws.swapPhoto}
      />

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('글과 대화 창 크기 조절')}
        aria-valuemin={CHAT_MIN}
        aria-valuemax={clamp(Infinity)}
        aria-valuenow={chatWidth}
        tabIndex={0}
        className={styles.splitter}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => (dragging.current = false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setChatWidth((w) => clamp(w + 16));
          if (e.key === 'ArrowRight') setChatWidth((w) => clamp(w - 16));
        }}
      >
        <span aria-hidden="true" />
      </div>

      <ChatPane
        ws={ws}
        width={chatWidth || CHAT_MIN}
        onSend={onSend}
        renderStarter={renderStarter}
        renderStarterAction={renderStarterAction}
        startPlaceholder={!talked && meta && START_PLACEHOLDER[meta.mode] ? t(START_PLACEHOLDER[meta.mode]!) : undefined}
      />

      {blocker.state === 'blocked' && (
        <ConfirmPanel
          title={t('임시저장하지 않은 내용이 있어요')}
          sub={t('저장하지 않고 나가면 이 글은 내 글 목록에 보이지 않아요.')}
          onCancel={() => blocker.reset()}
        >
          <button
            type="button"
            className={ui.btnDark}
            onClick={() => {
              saveDraft();
              blocker.proceed();
            }}
          >
            {t('임시저장하고 나가기')}
          </button>
          <button type="button" className={ui.btnSoft} onClick={() => blocker.proceed()}>
            {t('저장하지 않고 나가기')}
          </button>
          <button type="button" className={ui.btnText} onClick={() => blocker.reset()}>
            {t('계속 쓰기')}
          </button>
        </ConfirmPanel>
      )}
    </main>
  );
}
