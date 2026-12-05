"""완성 글 말투 바꾸기: 원문은 그대로, 바뀐 본문은 따로 · 같은 말투는 다시 부르지 않음 · 본문이 바뀌면 버림"""
import json

from fastapi.testclient import TestClient

import server.app as app_module
from server import storage
from tests.entry_helpers import enter

client = TestClient(app_module.app)


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def _post():
    token = enter(client).json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(token)).json()["state"]["session_id"]
    client.put(f"/api/sessions/{sid}/article", headers=auth(token), json={
        "title": "제목", "blocks": [{"id": "", "text": "파스타가 맛있었다."}, {"id": "", "text": "또 갈 것이다."}]})
    return token, sid


def _fake_llm(calls):
    def fake(step, system, user, schema):
        calls.append(step)
        blocks = json.loads(user.split("<current_article>")[1].split("</current_article>")[0])["blocks"]
        out = [{"id": b["id"], "text": b["text"].replace("었다.", "었음...")} for b in blocks[:-1]]
        return {"reply": "", "title": "", "blocks": out, "removed_texts": []}   # 빠뜨린 문단은 원문으로 채운다
    return fake


def test_tone_keeps_original_and_reuses_result(monkeypatch):
    calls = []
    monkeypatch.setattr(app_module, "complete_json", _fake_llm(calls))
    token, sid = _post()
    st = client.put(f"/api/sessions/{sid}/tone", json={"tone": "playful_dramatic"}, headers=auth(token)).json()["state"]
    ids = [b["id"] for b in st["article"]["blocks"]]
    assert st["tone"] == {"selected": "playful_dramatic", "texts": {ids[0]: "파스타가 맛있었음...", ids[1]: "또 갈 것이다."}}
    assert st["article"]["blocks"][0]["text"] == "파스타가 맛있었다."            # 원문은 그대로

    assert client.put(f"/api/sessions/{sid}/tone", json={"tone": ""}, headers=auth(token)).json()["state"]["tone"] is None
    again = client.put(f"/api/sessions/{sid}/tone", json={"tone": "playful_dramatic"}, headers=auth(token)).json()["state"]
    assert again["tone"]["selected"] == "playful_dramatic" and calls == ["edit_request"]   # 같은 본문이면 다시 부르지 않는다
    assert client.get(f"/api/sessions/{sid}", headers=auth(token)).json()["state"]["tone"]["selected"] == "playful_dramatic"


def test_tone_drops_when_body_changes(monkeypatch):
    monkeypatch.setattr(app_module, "complete_json", _fake_llm([]))
    token, sid = _post()
    blocks = client.put(f"/api/sessions/{sid}/tone", json={"tone": "calm_mature"}, headers=auth(token)).json()["state"]["article"]["blocks"]
    blocks[0]["text"] = "직접 고친 문단"
    st = client.put(f"/api/sessions/{sid}/article", headers=auth(token),
                    json={"title": "제목", "title_locked": False, "blocks": blocks}).json()["state"]
    assert st["tone"] is None                                               # 고친 글에는 예전 말투 결과를 쓰지 않는다


def test_tone_rejects_empty_post_and_unknown_tone():
    token = enter(client).json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(token)).json()["state"]["session_id"]
    assert client.put(f"/api/sessions/{sid}/tone", json={"tone": "calm_mature"}, headers=auth(token)).status_code == 409
    assert client.put(f"/api/sessions/{sid}/tone", json={"tone": "rude"}, headers=auth(token)).status_code == 422


def test_tone_options_mark_default_profile_in_use():
    from server.entry.default_profiles import DEFAULT_PROFILES
    token = enter(client).json()["token"]
    r = client.get("/api/tone-options", headers=auth(token)).json()
    assert [o["id"] for o in r["options"]] == [p["id"] for p in DEFAULT_PROFILES]
    assert r["current"] is None                                             # 자기 블로그 문체
    ref = next(p for p in DEFAULT_PROFILES if p["id"] == "positive_gentle")["profile"]
    uid = client.get("/api/me", headers=auth(token)).json()["user"]["id"]
    with storage.connect() as c:                                            # 기본 문체를 고른 사람 (entry.store.apply_profile과 같은 행)
        c.execute("INSERT INTO style_profiles (user_id,status,features,examples,post_count,created_at) VALUES (?,?,?,?,?,?)",
                  (uid, "ready", json.dumps(ref["features"], ensure_ascii=False),
                   json.dumps(ref["examples"], ensure_ascii=False), 0, storage.now()))
    assert client.get("/api/tone-options", headers=auth(token)).json()["current"] == "positive_gentle"
