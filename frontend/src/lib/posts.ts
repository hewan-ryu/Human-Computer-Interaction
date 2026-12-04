/**
 * 내 글 목록. 백엔드 목록에는 제목과 날짜만 있어서 글마다 내용을 따로 불러온다 (BACKEND_TODO.md).
 * 아직 아무 이야기도 안 한 빈 글은 목록에 보이지 않는다.
 * 임시저장 글은 [임시저장]을 누른 글만 보인다 (서버에는 다 남아 있다). 날짜도 임시저장한 때.
 */
import { useCallback, useEffect, useState } from 'react';
import { materialLevel, type Material } from '../api/convert';
import { getSession, listSessions } from '../api/sessions';
import type { BackendArticle, SessionState } from '../api/types';
import { doneIds, savedMarks } from './postMeta';
import { t } from '../i18n';

export type PostSummary = {
  id: string;
  title: string;
  status: 'draft' | 'done';
  first: string;
  last: string;
  updatedAt: string;
  material: Material;
  article: BackendArticle;
  state: SessionState;
};

const MAX_POSTS = 40;

export function usePosts(userKey: string) {
  const [posts, setPosts] = useState<PostSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { sessions } = await listSessions();
      const done = new Set(doneIds(userKey));
      const saved = savedMarks(userKey);
      const shown = sessions.filter((s) => done.has(s.id) || saved[s.id]);
      const states = await Promise.all(
        shown.slice(0, MAX_POSTS).map((s) =>
          getSession(s.id)
            .then((r) => ({ s, state: r.state }))
            .catch(() => null),
        ),
      );
      const out: PostSummary[] = [];
      for (const item of states) {
        if (!item) continue;
        const { s, state } = item;
        const blocks = state.article.blocks.filter((b) => b.text.trim());
        const talked = state.conversation.some((m) => m.role === 'user' && m.kind !== 'skip');
        if (!talked && blocks.length === 0) continue;
        out.push({
          id: s.id,
          title: state.article.title || s.title || '', // 비면 화면에서 '제목 없는 글'
          status: done.has(s.id) ? 'done' : 'draft',
          first: blocks[0]?.text.replace(/\s+/g, ' ') ?? '',
          last: blocks[blocks.length - 1]?.text.replace(/\s+/g, ' ') ?? '', // 비면 화면에서 안내 문구
          updatedAt: done.has(s.id) ? s.updated_at : saved[s.id]?.at ?? s.updated_at,
          material: materialLevel(blocks),
          article: state.article,
          state,
        });
      }
      out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setPosts(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('글을 불러오지 못했어요.'));
      setPosts([]);
    }
  }, [userKey]);

  useEffect(() => {
    void load();
  }, [load]);

  return { posts, error, reload: load };
}

export const MATERIAL_LABEL: Record<Material, string> = { none: '아직', low: '부족', ok: '적당', rich: '넉넉' };
