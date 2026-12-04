from tests.entry_helpers import enter
"""사진 1단계: 사진 블록 보존, 사용자 편집, 업로드 API"""

import io

from fastapi.testclient import TestClient
from PIL import Image

from server.app import app
from server.draft_writer import apply_user_edit, merge_draft
from server.photos import process, taken_at
from server.state import Article, Block

client = TestClient(app)


def text(i, t, locked=False):
    return Block(id=i, text=t, locked=locked)


def image(i, *ids, locked=False):
    return Block(id=i, kind="image", image_ids=list(ids), locked=locked)


# ---------------------------------------------------------------- 실시간 글 갱신에서 사진 블록 보존
def test_image_blocks_stay_after_their_previous_block():
    cur = Article(title="t", blocks=[image("i0", "p0"), text("a", "첫"), image("i1", "p1", "p2"),
                                     text("b", "둘"), image("i2", "p3")])
    out = {"title": "t", "blocks": [{"id": "a", "text": "첫!"}, {"id": "new", "text": "새 문단"},
                                    {"id": "b", "text": "둘!"}]}
    res = merge_draft(cur, out)
    assert [(b.kind, b.text or b.image_ids) for b in res.blocks] == [
        ("image", ["p0"]), ("text", "첫!"), ("image", ["p1", "p2"]), ("text", "새 문단"), ("text", "둘!"),
        ("image", ["p3"])]


def test_image_block_falls_back_when_previous_text_is_dropped():
    cur = Article(blocks=[text("a", "첫"), text("b", "둘"), image("i1", "p1"), image("i2", "p2")])
    res = merge_draft(cur, {"title": "", "blocks": [{"id": "a", "text": "첫"}]})    # b가 사라짐
    assert [b.id for b in res.blocks] == ["a", "i1", "i2"]


def test_llm_cannot_turn_image_block_into_text():
    cur = Article(blocks=[text("a", "첫"), image("i1", "p1")])
    res = merge_draft(cur, {"title": "", "blocks": [{"id": "a", "text": "첫"}, {"id": "i1", "text": "글로 바꿈"}]})
    assert [(b.id == "i1", b.kind) for b in res.blocks if b.id == "i1"] == [(True, "image")]
    assert sum(b.kind == "image" for b in res.blocks) == 1
    assert "글로 바꿈" in res.plain_text()                       # 새 문단으로만 들어감 (사진 블록은 그대로)


def test_plain_text_ignores_image_blocks():
    a = Article(blocks=[text("a", "글"), image("i", "p")])
    assert a.plain_text() == "글" and a.placed_image_ids() == ["p"]


def test_user_edit_keeps_images_and_drops_empty_image_blocks():
    cur = Article(blocks=[text("a", "글"), image("i1", "p1"), text("b", "지울 글")])
    edited = Article(blocks=[image("i1", "p1", locked=True), text("a", "글"), image("i2")])
    res = apply_user_edit(cur, edited)
    assert [(b.id, b.kind, b.locked) for b in res.blocks] == [("i1", "image", True), ("a", "text", False)]
    assert res.deleted_texts == ["지울 글"]


# ---------------------------------------------------------------- 사진 처리
def jpeg(w=800, h=600, when=None):
    img = Image.new("RGB", (w, h), (200, 120, 50))
    exif = Image.Exif()
    if when:
        exif.get_ifd(0x8769)[36867] = when
    buf = io.BytesIO()
    img.save(buf, "JPEG", exif=exif.tobytes())
    return buf.getvalue()


def test_process_reads_exif_time_and_resizes():
    p = process(jpeg(4000, 3000, "2026:11:30 19:42:05"))
    assert p["taken_at"] == "2026-11-30T19:42:05"
    assert (p["width"], p["height"]) == (1600, 1200)
    assert max(Image.open(io.BytesIO(p["thumb"])).size) == 512


def test_process_without_exif():
    assert process(jpeg())["taken_at"] is None
    assert taken_at(Image.new("RGB", (10, 10))) is None


# ---------------------------------------------------------------- API
def auth(token):
    return {"Authorization": f"Bearer {token}"}


def _session():
    import uuid
    token = enter(client).json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(token)).json()["state"]["session_id"]
    return token, sid


def test_upload_list_serve_and_place_photos():
    token, sid = _session()
    files = [("files", ("b.jpg", jpeg(when="2026:11:30 19:50:00"), "image/jpeg")),
             ("files", ("a.jpg", jpeg(when="2026:11:30 19:40:00"), "image/jpeg")),
             ("files", ("bad.heic", b"not an image", "image/heic"))]
    r = client.post(f"/api/sessions/{sid}/photos", files=files, headers=auth(token))
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["added"]) == 2 and body["errors"][0]["filename"] == "bad.heic"
    assert [p["filename"] for p in body["photos"]] == ["a.jpg", "b.jpg"]          # 촬영 시각 순
    pid = body["photos"][0]["id"]

    r = client.get(f"/api/photos/{pid}/thumb", headers=auth(token))
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert client.get(f"/api/photos/{pid}/thumb").status_code == 401

    # 편집기에서 사진 블록을 넣으면 저장된다. 내 사진이 아닌 id는 빠진다.
    st = client.put(f"/api/sessions/{sid}/article", headers=auth(token), json={
        "title": "제목", "blocks": [{"id": "", "text": "문단"},
                                  {"id": "", "kind": "image", "image_ids": [pid, "p_someone_else"], "locked": True}]
    }).json()["state"]
    assert [(b["kind"], b["image_ids"]) for b in st["article"]["blocks"]] == [("text", []), ("image", [pid])]


def test_other_users_cannot_see_photos():
    token, sid = _session()
    pid = client.post(f"/api/sessions/{sid}/photos", files=[("files", ("a.jpg", jpeg(), "image/jpeg"))],
                      headers=auth(token)).json()["added"][0]["id"]
    other = enter(client).json()["token"]
    assert client.get(f"/api/photos/{pid}/full", headers=auth(other)).status_code == 404
    assert client.get(f"/api/sessions/{sid}/photos", headers=auth(other)).status_code == 404
    assert client.put(f"/api/photos/{pid}", json={"status": "excluded"}, headers=auth(other)).status_code == 404


def test_delete_session_removes_post_and_photos():
    from server import storage
    token, sid = _session()
    pid = client.post(f"/api/sessions/{sid}/photos", files=[("files", ("a.jpg", jpeg(), "image/jpeg"))],
                      headers=auth(token)).json()["added"][0]["id"]
    other = enter(client).json()["token"]
    assert client.delete(f"/api/sessions/{sid}", headers=auth(other)).status_code == 404   # 남의 글은 못 지운다

    files = list(storage.PHOTO_DIR.glob(f"*/{sid}/{pid}_*.jpg"))
    assert files
    assert client.delete(f"/api/sessions/{sid}", headers=auth(token)).json() == {"ok": True}
    assert client.get(f"/api/sessions/{sid}", headers=auth(token)).status_code == 404
    assert client.get(f"/api/photos/{pid}/thumb", headers=auth(token)).status_code == 404
    assert not any(f.exists() for f in files)
    assert all(s["id"] != sid for s in client.get("/api/sessions", headers=auth(token)).json()["sessions"])
    assert client.delete(f"/api/sessions/{sid}", headers=auth(token)).status_code == 404


def _two_photo_post():
    token, sid = _session()
    files = [("files", ("a.jpg", jpeg(), "image/jpeg")), ("files", ("b.jpg", jpeg(), "image/jpeg"))]
    ids = [p["id"] for p in client.post(f"/api/sessions/{sid}/photos", files=files, headers=auth(token)).json()["added"]]
    client.put(f"/api/sessions/{sid}/article", headers=auth(token), json={
        "title": "제목", "blocks": [{"id": "", "text": "문단"}, {"id": "", "kind": "image", "image_ids": ids, "locked": True}]})
    return token, sid, ids


def test_cover_remembers_bloex_pick_after_user_switches():
    token, sid, ids = _two_photo_post()
    cover = client.post(f"/api/sessions/{sid}/cover", headers=auth(token)).json()["state"]["cover"]
    rec, other = cover["photo_id"], next(i for i in ids if i != cover["photo_id"])
    assert cover["chosen_by"] == "bloex" and cover["recommended_id"] == rec and cover["reason"]

    c = client.put(f"/api/sessions/{sid}/cover", json={"photo_id": other}, headers=auth(token)).json()["state"]["cover"]
    assert c["chosen_by"] == "user" and c["recommended_id"] == rec
    back = client.put(f"/api/sessions/{sid}/cover", json={"photo_id": rec}, headers=auth(token)).json()["state"]["cover"]
    assert back["photo_id"] == back["recommended_id"] == rec and back["reason"] == cover["reason"]   # 추천 이유도 돌아온다


def test_cover_backfills_recommendation_for_old_user_pick():
    from server import storage
    from server.state import CoverPick, SessionState
    token, sid, ids = _two_photo_post()
    uid = client.get("/api/me", headers=auth(token)).json()["user"]["id"]
    state = SessionState.model_validate_json(storage.load_session(uid, sid))
    state.cover = CoverPick(photo_id=ids[1], chosen_by="user")                 # 추천을 기억하기 전 데이터
    storage.save_session(uid, sid, state.model_dump_json())
    cover = client.post(f"/api/sessions/{sid}/cover", headers=auth(token)).json()["state"]["cover"]
    assert cover["photo_id"] == ids[1] and cover["chosen_by"] == "user"       # 고른 사진은 그대로
    assert cover["recommended_id"] in ids


def test_exclude_and_restore_photo():
    token, sid = _session()
    pid = client.post(f"/api/sessions/{sid}/photos", files=[("files", ("a.jpg", jpeg(), "image/jpeg"))],
                      headers=auth(token)).json()["added"][0]["id"]
    r = client.put(f"/api/photos/{pid}", json={"status": "excluded"}, headers=auth(token))
    assert r.json()["photo"]["status"] == "excluded"
    assert client.put(f"/api/photos/{pid}", json={"status": "bogus"}, headers=auth(token)).status_code == 422
    assert client.put(f"/api/photos/{pid}", json={"status": "active"}, headers=auth(token)).json()["photo"]["status"] == "active"
