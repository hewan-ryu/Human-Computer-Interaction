/**
 * 3-1 작성 완료 (/posts/:id, DESIGN.md 5-6): 글쓰기 화면과 같은 좌우 구조.
 * 완성 글의 최종 평가를 저장/내보내기와 독립적으로 표시한다.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { continueSession, getSession, putArticle, writeDraft } from '../../api/sessions';
import { isImageBlock, type SessionState } from '../../api/types';
import { LoadingPanel } from '../../components/Panel';
import { isOn } from '../../features';
import { usePhotoUrl } from '../../lib/photoUrl';
import { TitleEditor } from '../../features/titles/TitleEditor';
import { FinalAnalysis } from '../../components/FinalAnalysis';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { ExportPanel, ExtensionTools } from '../../components/export/ExportPanel';
import { markDraft } from '../../lib/postMeta';
import { CoverPicker } from './CoverPicker';
import { ToneMenu } from './ToneMenu';
import ui from '../../components/ui.module.css';
import styles from './Done.module.css';
import { t } from '../../i18n';

export function DonePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  const userKey = String(user?.id ?? '');
  // 글쓰기 화면에서 [작성 완료]로 왔으면 글을 불러오는 동안에도 "마무리하는 중" 패널을 띄운다
  const finishing = !!(useLocation().state as { finishing?: boolean } | null)?.finishing;
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  // [작성 완료]로 왔으면 최종 평가가 끝날 때까지 "마무리하는 중" 패널을 띄워 둔다
  const [analysisDone, setAnalysisDone] = useState(false);
  const settleAnalysis = useCallback(() => setAnalysisDone(true), []);
  const navigate = useNavigate();
  /** 수정 중인 글. gone: 앞 문단에 붙여서 사라진 문단 */
  const [edit, setEdit] = useState<{ title: string; texts: Record<string, string>; gone: string[] } | null>(null);
  const paraRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toneBusy, setToneBusy] = useState(false);
  useEffect(() => { setAnalysisDone(false); setEdit(null); setSaveError(null); }, [id]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let s = (await getSession(id)).state;
        if (!alive) return;
        setState(s);
        // 질문이 끝났는데 최종 다듬기를 안 했으면 한 번 다듬는다
        if (s.needs_final) {
          setWorking(t('글을 마무리하는 중…'));
          s = (await writeDraft(id)).state;
          if (alive) setState(s);
        }

      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : t('글을 불러오지 못했어요.'));
      } finally {
        if (alive) setWorking(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const writeMore = async () => {
    if (!state) return;
    markDraft(userKey, id);
    if (state.finished) {
      setWorking(t('이어서 물어볼 준비 중…'));
      try {
        await continueSession(id);
      } catch {
        // 기존 동작 유지
      }
    }
    navigate(`/write/${id}`);
  };

  const startEdit = () => {
    if (!state) return;
    const texts: Record<string, string> = {};
    // 말투를 바꿔 둔 글이면 바뀐 문장으로 고친다 (저장하면 그 문장이 글이 된다)
    for (const b of state.article.blocks) if (!isImageBlock(b)) texts[b.id] = state.tone?.texts[b.id] ?? b.text;
    setSaveError(null);
    setEdit({ title: state.article.title, texts, gone: [] });
  };

  /** 수정 중 보이는 문단 id (글 순서) */
  const editIds = () => (state && edit ? state.article.blocks.filter((b) => !isImageBlock(b) && !edit.gone.includes(b.id)).map((b) => b.id) : []);
  const focusAt = (id: string, pos: number | 'end') =>
    requestAnimationFrame(() => {
      const el = paraRefs.current.get(id);
      if (!el) return;
      el.focus();
      const n = pos === 'end' ? el.value.length : pos;
      el.setSelectionRange(n, n);
    });

  /** 실시간 글쓰기와 같은 키: 위·아래(맨 앞·맨 끝에서)로 문단을 오가고, 맨 앞 Backspace는 앞 문단에 붙인다 */
  const onParaKey = (e: React.KeyboardEvent<HTMLTextAreaElement>, id: string) => {
    if (!edit || e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const collapsed = el.selectionStart === el.selectionEnd;
    const ids = editIds();
    const k = ids.indexOf(id);
    if (!collapsed || k < 0) return;
    if (el.selectionStart === 0 && k > 0 && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      focusAt(ids[k - 1], 'end');
    } else if (el.selectionStart === el.value.length && k < ids.length - 1 && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) {
      e.preventDefault();
      focusAt(ids[k + 1], 0);
    } else if (e.key === 'Backspace' && el.selectionStart === 0 && k > 0) {
      // 바로 앞이 사진이면 붙이지 않는다 (사진을 건너 글이 합쳐지지 않게)
      const shown = state!.article.blocks.filter((x) => isImageBlock(x) || !edit.gone.includes(x.id));
      const before = shown[shown.findIndex((x) => x.id === id) - 1];
      if (!before || isImageBlock(before)) return;
      e.preventDefault();
      const prev = before.id;
      const prevText = edit.texts[prev] ?? '';
      setEdit({ ...edit, texts: { ...edit.texts, [prev]: prevText + el.value, [id]: '' }, gone: [...edit.gone, id] });
      focusAt(prev, prevText.length);
    }
  };

  /** 문단 사이 · 글 아래 빈 곳을 눌러도 가장 가까운 문단으로 (위쪽이면 맨 앞, 아래쪽이면 맨 끝) */
  const focusNearest = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('textarea, a, button')) return;
    let best: { el: HTMLTextAreaElement; d: number; below: boolean } | null = null;
    for (const el of paraRefs.current.values()) {
      const r = el.getBoundingClientRect();
      const below = e.clientY > r.bottom;
      const d = below ? e.clientY - r.bottom : e.clientY < r.top ? r.top - e.clientY : 0;
      if (!best || d < best.d) best = { el, d, below };
    }
    if (!best) return;
    e.preventDefault();
    best.el.focus();
    const n = best.below ? best.el.value.length : 0;
    best.el.setSelectionRange(n, n);
  };

  /** 고친 글 저장: 바뀐 문단은 잠가서 Bloex가 다시 쓰지 않게, 비운 문단은 지운다 */
  const saveEdit = async () => {
    if (!state || !edit) return;
    const a = state.article;
    const title = edit.title.replace(/\s+/g, ' ').trim();
    const blocks = a.blocks.flatMap((b) => {
      if (isImageBlock(b)) return [b];
      const text = (edit.texts[b.id] ?? b.text).trim();
      if (!text) return [];
      return [text === b.text.trim() ? b : { ...b, text, locked: true }];
    });
    const titleChanged = title !== a.title;
    const changed = titleChanged || blocks.length !== a.blocks.length || blocks.some((b, i) => b !== a.blocks[i]);
    if (!changed) {
      setEdit(null);
      return;
    }
    setWorking(t('고친 글을 저장하는 중…'));
    setSaveError(null);
    try {
      const r = await putArticle(id, { title, title_locked: titleChanged ? title !== '' : a.title_locked, blocks });
      setState(r.state);
      setEdit(null);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : t('저장하지 못했어요.'));
    } finally {
      setWorking(null);
    }
  };

  if (error) {
    return (
      <main className={styles.center}>
        {error}
        <Link to="/posts" className={ui.btnSoft}>
          {t('내 글로 가기')}
        </Link>
      </main>
    );
  }
  if (!state)
    return (
      <main className={styles.center}>
        {finishing ? <LoadingPanel title={t('글을 마무리하는 중…')} sub={t('나눈 이야기를 모아 글을 완성하고 있어요. 잠시만 기다려 주세요.')} /> : t('글을 불러오는 중…')}
      </main>
    );

  const a = state.article;
  /** 보여 주고 내보낼 글: 말투를 바꿨으면 바뀐 문단으로. 평가 · 제목 · 대표 사진은 원문(a) 기준 그대로 */
  const shown = state.tone ? { ...a, blocks: a.blocks.map((b) => (isImageBlock(b) ? b : { ...b, text: state.tone!.texts[b.id] ?? b.text })) } : a;
  const canTone = !edit && !working && !state.needs_final && a.blocks.some((b) => !isImageBlock(b) && b.text.trim());

  return (
    <main className={styles.main}>
      <section aria-label={t('완성된 글')} className={edit ? `${styles.left} ${styles.leftEditing}` : styles.left} onMouseDown={edit ? focusNearest : undefined}>
        <div className={styles.column}>
          {edit ? (
            <AutoTextarea
              className={`${styles.title} ${styles.editTitle}`}
              value={edit.title}
              placeholder={t('제목 없는 글')}
              aria-label={t('제목')}
              onChange={(v) => setEdit({ ...edit, title: v.replace(/\n/g, ' ') })}
            />
          ) : (
            <h1 className={styles.title}>{a.title || t('제목 없는 글')}</h1>
          )}
          <div className={styles.byline}>
            <span>{guest ? t('게스트') : user ? `blog.naver.com/${blogIdOf(user.blog_url)}` : ''} · {t('완성')}</span>
            {canTone && <ToneMenu sessionId={id} state={state} onState={setState} onBusy={setToneBusy} />}
          </div>
          {/* 수정 중: 실시간 글쓰기처럼 칸이 보이지 않는 문단. 글 어디를 눌러도 가장 가까운 문단에 커서가 간다 */}
          <div className={toneBusy ? `${styles.blocks} ${styles.blocksBusy}` : styles.blocks} aria-busy={toneBusy}>
            {shown.blocks.map(block => isImageBlock(block)
              ? isOn('photoUpload') && (block.image_ids ?? []).map(pid => <UploadedPhoto key={`${block.id}-${pid}`} id={pid} />)
              : edit ? !edit.gone.includes(block.id) && <AutoTextarea key={block.id} className={styles.editPara}
                  inputRef={el => (el ? paraRefs.current.set(block.id, el) : paraRefs.current.delete(block.id))}
                  value={edit.texts[block.id] ?? block.text}
                  aria-label={t('문단')} onChange={v => setEdit({ ...edit, texts: { ...edit.texts, [block.id]: v } })}
                  onKeyDown={e => onParaKey(e, block.id)} />
                : block.text.trim() && <p key={block.id}>{block.text}</p>)}
            {a.blocks.length === 0 && <p className={ui.muted}>{t('아직 글이 없어요. [더 쓰러 가기]로 이야기를 들려주세요.')}</p>}
          </div>
        </div>
      </section>

      <aside className={styles.side}>
        <h2 className={styles.panelTitle}>{t('글에 대한 최종 평가')}</h2>
        {working ? (
          <LoadingPanel
            title={working}
            sub={working === t('글을 마무리하는 중…') ? t('나눈 이야기를 모아 글을 완성하고 있어요. 잠시만 기다려 주세요.') : undefined}
          />
        ) : (
          finishing &&
          !analysisDone &&
          !state.needs_final && <LoadingPanel title={t('글을 마무리하는 중…')} sub={t('완성된 글의 특성을 살펴보고 있어요. 잠시만 기다려 주세요.')} />
        )}

        {!working && !state.needs_final && (
          <div className={styles.analysis}>
            <FinalAnalysis id={id} article={a} onSettled={settleAnalysis} />
          </div>
        )}

        {/* 순서: 제목 추천 → 대표 사진 추천 → 내보내기 (블로그로 내보내기 · 본문 복사) */}
        {!edit && !working && !state.needs_final && (
          <TitleEditor id={id} article={a} onSaved={setState} />
        )}

        {isOn('photoUpload') && isOn('coverSuggest') && (
          <CoverPicker sessionId={id} state={state} onState={setState} disabled={!!working || state.needs_final || !!edit} />
        )}

        <ExportPanel key={id} article={shown} disabled={!!working || !!state.needs_final || !!edit || toneBusy} />

        {edit ? (
          <div className={styles.actions}>
            <p className={styles.editNote}>{t('왼쪽 글을 눌러 바로 고쳐 보세요. 고친 문단은 Bloex가 다시 바꾸지 않아요.')}</p>
            {saveError && <p className={styles.editError} role="alert">{saveError}</p>}
            <div className={styles.twoBtns}>
              <button type="button" className={`${ui.btnDark} ${ui.btnBig}`} onClick={() => void saveEdit()} disabled={!!working}>
                {t('저장하기')}
              </button>
              <button type="button" className={`${ui.btnSoft} ${ui.btnBig}`} onClick={() => setEdit(null)} disabled={!!working}>
                {t('취소')}
              </button>
            </div>
          </div>
        ) : (
        <div className={styles.actions}>
          <div className={styles.threeBtns}>
            <button type="button" className={ui.btnSoft} onClick={writeMore} disabled={!!working || toneBusy}>
              {t('더 쓰러 가기')}
            </button>
            <button type="button" className={ui.btnSoft} onClick={startEdit} disabled={!!working || toneBusy || state.needs_final || a.blocks.length === 0}>
              {t('수정하러 가기')}
            </button>
            <Link to="/" className={ui.btnSoft}>
              {t('홈으로')}
            </Link>
          </div>
        </div>
        )}

        <ExtensionTools />

      </aside>
    </main>
  );
}

/** 글에 넣은 사진 한 장 (로그인이 필요한 파일이라 blob 주소로 받는다) */
function UploadedPhoto({ id }: { id: string }) {
  const url = usePhotoUrl(id, 'full');
  return (
    <figure className={styles.figure}>
      {url ? <img src={url} alt={t('올린 사진')} /> : <div className={styles.photoLoading} aria-label={t('올린 사진')} />}
    </figure>
  );
}

/** 내용만큼 늘어나는 입력칸 (완성 글 고치기) */
function AutoTextarea({ value, onChange, inputRef, ...rest }: {
  value: string;
  onChange: (v: string) => void;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return <textarea ref={(el) => { ref.current = el; inputRef?.(el); }} rows={1} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}
