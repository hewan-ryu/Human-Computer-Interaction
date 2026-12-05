"""
작성 세션 하나의 상태: 질문 루프 + 실시간 글 + 지표. 개인 DB(writing_sessions)에 JSON으로 저장된다.
"""

from __future__ import annotations

import uuid
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field


def new_block_id() -> str:
    return "b_" + uuid.uuid4().hex[:10]


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    kind: Literal["normal", "memo", "skip", "request"] = "normal"  # memo: 메모로 시작, skip: 넘어가기, request: 글 수정 부탁
    include: bool = True                     # 사용자 답변: False면 '반영 없이 넘어가기' (글에 쓰지 않음)
    empathy: str = ""                        # AI 질문: 질문 앞에 붙는 짧은 공감
    reason: Optional[str] = None             # AI 질문: + 버튼으로 보는 질문 이유


class AskedQuestion(BaseModel):
    question: str
    target: str                              # "차별점" 또는 "측면/하위요소"
    kind: Literal["tail", "followup", "opening"]
    reason: Optional[str] = None


class CachedDoc(BaseModel):
    doc_id: str
    title: str = ""
    url: str = ""
    body: str


# ---------------------------------------------------------------- 글 (왼쪽 편집기)
class Block(BaseModel):
    id: str = Field(default_factory=new_block_id)
    kind: Literal["text", "image"] = "text"  # image: 사진 묶음 (text는 비어 있음)
    text: str = ""
    image_ids: List[str] = Field(default_factory=list)   # kind="image"일 때 사진 id (순서대로)
    auto: bool = False                       # 맛보가 자동으로 넣은 사진 블록 (사용자가 손대면 locked)
    locked: bool = False                     # 사용자가 직접 고친 문단·옮긴 사진 → AI가 다시 고치지 않음


class Article(BaseModel):
    title: str = ""
    title_locked: bool = False
    blocks: List[Block] = Field(default_factory=list)
    deleted_texts: List[str] = Field(default_factory=list)   # 사용자가 지운 문단 (다시 쓰지 않음)

    def text_blocks(self) -> List[Block]:
        return [b for b in self.blocks if b.kind == "text"]

    def placed_image_ids(self) -> List[str]:
        return [i for b in self.blocks if b.kind == "image" for i in b.image_ids]

    def plain_text(self) -> str:
        return "\n\n".join(b.text for b in self.text_blocks() if b.text.strip())

    def text_hash(self) -> str:
        import hashlib
        return hashlib.sha1((self.title + "\n" + self.plain_text()).encode()).hexdigest()[:12]


class PhotoQuestion(BaseModel):
    """글이 완성된 뒤 글에 못 들어간 사진으로 묻는 경험 질문 (server/photo_questions.py)"""
    photo_id: str
    question: str
    options: List[str] = Field(default_factory=list)
    reason: str = ""
    status: Literal["open", "answered", "skipped"] = "open"
    answer: str = ""


class PhotoLink(BaseModel):
    """답변 ↔ 사진 연결 (server/photo_links.py). 사진 자동 배치의 자리 힌트로만 쓴다."""
    photo_id: str
    answer: str                              # 이 사진을 이야기한 사용자 답 (앞부분)
    source: Literal["rule", "model"] = "rule"


class CoverPick(BaseModel):
    """대표 사진 추천 (server/cover_photo.py). chosen_by="user"면 사용자가 직접 고른 사진."""
    photo_id: str
    reason: str = ""
    alternatives: List[str] = Field(default_factory=list)
    chosen_by: Literal["bloex", "user"] = "bloex"
    recommended_id: str = ""                 # Bloex가 추천한 사진 (사용자가 바꿔도 남는다. 예전 데이터는 빈 값)
    recommended_reason: str = ""             # 그 사진을 추천한 이유
    text_hash: str = ""                      # 추천할 때의 글 (바뀌면 다시 추천)
    placed: List[str] = Field(default_factory=list)  # 추천할 때 글에 있던 사진 id (바뀌면 다시 추천)


class ToneVariant(BaseModel):
    """완성 글을 기본 문체의 말투로 바꾼 본문 (server/tone.py). 원문(article)은 그대로 두고 따로 저장한다."""
    base_hash: str                           # 바꿀 때의 본문 (본문이 바뀌면 이 결과는 버린다)
    texts: Dict[str, str] = Field(default_factory=dict)   # 문단 id → 바뀐 문단


class Metrics(BaseModel):
    coverage: Optional[int] = None           # 들어가야 할 내용 % (기준 항목이 없으면 None)
    distinctiveness: int = 0                 # 차별성 있는 내용 %
    must_have: List[str] = Field(default_factory=list)
    covered: List[str] = Field(default_factory=list)
    missing: List[str] = Field(default_factory=list)
    sentence_count: int = 0
    text_hash: str = ""                       # 계산할 때의 글 (바뀌면 다시 계산 필요)
    # ---- 진행도 (metrics.py compute_progress)
    progress: float = 0.0                     # 0~1. 1이면 글 완성 → 질문 자동 종료
    length_ratio: float = 0.0                 # 분량: 글자 수 ÷ 목표 (최대 1)
    length_target: int = 0                    # 목표 글자 수 (공백 제외)
    distinct_count: int = 0                   # '나만의 이야기' 문장 수


# ---------------------------------------------------------------- 세션
class SessionState(BaseModel):
    session_id: str = Field(default_factory=lambda: uuid.uuid4().hex)
    memo_id: Optional[str] = None
    # 기존/향후 분류 파이프라인의 결과를 받는 연결점. 여기서 새로 분류하지 않는다.
    article_type: Optional[str] = None
    source_doc_id: Optional[str] = None
    source_url: Optional[str] = None
    title_analysis_context: Optional[dict] = None  # 제목만 수정할 때 기존 평가 연결 보존
    final_analysis: Optional[dict] = None  # 내부 전용, public_view에는 노출하지 않는다.

    # ---- 질문 루프 (명세의 상태)
    conversation: List[Message] = Field(default_factory=list)
    cached_docs: List[CachedDoc] = Field(default_factory=list)       # 현재 라운드 검색 결과
    used_doc_ids: List[str] = Field(default_factory=list)            # 모든 라운드 누적
    aspect_map: Dict[str, Dict[str, List[str]]] = Field(default_factory=dict)
    asked_questions: List[AskedQuestion] = Field(default_factory=list)

    # ---- 추가 상태
    all_aspects: Dict[str, Dict[str, List[str]]] = Field(default_factory=dict)   # 모든 라운드 측면 누적 (지표용)
    skipped: List[AskedQuestion] = Field(default_factory=list)       # '이 질문은 넘어갈게요'
    priority_targets: List[str] = Field(default_factory=list)        # '더 쓰러 가기': 먼저 물을 부족한 항목
    round: int = 0
    round_limit: int = 3
    round_active: bool = False
    last_query: str = ""
    current_tail: Optional[AskedQuestion] = None
    followup_count: int = 0
    finished: bool = False
    finish_reason: Optional[Literal["no_more_docs", "max_rounds", "user_stop", "complete"]] = None
    completed: bool = False                  # 진행도가 꽉 차서 자동 종료된 적 있음 ('더 쓰러 가기' 뒤엔 다시 자동 종료 안 함)
    needs_topic: bool = False                # 사용자가 쓸 경험이 없다고 함 → 주제 추천 버튼
    must_have_fixed: List[str] = Field(default_factory=list)  # 들어가야 할 내용: 처음 정해지면 고정 (coverage가 내려가지 않게)
    edit_requests: List[str] = Field(default_factory=list)   # 대화 중 받은 글 수정 부탁 (글을 다시 쓸 때도 지킴)
    photo_seen_blocks: List[str] = Field(default_factory=list)  # 사진 자동 배치 때 이미 본 문단 id
    photo_offered: List[str] = Field(default_factory=list)      # 자동 배치에 한 번이라도 내놓은 사진 id
    photo_questions: List[PhotoQuestion] = Field(default_factory=list)  # 남은 사진 질문 (한 번 만들면 다시 안 만듦)
    cover: Optional[CoverPick] = None        # 대표 사진 추천 (글 완성 뒤)
    photo_links: List[PhotoLink] = Field(default_factory=list)  # 답변마다 찾은 관련 사진 (배치 힌트, 내부 전용)
    tone: str = ""                           # 완성 화면에서 고른 말투 (기본 문체 id, "": 원래 말투)
    tone_results: Dict[str, ToneVariant] = Field(default_factory=dict)   # 말투별로 바꾼 본문 (다시 고르면 바로)

    # ---- 글 / 지표
    article: Article = Field(default_factory=Article)
    drafted_turns: int = 0                   # 글에 반영된 사용자 재료(답변·메모) 수
    final_turns: int = -1                    # 최종 완성 글을 쓸 때의 재료 수 (-1: 아직 안 씀)
    metrics: Optional[Metrics] = None

    def material_count(self) -> int:
        """글의 재료가 되는 사용자 메시지 수 (반영하기로 한 답변 + 메모)."""
        return sum(1 for m in self.conversation if m.role == "user" and m.kind != "skip" and m.include)

    def needs_final(self) -> bool:
        """질문이 끝났는데 최종 완성 글을 아직 안 썼거나, 그 뒤로 재료가 늘었음."""
        return self.finished and self.material_count() > 0 and self.final_turns != self.material_count()

    def suggest_topic(self) -> Optional[str]:
        """진행도 아래 제안: 들어가야 할 내용이 하나라도 빠져 있으면 항상, 빠진 항목 이름 하나.
        참고 글에 많이 나온 항목부터. 지금 질문하고 있는 항목은 되도록 피하고, 그것만 남았으면 그 항목.
        분량·지표가 지금 글보다 오래됐는지와 관계없이 마지막으로 계산한 missing을 쓴다."""
        m = self.metrics
        if not m or not m.missing:
            return None
        cur = self.current_tail.target.strip() if self.current_tail else ""
        for item in m.missing:
            if cur and (item == cur or item.split("/")[0] == cur or cur.split("/")[0] == item):
                continue
            return item.split("/")[-1]
        return m.missing[0].split("/")[-1]

    def skipped_targets(self) -> set:
        return {q.target for q in self.skipped if q.target and q.target != "차별점"}

    def public_view(self) -> dict:
        """front에 돌려줄 상태 (참고 글 본문 제외)."""
        return {
            "session_id": self.session_id,
            "conversation": [m.model_dump() for m in self.conversation],
            "current_question": self.current_tail.model_dump() if self.current_tail else None,
            "round": self.round,
            "aspect_map": self.aspect_map,
            "references": [{"doc_id": d.doc_id, "title": d.title, "url": d.url} for d in self.cached_docs],
            "finished": self.finished,
            "finish_reason": self.finish_reason,
            "article": self.article.model_dump(),
            "draft_stale": self.drafted_turns < self.material_count() or self.needs_final(),
            "needs_final": self.needs_final(),
            "needs_topic": self.needs_topic,
            "metrics": self.metrics.model_dump() if self.metrics else None,
            "metrics_stale": bool(self.metrics) and self.metrics.text_hash != self.article.text_hash(),
            "progress": self.metrics.progress if self.metrics else 0.0,
            "suggest_topic": self.suggest_topic(),
            "photo_questions": [q.model_dump() for q in self.photo_questions],
            "cover": self.cover.model_dump(include={"photo_id", "reason", "alternatives", "chosen_by", "recommended_id"}) if self.cover else None,
            "tone": self.tone_view(),
        }

    def body_hash(self) -> str:
        """본문 문단(id와 글)만 본 값. 제목만 바꿔도 말투 결과는 그대로 쓴다."""
        import hashlib
        return hashlib.sha1(repr([[b.id, b.text] for b in self.article.text_blocks()]).encode()).hexdigest()[:12]

    def tone_result(self, tone: str) -> Optional[ToneVariant]:
        """지금 본문에 맞는 말투 결과 (본문이 바뀌었으면 None)."""
        v = self.tone_results.get(tone)
        return v if v and v.base_hash == self.body_hash() else None

    def tone_view(self) -> Optional[dict]:
        """고른 말투가 지금 본문에 맞을 때만 {"selected", "texts"}. 아니면 None (원래 말투)."""
        v = self.tone_result(self.tone) if self.tone else None
        return {"selected": self.tone, "texts": v.texts} if v else None
