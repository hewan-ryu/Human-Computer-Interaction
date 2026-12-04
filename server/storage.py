"""
개인 DB (SQLite): 사용자, 로그인 토큰, 문체 프로필, 내 블로그 글, 메모, 작성 세션

파일 위치는 환경변수 APP_DB로 바꿀 수 있다 (기본 server/data/app.db).
요청마다 새 연결을 열어 쓴다 (FastAPI가 요청을 여러 스레드에서 처리하기 때문).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(os.getenv("APP_DB", Path(__file__).resolve().parent / "data" / "app.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    blog_name TEXT NOT NULL,
    blog_url TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS style_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL,              -- building | ready | failed
    error TEXT,
    features TEXT,                     -- JSON: 문체 특징
    examples TEXT,                     -- JSON: few-shot용 문단 발췌
    post_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_posts (
    user_id INTEGER NOT NULL REFERENCES users(id),
    log_no TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL,
    published_at TEXT,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (user_id, log_no)
);
CREATE TABLE IF NOT EXISTS memos (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT                    -- 메모를 고친 날 (고친 적 없으면 NULL)
);
CREATE TABLE IF NOT EXISTS writing_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    state TEXT NOT NULL,               -- JSON: SessionState (질문 루프 + 글)
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    session_id TEXT NOT NULL,
    filename TEXT NOT NULL,            -- 올린 파일 이름
    upload_order INTEGER NOT NULL,     -- 촬영 시각이 없을 때 순서 기준
    taken_at TEXT,                     -- EXIF 촬영 시각 (없으면 NULL)
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    phash TEXT,                        -- 중복 찾기용 (3단계)
    sharpness REAL,                    -- 흐림 판단용 (3단계)
    brightness REAL,                   -- 어두움 판단용 (3단계)
    caption TEXT,                      -- JSON: 사진 설명 (3단계)
    status TEXT NOT NULL DEFAULT 'active',  -- active | candidate(중복 후보) | excluded(사용자가 뺌)
    cluster_id TEXT,                   -- 비슷한 사진 묶음 (3단계)
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_by_session ON photos(user_id, session_id);
"""

PHOTO_DIR = DB_PATH.parent / "photos"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with connect() as c:
        c.execute("PRAGMA journal_mode = WAL")
        c.executescript(SCHEMA)
        # 예전 DB에는 memos.updated_at이 없다. 있는 메모는 그대로 두고 칸만 더한다.
        if "updated_at" not in {r["name"] for r in c.execute("PRAGMA table_info(memos)")}:
            c.execute("ALTER TABLE memos ADD COLUMN updated_at TEXT")
        if "brightness" not in {r["name"] for r in c.execute("PRAGMA table_info(photos)")}:
            c.execute("ALTER TABLE photos ADD COLUMN brightness REAL")


# ---------------------------------------------------------------- 사용자 / 로그인
def _hash_password(password: str, salt: str) -> str:
    return hashlib.scrypt(password.encode(), salt=salt.encode(), n=2**14, r=8, p=1).hex()


class AuthError(Exception):
    pass


def create_user(email: str, password: str, blog_name: str, blog_url: str, is_demo: bool = False) -> dict:
    salt = secrets.token_hex(16)
    try:
        with connect() as c:
            cur = c.execute(
                "INSERT INTO users (email, password_hash, salt, blog_name, blog_url, is_demo, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (email, _hash_password(password, salt), salt, blog_name, blog_url, int(is_demo), now()))
            return get_user(cur.lastrowid, c)
    except sqlite3.IntegrityError:
        raise AuthError("이미 가입된 이메일입니다. 로그인해 주세요.")


def check_password(email: str, password: str) -> dict:
    with connect() as c:
        row = c.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if row is None or not hmac.compare_digest(_hash_password(password, row["salt"]), row["password_hash"]):
        raise AuthError("이메일 또는 비밀번호를 확인해주세요.")
    return _user_dict(row)


def find_user_by_email(email: str) -> dict | None:
    with connect() as c:
        row = c.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    return _user_dict(row) if row else None


def get_user(user_id: int, conn=None) -> dict | None:
    if conn is not None:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    else:
        with connect() as c:
            row = c.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return _user_dict(row) if row else None


def _user_dict(row) -> dict:
    return {"id": row["id"], "email": row["email"], "blog_name": row["blog_name"],
            "blog_url": row["blog_url"], "is_demo": bool(row["is_demo"])}


def issue_token(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    with connect() as c:
        c.execute("INSERT INTO auth_tokens VALUES (?, ?, ?)", (token, user_id, now()))
    return token


def user_for_token(token: str) -> dict | None:
    with connect() as c:
        row = c.execute("SELECT u.* FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?",
                        (token,)).fetchone()
    return _user_dict(row) if row else None


def revoke_token(token: str):
    with connect() as c:
        c.execute("DELETE FROM auth_tokens WHERE token = ?", (token,))


def _verify_password(c, user_id: int, password: str):
    row = c.execute("SELECT password_hash, salt FROM users WHERE id = ?", (user_id,)).fetchone()
    if row is None or not hmac.compare_digest(_hash_password(password, row["salt"]), row["password_hash"]):
        raise AuthError("현재 비밀번호가 맞지 않아요.")


def change_password(user_id: int, current: str, new: str, keep_token: str):
    """현재 비밀번호를 확인하고 바꾼다. 지금 쓰는 토큰만 남기고 다른 기기의 로그인은 끊는다."""
    salt = secrets.token_hex(16)
    with connect() as c:
        _verify_password(c, user_id, current)
        c.execute("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?",
                  (_hash_password(new, salt), salt, user_id))
        c.execute("DELETE FROM auth_tokens WHERE user_id = ? AND token != ?", (user_id, keep_token))


def update_blog(user_id: int, blog_name: str, blog_url: str) -> dict:
    """블로그 주소를 바꾼다. 예전 블로그에서 가져온 글은 지운다 (말투는 새로 분석)."""
    with connect() as c:
        c.execute("UPDATE users SET blog_name = ?, blog_url = ? WHERE id = ?", (blog_name, blog_url, user_id))
        c.execute("DELETE FROM user_posts WHERE user_id = ?", (user_id,))
        return get_user(user_id, c)


def delete_user(user_id: int, password: str):
    """비밀번호를 확인하고 계정과 그 사용자의 모든 데이터를 지운다."""
    with connect() as c:
        _verify_password(c, user_id, password)
        for table in ("photos", "writing_sessions", "memos", "user_posts", "style_profiles", "auth_tokens"):
            c.execute(f"DELETE FROM {table} WHERE user_id = ?", (user_id,))
        c.execute("DELETE FROM users WHERE id = ?", (user_id,))
    import shutil
    shutil.rmtree(PHOTO_DIR / str(user_id), ignore_errors=True)


# ---------------------------------------------------------------- 문체 프로필 / 내 글
def start_profile(user_id: int) -> int:
    with connect() as c:
        cur = c.execute("INSERT INTO style_profiles (user_id, status, created_at) VALUES (?, 'building', ?)",
                        (user_id, now()))
        return cur.lastrowid


def finish_profile(profile_id: int, features: dict, examples: list, post_count: int):
    with connect() as c:
        c.execute("UPDATE style_profiles SET status='ready', features=?, examples=?, post_count=? WHERE id=?",
                  (json.dumps(features, ensure_ascii=False), json.dumps(examples, ensure_ascii=False),
                   post_count, profile_id))


def fail_profile(profile_id: int, error: str):
    with connect() as c:
        c.execute("UPDATE style_profiles SET status='failed', error=? WHERE id=?", (error, profile_id))


def latest_profile(user_id: int, ready_only: bool = False) -> dict | None:
    sql = "SELECT * FROM style_profiles WHERE user_id = ?" + (" AND status = 'ready'" if ready_only else "")
    with connect() as c:
        row = c.execute(sql + " ORDER BY id DESC LIMIT 1", (user_id,)).fetchone()
    if row is None:
        return None
    return {"id": row["id"], "status": row["status"], "error": row["error"],
            "features": json.loads(row["features"]) if row["features"] else None,
            "examples": json.loads(row["examples"]) if row["examples"] else [],
            "post_count": row["post_count"], "created_at": row["created_at"]}


def update_profile_features(user_id: int, changes: dict) -> dict | None:
    """사용자가 직접 고친 말투·구조를 가장 최근 분석(ready)에 덮어쓴다. voice/layout은 보낸 항목만 바꾼다. 분석이 없으면 None."""
    latest = latest_profile(user_id, ready_only=True)
    if latest is None:
        return None
    from .style_profile import split_features
    cur = latest["features"] or {}
    voice, layout = split_features(cur)                # 예전 한 층짜리 프로필도 갈래로 바꿔서 합친다
    features = {
        "summary": changes.get("summary", cur.get("summary", "")),
        "voice": {**voice, **(changes.get("voice") or {})},
        "layout": {**layout, **(changes.get("layout") or {})},
    }
    with connect() as c:
        c.execute("UPDATE style_profiles SET features = ? WHERE id = ?",
                  (json.dumps(features, ensure_ascii=False), latest["id"]))
    return latest_profile(user_id)


def save_user_posts(user_id: int, posts: list[dict]):
    with connect() as c:
        for p in posts:
            c.execute("INSERT OR REPLACE INTO user_posts VALUES (?, ?, ?, ?, ?, ?, ?)",
                      (user_id, p["log_no"], p["title"], p["body"], p["url"], p.get("published_at"), now()))


# ---------------------------------------------------------------- 메모
def list_memos(user_id: int) -> list[dict]:
    with connect() as c:
        rows = c.execute("SELECT * FROM memos WHERE user_id = ? ORDER BY created_at DESC, rowid DESC",
                         (user_id,)).fetchall()
    return [_memo(r) for r in rows]


def _memo(r) -> dict:
    return {"id": r["id"], "text": r["text"], "created_at": r["created_at"], "updated_at": r["updated_at"]}


def add_memo(user_id: int, text: str) -> dict:
    memo = {"id": uuid.uuid4().hex, "text": text, "created_at": now(), "updated_at": None}
    with connect() as c:
        c.execute("INSERT INTO memos (id, user_id, text, created_at) VALUES (?, ?, ?, ?)",
                  (memo["id"], user_id, text, memo["created_at"]))
    return memo


def get_memo(user_id: int, memo_id: str) -> dict | None:
    with connect() as c:
        r = c.execute("SELECT * FROM memos WHERE id = ? AND user_id = ?", (memo_id, user_id)).fetchone()
    return _memo(r) if r else None


def update_memo(user_id: int, memo_id: str, text: str) -> dict | None:
    """메모 내용만 바꾼다. 처음 쓴 날(created_at)은 그대로 두고 updated_at만 남긴다."""
    with connect() as c:
        cur = c.execute("UPDATE memos SET text = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                        (text, now(), memo_id, user_id))
        if cur.rowcount == 0:
            return None
        return _memo(c.execute("SELECT * FROM memos WHERE id = ?", (memo_id,)).fetchone())


def delete_memo(user_id: int, memo_id: str):
    with connect() as c:
        c.execute("DELETE FROM memos WHERE id = ? AND user_id = ?", (memo_id, user_id))


# ---------------------------------------------------------------- 작성 세션
def save_session(user_id: int, session_id: str, state_json: str):
    t = now()
    with connect() as c:
        c.execute("INSERT INTO writing_sessions VALUES (?, ?, ?, ?, ?)"
                  " ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at",
                  (session_id, user_id, state_json, t, t))


def load_session(user_id: int, session_id: str) -> str | None:
    with connect() as c:
        r = c.execute("SELECT state FROM writing_sessions WHERE id = ? AND user_id = ?",
                      (session_id, user_id)).fetchone()
    return r["state"] if r else None


def delete_session(user_id: int, session_id: str) -> bool:
    """글 하나와 그 글의 사진(DB 행 + 파일)을 지운다. 내 글이 아니거나 없으면 False."""
    with connect() as c:
        n = c.execute("DELETE FROM writing_sessions WHERE id = ? AND user_id = ?", (session_id, user_id)).rowcount
        if not n:
            return False
        c.execute("DELETE FROM photos WHERE user_id = ? AND session_id = ?", (user_id, session_id))
    import shutil
    shutil.rmtree(PHOTO_DIR / str(user_id) / session_id, ignore_errors=True)
    return True


def list_sessions(user_id: int) -> list[dict]:
    with connect() as c:
        rows = c.execute("SELECT id, state, created_at, updated_at FROM writing_sessions WHERE user_id = ?"
                         " ORDER BY updated_at DESC, rowid DESC", (user_id,)).fetchall()
    out = []
    for r in rows:
        article = json.loads(r["state"]).get("article", {})
        out.append({"id": r["id"], "title": article.get("title", ""), "created_at": r["created_at"],
                    "updated_at": r["updated_at"]})
    return out


# ---------------------------------------------------------------- 사진
PHOTO_FIELDS = ("id", "session_id", "filename", "upload_order", "taken_at", "width", "height",
                "phash", "sharpness", "brightness", "caption", "status", "cluster_id", "created_at")


def photo_path(user_id: int, session_id: str, photo_id: str, size: str) -> Path:
    """size: "full"(긴 변 1600px) | "thumb"(긴 변 512px). 둘 다 JPEG."""
    return PHOTO_DIR / str(user_id) / session_id / f"{photo_id}_{size}.jpg"


def _photo(r) -> dict:
    d = {k: r[k] for k in PHOTO_FIELDS}
    d["caption"] = json.loads(d["caption"]) if d["caption"] else None
    return d


def add_photo(user_id: int, session_id: str, filename: str, taken_at: str | None,
              width: int, height: int) -> dict:
    photo_id = "p_" + uuid.uuid4().hex[:12]
    with connect() as c:
        order = c.execute("SELECT COALESCE(MAX(upload_order), -1) + 1 FROM photos WHERE user_id = ? AND session_id = ?",
                          (user_id, session_id)).fetchone()[0]
        c.execute("INSERT INTO photos (id, user_id, session_id, filename, upload_order, taken_at, width, height,"
                  " created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                  (photo_id, user_id, session_id, filename, order, taken_at, width, height, now()))
        return _photo(c.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone())


def list_photos(user_id: int, session_id: str) -> list[dict]:
    """촬영 시각 순 (없으면 올린 순서)."""
    with connect() as c:
        rows = c.execute("SELECT * FROM photos WHERE user_id = ? AND session_id = ?"
                         " ORDER BY taken_at IS NULL, taken_at, upload_order", (user_id, session_id)).fetchall()
    return [_photo(r) for r in rows]


def get_photo(user_id: int, photo_id: str) -> dict | None:
    with connect() as c:
        r = c.execute("SELECT * FROM photos WHERE id = ? AND user_id = ?", (photo_id, user_id)).fetchone()
    return _photo(r) if r else None


def count_photos(user_id: int, session_id: str) -> int:
    with connect() as c:
        return c.execute("SELECT COUNT(*) FROM photos WHERE user_id = ? AND session_id = ?",
                         (user_id, session_id)).fetchone()[0]


def update_photo(user_id: int, photo_id: str, **fields) -> dict | None:
    """status, phash, sharpness, brightness, caption(dict), cluster_id 중 보낸 것만 바꾼다."""
    allowed = {"status", "phash", "sharpness", "brightness", "caption", "cluster_id"}
    fields = {k: (json.dumps(v, ensure_ascii=False) if k == "caption" and v is not None else v)
              for k, v in fields.items() if k in allowed}
    if fields:
        with connect() as c:
            c.execute(f"UPDATE photos SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ? AND user_id = ?",
                      (*fields.values(), photo_id, user_id))
    return get_photo(user_id, photo_id)
