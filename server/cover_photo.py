"""
글이 완성되면 대표 사진(네이버 블로그 목록·검색에 보이는 썸네일)을 추천한다.

- 후보: 글에 들어간 사진만 (네이버 대표 사진은 본문 사진 중에서 고른다). 설명(caption)이 있어야 한다.
  품질 경고·개인정보·영수증·사람 사진은 다른 후보가 있으면 뺀다.
- 고르기: 모델이 제목·글과 사진 설명을 보고 한 장 + 이유. 모델이 없거나 실패하면 코드 규칙으로.
  규칙: 제목에 나온 메뉴 > 음식·음료 > 외관·풍경 > 내부 > 그 밖. 같으면 '전체'·'위에서' 컷, 가로로 넓은 사진, 글 앞쪽.
- 다른 후보: 규칙 순으로 최대 3장 (추천한 사진 제외). 사용자는 이 중에서, 또는 글 속 아무 사진이나 직접 고를 수 있다.
- 사용자가 직접 고른 사진은 그 사진이 글에 남아 있는 한 다시 추천으로 바꾸지 않는다.
"""

from __future__ import annotations

import json
from typing import Callable, Optional

from .state import Article, CoverPick

MAX_ALTERNATIVES = 3
AVOID_TYPES = {"영수증", "사람"}
TYPE_RANK = {"음식": 0, "음료": 0, "외관": 1, "풍경": 1, "내부": 2, "메뉴판": 3, "기타": 4}
SHOT_RANK = {"전체": 0, "위에서": 0, "단면": 1, "클로즈업": 1, "기타": 2}

SCHEMA = {
    "type": "object",
    "properties": {"photo_id": {"type": "string"}, "reason": {"type": "string"}},
    "required": ["photo_id", "reason"],
    "additionalProperties": False,
}

SYSTEM = """블로그 글의 대표 사진(목록·검색 결과에 썸네일로 보이는 사진)을 <photos> 중에서 한 장 고른다.
- 제목과 글의 중심 소재가 한눈에 보이는 사진을 고른다 (예: 맛집 글이면 제목에 나온 대표 메뉴가 잘 보이는 사진).
- 작은 썸네일에서도 알아보기 쉬운 사진: 전체가 보이는 컷, 흐리거나 어둡지 않은 사진.
- 영수증·사람 얼굴·메뉴판만 있는 사진은 되도록 고르지 않는다.
- reason: 왜 이 사진인지 사용자에게 보여 줄 한 문장, 친근한 해요체 (예: "제목의 트러플 파스타가 정면으로 잘 보여서 눈에 띄어요").
- photo_id는 <photos>에 있는 값 그대로."""


def _cap(p: dict) -> dict:
    return p.get("caption") or {}


def candidates(photos: list[dict], article: Article) -> list[dict]:
    """글에 들어간 순서대로 후보 사진. 피할 사진은 다른 후보가 있을 때만 뺀다."""
    by_id = {p["id"]: p for p in photos}
    placed = [by_id[i] for i in dict.fromkeys(article.placed_image_ids()) if i in by_id]
    placed = [p for p in placed if p.get("status") != "excluded"]
    good = [p for p in placed if _cap(p) and not p.get("flags") and not _cap(p).get("privacy")
            and _cap(p).get("type") not in AVOID_TYPES]
    return good or placed


def _score(p: dict, order: int, title: str) -> tuple:
    cap = _cap(p)
    menu = (cap.get("menu") or "").strip()
    in_title = bool(menu) and menu.replace(" ", "") in title.replace(" ", "")
    w, h = p.get("width") or 0, p.get("height") or 0
    return (not in_title, TYPE_RANK.get(cap.get("type"), 4), SHOT_RANK.get(cap.get("shot"), 2),
            bool(p.get("flags")), not (w and h and w >= h * 0.9), order)


def rank(cands: list[dict], article: Article) -> list[dict]:
    order = {p["id"]: i for i, p in enumerate(cands)}
    return sorted(cands, key=lambda p: _score(p, order[p["id"]], article.title))


def rule_reason(p: dict, article: Article) -> str:
    cap = _cap(p)
    menu = (cap.get("menu") or "").strip()
    if menu and menu.replace(" ", "") in article.title.replace(" ", ""):
        return f"제목에 나온 {menu}이(가) 잘 보여서 글 내용이 한눈에 들어와요."
    kind = cap.get("type")
    if kind in ("음식", "음료"):
        return f"{menu or kind} 사진이 글의 중심이라 썸네일로 눈에 잘 띄어요."
    if kind in ("외관", "풍경"):
        return "어디에 다녀왔는지 한눈에 보여 주는 사진이에요."
    return "글에 들어간 사진 중 썸네일로 가장 알아보기 쉬운 사진이에요."


def _llm_pick(cands: list[dict], article: Article, complete_json: Callable) -> Optional[tuple[str, str]]:
    lines = [json.dumps({"photo_id": p["id"], **{k: _cap(p).get(k, "") for k in ("type", "menu", "shot", "detail", "quality")},
                         "landscape": (p.get("width") or 0) >= (p.get("height") or 0)}, ensure_ascii=False)
             for p in cands]
    user = (f"<title>{article.title}</title>\n<article>\n{article.plain_text()[:4000]}\n</article>\n\n"
            "<photos>\n" + "\n".join(lines) + "\n</photos>")
    out = complete_json("cover_photo", SYSTEM, user, SCHEMA)
    pid, reason = out.get("photo_id"), (out.get("reason") or "").strip()
    if pid in {p["id"] for p in cands} and reason:
        return pid, reason
    return None


def recommend(photos: list[dict], article: Article, complete_json: Optional[Callable] = None) -> Optional[CoverPick]:
    """대표 사진 추천. 글에 사진이 없으면 None. complete_json이 없거나 실패하면 규칙으로 고른다."""
    cands = candidates(photos, article)
    if not cands:
        return None
    ranked = rank(cands, article)
    pick = None
    if complete_json is not None and len(cands) > 1:
        try:
            pick = _llm_pick(cands, article, complete_json)
        except Exception as e:  # noqa: BLE001 — 추천은 실패해도 규칙으로 대신한다
            print(f"[cover_photo] 모델 실패, 규칙으로: {e}")
    if pick is None:
        pick = (ranked[0]["id"], rule_reason(ranked[0], article))
    alts = [p["id"] for p in ranked if p["id"] != pick[0]][:MAX_ALTERNATIVES]
    return CoverPick(photo_id=pick[0], reason=pick[1], alternatives=alts, chosen_by="bloex",
                     recommended_id=pick[0], recommended_reason=pick[1],
                     text_hash=article.text_hash(), placed=article.placed_image_ids())


def recommended(cover: Optional[CoverPick]) -> tuple[str, str]:
    """Bloex가 추천한 사진 id와 이유. recommended_id가 없던 예전 추천은 Bloex가 고른 사진 자체."""
    if cover is None:
        return "", ""
    if cover.recommended_id:
        return cover.recommended_id, cover.recommended_reason
    return (cover.photo_id, cover.reason) if cover.chosen_by == "bloex" else ("", "")


def still_valid(cover: Optional[CoverPick], article: Article) -> bool:
    """저장된 추천을 그대로 써도 되는지. 직접 고른 사진은 글에 남아 있으면 유지, 추천은 글·사진이 그대로일 때만."""
    if cover is None or cover.photo_id not in article.placed_image_ids():
        return False
    if cover.chosen_by == "user":
        return True
    return cover.text_hash == article.text_hash() and cover.placed == article.placed_image_ids()
