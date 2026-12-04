/**
 * 백엔드에 없는 글 정보를 브라우저에 저장한다 (BACKEND_TODO.md "완성 표시", "메모 연결").
 * 사용자마다 따로 저장한다. 다른 기기에서는 보이지 않는다.
 */
import { readJSON, writeJSON } from './storage';

export type StartMode = 'free' | 'memo' | 'idle';
/** first: 홈 입력창에 적은 첫 답 (글쓰기 화면이 열리면 한 번 보낸다) */
export type StartMeta = { mode: StartMode; memoId?: string; first?: string };

const list = (key: string) => readJSON<string[]>(key, []);
const addTo = (key: string, id: string) => {
  const xs = list(key);
  if (!xs.includes(id)) writeJSON(key, [...xs, id]);
};
const removeFrom = (key: string, id: string) => writeJSON(key, list(key).filter((x) => x !== id));

/** [작성 완료]를 누른 글 */
export const doneIds = (user: string) => list(`done:${user}`);
export const markDone = (user: string, id: string) => addTo(`done:${user}`, id);
export const markDraft = (user: string, id: string) => removeFrom(`done:${user}`, id);

/** 글로 쓴 메모 ("글로 씀" 표시) */
export const usedMemoIds = (user: string) => list(`memo-used:${user}`);
/** 메모 id → 그 메모로 쓴 글 id. 예전에 표시한 메모는 글 id가 없다 (그때는 "글로 씀"만 보인다). */
export const memoPostIds = (user: string) => readJSON<Record<string, string>>(`memo-post:${user}`, {});
export const markMemoUsed = (user: string, memoId: string, postId?: string) => {
  addTo(`memo-used:${user}`, memoId);
  if (postId) writeJSON(`memo-post:${user}`, { ...memoPostIds(user), [memoId]: postId });
};

/** 글을 어떻게 시작했는지 (1-1 / 1-2 / 1-3의 첫 메시지) */
export const startMeta = (user: string, id: string) => readJSON<StartMeta | null>(`start:${user}:${id}`, null);
export const saveStartMeta = (user: string, id: string, meta: StartMeta) => writeJSON(`start:${user}:${id}`, meta);

/**
 * [임시저장] (화면에서만 정하는 저장). 서버는 매번 글을 저장하지만,
 * 내 글 · 사이드바 · 이어 쓰기에는 사용자가 [임시저장]을 누른 글(또는 완성한 글)만 보인다.
 * sig: 저장할 때 글 모양 요약. 지금 글과 다르면 "저장 안 한 변경"이 있다.
 */
export type SavedMark = { at: string; sig: string };
export const savedMarks = (user: string) => readJSON<Record<string, SavedMark>>(`saved:${user}`, {});
export const markSaved = (user: string, id: string, sig: string) => {
  writeJSON(`saved:${user}`, { ...savedMarks(user), [id]: { at: new Date().toISOString(), sig } });
  window.dispatchEvent(new Event('drafts-change')); // 사이드바 '임시저장 글'을 바로 고친다
};

/** 글 모양 요약: 제목 + 문단(글자·잠금·사진) + 대화 수. 같으면 저장한 그대로다. */
export function articleSig(article: { title: string; blocks: { text: string; locked?: boolean; image_ids?: string[] }[] }, turns: number): string {
  const raw = JSON.stringify([article.title, article.blocks.map((b) => [b.text, !!b.locked, b.image_ids ?? []]), turns]);
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (Math.imul(31, h) + raw.charCodeAt(i)) | 0;
  return `${raw.length}:${h}`;
}

/** 지운 글의 표시(완성 · 임시저장 · 시작 방식 · 메모 연결)를 이 브라우저에서도 지운다 */
export function forgetPost(user: string, id: string) {
  removeFrom(`done:${user}`, id);
  const { [id]: _saved, ...saved } = savedMarks(user);
  writeJSON(`saved:${user}`, saved);
  writeJSON(`start:${user}:${id}`, null);
  writeJSON(`memo-post:${user}`, Object.fromEntries(Object.entries(memoPostIds(user)).filter(([, postId]) => postId !== id)));
  window.dispatchEvent(new Event('drafts-change'));
}
