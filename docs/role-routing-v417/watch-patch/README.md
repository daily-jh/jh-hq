# V4.17 감시 스크립트 패치 — 적용 안내

`scheduled-actions/🏢-피클-합동-비서실-메시지-감시/` 의 `check.sh` · `action.md` 를 이 폴더의 파일로 바꾸는 패치다. **저장소 PR 에는 초안으로만 넣고, 실제 스케줄 파일은 대표(또는 메인)가 검토 후 반영한다.**

## 무엇이 바뀌나

| 항목 | 지금 | 패치 후 |
|---|---|---|
| 큐 | `sender != pickle1` 인 모든 메시지를 `pending` 에 담고 런이 지우면 사라짐 | 역할·대상별로 `state/inbox/<role>.json` 에 남김. `pending` 은 `pickle1` 처리분만 |
| GPT 시스템 보고 | 업무로 올라와 런을 61회 열고 0건 응답 | `[시스템 보고]` 등은 `silent` 로 기록만, 런을 열지 않음 |
| 역할 | 없음 | 본문 `[역할id]` → 그 역할로 라우팅, 응답 머리말 `[#id · 역할id · 피클1]` |
| 기록 | 없음 | `state/inbox/_log.jsonl`(유입) · `state/worklog.jsonl`(작업시간) |

## 적용

```sh
ACT="$HOME/…/scheduled-actions/🏢-피클-합동-비서실-메시지-감시"   # 실제 경로
cp -r "$ACT" "$ACT.bak-$(date +%Y%m%d%H%M)"                     # 되돌리기용 백업
cp check.sh action.md "$ACT"/
chmod +x "$ACT/check.sh"
mkdir -p "$ACT/state/inbox"
printf '{"last_id":%s}' "$(python3 -c "import json;print(json.load(open('$ACT/state/cursor.json'))['last_id'])")" > "$ACT/state/cursor.json"
```

`cursor.json` 은 `last_id` 만 남기고 `pending` 을 비운다(패치 전 `pending` 은 이미 처리된 것이거나 만료된 것이므로 다시 열지 않는다).

## 확인

```sh
cd "$ACT" && ./check.sh; echo "exit=$?"      # 0 = 런 열림(pending 있음), 1 = 새 메시지 없음, 2 = 오류
cat state/inbox/_log.jsonl | tail -3          # 유입 기록
ls state/inbox/                               # 역할·계정별 편지함
```

## 되돌리기

```sh
cp "$ACT.bak-YYYYMMDDHHMM/check.sh" "$ACT.bak-YYYYMMDDHHMM/action.md" "$ACT"/
```

## 편제와의 관계

`check.sh` 안의 `ROLE_PARENT` 표는 `assets/org/roster.json` 의 18직무와 같아야 한다. `tests/roster-ssot-v417.test.js` 가 이 표를 편제와 대조하므로, 편제를 고치면 이 표도 함께 고친다.
