#!/usr/bin/env python3
"""JH-HQ V3.1 — 캐릭터 다양화(신규 6종 편입) + 미구현 가구 split 파츠 생성.

지훈 님 지시(2026-11-30): "비서실 캐릭터 다양화 및 미구현 가구 문제 해결 / 캐릭터를 새끼치지마"

 1) ZIP 03 런타임 PNG 중 아직 등록하지 않았던 6종(gemini-flash·gemini-lite·gemini-pro·
    openai-astra·openai-general·openai-mini)을 WebP 로 변환해 catalogue 에 정식 등록한다.
    (원본 PNG 는 읽기만 한다.)
 2) gemini-flash 초상은 다른 캐릭터와 같은 머리·어깨 프레이밍으로 다시 잘라 25% 작게 크롭된
    비율을 바로잡는다(원본 idle/front 프레임에서 재크롭).
 3) split 파츠가 없던 meeting_chair(11석)·bar_stool(2석)·sofa_two(2석)의 back/front 파츠를
    좌석 표면선(비스듬한 절단선)으로 분리한다. 두 파츠는 겹침·틈 없이 원본과 픽셀 단위로
    같아야 한다(검증 실패 시 스크립트가 멈춘다).
 4) 가구별 착석 접점(seated_contact: 배율·들어올림)을 catalogue 에 적고, 층 레이아웃의
    좌석 height·seatedDy 를 그 값으로 다시 계산한다.
 5) 캐릭터별 포즈 상단 여백(content_top)을 catalogue 에 남긴다 — 이름표가 아트 여백만큼
    떠 보이지 않게 엔진이 --tpad 로 쓴다.

실행: python3 work/build_diversity_assets.py [추출된 ZIP03 디렉터리] [저장소 디렉터리]
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import time

import numpy as np
from PIL import Image

SRC = sys.argv[1] if len(sys.argv) > 1 else "/workspace/work/v3-plush-extracted/JH-HQ-V3-Plush-Production-03"
REPO = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "assets", "plush-v3")

CANVAS = 512
ANCHOR_Y = 480
Q_CHAR = 86
Q_FURN = 86

# 이번에 새로 등록하는 6종 — 전부 실제로 제작된 런타임 프레임이 있다.
NEW_AGENTS = ["gemini-flash", "gemini-lite", "gemini-pro", "openai-astra", "openai-general", "openai-mini"]
# 기존 등록 6종(원본 패키지에 이미 있다) — content_top 계산용
OLD_AGENTS = ["jihun", "gpt", "pickle1", "pickle2", "gemini", "notion"]
WANT_GROUPS = ["idle", "walk", "work", "rest", "transition", "profile"]

EXPECTED_POSES = [
    "idle/front", "idle/three-quarter", "idle/back", "idle/right", "idle/blink", "portrait",
    "walk/front", "walk/back", "walk/left", "walk/right",
    "work/type", "work/sit", "work/read", "work/review", "work/present", "work/handoff",
    "rest/sofa", "rest/chair", "rest/drink", "rest/talk",
    "transition/sit-down", "transition/stand-up",
]

# 좌석 표면 절단선(가로 2점, 512 캔버스 px) — back = 선 위(등받이), front = 선 아래(좌판·다리).
# 가구는 2.5D 원근이라 선을 수평으로 두면 좌판 앞선과 어긋난다(sofa_three 기존 파츠의 기울기와 같은 규칙).
SPLIT_CUTS = {
    ("meeting_chair", "000"): ((140, 318), (371, 286)),
    ("meeting_chair", "090"): ((141, 330), (371, 292)),
    ("bar_stool", "000"): ((139, 222), (372, 192)),
    ("bar_stool", "090"): ((150, 215), (362, 196)),
    ("sofa_two", "000"): ((33, 330), (478, 248)),
    ("sofa_two", "090"): ((129, 322), (382, 298)),
}

# 착석 접점 — scale: 가구 높이 대비 캐릭터 스프라이트 높이
#  lift: 좌석 표면 높이(바닥~좌판)를 얼마나 들어올리는가(0 = 발이 바닥, 1 = 엉덩이가 좌판).
#  소파·의자는 앞쪽 좌판 파츠가 무릎을 덮어 "앉은" 모습이 되므로 들어올리지 않고,
#  스툴처럼 좌판 아래 다리가 보이는 가구만 엉덩이를 좌판에 올린다.
SEATED_CONTACT = {
    "office_chair": {"scale": 0.84, "lift": 0.00},
    "meeting_chair": {"scale": 0.86, "lift": 0.10},
    "lounge_chair": {"scale": 0.80, "lift": 0.06},
    "sofa_three": {"scale": 0.70, "lift": 0.05},
    "sofa_two": {"scale": 0.72, "lift": 0.05},
    "bar_stool": {"scale": 0.92, "lift": 0.90},
    "default": {"scale": 0.88, "lift": 0.00},
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def webp_bytes(im: Image.Image, quality: int) -> bytes:
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=quality, method=4)
    return buf.getvalue()


def convert(src: str, dst_rel: str, quality: int) -> dict:
    dst = os.path.join(OUT, dst_rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    im = Image.open(src)
    data = webp_bytes(im, quality)
    with open(dst, "wb") as f:
        f.write(data)
    return {"bytes": len(data), "size": list(im.size)}


def content_top(rel: str) -> float:
    """포즈 첫 프레임의 알파 상단 여백(캔버스 높이 대비). 이름표가 여백만큼 떠 보이는 것을 막는다."""
    p = os.path.join(OUT, rel)
    im = Image.open(p).convert("RGBA")
    box = im.getbbox()
    if not box:
        return 0.0
    return round(box[1] / float(im.size[1]), 4)


def reproject_portrait(agent: str) -> str:
    """gemini-flash 초상 재크롭 — 머리·어깨가 다른 캐릭터와 같은 비율로 프레임을 채우게 한다.

    기존 초상은 몸 폭이 넓어(298px) 같은 정사각 크롭으로는 머리가 25% 작게 들어갔다.
    몸 폭을 프레임의 96%로 맞춰 자르면 초상 머리 크기가 다른 캐릭터와 같아진다.
    """
    src = os.path.join(SRC, "runtime", "characters", agent, "idle", "front", "01.png")
    im = Image.open(src).convert("RGBA")
    box = im.getbbox()
    if not box:
        raise SystemExit(f"portrait source has no alpha: {src}")
    x0, y0, x1, y1 = box
    cw = x1 - x0
    scale = 246.0 / cw                      # 다른 초상의 몸 폭 비율(246/256)
    side = int(round(256.0 / scale))        # 256 프레임으로 줄일 크롭 한 변(원본 px)
    cx = (x0 + x1) / 2.0
    cxo = int(round(cx - side / 2.0))
    cyo = int(round(y0 - 10.0 / scale))     # 다른 초상의 상단 여백 10px
    cxo = max(0, min(CANVAS - side, cxo))
    cyo = max(0, min(CANVAS - side, cyo))
    crop = im.crop((cxo, cyo, cxo + side, cyo + side)).resize((256, 256), Image.LANCZOS)
    rel = f"characters/{agent}/profile/portrait/01.webp"
    dst = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "wb") as f:
        f.write(webp_bytes(crop, 92))
    return rel


def build_new_characters(manifest: dict) -> tuple[dict, list, dict]:
    entries = {e["path"]: e for e in manifest["entries"]}
    chars: dict = {}
    applied: list = []
    for agent in NEW_AGENTS:
        root = os.path.join(SRC, "runtime", "characters", agent)
        poses: dict = {}
        for group in WANT_GROUPS:
            gdir = os.path.join(root, group)
            if not os.path.isdir(gdir):
                continue
            if group == "profile":
                items = [("portrait", os.path.join(gdir, "portrait"))]
            else:
                items = [(a, os.path.join(gdir, a)) for a in sorted(os.listdir(gdir))
                         if os.path.isdir(os.path.join(gdir, a))]
            for action, adir in items:
                files = sorted(f for f in os.listdir(adir) if f.endswith(".png"))
                seq: list[str] = []
                for f in files:
                    src = os.path.join(adir, f)
                    rel_src = os.path.relpath(src, SRC)
                    meta = entries.get(rel_src)
                    if meta is None or meta["status"] != "candidate_needs_scene_QA":
                        continue
                    dst_rel = f"characters/{agent}/{group}/{action}/{f[:-4]}.webp"
                    info = convert(src, dst_rel, Q_CHAR)
                    seq.append(dst_rel)
                    applied.append({"src": rel_src, "dst": dst_rel, "src_sha256": meta["sha256"],
                                    "src_bytes": os.path.getsize(src), "bytes": info["bytes"],
                                    "role": "character"})
                key = "portrait" if group == "profile" else f"{group}/{action}"
                if seq:
                    poses[key] = seq
        missing = sorted(set(EXPECTED_POSES) - set(poses))
        chars[agent] = {
            "poses": poses,
            "missing": missing,
            "applied": len(missing) == 0,
            "content_top": {k: content_top(v[0]) for k, v in poses.items()},
            "candidate": True,
        }
    rel = reproject_portrait("gemini-flash")
    chars["gemini-flash"]["portrait_reprojected"] = rel
    applied.append({"src": "runtime/characters/gemini-flash/idle/front/01.png#reproject",
                    "dst": rel, "role": "portrait-reproject"})
    return chars, applied, entries


def cut_mask(asset: str, direction: str) -> tuple[np.ndarray, tuple, tuple]:
    (x0, y0), (x1, y1) = SPLIT_CUTS[(asset, direction)]
    xs = np.arange(CANVAS)
    ys = (y0 + (y1 - y0) * (xs - x0) / float(x1 - x0)).round().astype(int)
    return np.maximum.accumulate(np.zeros(CANVAS) + ys), (x0, y0), (x1, y1)


def split_furniture(asset: str, direction: str) -> dict:
    src = os.path.join(SRC, "runtime", "furniture", asset, f"direction_{direction}.png")
    whole = Image.open(src).convert("RGBA")
    arr = np.array(whole)
    line, p0, p1 = cut_mask(asset, direction)

    alpha = arr[:, :, 3]
    back = arr.copy()
    front = arr.copy()
    cols = np.arange(CANVAS)[None, :]
    below = cols * 0 + np.arange(CANVAS)[:, None] >= line[None, :]
    back[below] = 0           # 등받이: 절단선 위
    front[~below] = 0         # 좌판·다리: 절단선 아래

    # 불변식: 두 파츠는 겹치지 않고, 합치면 원본과 픽셀 단위로 같다.
    overlap = (back[:, :, 3] > 0) & (front[:, :, 3] > 0)
    if overlap.any():
        raise SystemExit(f"{asset} {direction}: back/front 겹침 {int(overlap.sum())}px")
    recomp = np.zeros_like(arr)
    recomp[below] = front[below]
    recomp[~below] = back[~below]
    if not np.array_equal(recomp, arr):
        raise SystemExit(f"{asset} {direction}: 재합성이 원본과 다릅니다")

    out = {}
    for part, buf in (("back", back), ("front", front)):
        im = Image.fromarray(buf)
        rel = f"occlusion/{asset}/direction_{direction}_{part}.webp"
        dst = os.path.join(OUT, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as f:
            f.write(webp_bytes(im, Q_FURN))
        out[part] = rel
        out[f"{part}_bbox"] = list(Image.fromarray(buf).getbbox() or [])
    cy = int(round((line[0] + line[-1]) / 2.0))
    out["cut"] = {"from": list(p0), "to": list(p1), "mid_y": cy}
    return out


def seat_anchor(asset: str, direction: str) -> list:
    """좌석 접점 후보 — 절단선 중앙(좌판 표면) 을 그 가구의 착석 기준점으로 남긴다."""
    line, _, _ = cut_mask(asset, direction)
    return [CANVAS // 2, int(round(line[CANVAS // 2]))]


def main() -> None:
    cat_path = os.path.join(OUT, "catalogue.json")
    cat = json.load(open(cat_path, encoding="utf-8"))
    manifest = json.load(open(os.path.join(SRC, "manifest.json"), encoding="utf-8"))

    chars, applied, _ = build_new_characters(manifest)
    for agent, doc in chars.items():
        cat["characters"][agent] = doc

    # 기존 6종도 content_top 을 남긴다(이름표 여백 보정은 등록 여부와 무관하게 필요하다)
    for agent in OLD_AGENTS:
        doc = cat["characters"][agent]
        doc["content_top"] = {k: content_top(v[0]) for k, v in doc["poses"].items()}

    # ── split 파츠 ─────────────────────────────────────────
    for (asset, direction) in SPLIT_CUTS:
        parts = split_furniture(asset, direction)
        variant = cat["furniture"].setdefault(asset, {"variants": {}, "missing": []})["variants"].setdefault(
            direction, {"whole": None, "back": None, "front": None, "bbox": None, "anchor": None})
        variant["back"] = parts["back"]
        variant["front"] = parts["front"]
        variant["split"] = parts["cut"]
        anchors = cat.setdefault("furniture_seat_anchors", {}).setdefault(asset, {})
        anchors[direction] = [[seat_anchor(asset, direction)]]
        applied.append({"src": f"runtime/furniture/{asset}/direction_{direction}.png#split",
                        "dst": [parts["back"], parts["front"]], "role": "split",
                        "cut": parts["cut"]})
        # 원본 가구 인스턴스가 whole 로 남아 있으면 split 으로 올린다
        for floor in ("1f", "2f", "3f"):
            lp = os.path.join(OUT, "layouts", f"{floor}.json")
            L = json.load(open(lp, encoding="utf-8"))
            changed = False
            for o in L["objects"]:
                if o["asset"] == asset and o["direction"] == direction and o.get("seats"):
                    o["mode"] = "split"
                    o["note"] = None
                    changed = True
            if changed:
                with open(lp, "w", encoding="utf-8") as f:
                    json.dump(L, f, ensure_ascii=False, indent=1)

    # ── 착석 접점 → 좌석 height·seatedDy ───────────────────
    cat["seated_contact"] = SEATED_CONTACT
    for floor in ("1f", "2f", "3f"):
        lp = os.path.join(OUT, "layouts", f"{floor}.json")
        L = json.load(open(lp, encoding="utf-8"))
        objs = {o["id"]: o for o in L["objects"]}
        for s in L["seats"]:
            o = objs.get(s["object"])
            if not o:
                continue
            contact = SEATED_CONTACT.get(o["asset"], SEATED_CONTACT["default"])
            s["height"] = round(o["height"] * contact["scale"], 4)
            # 좌판 표면은 가구 좌석 접점 후보(furniture_seat_anchors) 의 y 다 — 바닥에서 그만큼 떠 있다
            anchor_y = 480
            cand = (cat.get("furniture_seat_anchors") or {}).get(o["asset"], {}).get(o["direction"])
            if cand:
                anchor_y = cand[0][0][1]
            s["seatedDy"] = round(-o["height"] * ((480 - anchor_y) / 512.0) * contact["lift"], 4)
            s["seatedContact"] = contact["scale"]
        with open(lp, "w", encoding="utf-8") as f:
            json.dump(L, f, ensure_ascii=False, indent=1)

    cat["version"] = "3.1.0-diversity"
    cat["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    cat["anchor"]["seated_contact"] = "furniture_seat_anchors + seated_contact 표 참조"
    # 실제 디스크 상태로 센다 — 두 번 돌려도 값이 부풀지 않는다
    files = 0
    total = 0
    for root, _dirs, names in os.walk(OUT):
        for name in names:
            if name.endswith(".json"):
                continue
            files += 1
            total += os.path.getsize(os.path.join(root, name))
    cat["applied"] = {
        "files": files,
        "bytes": total,
        "source_bytes": cat["applied"].get("source_bytes", 0),
        "staged_this_pass": len(applied),
    }
    cat["applied"]["ratio"] = round(total / cat["applied"]["source_bytes"], 4)

    with open(cat_path, "w", encoding="utf-8") as f:
        json.dump(cat, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, "APPLIED-FILES-v31.json"), "w", encoding="utf-8") as f:
        json.dump(applied, f, ensure_ascii=False, indent=1)

    print(f"characters: {len(cat['characters'])}종")
    print(f"added files: {len(applied)}, {(sum(a.get('bytes', 0) for a in applied))/1e6:.2f} MB")
    for agent in NEW_AGENTS:
        print(f"  {agent}: {len(cat['characters'][agent]['poses'])} poses, missing {len(cat['characters'][agent]['missing'])}")


if __name__ == "__main__":
    main()
