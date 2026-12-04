/**
 * 메모 (/memo, DESIGN.md 5-7, 시안 MemoFinal.dc.html).
 * 알약 입력창 → 테이프 붙인 메모지 3열. 저장·수정·삭제는 실제 API.
 * 메모로 글을 시작하면 그 메모는 지워지므로 전체 / 아직 안 쓴 / 글로 쓴 탭은 없앴다 (예전에 글로 쓴 메모는 초록빛 흰색 + "글로 쓴 메모").
 * 메모지는 크림색과 초록빛 흰색을 번갈아 칠하고, 글로 쓴 메모는 늘 초록빛 흰색이다.
 * "글로 씀"은 브라우저에 저장한 메모 ↔ 글 연결(postMeta)로 정한다.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { addMemo, deleteMemo, listMemos, updateMemo } from '../../api/memos';
import { listSessions } from '../../api/sessions';
import type { Memo } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { shortDate } from '../../lib/date';
import { memoPostIds, usedMemoIds } from '../../lib/postMeta';
import ui from '../../components/ui.module.css';
import styles from './Memo.module.css';
import { t } from '../../i18n';

export function MemoPage() {
  const { user } = useAuth();
  const userKey = String(user?.id ?? '');
  const [memos, setMemos] = useState<Memo[] | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  // "글로 씀 · 글 제목": 메모로 쓴 글이 있을 때만 글 제목을 불러온다. 지운 글은 제목 없이 "글로 씀"만
  const links = useMemo(() => memoPostIds(userKey), [userKey]);
  const used = useMemo(() => new Set(usedMemoIds(userKey)), [userKey]);
  const [titles, setTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch((e) => {
        setMemos([]);
        setError(e instanceof Error ? e.message : t('메모를 불러오지 못했어요.'));
      });
  }, []);
  useEffect(() => {
    if (Object.keys(links).length === 0) return;
    listSessions()
      .then((r) => setTitles(Object.fromEntries(r.sessions.map((s) => [s.id, s.title ?? '']))))
      .catch(() => setTitles({}));
  }, [links]);

  const all = memos ?? [];
  const isUsed = (m: Memo) => used.has(m.id) || m.id in links;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { memo } = await addMemo(body);
      setMemos((ms) => [memo, ...(ms ?? [])]);
      setText('');
      setFresh(memo.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('저장하지 못했어요.'));
    } finally {
      setSaving(false);
    }
  };

  const edit = async (id: string, body: string) => {
    setError(null);
    try {
      const { memo } = await updateMemo(id, body);
      setMemos((ms) => (ms ?? []).map((m) => (m.id === id ? memo : m)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('메모를 고치지 못했어요.'));
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await deleteMemo(id);
      setMemos((ms) => (ms ?? []).filter((m) => m.id !== id));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('지우지 못했어요.'));
    }
  };

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div aria-hidden="true" className={ui.blobLow} />
      <div className={`${ui.columnFull} ${styles.column}`}>
        <div className={ui.head}>
          <h1 className={ui.title}>{t('메모')}</h1>
          {memos && <span className={ui.count}>{t('{n}개', { n: all.length })}</span>}
        </div>

        <form className={ui.pillForm} onSubmit={save}>
          <label htmlFor="newmemo" className="sr-only">
            {t('새 메모')}
          </label>
          <input
            id="newmemo"
            type="text"
            className={ui.pillInput}
            placeholder={t('떠오른 경험을 한 줄로 남겨 두세요')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Feature name="memoSave">
            <button type="submit" className={ui.pillSubmit} disabled={saving || !text.trim()}>
              {t('저장')}
            </button>
          </Feature>
        </form>
        {error && <p className={ui.error}>{error}</p>}

        {memos === null ? (
          <p className={ui.empty}>{t('불러오는 중…')}</p>
        ) : all.length === 0 ? (
          // 메모가 하나도 없을 때: 메모지가 어떻게 붙는지 흐린 빈 메모지로 미리 보여 준다
          <section className={styles.preview} aria-label={t('메모는 이렇게 모여요')}>
            <p className={styles.previewText}>{t('메모는 이렇게 모여요. 위 칸에 한 줄 남겨 보세요.')}</p>
            <div className={styles.board} aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className={`${styles.note} ${styles.ghost} ${i % 2 === 1 ? styles.noteAlt : ''} ${styles[`tilt${i}`]}`}>
                  <span className={`${styles.tape} ${styles[`tape${i}`]}`} />
                  <span className={styles.ghostDate} />
                  <span className={styles.ghostLine} />
                  <span className={styles.ghostLineShort} />
                  <span className={styles.ghostFoot} />
                </div>
              ))}
            </div>
          </section>
        ) : (
          <div className={styles.board}>
            {all.map((m, i) => {
              const postId = links[m.id];
              const title = postId && postId in titles ? titles[postId] : undefined;
              const usedMemo = isUsed(m);
              const editing = editingId === m.id;
              const cls = [
                styles.note,
                usedMemo || i % 2 === 1 ? styles.noteAlt : '',
                styles[`tilt${i % 4}`],
                editing ? styles.noteEditing : '',
                fresh === m.id ? styles.noteFresh : '',
              ].join(' ');
              return (
                <article key={m.id} className={cls}>
                  <span aria-hidden="true" className={`${styles.tape} ${styles[`tape${i % 3}`]}`} />
                  {editing ? (
                    <EditRow memo={m} onCancel={() => setEditingId(null)} onSave={(body) => edit(m.id, body)} onDelete={() => remove(m.id)} />
                  ) : (
                    <>
                      <div className={styles.noteHead}>
                        <span className={styles.date}>{shortDate(m.created_at)}</span>
                        <button type="button" className={styles.editBtn} onClick={() => setEditingId(m.id)}>
                          {t('수정')}
                        </button>
                      </div>
                      <p className={styles.text}>{m.text}</p>
                      <div className={styles.noteFoot}>
                        {usedMemo ? (
                          postId ? (
                            <Link to={`/posts/${postId}`} className={styles.used} title={title || undefined}>
                              {t('글로 쓴 메모')}
                            </Link>
                          ) : (
                            <span className={styles.used}>{t('글로 쓴 메모')}</span>
                          )
                        ) : (
                          <Feature name="memoToPost">
                            <Link to={`/write/new?start=memo&memoId=${m.id}`} className={styles.toPost}>
                              {t('이 메모로 글쓰기')} <Icon name="arrow" size={14} strokeWidth={2} />
                            </Link>
                          </Feature>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
            {/* 마지막 줄의 빈 칸은 빈 메모지로 채운다. 누르면 위 입력칸으로 */}
            {EMPTY_HINTS.slice(0, (3 - (all.length % 3)) % 3).map((hint, i) => (
              <button
                key={hint}
                type="button"
                className={`${styles.emptyNote} ${i === 1 ? styles.emptyNoteFaint : ''}`}
                onClick={() => document.getElementById('newmemo')?.focus()}
              >
                <span className={styles.emptyPlus} aria-hidden="true">
                  <Icon name="plus" size={14} />
                </span>
                {t(hint)}
              </button>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

const EMPTY_HINTS = ['다녀온 곳을 한 줄로 적어 보세요', '먹은 것, 느낀 점도 좋아요'];

/** 수정 중인 메모지: 입력칸 + 왼쪽 [지우기](한 번 더 확인) + 오른쪽 [취소][저장] */
function EditRow({ memo, onCancel, onSave, onDelete }: { memo: Memo; onCancel: () => void; onSave: (text: string) => Promise<void>; onDelete: () => Promise<void> }) {
  const [value, setValue] = useState(memo.text);
  const [askDelete, setAskDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    await f();
    setBusy(false);
  };
  return (
    <div className={styles.edit}>
      <label htmlFor={`edit-${memo.id}`} className="sr-only">
        {t('메모 수정')}
      </label>
      <textarea
        id={`edit-${memo.id}`}
        rows={3}
        autoFocus
        className={styles.editArea}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      />
      <div className={styles.editBtns}>
        {askDelete ? (
          <>
            <span className={styles.askDelete}>{t('이 메모를 지울까요?')}</span>
            <button type="button" className={ui.btnDanger} disabled={busy} onClick={() => run(onDelete)}>
              {t('지우기')}
            </button>
            <button type="button" className={ui.btnSoft} onClick={() => setAskDelete(false)}>
              {t('아니요')}
            </button>
          </>
        ) : (
          <button type="button" className={ui.btnDangerText} onClick={() => setAskDelete(true)}>
            {t('지우기')}
          </button>
        )}
        <span className={styles.spacer} />
        <button type="button" className={ui.btnSoft} onClick={onCancel}>
          {t('취소')}
        </button>
        <button type="button" className={ui.btnDark} disabled={busy || !value.trim() || value.trim() === memo.text} onClick={() => run(() => onSave(value.trim()))}>
          {t('저장')}
        </button>
      </div>
    </div>
  );
}
