"""
대화형 블로그 글쓰기 API

실행 (저장소 루트에서):
    pip install -r server/requirements.txt
    cp server/.env.example server/.env    # MINIAPP_LLM_BASE_URL, MINIAPP_LLM_API_KEY 입력
    python -m rag.build_index             # 공통 DB 벡터 인덱스 (최초 1회)
    uvicorn server.app:app --reload --port 8000

    DEMO_MODE=1은 글쓰기만 모의 실행한다. 신규 개인 문체 생성에는 실제 LLM 설정이 필요하다.

주요 API (문체 선택 후 Authorization: Bearer <token>)
    POST /api/entry/check · register · login   블로그 ID + 비밀번호 4자리 (등록 여부, 비밀번호 정하기, 로그인)
    POST /api/entry/start, GET /api/entry, POST /api/entry/retry
    GET /api/entry/defaults, POST /api/entry/default           기본 문체 선택
    GET /api/entry/publish-cycle                              내 발행 주기 (최근 글 30개, 프로필 화면)
    POST /api/auth/logout, GET /api/me                       세션 종료/복원
    GET /api/profile                                        적용 문체 프로필
    PUT  /api/profile/features  {summary, voice{..}, layout{..}}  말투·구조 직접 고치기 (보낸 항목만)
    GET/POST /api/memos,  PUT/DELETE /api/memos/{id}   (PUT {text}: 메모 고치기, 처음 쓴 날은 그대로)
    GET/POST /api/sessions                                    작성 세션 목록 / 새 글 (memo_id로 메모에서 시작)
    GET/DELETE /api/sessions/{id}                             글 하나 보기 / 지우기 (사진도 함께)
    POST /api/sessions/{id}/messages   {message, stop, skip, include}  답변 → 다음 질문 (include=false: 반영 없이 넘어가기)
                                       글 수정 부탁("○○ 아래로 옮겨줘")이면 글만 고치고 같은 질문 (응답에 edited: true)
    POST /api/sessions/{id}/draft                             실시간 글 갱신 (질문이 끝났으면 최종 완성). 글만 바로 돌려준다
    POST /api/sessions/{id}/progress                          글 반영 뒤 진행도 계산, 꽉 차면 질문 자동 종료 ('글이 완성됐어요!')
    PUT  /api/sessions/{id}/article                           사용자가 고친 글 저장 (잠금)
    POST /api/sessions/{id}/metrics                           지표 계산
    POST /api/sessions/{id}/continue                          '더 쓰러 가기'
    GET/POST /api/sessions/{id}/photos  (POST: multipart files)   사진 목록 / 올리기
    GET  /api/photos/{id}/{full|thumb}                        사진 파일 (JPEG)
    PUT  /api/photos/{id}  {status: active|candidate|excluded} 사진 빼기 / 다시 쓰기 / 다른 컷으로 바꾸기
    POST /api/sessions/{id}/photos/place  {all?}              사진 자동 배치 (글은 그대로, 문단 사이에만, Claude면 사진을 보고 한 번 더 확인)
    POST /api/sessions/{id}/photo-questions                   글 완성 뒤 남은 사진으로 경험 질문 (최대 3장)
    POST /api/sessions/{id}/photo-questions/{photo_id}  {answer | skip}  답 → 문단 + 사진 넣기
    POST /api/sessions/{id}/cover                             대표 사진 추천 (글에 들어간 사진 중 한 장 + 이유)
    PUT  /api/sessions/{id}/cover        {photo_id}           대표 사진 직접 고르기
    GET  /api/tone-options                                    말투 메뉴: 기본 문체 3개 + 지금 쓰는 기본 문체 id
    PUT  /api/sessions/{id}/tone         {tone: ""|기본 문체 id}  완성 글 말투만 기본 문체처럼 바꿔 보기 (원문 · 문단 · 사진 그대로)
         사진을 올리면 백그라운드로 정리: 비슷한 사진 묶기(후보 컷), 흐림·어두움, 사진 설명(ANTHROPIC_API_KEY면 Claude, 없으면 VibeHub 게이트웨이)
"""

from __future__ import annotations

import os
import re
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import List, Literal, Optional

from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parent / ".env")

from . import claude, photo_caption, photo_placement, photo_service  # noqa: E402
from . import cover_photo, photo_links, tone  # noqa: E402
from . import photo_questions as photo_question_lib  # noqa: E402
from . import photos as photo_files  # noqa: E402
from . import storage  # noqa: E402
from .draft_writer import (apply_edit_output, apply_user_edit, edit_by_request, merge_draft,  # noqa: E402
                           style_section, write_draft)
from .metrics import compute_metrics, keep_progress, length_target  # noqa: E402
from .question_loop import QuestionLoop, wants_to_stop  # noqa: E402
from .state import Article, Block, CoverPick, SessionState, ToneVariant  # noqa: E402
from .style_profile import fetch_latest_posts  # noqa: E402

DEMO_MODE = os.getenv("DEMO_MODE") == "1"

if DEMO_MODE:
    from . import demo
    complete_json, search, get_docs, fetch_posts = demo.fake_complete_json, demo.search, demo.get_docs, demo.sample_posts
else:
    from rag.retrieve import get_docs, search_similar

    from .llm import complete_json

    def search(q, exclude, k):
        return search_similar(q, exclude=exclude, k=k)

    fetch_posts = fetch_latest_posts

try:
    from openai import APIError as _APIError
except ImportError:                                  # 데모 모드에서 openai가 없어도 동작
    class _APIError(Exception):
        pass
from .llm import LLMError  # noqa: E402

DEMO_EMAIL = "demo@moa.local"

app = FastAPI()
app.add_middleware(CORSMiddleware,
                   allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
                   allow_methods=["*"], allow_headers=["*"])
storage.init_db()
loop = QuestionLoop(complete_json=complete_json, search=search, get_docs=get_docs)

_locks: dict = {}
_locks_guard = threading.Lock()


def session_lock(session_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(session_id, threading.Lock())


# ================================================================ 인증
def session_user(authorization: str = Header(default="")) -> dict:
    token = authorization.removeprefix("Bearer ").strip()
    user = storage.user_for_token(token) if token else None
    if user is None:
        raise HTTPException(401, "시작 화면에서 문체 프로필을 선택해 주세요.")
    user["token"] = token
    return user


from .entry import store as entry_store
from .entry.api import make_router as entry_router
entry_store.init_db()
from .llm import complete_json as entry_complete_json
app.include_router(entry_router(session_user, entry_complete_json))


def current_user(user: dict = Depends(session_user)) -> dict:
    state = entry_store.resolve(user["id"])
    if state["status"] != "ready":
        raise HTTPException(403, "먼저 문체 프로필을 선택해 주세요.")
    return user


@app.post("/api/auth/logout")
def logout(user: dict = Depends(session_user)):
    storage.revoke_token(user["token"])
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(session_user)):
    entry = entry_store.resolve(user["id"])
    return {"user": {k: v for k, v in user.items() if k != "token"}, "profile": storage.latest_profile(user["id"]),
            "demo_mode": DEMO_MODE, "entry": entry}


# 기존 비밀번호/공유 데모/계정 변경 진입 API는 더 이상 제공하지 않는다.
def _not_shared_demo(user: dict):
    if user.get("is_demo"):
        raise HTTPException(403, "공유 데모 프로필은 바꿀 수 없어요.")


@app.get("/api/profile")
def get_profile(user: dict = Depends(current_user)):
    return {"profile": storage.latest_profile(user["id"])}


class VoiceEdit(BaseModel):
    """말투 (style_profile.py VOICE_FIELDS)"""
    tone: Optional[str] = None
    sentence_endings: Optional[List[str]] = None
    sentence_length: Optional[str] = None
    expressions: Optional[str] = None
    habits: Optional[List[str]] = None


class LayoutEdit(BaseModel):
    """구조 (style_profile.py LAYOUT_FIELDS)"""
    paragraphing: Optional[str] = None
    image_rhythm: Optional[str] = None
    emoji: Optional[str] = None
    hashtags: Optional[str] = None
    self_promotion: Optional[str] = None
    place_info: Optional[str] = None
    subheadings: Optional[str] = None
    flow: Optional[str] = None


class ToneEditRequest(BaseModel):
    """사용자가 고친 말투·구조. 보낸 항목만 바꾼다 (style_profile.py SCHEMA_PROFILE의 features와 같은 이름)."""
    summary: Optional[str] = None
    voice: Optional[VoiceEdit] = None
    layout: Optional[LayoutEdit] = None


def _clean_edit(value):
    if isinstance(value, list):
        return [v.strip()[:100] for v in value if v.strip()][:10]
    return value.strip()[:500]


@app.put("/api/profile/features")
def edit_profile_features(req: ToneEditRequest, user: dict = Depends(current_user)):
    """말투 직접 고치기. 다음 글 반영부터 고친 말투로 쓴다. '다시 분석'하면 새 분석으로 바뀐다."""
    _not_shared_demo(user)
    changes = {}
    for key, value in req.model_dump(exclude_none=True).items():
        if isinstance(value, dict):
            if value:
                changes[key] = {k: _clean_edit(v) for k, v in value.items()}
        else:
            changes[key] = _clean_edit(value)
    if not changes:
        raise HTTPException(400, "바꿀 내용이 없어요.")
    profile = storage.update_profile_features(user["id"], changes)
    if profile is None:
        raise HTTPException(409, "아직 분석한 말투가 없어요. 먼저 분석해 주세요.")
    return {"profile": profile}


# ================================================================ 메모
class MemoRequest(BaseModel):
    text: str


@app.get("/api/memos")
def memos(user: dict = Depends(current_user)):
    return {"memos": storage.list_memos(user["id"])}


@app.post("/api/memos")
def add_memo(req: MemoRequest, user: dict = Depends(current_user)):
    text = req.text.strip()
    if not text:
        raise HTTPException(400, "메모 내용을 입력해주세요.")
    return {"memo": storage.add_memo(user["id"], text[:2000])}


@app.put("/api/memos/{memo_id}")
def edit_memo(memo_id: str, req: MemoRequest, user: dict = Depends(current_user)):
    text = req.text.strip()
    if not text:
        raise HTTPException(400, "메모 내용을 입력해주세요.")
    memo = storage.update_memo(user["id"], memo_id, text[:2000])
    if memo is None:
        raise HTTPException(404, "메모를 찾을 수 없어요.")
    return {"memo": memo}


@app.delete("/api/memos/{memo_id}")
def delete_memo(memo_id: str, user: dict = Depends(current_user)):
    storage.delete_memo(user["id"], memo_id)
    return {"ok": True}


# ================================================================ 작성 세션
def _load(user: dict, session_id: str) -> SessionState:
    raw = storage.load_session(user["id"], session_id)
    if raw is None:
        raise HTTPException(404, "글을 찾을 수 없어요.")
    return SessionState.model_validate_json(raw)


def _save(user: dict, s: SessionState):
    storage.save_session(user["id"], s.session_id, s.model_dump_json())


def _llm_errors(fn):
    """LLM·검색 실패를 HTTP 오류로. 실패하면 상태는 저장하지 않는다."""
    try:
        return fn()
    except (LLMError, _APIError) as e:
        raise HTTPException(502, f"AI 응답을 받지 못했어요. 잠시 후 다시 시도해 주세요. ({e})")
    except FileNotFoundError as e:                   # 공통 DB 벡터 인덱스가 아직 없음
        raise HTTPException(503, str(e))


class NewSessionRequest(BaseModel):
    memo_id: Optional[str] = None


class MessageRequest(BaseModel):
    message: str = ""
    stop: bool = False
    skip: bool = False
    include: bool = True


class BlockIn(BaseModel):
    id: str = ""
    kind: Literal["text", "image"] = "text"
    text: str = ""
    image_ids: List[str] = []
    locked: bool = False
    auto: bool = False


class ArticleIn(BaseModel):
    title: str = ""
    title_locked: bool = False
    blocks: List[BlockIn] = []


@app.get("/api/sessions")
def sessions(user: dict = Depends(current_user)):
    return {"sessions": storage.list_sessions(user["id"])}


@app.post("/api/sessions")
def new_session(req: NewSessionRequest, user: dict = Depends(current_user)):
    memo = storage.get_memo(user["id"], req.memo_id) if req.memo_id else None
    if req.memo_id and memo is None:
        raise HTTPException(404, "메모를 찾을 수 없어요.")
    s, reply = _llm_errors(lambda: loop.start(memo_text=memo["text"] if memo else None,
                                              memo_id=memo["id"] if memo else None))
    _save(user, s)
    return {"reply": reply, "state": s.public_view()}


@app.get("/api/sessions/{session_id}")
def get_session(session_id: str, user: dict = Depends(current_user)):
    return {"state": _load(user, session_id).public_view()}


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: str, user: dict = Depends(current_user)):
    with session_lock(session_id):
        if not storage.delete_session(user["id"], session_id):
            raise HTTPException(404, "글을 찾을 수 없어요.")
    return {"ok": True}


def _commit_loop(user: dict, working: SessionState) -> SessionState:
    """질문 루프 결과를 저장. 그사이 사용자가 고친 글·지표는 최신 것을 유지한다."""
    with session_lock(working.session_id):
        latest = _load(user, working.session_id)
        working.article, working.drafted_turns, working.metrics = latest.article, latest.drafted_turns, latest.metrics
        working.final_analysis = latest.final_analysis
        working.final_turns = latest.final_turns
        _save(user, working)
    return working


@app.post("/api/sessions/{session_id}/messages")
def send_message(session_id: str, req: MessageRequest, user: dict = Depends(current_user)):
    working = _load(user, session_id)
    message = req.message.strip()
    # 질문에 대한 답이 아니라 글 수정 부탁이면: 질문 루프는 그대로 두고 글만 고친 뒤 같은 질문을 다시 보여 준다
    if message and req.include and not (req.stop or req.skip or wants_to_stop(message)):
        instruction = _llm_errors(lambda: loop.detect_edit_request(working, message))
        if instruction:
            return _edit_request(user, working, message, instruction)
    reply = _llm_errors(lambda: loop.handle_user_message(working, req.message, stop=req.stop,
                                                               skip=req.skip, include=req.include))
    saved = _commit_loop(user, working)
    if message and req.include and not (req.stop or req.skip):
        _queue_photo_links(user, saved)
    return {"reply": reply, "state": saved.public_view()}


# 답변 ↔ 사진 연결 (server/photo_links.py): 응답을 막지 않게 백그라운드로. 한 줄로 처리해 답 순서를 지킨다.
_link_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="photo-links")


def _queue_photo_links(user: dict, s: SessionState):
    idx = next((i for i in range(len(s.conversation) - 1, -1, -1) if s.conversation[i].role == "user"), None)
    if idx is None or not s.conversation[idx].include or s.conversation[idx].kind != "normal":
        return                                        # 소극적인 답·넘어가기 → 글에 안 쓰는 답이라 연결하지 않음
    answer = s.conversation[idx].content
    question = photo_links.last_question(s.conversation, idx)
    _link_pool.submit(_link_photos, user, s.session_id, answer, question)


def _link_photos(user: dict, session_id: str, answer: str, question: str):
    try:
        photos = storage.list_photos(user["id"], session_id)
        if not photos:
            return
        snapshot = _load(user, session_id)
        linked = {link.photo_id for link in snapshot.photo_links}
        call = None if DEMO_MODE else complete_json   # 데모: 코드 규칙만
        found = photo_links.find_links(answer, question, photos, snapshot.article, linked, call)
        if not found:
            return
        with session_lock(session_id):
            latest = _load(user, session_id)
            have = {link.photo_id for link in latest.photo_links}
            latest.photo_links += [link for link in found if link.photo_id not in have]
            _save(user, latest)
    except Exception as e:  # noqa: BLE001 — 힌트일 뿐이라 실패해도 대화에 영향이 없게
        print(f"[photo_links] 연결 실패: {e}")


def _edit_request(user: dict, working: SessionState, message: str, instruction: str) -> dict:
    profile = storage.latest_profile(user["id"], ready_only=True)
    output = _llm_errors(lambda: edit_by_request(working, instruction, profile, complete_json))
    with session_lock(working.session_id):
        latest = _load(user, working.session_id)     # LLM이 고치는 동안 사용자가 고친 문단도 잠금 유지
        latest.article = apply_edit_output(latest.article, output)
        reply = loop.record_edit_request(latest, message, instruction, output.get("reply", ""))
        _save(user, latest)
    return {"reply": reply, "state": latest.public_view(), "edited": True}


@app.post("/api/sessions/{session_id}/continue")
def continue_writing(session_id: str, user: dict = Depends(current_user)):
    working = _load(user, session_id)
    if not working.finished:
        raise HTTPException(409, "아직 대화가 진행 중이에요.")
    if working.metrics is None or working.metrics.text_hash != working.article.text_hash():
        target = length_target(storage.latest_profile(user["id"], ready_only=True))
        working.metrics = _llm_errors(lambda: compute_metrics(working, complete_json, target))
    reply = _llm_errors(lambda: loop.reopen(working, list(working.metrics.missing)))
    with session_lock(session_id):
        latest = _load(user, session_id)
        working.article, working.drafted_turns, working.final_turns = (latest.article, latest.drafted_turns,
                                                                       latest.final_turns)
        working.final_analysis = latest.final_analysis
        _save(user, working)
    return {"reply": reply, "state": working.public_view()}


@app.put("/api/sessions/{session_id}/article")
def edit_article(session_id: str, req: ArticleIn, user: dict = Depends(current_user)):
    own = {p["id"] for p in storage.list_photos(user["id"], session_id)}
    blocks = []
    for b in req.blocks:
        fields = {"kind": b.kind, "text": b.text if b.kind == "text" else "", "locked": b.locked, "auto": b.auto,
                  "image_ids": [i for i in dict.fromkeys(b.image_ids) if i in own] if b.kind == "image" else []}
        blocks.append(Block(id=b.id, **fields) if b.id else Block(**fields))
    edited = Article(title=req.title, title_locked=req.title_locked, blocks=blocks)
    with session_lock(session_id):
        s = _load(user, session_id)
        s.article = apply_user_edit(s.article, edited)
        _save(user, s)
    return {"state": s.public_view()}


@app.post("/api/sessions/{session_id}/draft")
def update_draft(session_id: str, user: dict = Depends(current_user)):
    snapshot = _load(user, session_id)
    if snapshot.material_count() == 0:
        return {"state": snapshot.public_view()}     # 아직 쓸 재료가 없음
    final = snapshot.needs_final()                    # 질문이 끝났으면 글 전체를 다듬는 최종 완성
    profile = storage.latest_profile(user["id"], ready_only=True)
    output = _llm_errors(lambda: write_draft(snapshot, profile, complete_json, final=final))
    with session_lock(session_id):
        latest = _load(user, session_id)             # LLM이 쓰는 동안 사용자가 고친 문단도 잠금 유지
        latest.article = merge_draft(latest.article, output)
        latest.drafted_turns = max(latest.drafted_turns, snapshot.material_count())
        if final:
            latest.final_turns = snapshot.material_count()
        _save(user, latest)
    # 진행도(지표)는 LLM을 한 번 더 부른다. 그걸 기다리면 글이 늦게 보여서, 프런트가 /progress로 따로 부른다
    return {"state": latest.public_view()}


@app.post("/api/sessions/{session_id}/progress")
def update_progress(session_id: str, user: dict = Depends(current_user)):
    """글 반영 뒤 진행도 다시 계산 (실패해도 오류 없이 지금 상태). 꽉 차면 질문을 끝낸다 → needs_final."""
    s = _load(user, session_id)
    if s.metrics and s.metrics.text_hash == s.article.text_hash():
        return {"state": s.public_view()}            # 이미 지금 글로 계산함
    profile = storage.latest_profile(user["id"], ready_only=True)
    return {"state": _update_progress(user, s, profile).public_view()}


def _update_progress(user: dict, s: SessionState, profile) -> SessionState:
    """글 반영 뒤 진행도(지표)를 다시 계산한다. 꽉 차면 질문을 끝낸다 ('글이 완성됐어요!').
    지표 계산이 실패해도 글 반영은 이미 저장됐으므로 오류로 돌려주지 않는다 (진행도만 그대로)."""
    try:
        metrics = compute_metrics(s, complete_json, length_target(profile))
    except (LLMError, _APIError, FileNotFoundError):
        return s
    with session_lock(s.session_id):
        latest = _load(user, s.session_id)
        if latest.article.text_hash() != metrics.text_hash:   # 그사이 사용자가 글을 고침 → 다음 반영 때 계산
            return latest
        metrics = keep_progress(latest.metrics, metrics)   # 글이 줄지 않았으면 진행도는 내려가지 않음
        latest.metrics = metrics
        if metrics.progress >= 1:
            loop.complete(latest)
        _save(user, latest)
    return latest


@app.post("/api/sessions/{session_id}/metrics")
def update_metrics(session_id: str, user: dict = Depends(current_user)):
    snapshot = _load(user, session_id)
    target = length_target(storage.latest_profile(user["id"], ready_only=True))
    metrics = _llm_errors(lambda: compute_metrics(snapshot, complete_json, target))
    with session_lock(session_id):
        latest = _load(user, session_id)
        latest.metrics = keep_progress(latest.metrics, metrics)
        _save(user, latest)
    return {"state": latest.public_view()}


# ================================================================ 사진
CAPTION_CALL = demo.fake_caption_call if DEMO_MODE else None   # None: 사진 모델(Claude 또는 게이트웨이)이 있으면 실제 호출


def _photos_view(user: dict, session_id: str) -> dict:
    return photo_service.photos_view(user["id"], session_id,
                                     captioning=DEMO_MODE or photo_caption.enabled())


@app.get("/api/sessions/{session_id}/photos")
def list_photos(session_id: str, user: dict = Depends(current_user)):
    """photos(촬영 시각 순, flags: 흐림·어두움·잘림·개인정보), analyzing: 정리 중, captioning: 설명 기능 켜짐"""
    _load(user, session_id)                           # 내 글인지 확인
    return _photos_view(user, session_id)


@app.post("/api/sessions/{session_id}/photos")
async def upload_photos(session_id: str, tasks: BackgroundTasks, files: List[UploadFile] = File(...),
                        user: dict = Depends(current_user)):
    """여러 장을 한 번에 올린다. 읽지 못한 파일은 건너뛰고 errors에 이유를 남긴다.
    응답 뒤 백그라운드로 정리한다: 비슷한 사진 묶기, 흐림·어두움, 사진 설명."""
    _load(user, session_id)
    room = photo_files.MAX_PHOTOS_PER_SESSION - storage.count_photos(user["id"], session_id)
    added, errors = [], []
    for f in files:
        name = (f.filename or "photo")[:200]
        if room <= 0:
            errors.append({"filename": name, "error": f"글 하나에 사진은 {photo_files.MAX_PHOTOS_PER_SESSION}장까지예요."})
            continue
        try:
            processed = photo_files.process(await f.read())
        except photo_files.PhotoError as e:
            errors.append({"filename": name, "error": str(e)})
            continue
        photo = storage.add_photo(user["id"], session_id, name, processed["taken_at"],
                                  processed["width"], processed["height"])
        photo_files.save_files(storage.photo_path(user["id"], session_id, photo["id"], "full"),
                               storage.photo_path(user["id"], session_id, photo["id"], "thumb"), processed)
        added.append(photo)
        room -= 1
    if added:
        tasks.add_task(photo_service.analyze_session, user["id"], session_id, CAPTION_CALL)
    view = _photos_view(user, session_id)
    view["analyzing"] = view["analyzing"] or bool(added)
    return {"added": added, "errors": errors, **view}


class PlaceRequest(BaseModel):
    all: bool = False            # True: 사용자가 [자동으로 넣기]를 누름 → 남은 사진 모두 × 모든 빈칸


@app.post("/api/sessions/{session_id}/photos/place")
def place_photos(session_id: str, req: PlaceRequest = PlaceRequest(), user: dict = Depends(current_user)):
    """사진 자동 배치. 글은 바꾸지 않고 문단 사이에만 넣는다. 이미 있는 사진 블록은 옮기지 않는다.
    사진 모델(Claude 또는 VibeHub 게이트웨이)이 있으면 모델로, 없거나 실패하면 코드 규칙(메뉴명·종류 낱말)으로 고른다."""
    snapshot = _load(user, session_id)
    said = photo_links.said_map(snapshot.photo_links)          # 답변 때 연결해 둔 사진 → 자리 힌트
    photos = [{**p, "said": said[p["id"]]} if p["id"] in said else p for p in storage.list_photos(user["id"], session_id)]
    rhythm = photo_placement.rhythm_from_profile(storage.latest_profile(user["id"], ready_only=True))
    call = None if DEMO_MODE else (photo_placement.call_claude if claude.enabled() else None)
    verify_call = photo_placement.call_verify if call and os.getenv("PHOTO_VERIFY", "1") == "1" else None
    args = (snapshot.article, photos, rhythm, snapshot.photo_seen_blocks, snapshot.photo_offered)

    def image_of(photo_id: str) -> dict:
        data = photo_caption._encoded(storage.photo_path(user["id"], session_id, photo_id, "full"))
        return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": data}}

    try:
        plan = photo_placement.plan(*args, call=call, everything=req.all, verify_call=verify_call, image_of=image_of)
    except claude.ClaudeError as e:
        print(f"[place_photos] Claude 실패, 코드 규칙으로: {e}")
        plan = photo_placement.plan(*args, call=None, everything=req.all)
    placed_before = set(snapshot.article.placed_image_ids())
    pool = [p["id"] for p in photos if p["status"] == "active" and p.get("caption") and p["id"] not in placed_before]
    with session_lock(session_id):
        latest = _load(user, session_id)              # 그사이 사용자가 고친 글 기준으로 넣는다
        latest.article, new_blocks = photo_placement.apply(latest.article, plan)
        latest.photo_seen_blocks = [b.id for b in snapshot.article.text_blocks()]
        latest.photo_offered = list(dict.fromkeys(latest.photo_offered + pool))
        _save(user, latest)
    count = sum(len(b.image_ids) for b in latest.article.blocks if b.id in set(new_blocks))
    return {"state": latest.public_view(), "placed_blocks": new_blocks, "count": count}


@app.post("/api/sessions/{session_id}/photo-questions")
def photo_questions(session_id: str, user: dict = Depends(current_user)):
    """글이 완성된 뒤(질문이 끝난 뒤) 글에 못 들어간 사진으로 경험 질문 (최대 3장). 이미 만든 질문은 다시 만들지 않는다."""
    snapshot = _load(user, session_id)
    if not snapshot.finished:
        raise HTTPException(409, "질문이 끝난 뒤에 사진 질문을 해요.")
    asked = {q.photo_id for q in snapshot.photo_questions}
    if any(q.status == "open" for q in snapshot.photo_questions):
        return {"state": snapshot.public_view()}
    view = photo_service.photos_view(user["id"], session_id, captioning=True)["photos"]
    chosen = photo_question_lib.pick(view, snapshot.article, asked)
    made = _llm_errors(lambda: photo_question_lib.make_questions(chosen, snapshot.article, complete_json))
    with session_lock(session_id):
        latest = _load(user, session_id)
        have = {q.photo_id for q in latest.photo_questions}
        latest.photo_questions += [q for q in made if q.photo_id not in have]
        _save(user, latest)
    return {"state": latest.public_view()}


class PhotoAnswerRequest(BaseModel):
    answer: str = ""
    skip: bool = False


@app.post("/api/sessions/{session_id}/photo-questions/{photo_id}")
def answer_photo_question(session_id: str, photo_id: str, req: PhotoAnswerRequest, user: dict = Depends(current_user)):
    """답하면 사용자 말투로 문단 하나를 쓰고 그 뒤에 사진을 넣는다. skip이면 이 사진은 다시 묻지 않는다."""
    snapshot = _load(user, session_id)
    q = next((x for x in snapshot.photo_questions if x.photo_id == photo_id and x.status == "open"), None)
    if q is None:
        raise HTTPException(404, "이 사진 질문을 찾을 수 없어요.")
    answer = req.answer.strip()
    if req.skip or not answer:
        with session_lock(session_id):
            latest = _load(user, session_id)
            for x in latest.photo_questions:
                if x.photo_id == photo_id:
                    x.status = "skipped"
            _save(user, latest)
        return {"state": latest.public_view(), "added": []}
    photos = storage.list_photos(user["id"], session_id)
    photo = next((p for p in photos if p["id"] == photo_id), None)
    if photo is None:
        raise HTTPException(404, "사진을 찾을 수 없어요.")
    style = style_section(storage.latest_profile(user["id"], ready_only=True))
    text = _llm_errors(lambda: photo_question_lib.write_paragraph(snapshot.article, photo, q.question, answer[:1000],
                                                                   style, complete_json))
    added: list = []
    with session_lock(session_id):
        latest = _load(user, session_id)
        if text and photo_id not in latest.article.placed_image_ids():
            latest.article, added = photo_question_lib.insert_with_photo(latest.article, photos, photo_id, text)
        for x in latest.photo_questions:
            if x.photo_id == photo_id:
                x.status, x.answer = "answered", answer[:1000]
        _save(user, latest)
    return {"state": latest.public_view(), "added": added}


@app.post("/api/sessions/{session_id}/cover")
def recommend_cover(session_id: str, user: dict = Depends(current_user)):
    """대표 사진 추천. 글·사진이 그대로면 저장된 추천을, 사용자가 고른 사진이 글에 있으면 그 사진을 그대로 돌려준다."""
    snapshot = _load(user, session_id)
    valid = cover_photo.still_valid(snapshot.cover, snapshot.article)
    # 직접 고른 사진은 그대로 두되, Bloex 추천을 모르는 예전 데이터면 추천만 새로 구해 기억해 둔다
    if valid and cover_photo.recommended(snapshot.cover)[0]:
        return {"state": snapshot.public_view()}
    photos = photo_service.photos_view(user["id"], session_id, captioning=True)["photos"]
    pick = cover_photo.recommend(photos, snapshot.article, complete_json)
    with session_lock(session_id):
        latest = _load(user, session_id)
        if not cover_photo.still_valid(latest.cover, latest.article):   # 그사이 사용자가 고르지 않았으면
            latest.cover = pick
            _save(user, latest)
        elif pick and latest.cover and not cover_photo.recommended(latest.cover)[0]:
            latest.cover.recommended_id, latest.cover.recommended_reason = pick.recommended_id, pick.recommended_reason
            if latest.cover.photo_id == pick.recommended_id and not latest.cover.reason:
                latest.cover.reason = pick.recommended_reason
            _save(user, latest)
    return {"state": latest.public_view()}


class CoverRequest(BaseModel):
    photo_id: str


@app.put("/api/sessions/{session_id}/cover")
def choose_cover(session_id: str, req: CoverRequest, user: dict = Depends(current_user)):
    """사용자가 대표 사진을 직접 고른다 (글에 들어간 사진만). 다시 추천으로 바꾸지 않는다."""
    with session_lock(session_id):
        latest = _load(user, session_id)
        if req.photo_id not in latest.article.placed_image_ids():
            raise HTTPException(400, "글에 들어간 사진만 대표 사진으로 고를 수 있어요.")
        prev = latest.cover
        alts = [i for i in ([prev.photo_id, *prev.alternatives] if prev else []) if i != req.photo_id]
        rec_id, rec_reason = cover_photo.recommended(prev)   # Bloex 추천은 바꿔도 기억한다
        reason = prev.reason if prev and prev.photo_id == req.photo_id else rec_reason if req.photo_id == rec_id else ""
        latest.cover = CoverPick(photo_id=req.photo_id, reason=reason,
                                 alternatives=alts[:cover_photo.MAX_ALTERNATIVES], chosen_by="user",
                                 recommended_id=rec_id, recommended_reason=rec_reason,
                                 text_hash=latest.article.text_hash(), placed=latest.article.placed_image_ids())
        _save(user, latest)
    return {"state": latest.public_view()}


@app.get("/api/tone-options")
def tone_options(user: dict = Depends(current_user)):
    """[말투 ▾] 메뉴: 기본 문체 3개 + 지금 쓰는 문체가 그중 하나면 그 id (current). 자기 블로그 문체면 None."""
    current = tone.current_default(storage.latest_profile(user["id"], ready_only=True))
    return {"current": current, "options": [{"id": p["id"], "name": p["name"]} for p in tone.presets().values()]}


class ToneRequest(BaseModel):
    tone: str = ""                           # "": 원래 말투, 아니면 기본 문체 id


@app.put("/api/sessions/{session_id}/tone")
def change_tone(session_id: str, req: ToneRequest, user: dict = Depends(current_user)):
    """완성 글의 말투만 바꿔 보기. 원문 · 평가 · 제목 · 사진은 그대로 두고 바뀐 본문을 따로 저장한다.
    같은 본문에서 이미 바꿔 본 말투는 LLM을 다시 부르지 않는다."""
    if req.tone and req.tone not in tone.presets():
        raise HTTPException(422, "고를 수 없는 말투예요.")
    snapshot = _load(user, session_id)
    if req.tone and not snapshot.tone_result(req.tone):
        if not snapshot.article.plain_text().strip() or snapshot.needs_final():
            raise HTTPException(409, "글을 완성한 뒤에 말투를 바꿀 수 있어요.")
        texts = _llm_errors(lambda: tone.rewrite(snapshot.article, req.tone, complete_json))
        base = snapshot.body_hash()
    with session_lock(session_id):
        latest = _load(user, session_id)
        if req.tone and not latest.tone_result(req.tone):
            if latest.body_hash() != base:
                raise HTTPException(409, "말투를 바꾸는 동안 글이 바뀌었어요. 다시 시도해 주세요.")
            latest.tone_results[req.tone] = ToneVariant(base_hash=base, texts=texts)
        latest.tone = req.tone
        _save(user, latest)
    return {"state": latest.public_view()}


class PhotoStatusRequest(BaseModel):
    status: Literal["active", "candidate", "excluded"]


@app.put("/api/photos/{photo_id}")
def set_photo_status(photo_id: str, req: PhotoStatusRequest, user: dict = Depends(current_user)):
    """excluded: 사용자가 뺀 사진 → 자동 배치·질문에 다시 쓰지 않는다. active: 다시 쓰기.
    candidate: 같은 묶음의 다른 컷으로 바꿨을 때 원래 사진."""
    photo = storage.update_photo(user["id"], photo_id, status=req.status)
    if photo is None:
        raise HTTPException(404, "사진을 찾을 수 없어요.")
    return {"photo": photo}


@app.get("/api/photos/{photo_id}/{size}")
def photo_file(photo_id: str, size: Literal["full", "thumb"], user: dict = Depends(current_user)):
    photo = storage.get_photo(user["id"], photo_id)
    path = storage.photo_path(user["id"], photo["session_id"], photo_id, size) if photo else None
    if path is None or not path.exists():
        raise HTTPException(404, "사진을 찾을 수 없어요.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/healthz")
def healthz():
    return {"ok": True, "demo_mode": DEMO_MODE}


# 완성 글 분석은 저장/글 생성 요청과 분리하여 백그라운드 실행한다.
from concurrent.futures import ThreadPoolExecutor
from .analysis import service as final_analysis_service
from .analysis.config import Settings as AnalysisSettings

_analysis_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="final-analysis")
_analysis_jobs = set()
_analysis_guard = threading.Lock()


def _analysis_settings():
    return AnalysisSettings.from_env()


def _analysis_key(s, settings):
    article = s.article
    context = s.title_analysis_context
    if context and context.get('body') == article.plain_text():
        article = article.model_copy(update={'title': context['title']})
    return final_analysis_service.cache_key(article, s.article_type, settings, DEMO_MODE, s.source_doc_id, s.source_url,
        {"metrics": s.metrics.model_dump() if s.metrics else None, "must_have": s.must_have_fixed, "aspects": s.all_aspects})


def _run_final_analysis(user, snapshot, settings, key):
    try:
        if DEMO_MODE:
            # 데모의 가짜 검색 문서를 실제 비교 자료처럼 평가하지 않는다.
            result = {"status": "unavailable", "summary": None, "reason": "demo_mode"}
        else:
            # 완료 시점 원문과 일치하는 지표를 재사용한다. 오래된 경우에만 기존 계산 함수를 호출한다.
            metrics = snapshot.metrics
            if metrics is None or metrics.text_hash != snapshot.article.text_hash():
                metrics = compute_metrics(snapshot, complete_json,
                    length_target(storage.latest_profile(user["id"], ready_only=True)))
            result = final_analysis_service.analyze(snapshot.article, snapshot.article_type, complete_json,
                final_analysis_service.real_search, final_analysis_service.real_encode, settings,
                snapshot.source_doc_id, snapshot.source_url, metrics=metrics)
        with session_lock(snapshot.session_id):
            latest = _load(user, snapshot.session_id)
            if _analysis_key(latest, settings) == key:
                latest.final_analysis = {**result, "key": key}
                _save(user, latest)
    except Exception:
        # 삭제/동시 수정/분석 장애가 기존 글 저장 결과를 바꾸지 않게 한다.
        try:
            with session_lock(snapshot.session_id):
                latest = _load(user, snapshot.session_id)
                if _analysis_key(latest, settings) == key:
                    latest.final_analysis = {"key": key, "status": "unavailable", "summary": None}
                    _save(user, latest)
        except Exception:
            pass
    finally:
        with _analysis_guard:
            _analysis_jobs.discard(snapshot.session_id)


@app.get("/api/sessions/{session_id}/analysis")
def get_final_analysis(session_id: str, user: dict = Depends(current_user)):
    s = _load(user, session_id)
    try:
        key = _analysis_key(s, _analysis_settings())
        return final_analysis_service.public_result(s.final_analysis, key)
    except Exception:
        return final_analysis_service.public_result({"status": "unavailable", "key": None}, None)


@app.post("/api/sessions/{session_id}/analysis")
def start_final_analysis(session_id: str, user: dict = Depends(current_user)):
    # 완료 화면에서 호출하며 기존 대화의 finished 상태는 변경하지 않는다.
    s = _load(user, session_id)
    try:
        settings = _analysis_settings()
        key = _analysis_key(s, settings)
    except Exception:
        return final_analysis_service.public_result({"status": "unavailable", "key": None}, None)
    with _analysis_guard:
        with session_lock(session_id):
            s = _load(user, session_id)
            key = _analysis_key(s, settings)
            cached = final_analysis_service.public_result(s.final_analysis, key)
            if cached['status'] in ('ready', 'unavailable'):
                return cached
            if session_id in _analysis_jobs:
                return final_analysis_service.public_result({"status": "running", "key": None}, None)
            if len(_analysis_jobs) >= 8:
                return final_analysis_service.public_result({"status": "unavailable", "key": None}, None)
            if s.needs_final():
                return final_analysis_service.public_result({"status": "not_analyzed", "key": None}, None)
            s.final_analysis = {"status": "running", "key": key, "summary": None}
            _save(user, s)
            _analysis_jobs.add(session_id)
        _analysis_pool.submit(_run_final_analysis, user, s, settings, key)
    return final_analysis_service.public_result({"status": "running", "key": None}, None)


# 독립 제목 추천/확정 API. 본문과 글 생성 로직은 수정하지 않는다.
from .titles import service as title_service
from .titles.api import router as title_router
title_service.init_db()
app.include_router(title_router(current_user, _load, _save, session_lock, _analysis_key,
                               _analysis_settings, storage.latest_profile, complete_json))


# 배포용: 빌드된 프론트엔드(frontend/dist)를 같은 서버에서 제공한다. 폴더가 없으면(로컬 개발) 건너뛴다.
# 라우트가 없는 GET 요청(404)만 정적 파일 또는 index.html(SPA)로 보낸다. /api 경로와 다른 메서드는 원래 응답 그대로.
_FRONTEND_DIST = Path(os.getenv("FRONTEND_DIST", Path(__file__).resolve().parents[1] / "frontend" / "dist")).resolve()
if (_FRONTEND_DIST / "index.html").is_file():
    from fastapi import Request
    from fastapi.exception_handlers import http_exception_handler
    from starlette.exceptions import HTTPException as StarletteHTTPException

    @app.exception_handler(StarletteHTTPException)
    async def spa_fallback(request: Request, exc: StarletteHTTPException):
        path = request.url.path
        if exc.status_code != 404 or request.method != "GET" or path.startswith("/api/") \
                or getattr(exc, "detail", "Not Found") != "Not Found":
            return await http_exception_handler(request, exc)
        target = (_FRONTEND_DIST / path.lstrip("/")).resolve()
        if target.is_file() and _FRONTEND_DIST in target.parents:
            return FileResponse(target)
        return FileResponse(_FRONTEND_DIST / "index.html")
