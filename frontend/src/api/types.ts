/** 백엔드 응답 모양. server/state.py의 public_view(), server/storage.py와 같다. 백엔드는 고치지 않는다. */

export type User = {
  id: number;
  email: string;
  blog_name: string;
  blog_url: string;
  is_demo: boolean;
};

export type Profile = {
  id: number;
  status: 'building' | 'ready' | 'failed';
  error: string | null;
  features: Record<string, unknown> | null;
  examples: { post_index: number; excerpt: string; title?: string }[];
  post_count: number;
  created_at: string;
} | null;

export type AuthResponse = { token: string; user: User; profile: Profile };

export type BackendMessage = {
  role: 'user' | 'assistant';
  content: string;
  kind: 'normal' | 'memo' | 'skip' | 'request'; // request: 답이 아니라 글 수정 부탁
  include: boolean;
  empathy: string;
  reason: string | null;
};

/** kind="image"면 사진 묶음 (text는 비어 있음). 예전 응답에는 kind·image_ids가 없을 수 있어 선택값. */
export type BackendBlock = {
  id: string;
  text: string;
  locked: boolean;
  kind?: 'text' | 'image';
  image_ids?: string[];
  /** Bloex가 자동으로 넣은 사진 블록 */
  auto?: boolean;
};

export const isImageBlock = (b: BackendBlock) => b.kind === 'image';

/** 올린 사진 (server/storage.py photos). status: excluded = 사용자가 뺀 사진 */
export type Photo = {
  id: string;
  session_id: string;
  filename: string;
  upload_order: number;
  taken_at: string | null;
  width: number;
  height: number;
  /** active: 쓸 사진, candidate: 비슷한 사진 묶음의 다른 컷, excluded: 사용자가 뺀 사진 */
  status: 'active' | 'candidate' | 'excluded';
  caption: PhotoCaption | null;
  /** 비슷한 사진 묶음 (혼자면 null) */
  cluster_id: string | null;
  created_at: string;
  /** 흐림 · 어두움 · 잘림 · 개인정보 (목록 응답에만) */
  flags?: string[];
};

/** server/photo_caption.py SCHEMA */
export type PhotoCaption = {
  type: string;
  menu: string;
  shot: string;
  detail: string;
  text_in_photo: string;
  quality: string;
  privacy: boolean;
};

export type BackendArticle = {
  title: string;
  title_locked: boolean;
  blocks: BackendBlock[];
  deleted_texts: string[];
};

export type BackendMetrics = {
  coverage: number | null;
  distinctiveness: number;
  must_have: string[];
  covered: string[];
  missing: string[];
  sentence_count: number;
  text_hash: string;
  progress: number; // 0~1, 1이면 글 완성 (서버가 질문을 끝냄)
  length_ratio: number;
  length_target: number;
  distinct_count: number;
};

export type AskedQuestion = {
  question: string;
  target: string;
  kind: 'tail' | 'followup' | 'opening';
  reason: string | null;
};

export type SessionState = {
  session_id: string;
  conversation: BackendMessage[];
  current_question: AskedQuestion | null;
  round: number;
  aspect_map: Record<string, Record<string, string[]>>;
  references: { doc_id: string; title: string; url: string }[];
  finished: boolean;
  finish_reason: 'no_more_docs' | 'max_rounds' | 'user_stop' | 'complete' | null;
  article: BackendArticle;
  draft_stale: boolean;
  needs_final: boolean;
  needs_topic: boolean;
  metrics: BackendMetrics | null;
  metrics_stale: boolean;
  progress: number; // 진행도 0~1 (숫자는 보여 주지 않고 칸으로)
  suggest_topic: string | null; // 빠진 '들어가야 할 내용' 중 가장 중요한 것 하나 (커버리지가 꽉 차면 null)
  /** 글 완성 뒤 글에 못 들어간 사진으로 묻는 경험 질문 (예전 응답에는 없음) */
  photo_questions?: PhotoQuestion[];
  /** 대표 사진 추천 (POST cover 전에는 null, 예전 응답에는 없음) */
  cover?: CoverPick | null;
  /** 완성 화면에서 고른 말투로 바꾼 본문 (문단 id → 글). 원래 말투면 null, 예전 응답에는 없음 */
  tone?: { selected: string; texts: Record<string, string> } | null;
};

/** 대표 사진 (server/cover_photo.py). chosen_by="user"면 사용자가 직접 고른 사진 (reason이 빌 수 있음) */
export type CoverPick = {
  photo_id: string;
  reason: string;
  alternatives: string[];
  chosen_by: 'bloex' | 'user';
  /** Bloex가 추천한 사진 (사용자가 바꿔도 남는다. 예전 응답에는 없음) */
  recommended_id?: string;
};

export type PhotoQuestion = {
  photo_id: string;
  question: string;
  options: string[];
  reason: string;
  status: 'open' | 'answered' | 'skipped';
  answer: string;
};

export type SessionSummary = { id: string; title: string; created_at: string; updated_at: string };

/** 메모. created_at은 처음 쓴 날(화면에 보이는 날짜), updated_at은 고친 날(화면에는 안 보임, 예전 메모는 없음) */
export type Memo = { id: string; text: string; created_at: string; updated_at?: string | null };
