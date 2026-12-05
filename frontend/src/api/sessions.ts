import { request } from './client';
import type { BackendBlock, SessionState, SessionSummary } from './types';

type Slow = { onSlow?: () => void; onVerySlow?: () => void };
type StateResponse = { state: SessionState };
type ReplyResponse = { reply: string; state: SessionState };

export type MessageBody = { message?: string; stop?: boolean; skip?: boolean; include?: boolean };

export const listSessions = () => request<{ sessions: SessionSummary[] }>('/api/sessions');

export const getSession = (id: string) => request<StateResponse>(`/api/sessions/${id}`);

/** 글 지우기. 그 글의 사진도 서버에서 함께 지워진다. */
export const deleteSession = (id: string) => request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' });

export const createSession = (memoId: string | null, o: Slow = {}) =>
  request<ReplyResponse>('/api/sessions', { method: 'POST', body: { memo_id: memoId }, llm: !!memoId, ...o });

export const sendMessage = (id: string, body: MessageBody, o: Slow = {}) =>
  request<ReplyResponse>(`/api/sessions/${id}/messages`, { method: 'POST', body, llm: true, ...o });

export const writeDraft = (id: string, o: Slow = {}) =>
  request<StateResponse>(`/api/sessions/${id}/draft`, { method: 'POST', llm: true, ...o });

/** 글 반영 뒤 진행도 계산. 꽉 차면 서버가 질문을 끝낸다 (needs_final). 글 반영 응답과 따로 불러 글을 먼저 보여 준다. */
export const updateProgress = (id: string) =>
  request<StateResponse>(`/api/sessions/${id}/progress`, { method: 'POST', llm: true });

export const continueSession = (id: string, o: Slow = {}) =>
  request<ReplyResponse>(`/api/sessions/${id}/continue`, { method: 'POST', llm: true, ...o });

export const computeMetrics = (id: string, o: Slow = {}) =>
  request<StateResponse>(`/api/sessions/${id}/metrics`, { method: 'POST', llm: true, ...o });

export type ArticleBody = { title: string; title_locked: boolean; blocks: BackendBlock[] };

/** 사용자가 고친 글 저장. 빠진 문단은 서버가 '사용자가 지운 문단'으로 기록해 다시 쓰지 않는다. */
export const putArticle = (id: string, article: ArticleBody) =>
  request<StateResponse>(`/api/sessions/${id}/article`, { method: 'PUT', body: article });

export type ArticleClassification = { where: string; what: string[] };
export type FinalAnalysisResult = { status: 'not_analyzed' | 'running' | 'ready' | 'unavailable'; differentiation_strength: string | null; experiential_strength: string | null; improvement: string | null; classification?: ArticleClassification | null };
/** 완성 글 말투 바꾸기 ('': 원래 말투, 아니면 기본 문체 id). 원문 · 문단 · 사진은 그대로, 바뀐 본문은 state.tone.texts로 온다 */
export const setTone = (id: string, tone: string) =>
  request<StateResponse>(`/api/sessions/${id}/tone`, { method: 'PUT', body: { tone }, llm: !!tone });

/** [말투 ▾] 메뉴: 기본 문체 3개 + 지금 쓰는 문체가 그중 하나면 그 id (자기 블로그 문체면 null) */
export const getToneOptions = () => request<{ current: string | null; options: { id: string; name: string }[] }>('/api/tone-options');

export const startFinalAnalysis = (id: string) => request<FinalAnalysisResult>(`/api/sessions/${id}/analysis`, { method: 'POST' });
export const getFinalAnalysis = (id: string) => request<FinalAnalysisResult>(`/api/sessions/${id}/analysis`);
