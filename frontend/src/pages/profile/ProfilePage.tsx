/**
 * 프로필 (DESIGN.md 5-9): 현재 작업 세션의 문체 조회·편집. 공유 캐시 및 기본 프로필 원본은 수정하지 않는다.
 * 모양: 내 정보 한 줄 → 숫자 한 줄 → 발행 주기 분석 → 문체 (요약 → 말투 · 글 구조 → 예시 문단).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { listMemos } from '../../api/memos';
import { editTone, getProfile, refreshProfile, refreshStatus, splitFeatures, type LayoutFeatures, type VoiceFeatures } from '../../api/profile';
import type { Profile } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { DefaultProfileSelector } from '../../features/entry/DefaultProfileSelector';
import { changeDefaultProfile, getEntry } from '../../features/entry/service';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { NICKNAME_MAX, useNickname } from '../../lib/nickname';
import { usePosts } from '../../lib/posts';
import ui from '../../components/ui.module.css';
import styles from './Profile.module.css';
import { PublishCycle } from './PublishCycle';
import { t } from '../../i18n';

type Group = 'voice' | 'layout';
/** 말투·구조 칸 (server/style_profile.py VOICE_FIELDS, LAYOUT_FIELDS). list는 쉼표로 나눠 여러 개 */
const VOICE_FIELDS: [keyof VoiceFeatures, string, 'text' | 'list'][] = [
  ['tone', '말투', 'text'],
  ['sentence_endings', '자주 쓰는 문장 끝', 'list'],
  ['sentence_length', '문장 길이', 'text'],
  ['expressions', 'ㅋㅋ·느낌표 같은 기호', 'text'],
  ['habits', '말버릇', 'list'],
];
const LAYOUT_FIELDS: [keyof LayoutFeatures, string, 'text' | 'list'][] = [
  ['paragraphing', '문단 나누기', 'text'],
  ['image_rhythm', '사진 넣는 주기', 'text'],
  ['emoji', '이모지·스티커', 'text'],
  ['hashtags', '해시태그', 'text'],
  ['self_promotion', '내 다른 글 추천', 'text'],
  ['place_info', '지도·장소 정보', 'text'],
  ['subheadings', '소제목', 'text'],
  ['flow', '글 전개 방식', 'text'],
];
const GROUPS: [Group, string, [string, string, 'text' | 'list'][]][] = [
  ['voice', '말투', VOICE_FIELDS],
  ['layout', '글 구조', LAYOUT_FIELDS],
];

export function ProfilePage() {
  const { user, entry, updateEntry } = useAuth();
  const { nickname, fallback, save: saveNickname } = useNickname();
  const [nameDraft, setNameDraft] = useState<string | null>(null); // null = 보기 모드
  const { posts } = usePosts(String(user?.id ?? ''));
  const [memoCount, setMemoCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<Profile>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toneDraft, setToneDraft] = useState<Record<string, string> | null>(null); // null = 보기 모드
  const [busy, setBusy] = useState(false);
  // [문체 바꾸기]: 기본 문체로 시작한 사람은 다른 기본 문체로 다시 고를 수 있다
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    try {
      setProfile((await getProfile()).profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('말투 분석을 불러오지 못했어요.'));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    listMemos()
      .then((r) => setMemoCount(r.memos.length))
      .catch(() => setMemoCount(0));
  }, [load]);

  // 분석 중이면 3초마다 다시 본다. 동기화가 실패했으면 이유를 보여 주고 이전 문체를 그대로 둔다
  const [syncError, setSyncError] = useState<string | null>(null);
  useEffect(() => {
    if (profile?.status !== 'building') return;
    const timer = window.setInterval(async () => {
      try {
        const r = await refreshStatus();
        setProfile(r.profile);
        if (r.error) setSyncError(r.error);
        // 다시 분석이 끝나면 기본 문체 → 내 블로그 문체가 됐을 수 있다
        if (r.profile?.status !== 'building') getEntry().then((e) => updateEntry(e.entry)).catch(() => {});
      } catch {
        void load();
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [profile?.status, load, updateEntry]);

  /** [동기화]: 블로그 최신 글로 문체·글 구조를 다시 분석한다 */
  const sync = async () => {
    setSyncError(null);
    setError(null);
    try {
      setProfile((await refreshProfile()).profile);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : t('문체를 다시 분석하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  };
  const canSync = !!entry?.blog_id && profile?.status !== 'building' && !toneDraft && !picking;

  const usesDefault = entry?.source === 'default' && profile?.status === 'ready';
  const changeStyle = async (id: string) => {
    const r = await changeDefaultProfile(id);
    setProfile(r.profile);
    updateEntry(r.entry);
    setPicking(false);
  };

  /** 편집 칸 키는 'voice.tone'처럼 갈래.항목 */
  const startToneEdit = () => {
    const cur = splitFeatures(profile?.features);
    const draft: Record<string, string> = { summary: cur.summary ?? '' };
    for (const [group, , fields] of GROUPS) {
      const g = (cur[group] ?? {}) as Record<string, unknown>;
      for (const [key, , kind] of fields) {
        const v = g[key];
        draft[`${group}.${key}`] = kind === 'list' ? ((v as string[] | undefined) ?? []).join(', ') : ((v as string | undefined) ?? '');
      }
    }
    setError(null);
    setToneDraft(draft);
  };

  const saveTone = async (e: FormEvent) => {
    e.preventDefault();
    if (!toneDraft) return;
    const changes: { summary: string; voice: Record<string, string | string[]>; layout: Record<string, string | string[]> } = {
      summary: (toneDraft.summary ?? '').trim(),
      voice: {},
      layout: {},
    };
    for (const [group, , fields] of GROUPS) {
      for (const [key, , kind] of fields) {
        const v = toneDraft[`${group}.${key}`] ?? '';
        changes[group][key] = kind === 'list' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v.trim();
      }
    }
    setBusy(true);
    setError(null);
    try {
      setProfile((await editTone(changes)).profile);
      setToneDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('말투를 저장하지 못했어요.'));
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  const blogId = blogIdOf(user.blog_url);
  const done = posts?.filter((p) => p.status === 'done').length;
  const drafts = posts?.filter((p) => p.status === 'draft').length;
  const f = profile?.features ? splitFeatures(profile.features) : null;
  const v = f?.voice ?? {};
  const voiceLines = (
    [
      ['말투', v.tone ?? ''],
      ['문장 끝', v.sentence_endings?.length ? t('{list}를 자주 써요', { list: v.sentence_endings.map((e) => `"${e}"`).join(', ') }) : ''],
      ['문장 길이', v.sentence_length ?? ''],
      ['ㅋㅋ·느낌표 같은 기호', v.expressions ?? ''],
      ['말버릇', v.habits ?? []], // 말버릇은 한 줄에 하나씩
    ] as [string, string | string[]][]
  ).filter(([, x]) => x.length > 0);
  const layoutLines = LAYOUT_FIELDS.map(([key, label]) => [label, f?.layout?.[key] ?? ''] as [string, string | string[]]).filter(
    ([, x]) => typeof x === 'string' && x,
  );
  const lines = [...voiceLines, ...layoutLines];
  // 예시 문단 박스가 실제로 보일 때만 true (아래 렌더 조건과 같다)
  const hasExample = loaded && !toneDraft && profile?.status === 'ready' && lines.length > 0 && !!profile.examples?.[0];
  const toneEditBtn = (
    <Feature name="toneEdit">
      <button
        type="button"
        className={ui.btnDark}
        onClick={startToneEdit}
        disabled={profile?.status !== 'ready' || !profile.features}
        title={t('변경 내용은 현재 세션에만 적용됩니다')}
      >
        {t('말투 직접 고치기')}
      </button>
    </Feature>
  );

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div aria-hidden="true" className={ui.blobLow} />
      <div className={`${ui.columnFull} ${styles.column}`}>
        {/* 페이지가 길어서 아래쪽에도 번짐 두 개 (내용 뒤에 깔린다) */}
        <div aria-hidden="true" className={ui.blobFootLeft} />
        <div aria-hidden="true" className={ui.blobFootRight} />
        <h1 className={ui.title}>{t('프로필')}</h1>

        <section aria-label={t('내 정보')} className={styles.me}>
          <span aria-hidden="true" className={styles.avatar}>
            {(nickname[0] ?? '?').toUpperCase()}
          </span>
          {nameDraft === null ? (
            <>
              <div className={styles.meText}>
                <b>{nickname}</b>
                <span>{blogId ? `blog.naver.com/${blogId}` : t('기본 문체로 작성해요')}</span>
                {/* 글 · 메모 개수: 아이디 아래 작게 한 줄 */}
                <div className={styles.counts}>
                  <Count label={t('완성한 글')} n={done} />
                  <Count label={t('임시저장 글')} n={drafts} />
                  <Count label={t('메모')} n={memoCount ?? undefined} />
                </div>
              </div>
              <button type="button" className={ui.btnDark} onClick={() => setNameDraft(nickname)}>
                {t('닉네임 바꾸기')}
              </button>
            </>
          ) : (
            <form
              className={styles.nameForm}
              onSubmit={(e) => {
                e.preventDefault();
                saveNickname(nameDraft);
                setNameDraft(null);
              }}
            >
              <input
                className={`${ui.field} ${styles.nameInput}`}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={NICKNAME_MAX}
                placeholder={fallback}
                aria-label={t('닉네임')}
                autoFocus
              />
              <button type="submit" className={ui.btnDark}>
                {t('저장')}
              </button>
              <button type="button" className={ui.btnDark} onClick={() => setNameDraft(null)}>
                {t('취소')}
              </button>
              <span className={styles.hint}>{t('비워 두면 {name}(으)로 돌아가요', { name: fallback })}</span>
            </form>
          )}
        </section>

        <PublishCycle />

        <section className={styles.tone} aria-labelledby="tone-title">
          <div className={styles.toneHead}>
            <div className={styles.toneTitleRow}>
              <h2 id="tone-title" className={styles.toneTitle}>{entry?.source === 'default' ? t('지금 쓰는 문체') : t('Bloex가 파악한 내 문체')}</h2>
              {entry?.blog_id && entry.source !== 'default' && (
                <button
                  type="button"
                  className={profile?.status === 'building' ? styles.syncSpinning : styles.syncBtn}
                  onClick={() => void sync()}
                  disabled={!canSync}
                  aria-label={t('최신 글로 다시 분석하기')}
                  title={profile?.status === 'building' ? t('최신 글로 다시 분석하는 중…') : t('최신 글로 다시 분석하기')}
                >
                  <Icon name="sync" size={18} strokeWidth={1.9} />
                </button>
              )}
              {usesDefault && !picking && (
                <button type="button" className={`${ui.btnDark} ${styles.toneChange}`} disabled={!!toneDraft} onClick={() => setPicking(true)}>
                  {t('문체 바꾸기')}
                </button>
              )}
            </div>
          </div>

          {syncError && <p className={ui.error}>{syncError}</p>}
          {picking ? (
            <DefaultProfileSelector heading={false} onChange={changeStyle} onCancel={() => setPicking(false)} />
          ) : !loaded ? (
            <p className={ui.muted}>{t('불러오는 중…')}</p>
          ) : profile?.status === 'building' ? (
            <p className={styles.progress} role="status">
              <span className={ui.spinner} aria-hidden="true" />
              {t('블로그 글 읽는 중 → 말투 정리하는 중')}
            </p>
          ) : profile?.status === 'failed' ? (
            <p className={ui.muted}>{t('블로그 글을 읽지 못했어요. 블로그가 공개 상태인지 확인하고 다시 분석해 주세요.')}</p>
          ) : toneDraft ? (
            <form id="tone-form" className={styles.toneForm} onSubmit={saveTone}>
              <label className={styles.toneField}>
                <b>{t('한 줄 요약')}</b>
                <input
                  className={styles.input}
                  value={toneDraft.summary ?? ''}
                  onChange={(e) => setToneDraft({ ...toneDraft, summary: e.target.value })}
                />
              </label>
              {GROUPS.map(([group, title, fields]) => (
                <fieldset key={group} className={styles.toneGroup}>
                  <legend>{t(title)}</legend>
                  {fields.map(([key, label, kind]) => (
                    <label key={key} className={styles.toneField}>
                      <b>{t(label)}</b>
                      <input
                        className={styles.input}
                        value={toneDraft[`${group}.${key}`] ?? ''}
                        onChange={(e) => setToneDraft({ ...toneDraft, [`${group}.${key}`]: e.target.value })}
                        placeholder={kind === 'list' ? t('쉼표(,)로 나눠 적어요') : undefined}
                      />
                    </label>
                  ))}
                </fieldset>
              ))}
              <p className={styles.hint}>{t('다음에 글에 반영할 때부터 고친 말투로 써요. [다시 분석하기]를 누르면 새 분석으로 바뀌어요.')}</p>
            </form>
          ) : lines.length === 0 ? (
            <p className={ui.muted}>{t('아직 분석한 말투가 없어요.')}</p>
          ) : (
            <>
              {f?.summary && <p className={styles.summary}>{f.summary}</p>}
              <div className={styles.groups}>
              {(
                [
                  ['말투', voiceLines],
                  ['글 구조', layoutLines],
                ] as [string, [string, string | string[]][]][]
              )
                .filter(([, ls]) => ls.length)
                .map(([title, ls]) => (
                  <div key={title} className={styles.group}>
                    <h3 className={styles.groupTitle}>{t(title)}</h3>
                    <dl className={styles.lines}>
                      {ls.map(([k, x]) => (
                        <div key={k} className={styles.lineItem}>
                          <dt>{t(k)}</dt>
                          {Array.isArray(x) ? x.map((one, i) => <dd key={i}>{one}</dd>) : <dd>{x}</dd>}
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
              {hasExample && profile?.examples?.[0] && (
                <figure className={styles.example}>
                  <div className={styles.exampleHead}>
                    <figcaption>{t('내 블로그에서 찾은 이런 문단을 참고해 써요')}</figcaption>
                    {toneEditBtn}
                  </div>
                  <p>{profile.examples[0].excerpt}</p>
                </figure>
              )}
            </>
          )}

          {error && <p className={ui.error}>{error}</p>}
          {/* 예시 문단 박스가 있으면 [말투 직접 고치기]는 그 박스 안 오른쪽에 있다 */}
          {!picking && (toneDraft || !hasExample) && <div className={styles.actions}>
            {toneDraft ? (
              <>
                <button type="submit" form="tone-form" className={ui.btnDark} disabled={busy}>
                  {t('저장하기')}
                </button>
                <button type="button" className={ui.btnDark} onClick={() => setToneDraft(null)}>
                  {t('취소')}
                </button>
              </>
            ) : (
              toneEditBtn
            )}
          </div>}
        </section>

      </div>
    </main>
  );
}

function Count({ label, n }: { label: string; n?: number }) {
  return (
    <span className={styles.count}>
      {label}
      <b>{n ?? '–'}</b>
    </span>
  );
}
