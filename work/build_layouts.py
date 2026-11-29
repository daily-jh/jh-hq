#!/usr/bin/env python3
"""JH-HQ V3.0 플뤄시 3개 층 가구·좌석·동선 재배치 생성기.

기존 layouts/{1f,2f,3f}.json 의 나머지 필드(zones·pins·backgrounds 등)는 그대로 두고
objects · seats · waypoints · roleSeats · entry 만 새로 만든다.

좌표 규칙(엔진 css 그대로)
  x      : 가구 캔버스(512px) 중심의 가로 위치 (%)
  groundY: 가구가 바닥에 닿는 앞발끝 세로 위치 (%)
  height : 프레임 높이 대비 그림 높이
  의자   : 책상 앞선(화면 아래) +0.027 에 두고 좌석 anchorY = 의자 groundY + 0.0046
           → 캐릭터가 의자 back/front 사이에 그려져 책상 앞에 앉은 모습이 된다.
  역할분신(z-index 1, 항상 가구 뒤): 가구 그림과 겹치면 통째로 가려지므로
           책상 뒤(=책상 bbox 위쪽)나 빈 바닥에만 둔다.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LAYOUTS = ROOT / "assets" / "plush-v3" / "layouts"
CAT = json.loads((ROOT / "assets" / "plush-v3" / "catalogue.json").read_text(encoding="utf-8"))
AR = 1672 / 941

POSES = {
    "desk": {"working": "work/type", "idle": "work/sit", "meeting": "work/present", "rest": "work/sit"},
    "meeting": {"working": "rest/talk", "idle": "rest/talk", "meeting": "rest/talk", "rest": "rest/sofa"},
    "rest": {"working": "rest/sofa", "idle": "rest/sofa", "meeting": "rest/talk", "rest": "rest/sofa"},
    "reception": {"working": "idle/front", "idle": "idle/front", "meeting": "rest/talk", "rest": "rest/drink"},
}


def metrics(asset: str, direction: str, h: float) -> tuple[float, float]:
    b = CAT["furniture"][asset]["variants"][direction]["bbox"]
    return h * (b[2] - b[0]) / 512 / AR, h * (480 - b[1]) / 512


class Layout:
    def __init__(self, floor: str):
        self.floor = floor
        self.doc = json.loads((LAYOUTS / f"{floor}.json").read_text(encoding="utf-8"))
        self.objects: list[dict] = []
        self.seats: list[dict] = []
        self.roles: list[dict] = []
        self.nodes: list[dict] = []
        self.edges: list[tuple[str, str]] = []

    # ── 가구 ──────────────────────────────────────────────
    def obj(self, oid, asset, direction, x, y, h, mode="whole", seats=None, note=None):
        self.objects.append({
            "id": oid, "asset": asset, "direction": direction,
            "x": round(x, 4), "groundY": round(y, 4), "height": round(h, 4),
            "mode": mode, "seats": seats or [], "note": note,
        })
        wx, hy = metrics(asset, direction, h)
        return {"x": x, "y": y, "h": h, "left": x - wx / 2, "right": x + wx / 2, "top": y - hy}

    def top_of(self, asset, direction, y, h):
        return y - metrics(asset, direction, h)[1]

    def seat(self, sid, zone, kind, x, y, owner, walk, label, object_id,
             front=False, behind=False, tag_dx=0, tag_dy=0):
        obj = next(o for o in self.objects if o["id"] == object_id)
        self.seats.append({
            "id": sid, "zone": zone, "kind": kind,
            "groundX": round(x, 4), "groundY": round(y, 4),
            "anchorX": round(x, 4), "anchorY": round(y, 4),
            "height": round(obj["height"] * 0.88, 4),
            "facing": "front",
            "label": label,
            "poses": dict(POSES[kind if kind in POSES else "desk"]),
            "owner": owner, "walkNode": walk,
            "front": front, "tagDx": tag_dx, "tagDy": tag_dy,
            "object": object_id, "behind": behind,
        })
        for s in obj["seats"]:
            if s["id"] == sid:
                s.update({"anchorX": round(x, 4), "anchorY": round(y, 4), "kind": kind})
        return obj

    def desk_set(self, prefix, asset, x, y, h, seat_id, zone, label, walk,
                 owner=None, chair_h=0.155, chair_mode="split", front=True,
                 monitor=None, laptop=False, chair=True, kind="desk"):
        """책상 1 + 의자 1 (+모니터/노트북). 의자는 책상 앞선(+0.027)."""
        cy = y + 0.027
        self.obj(f"{prefix}.desk", asset, "000", x, y, h, "whole")
        if chair:
            spr = [{"id": seat_id, "anchorX": x, "anchorY": 0, "kind": kind}] if seat_id else []
            self.obj(f"{prefix}.chair", "office_chair", "000", x, cy, chair_h, chair_mode, spr,
                     None if chair_mode == "split" else " split 파츠 없음 → whole")
        if seat_id:
            self.seat(seat_id, zone, kind, x, cy + 0.0046, owner, walk, label,
                      f"{prefix}.chair", front=front)
        if monitor:
            self.obj(f"{prefix}.monitor", "monitor", "000", x, monitor, 0.10, "whole")
        if laptop:
            self.obj(f"{prefix}.laptop", "laptop", "000", x, monitor or (y + 0.022), 0.07, "whole")
        return self.top_of(asset, "000", y, h)

    def meeting_chair(self, oid, seat_id, x, y, walk, label, zone="meet", front=False, h=0.13):
        spr = [{"id": seat_id, "anchorX": x, "anchorY": 0, "kind": "meeting"}]
        self.obj(oid, "meeting_chair", "000", x, y, h, "whole", spr)
        self.seat(seat_id, zone, "meeting", x, y + 0.0026, None, walk, label, oid, front=front)


    def meeting_set(self, prefix, x, y, h, ids, walks, zone="meet", far_px=10, near_px=95,
                    end_px=54, t=(0.28, 0.72), t_near=None, chair_h=0.13, order=(0, 1, 2, 3, 4, 5),
                    front_from=3):
        """회의 테이블(000) + 긴 변 양쪽 2+2 · 짧은 변 2 — 테이블 실루엣에 정확히 붙인다.

        의자 그림은 anchor 위쪽으로 그려지므로
          · 먼 쪽(위) 의자는 테이블 먼 변 바로 위에,
          · 가까운 쪽(아래) 의자는 의자 키만큼 아래로 내려 테이블을 가리지 않게 둔다.
        """
        SX = h / 512 / AR      # canvas px → x%
        SY = h / 512           # canvas px → y%
        C = {"A": (40, 375), "B": (330, 170), "C": (470, 262), "D": (185, 465)}
        P = {k: (x + (px - 256) * SX, y + (py - 480) * SY) for k, (px, py) in C.items()}
        self.obj(f"{prefix}.table", "meeting_table", "000", x, y, h)

        def unit(a, b):
            vx, vy = (b[0] - a[0]) * 1672, (b[1] - a[1]) * 941
            n = (vx * vx + vy * vy) ** 0.5
            return vx / n, vy / n

        def off(u, px):
            return u[0] * px / 1672, u[1] * px / 941

        def lerp(a, b, t_):
            return a[0] + (b[0] - a[0]) * t_, a[1] + (b[1] - a[1]) * t_

        AB = unit(P["A"], P["B"])            # 긴 변 방향(왼쪽→위)
        perp_far = (-AB[1], AB[0])           # 화면 위쪽(테이블 바깥)
        if perp_far[1] > 0:
            perp_far = (AB[1], -AB[0])
        perp_near = (-perp_far[0], -perp_far[1])
        endR = AB if AB[0] > 0 else (-AB[0], -AB[1])
        endL = (-endR[0], -endR[1])

        t_near = t if t_near is None else t_near
        spots = []
        for t_ in t:
            p = lerp(P["A"], P["B"], t_)
            o = off(perp_far, far_px)
            spots.append((p[0] + o[0], p[1] + o[1]))
        for t_ in t_near:
            p = lerp(P["D"], P["C"], t_)
            o = off(perp_near, near_px)
            spots.append((p[0] + o[0], p[1] + o[1]))
        midR = ((P["B"][0] + P["C"][0]) / 2, (P["B"][1] + P["C"][1]) / 2)
        midL = ((P["A"][0] + P["D"][0]) / 2, (P["A"][1] + P["D"][1]) / 2)
        oR, oL = off(endR, end_px), off(endL, end_px)
        spots.append((midR[0] + oR[0], midR[1] + oR[1]))
        spots.append((midL[0] + oL[0], midL[1] + oL[1]))

        for i, (sid, k) in enumerate(zip(ids, order)):
            sx_, sy_ = spots[k]
            self.meeting_chair(f"{prefix}.c{i + 1}", sid, sx_, sy_, walks[i],
                               f"{self.floor.upper()} 회의 {chr(65 + i)}", zone=zone,
                               front=(i >= front_from), h=chair_h)
        return spots

    def sofa_seats(self, oid, ids, zone, walk, xs, y, label, h, behind=False):
        for sid, x in zip(ids, xs):
            self.seat(sid, zone, "rest", x, y, None, walk, label, oid, behind=behind)

    def role(self, role, parent, x, y, height=0.125):
        self.roles.append({"role": role, "parent": parent, "x": round(x, 4),
                           "y": round(y, 4), "height": height})

    def node(self, nid, x, y):
        self.nodes.append({"id": nid, "x": round(x, 4), "y": round(y, 4)})

    def edge(self, a, b):
        self.edges.append((a, b))

    def boxes(self):
        out = []
        for o in self.objects:
            wx, hy = metrics(o["asset"], o["direction"], o["height"])
            out.append((o["id"], o["x"] - wx / 2, o["x"] + wx / 2, o["groundY"] - hy, o["groundY"]))
        return out

    def check(self):
        """역할 분신(항상 가구 뒤)이 가구에 가려지는지, 가구끼리 겹치는지 검사."""
        boxes = self.boxes()
        problems = []
        for r in self.roles:
            rx0, rx1 = r["x"] - 0.023, r["x"] + 0.023
            ry0, ry1 = r["y"] - 0.125, r["y"]
            for oid, x0, x1, y0, y1 in boxes:
                ow = min(rx1, x1) - max(rx0, x0)
                oh = min(ry1, y1) - max(ry0, y0)
                if ow > 0.006 and oh > 0.006:
                    problems.append(f"역할 {r['role']} 가 {oid} 에 {ow*100:.1f}x{oh*100:.1f}% 가림")
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                id1, a0, a1, b0, b1 = boxes[i]
                id2, c0, c1, d0, d1 = boxes[j]
                ow = min(a1, c1) - max(a0, c0)
                oh = min(b1, d1) - max(b0, d0)
                if ow > 0.014 and oh > 0.022:
                    problems.append(f"가구 {id1} ↔ {id2} 겹침 {ow*100:.1f}x{oh*100:.1f}%")
        for p in problems:
            print("  ⚠", p)
        return problems

    def save(self, entry):
        doc = self.doc
        doc["objects"] = self.objects
        doc["seats"] = self.seats
        doc["roleSeats"] = self.roles
        doc["waypoints"] = {"nodes": self.nodes, "edges": [list(e) for e in self.edges]}
        doc["entry"] = {"x": round(entry[0], 4), "y": round(entry[1], 4)}
        (LAYOUTS / f"{self.floor}.json").write_text(
            json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{self.floor}: objects {len(self.objects)} seats {len(self.seats)} "
              f"roles {len(self.roles)} nodes {len(self.nodes)} edges {len(self.edges)}")
        self.check()


# ══════════════════════════════════════════════════════════════════
# 3F 경영전략 — 대표실(좌상) · 운영총괄 데스크 존(중앙 홀) · 대회의실(우상) · 임원 라운지(우하)
# ══════════════════════════════════════════════════════════════════
def build_3f() -> Layout:
    L = Layout("3f")

    # ── 대표실 : 바닥 x 0.14~0.355 / y 0.21~0.435 (앞 카운터 y 0.435, 출입구 x 0.29~0.315)
    L.desk_set("3f.ceo", "executive_desk", 0.206, 0.330, 0.175, "3f.ceo", "ceo",
               "대표실 · 대표 집무 데스크", "ceoSeat", owner="jihun", front=False)
    L.obj("3f.ceo.bookshelf", "bookshelf", "000", 0.288, 0.246, 0.175)
    L.obj("3f.ceo.sofa", "sofa_two", "090", 0.328, 0.330, 0.165)
    L.obj("3f.ceo.table", "coffee_table", "000", 0.284, 0.352, 0.115)
    L.obj("3f.ceo.plant", "plant", "000", 0.156, 0.410, 0.175)
    L.obj("3f.ceo.lamp", "floor_lamp", "000", 0.349, 0.286, 0.175)

    # ── 운영총괄 데스크 존 : 중앙 홀 한 줄 3석 + 직무 분신은 각 책상 바로 뒤
    L.desk_set("3f.plan", "work_desk", 0.395, 0.642, 0.175, None, "ops",
               "운영총괄 · 기획", "planDesk", monitor=0.619)
    L.desk_set("3f.ops", "work_desk", 0.500, 0.642, 0.175, "3f.ops", "ops",
               "운영총괄실 · 총괄 데스크", "opsSeat", owner="gpt", monitor=0.619, front=True)
    L.desk_set("3f.collab", "work_desk", 0.605, 0.642, 0.175, "3f.collab.1", "ops",
               "운영총괄실 · 협업석", "collabSeat", monitor=0.619, front=True)
    for role, x in (("gpt.plan", 0.395), ("gpt.ux", 0.500), ("gpt.coord", 0.605)):
        L.role(role, "gpt", x, 0.642 - 0.1118 - 0.014)

    # ── 대회의실 : 6인 테이블 + 긴 변 2+2 · 짧은 변 2 (테이블 실루엣에 정렬)
    L.meeting_set("3f.meet", 0.786, 0.320, 0.195,
                  ["3f.meet.1", "3f.meet.2", "3f.meet.3", "3f.meet.4", "3f.meet.5", "3f.meet.6"],
                  ["meetFar", "meetFar", "meetFar", "meetNear", "meetNear", "meetNear"],
                  far_px=8, near_px=76, end_px=52, t=(0.2, 0.5, 0.8), order=(0, 1, 2, 3, 4, 5))
    L.obj("3f.meet.plant", "plant", "000", 0.712, 0.392, 0.170)

    # ── 임원 라운지 : 우하단 방 (x 0.66~0.87 / y 0.56~0.73)
    L.obj("3f.lounge.sofa", "sofa_three", "000", 0.768, 0.652, 0.190, "split",
          [{"id": s, "anchorX": 0, "anchorY": 0, "kind": "rest"} for s in
           ("3f.rest.1", "3f.rest.2", "3f.rest.3")])
    L.sofa_seats("3f.lounge.sofa", ("3f.rest.1", "3f.rest.2", "3f.rest.3"), "lounge",
                 "lounge", (0.7404, 0.7676, 0.7949), 0.658, "3F 라운지", 0.190)
    L.obj("3f.lounge.table", "coffee_table", "000", 0.768, 0.706, 0.115)
    L.obj("3f.lounge.chair", "lounge_chair", "090", 0.842, 0.676, 0.155, "split",
          [{"id": "3f.rest.4", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("3f.rest.4", "lounge", "rest", 0.838, 0.6806, None, "rest4", "3F 라운지 의자",
           "3f.lounge.chair")
    L.obj("3f.lounge.plant", "plant", "000", 0.678, 0.690, 0.175)

    # ── 경유점
    L.node("door", 0.485, 0.800)
    L.node("lobby", 0.470, 0.740)
    L.node("westAisle", 0.315, 0.700)
    L.node("westHall", 0.320, 0.540)
    L.node("midHall", 0.490, 0.500)
    L.node("eastAisle", 0.690, 0.690)
    L.node("eastHall", 0.665, 0.520)
    L.node("planDesk", 0.395, 0.700)
    L.node("opsSeat", 0.500, 0.700)
    L.node("collabSeat", 0.605, 0.700)
    L.node("ceoSeat", 0.206, 0.308)
    L.node("meetDoor", 0.655, 0.408)
    L.node("meetEndW", 0.700, 0.345)
    L.node("meetFar", 0.790, 0.256)
    L.node("meetEndE", 0.878, 0.345)
    L.node("meetNear", 0.784, 0.400)
    L.node("lounge", 0.742, 0.712)
    L.node("rest4", 0.850, 0.700)
    for a, b in [("door", "lobby"), ("lobby", "westAisle"), ("lobby", "eastAisle"),
                 ("westAisle", "westHall"), ("westAisle", "planDesk"), ("westAisle", "opsSeat"),
                 ("westAisle", "collabSeat"),
                 ("westHall", "midHall"), ("midHall", "eastHall"), ("eastHall", "eastAisle"),
                 ("westHall", "ceoSeat"),
                 ("eastHall", "meetDoor"), ("meetDoor", "meetEndW"), ("meetEndW", "meetFar"),
                 ("meetFar", "meetEndE"), ("meetEndE", "meetNear"), ("meetDoor", "meetNear"),
                 ("eastAisle", "lounge"), ("lounge", "rest4")]:
        L.edge(a, b)
    L.save((0.470, 0.440))
    return L


# ══════════════════════════════════════════════════════════════════
# 2F 기술혁신 — 시스템실(좌상) · 협업 회의(중앙) · QA검수실(우상) · 기술개발(우측) · 라운지(좌하)
# ══════════════════════════════════════════════════════════════════
def build_2f() -> Layout:
    L = Layout("2f")

    # ── 시스템실 : 서버랙 3대를 뒤 벽면에 나란히, 데스크는 앞쪽 작업 공간
    L.obj("2f.rack.1", "server_rack", "000", 0.238, 0.272, 0.140)
    L.obj("2f.rack.2", "server_rack", "000", 0.274, 0.254, 0.140)
    L.obj("2f.rack.3", "server_rack", "000", 0.310, 0.236, 0.140)
    L.desk_set("2f.sys", "standing_desk", 0.198, 0.404, 0.175, "2f.sys", "sys",
               "시스템실 · 운영 데스크", "sysSeat", owner="pickle1",
               monitor=0.382, front=False)
    L.obj("2f.sys.plant", "plant", "000", 0.348, 0.250, 0.160)
    for role, x, y in (("pickle1.infra", 0.262, 0.392), ("pickle1.security", 0.300, 0.392),
                       ("pickle1.deploy", 0.338, 0.392)):
        L.role(role, "pickle1", x, y)

    # ── 협업 회의 존 : 중앙 테이블 + 의자 5 + 화이트보드
    L.meeting_set("2f.meet", 0.470, 0.560, 0.200,
                  ["2f.meet.1", "2f.meet.2", "2f.meet.3", "2f.meet.4", "2f.meet.5"],
                  ["meetFar", "meetFar", "meetFar", "meetNear", "meetNear"],
                  far_px=8, near_px=76, end_px=52, t=(0.2, 0.5, 0.8), t_near=(0.3, 0.7),
                  order=(0, 1, 2, 3, 4))
    L.obj("2f.meet.whiteboard", "whiteboard", "090", 0.576, 0.556, 0.180)

    # ── QA검수실 : 데스크 + 프린터 + 분신 3
    L.desk_set("2f.qa", "work_desk", 0.756, 0.372, 0.175, "2f.qa", "qa",
               "QA검수실 · 데스크", "qaSeat", owner="pickle2",
               monitor=0.354, front=False)
    L.obj("2f.qa.printer", "printer", "000", 0.862, 0.392, 0.150)
    for role, x in (("pickle2.qa", 0.712), ("pickle2.schedule", 0.764), ("pickle2.life", 0.816)):
        L.role(role, "pickle2", x, 0.376 - 0.1118 - 0.014)

    # ── 기술개발 데스크 존 : 우측에 한 줄 3석
    L.desk_set("2f.dev", "work_desk", 0.664, 0.616, 0.175, "2f.dev", "dev",
               "기술개발실 · 데스크 A", "devSeat", owner="claude",
               monitor=0.593, front=True)
    L.desk_set("2f.dev2", "work_desk", 0.758, 0.616, 0.175, "2f.dev.2", "dev",
               "기술개발실 · 데스크 B", "devSeat2", monitor=0.593, front=True)
    L.desk_set("2f.dev3", "work_desk", 0.852, 0.616, 0.175, "2f.dev.3", "dev",
               "기술개발실 · 데스크 C", "devSeat3", monitor=0.593, front=True)

    # ── 라운지 (좌하단)
    L.obj("2f.lounge.sofa", "sofa_two", "000", 0.266, 0.614, 0.180, "whole",
          [{"id": s, "anchorX": 0, "anchorY": 0, "kind": "rest"} for s in ("2f.rest.1", "2f.rest.2")],
          " split 파츠 없음 → whole")
    L.sofa_seats("2f.lounge.sofa", ("2f.rest.1", "2f.rest.2"), "lounge", "lounge",
                 (0.2447, 0.2873), 0.6177, "2F 라운지", 0.180)
    L.obj("2f.lounge.table", "coffee_table", "000", 0.266, 0.664, 0.115)
    L.obj("2f.lounge.plant", "plant", "000", 0.198, 0.604, 0.175)

    # ── 경유점
    L.node("door", 0.485, 0.700)
    L.node("lobby", 0.485, 0.655)
    L.node("westHall", 0.386, 0.596)
    L.node("sysCorr", 0.300, 0.478)
    L.node("sysSeat", 0.198, 0.402)
    L.node("lounge", 0.266, 0.688)
    L.node("meetNear", 0.472, 0.640)
    L.node("meetFar", 0.470, 0.520)
    L.node("eastHall", 0.618, 0.598)
    L.node("qaCorr", 0.700, 0.470)
    L.node("qaSeat", 0.742, 0.350)
    L.node("devSeat", 0.664, 0.598)
    L.node("devSeat2", 0.758, 0.598)
    L.node("devSeat3", 0.852, 0.598)
    for a, b in [("door", "lobby"), ("lobby", "westHall"), ("lobby", "eastHall"),
                 ("lobby", "meetNear"), ("meetNear", "meetFar"),
                 ("westHall", "sysCorr"), ("sysCorr", "sysSeat"), ("westHall", "lounge"),
                 ("eastHall", "qaCorr"), ("qaCorr", "qaSeat"),
                 ("eastHall", "devSeat"), ("devSeat", "devSeat2"), ("devSeat2", "devSeat3"),
                 ("eastHall", "meetFar")]:
        L.edge(a, b)
    L.save((0.485, 0.470))
    return L


# ══════════════════════════════════════════════════════════════════
# 1F 업무지원 — 문서·자료실(좌상) · 리셉션 로비(중앙) · 카페(우상) · 라운지(우측)
# ══════════════════════════════════════════════════════════════════
def build_1f() -> Layout:
    L = Layout("1f")

    # ── 문서·자료실 : 바닥 x 0.14~0.36 / y 0.20~0.455
    L.obj("1f.bookshelf.a", "bookshelf", "000", 0.345, 0.250, 0.180)
    L.obj("1f.cabinet", "file_cabinet", "000", 0.345, 0.320, 0.175)
    L.desk_set("1f.docs", "work_desk", 0.212, 0.404, 0.175, "1f.docs", "docs",
               "문서혁신실 · 데스크", "docsSeat", owner="notion",
               monitor=0.382, front=False)
    L.desk_set("1f.archive", "work_desk", 0.302, 0.404, 0.175, "1f.archive", "archive",
               "전략·조사실 · 데스크", "archiveSeat", owner="gemini",
               laptop=True, monitor=0.382, front=False)
    L.obj("1f.docs.plant", "plant", "000", 0.158, 0.430, 0.165)
    L.role("notion.db", "notion", 0.176, 0.248)
    L.role("notion.knowledge", "notion", 0.238, 0.248)
    L.role("gemini.analysis", "gemini", 0.298, 0.248)
    L.role("notion.docs", "notion", 0.190, 0.330)
    L.role("gemini.research", "gemini", 0.252, 0.330)
    L.role("gemini.strategy", "gemini", 0.312, 0.330)

    # ── 리셉션 (중앙 홀 좌측, 출입 동선 x 0.40~0.58 은 비워 둔다)
    L.obj("1f.reception", "coffee_counter", "000", 0.330, 0.658, 0.235, "whole",
          [{"id": "1f.reception", "anchorX": 0, "anchorY": 0, "kind": "reception"}])
    L.seat("1f.reception", "reception", "reception", 0.330, 0.590, None, "reception",
           "리셉션 데스크", "1f.reception", behind=True)
    L.obj("1f.reception.plant", "plant", "000", 0.248, 0.664, 0.180)
    L.obj("1f.hall.bench", "sofa_two", "000", 0.212, 0.588, 0.165)

    # ── 카페 (우측 상단 방)
    L.obj("1f.cafe.counter", "coffee_counter", "000", 0.778, 0.284, 0.185)
    L.obj("1f.cafe.machine", "espresso_machine", "000", 0.778, 0.250, 0.075)
    L.obj("1f.cafe.stool.1", "bar_stool", "000", 0.740, 0.330, 0.120, "whole",
          [{"id": "1f.cafe.1", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("1f.cafe.1", "cafe", "rest", 0.740, 0.3324, None, "cafeBar", "카페 바 의자",
           "1f.cafe.stool.1")
    L.obj("1f.cafe.stool.2", "bar_stool", "000", 0.812, 0.330, 0.120, "whole",
          [{"id": "1f.cafe.2", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("1f.cafe.2", "cafe", "rest", 0.812, 0.3324, None, "cafeBar", "카페 바 의자",
           "1f.cafe.stool.2")
    L.obj("1f.cafe.table", "round_table", "000", 0.726, 0.408, 0.145)
    L.obj("1f.cafe.chair.1", "lounge_chair", "000", 0.690, 0.424, 0.150, "split",
          [{"id": "1f.cafe.3", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("1f.cafe.3", "cafe", "rest", 0.690, 0.4283, None, "cafe", "카페 테이블 A",
           "1f.cafe.chair.1")
    L.obj("1f.cafe.chair.2", "lounge_chair", "090", 0.770, 0.420, 0.150, "split",
          [{"id": "1f.cafe.4", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("1f.cafe.4", "cafe", "rest", 0.766, 0.4243, None, "cafe", "카페 테이블 B",
           "1f.cafe.chair.2")

    # ── 라운지 (우측 로비)
    L.obj("1f.lounge.sofa", "sofa_three", "000", 0.740, 0.610, 0.195, "split",
          [{"id": s, "anchorX": 0, "anchorY": 0, "kind": "rest"} for s in
           ("1f.rest.1", "1f.rest.2", "1f.rest.3")])
    L.sofa_seats("1f.lounge.sofa", ("1f.rest.1", "1f.rest.2", "1f.rest.3"), "lounge",
                 "lounge", (0.7125, 0.7405, 0.7685), 0.616, "1F 라운지", 0.195)
    L.obj("1f.lounge.table", "coffee_table", "000", 0.740, 0.664, 0.115)
    L.obj("1f.lounge.chair", "lounge_chair", "090", 0.818, 0.644, 0.155, "split",
          [{"id": "1f.rest.4", "anchorX": 0, "anchorY": 0, "kind": "rest"}])
    L.seat("1f.rest.4", "lounge", "rest", 0.814, 0.6486, None, "rest4", "1F 라운지 의자",
           "1f.lounge.chair")
    L.obj("1f.lounge.plant", "plant", "000", 0.664, 0.596, 0.180)
    L.obj("1f.lounge.lamp", "floor_lamp", "000", 0.862, 0.634, 0.200)

    # ── 경유점
    L.node("door", 0.485, 0.760)
    L.node("lobby", 0.485, 0.700)
    L.node("lobbyC", 0.485, 0.620)
    L.node("westHall", 0.400, 0.600)
    L.node("docsSeat", 0.212, 0.400)
    L.node("archiveSeat", 0.302, 0.400)
    L.node("reception", 0.330, 0.700)
    L.node("eastHall", 0.620, 0.600)
    L.node("cafe", 0.730, 0.452)
    L.node("cafeBar", 0.776, 0.368)
    L.node("lounge", 0.740, 0.690)
    L.node("rest4", 0.816, 0.700)
    for a, b in [("door", "lobby"), ("lobby", "lobbyC"), ("lobbyC", "westHall"), ("lobbyC", "eastHall"),
                 ("lobbyC", "reception"), ("westHall", "docsSeat"), ("westHall", "archiveSeat"),
                 ("eastHall", "cafe"), ("cafe", "cafeBar"), ("eastHall", "lounge"),
                 ("lounge", "rest4")]:
        L.edge(a, b)
    L.save((0.485, 0.700))
    return L


if __name__ == "__main__":
    build_3f()
    build_2f()
    build_1f()
