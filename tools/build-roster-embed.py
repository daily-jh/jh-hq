#!/usr/bin/env python3
"""편제 단일 출처(assets/org/roster.json) → 브라우저/노드용 모듈(js/hq-roster-data-v417.js).

정적 GitHub Pages 라 저장소에는 빌드 단계가 없다. 그래서 roster.json 을 그대로 옮긴
생성물을 커밋하고, tests/roster-ssot-v417.test.js 가 둘의 일치를 검사한다.
roster.json 을 고치면 이 스크립트를 다시 돌려 생성물도 함께 커밋한다.

    python3 tools/build-roster-embed.py            # 갱신
    python3 tools/build-roster-embed.py --check    # 어긋나면 종료코드 1
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "org" / "roster.json"
TARGET = ROOT / "js" / "hq-roster-data-v417.js"
HEADER = (
    "/* V4.17 편제 단일 출처 — assets/org/roster.json 의 생성물. 직접 고치지 말고\n"
    "   python3 tools/build-roster-embed.py 로 다시 만든다. 검사: tests/roster-ssot-v417.test.js */\n"
)


def render(doc: dict) -> str:
    body = json.dumps(doc, ensure_ascii=False, indent=1)
    return (
        HEADER
        + "(function(root,factory){var api=factory();"
        "if(typeof module==='object'&&module.exports)module.exports=api;"
        "else root.HQROSTER=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){\n"
        "'use strict';\nvar doc=" + body + ";\nreturn doc;\n});\n"
    )


def main(argv) -> int:
    doc = json.loads(SOURCE.read_text(encoding="utf-8"))
    text = render(doc)
    if "--check" in argv:
        current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else ""
        if current != text:
            print("out of date:", TARGET.relative_to(ROOT))
            return 1
        print("up to date")
        return 0
    TARGET.write_text(text, encoding="utf-8")
    print("wrote", TARGET.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
