# 아키텍처·품질 평가 (2026-11-26)

AI 개발 체계 전환을 위해 브라운필드 상태를 정적으로 분석한 기록이다. 기준은 `main`
`629f599`와 그 시점의 미커밋 작업 트리(sync 파일 크기 사전 검사, 노트 번들 트리)다.

- **방법**: 읽기 전용 에이전트 5개가 영역을 나눠 분석했다(프로젝트, 아키텍처,
  요구사항, 품질, 방법론). 빌드·테스트·커버리지 도구는 실행하지 않았으므로 커버리지는
  추정치다.
- **검증 표기**: **[직접 확인]**은 종합 단계에서 코드를 다시 열어 확인한 항목이다.
  **[에이전트 확인]**은 분석 에이전트가 코드에서 확인했지만 재검증하지 않은 항목이다.
  **[추론]**은 해석이다.
- **위상**: 이 문서는 근거 자료일 뿐 사실의 원천이 아니다. 사실의 원천은
  `vault/wiki/`다. 작업으로 옮길 때는 해당 ID로 OpenSpec change를 연다.

## 1. 시스템 구조 요약

- 단일 Tauri v2 프로세스다. Rust 계층은 `commands/`(IPC) → `services/`(부수효과) →
  `domain/`(타입) 순서다. 프런트엔드는 React 18과 zustand를 쓰고, IPC는
  `src/lib/api/invoke.ts` 한 곳으로 모인다. [에이전트 확인]
- 비인증 명령은 모두 첫 문장에서 세션을 검사하며, 메타 테스트
  `every_registered_command_is_gated`가 이를 강제한다(`src-tauri/src/lib.rs`). [에이전트 확인]
- 등록된 명령 80개는 `vault/wiki/ipc-api.md`에 모두 문서화되어 있다. 이제
  `scripts/check-ipc-wiki.mjs` CI guard가 이를 강제한다. [직접 확인]
- DB는 없다. 볼트의 Markdown과 front matter가 원본이고, 버전은 SHA-256으로 관리한다.
  인덱스와 검색 캐시는 메모리에만 둔다(`services/index.rs`). [에이전트 확인]

## 2. 계층 위반·문서 불일치

| 항목 | 근거 | 표기 |
|---|---|---|
| command끼리 의존 | `commands/calendar.rs:14`가 `commands::notes::{fire_note_saved, unique_path}`를 쓴다 | 에이전트 확인 |
| IPC 타입이 `domain/` 밖에 있다 | `commands/backup.rs:40` `BackupRunResult` | 에이전트 확인 |
| `lib/`가 `state/`, `features/`를 import(역방향) | `lib/api/notes.ts:4`, `lib/openDocument.ts:3,6-15`, `state/calendarStore.ts:3` | 에이전트 확인 |
| command 계층이 두껍다 | `commands/notes.rs` 1106줄, `commands/search.rs`의 `scan` | 에이전트 확인 |
| `architecture.md` 저장소 레이아웃이 낡았다 | 178–230행에 backup, calendar, llm, watcher, own_changes, chat_doc, home 등이 없다 | 에이전트 확인 |
| 위키 내부 모순: 타임라인 기준 | `vault-and-data.md:230-233`(mtime만) ↔ `ipc-api.md:165-168`(`created` 우선) | 에이전트 확인 |
| 위키 내부 모순: 인덱스 재구축 시점 | `vault-and-data.md:116`(열 때·쓰기 후 재구축) ↔ 실제는 무효화 후 지연 재구축 | 에이전트 확인 |
| 깨진 앵커 | `app-config.md:87` → `ipc-api.md#ai-assist`(실제 절 이름은 "AI chat") | 에이전트 확인 |
| 커밋 규칙 위반 | `629f599`가 `[architecture]` 없이 `architecture.md`를 수정했다(main 직접 push로 PR guard 우회) | 에이전트 확인 |

## 3. 결함·위험 (심각도순)

| 순위 | ID | 내용 | 근거 | 표기 |
|---|---|---|---|---|
| 1 | B-M2 | 백업 스캔이 읽기 실패한 파일을 삭제된 것으로 본다. 하위 폴더 `read_dir` 실패, UTF-8이 아닌 이름, 파일 읽기 실패를 조용히 건너뛰므로 다음 계획에서 원격 사본이 trash로 이동할 수 있다 | `services/backup.rs:763,766,794` | 직접 확인 |
| 2 | 신규 P1 | 쓰기마다 인덱스 스냅샷 전체를 버리고 `build()`가 모든 파일을 다시 읽는다. autosave 후 프런트 패널들이 다시 요청하면서 볼트 크기에 비례하는 I/O가 생긴다 | `services/index.rs:286-292,314-318`, `state/autosave.ts:338` | 직접 확인 |
| 3 | 신규 D1 | slug 상한이 문자 80개라 한글이면 약 240바이트가 된다. 임시 파일 접두·접미사(약 35바이트)가 붙으면 255바이트 이름 한도를 넘을 수 있다. 주석의 계산이 틀렸다 | `services/notes.rs:616-619`, `services/fs.rs:63` | 직접 확인(실측 재현은 안 함) |
| 4 | M1/M2 | sync가 `CheckoutBuilder::force()`를 쓴다. dirty 검사와 checkout 사이에 외부에서 쓴 내용이 유실될 수 있고, 충돌 경로가 중단되면 sidecar가 고아로 남는다 | `services/git.rs:831,843,1004-1020` | 에이전트 확인 |
| 5 | B-H1 | 백업 대상 경로에서 symlink를 따라 밖으로 나갈 수 있다 | `services/backup.rs:875-882` | 에이전트 확인 |
| 6 | 신규 S1 | 노트 쓰기·삭제·이름변경 IPC가 볼트 안이면 `.naiteh/*`, `.gitignore`도 대상으로 허용한다(심층 방어 부족) | `commands/notes.rs:195,266,297` | 에이전트 확인 |
| 7 | H4 | 외부 reload 때마다 EditorView를 새로 만들어 undo 기록이 사라진다 | `shell/EditorPanel.tsx:112-172` | 에이전트 확인 |
| 8 | 신규 D2 | 하위 폴더 하나가 읽기 실패하면 목록·인덱스·검색 전체가 실패한다 | `services/notes.rs:698` | 에이전트 확인 |
| 9 | M4 | 읽지 못한 노트가 빈 내용으로 처리되어 태그·검색에서 사라진다 | `services/index.rs:318` | 직접 확인 |
| 10 | M5 | 캘린더 SSRF 검사가 호스트명 기준이라 DNS rebinding에 취약하다 | `services/calendar.rs:272` | 에이전트 확인 |
| 11 | 기타 | 첨부를 JSON 숫자 배열로 전송(`lib/api/attachments.ts:24`), 캘린더를 순차 갱신, Mermaid `themeCSS`가 `secure` 목록에 없음(`renderMermaid.ts:30`), 원격 URL 스킴을 검사하지 않음(`git.rs:426`) | 각 경로 | 에이전트 확인/추론 |

**이미 해결된 이전 리뷰 항목**: F1–F5, M7, L4, L9, B-M3(`backup.rs:1337`). 근거
커밋은 `31b2fee`, `cc9f257`, `2812d8f`, `aa57e1e`, `72b0fee`다. [에이전트 확인]

## 4. 테스트·CI 현황

- 프런트엔드는 테스트 파일 76개에 약 787건, Rust는 인라인 테스트 약 544건이다.
  자세한 공백 목록은 [docs/testing/README.md](../testing/README.md)에 있다.
- CI 강점: 액션을 SHA로 고정, Rust 1.90 고정, 3개 OS에서 clippy `-D warnings`,
  설계 규칙을 grep guard로 강제.
- CI 공백: 커버리지 리포트 없음, `cargo audit`/`pnpm audit` 없음, 프런트엔드는
  ubuntu에서만 실행, 릴리스 워크플로 없음, main 직접 push를 막지 않음.

## 5. 미커밋 작업에 대한 메모 (2026-11-26 시점)

- `services/git.rs`의 `policy_error`에 100자를 넘는 줄이 있어 `cargo fmt --check`가
  실패할 수 있다. [추론]
- 노트 번들은 `index.md`를 직접 가진 폴더를 모두 접는다. 따라서 `vault/wiki/` 같은
  일반 폴더도 노트 한 줄로 보인다. 판정 범위를 좁혀야 한다. [에이전트 확인]
- `sync_set_remote`는 원격을 설정한 뒤 크기 제한을 기록한다. 두 번째 단계가 실패하면
  절반만 적용된다. [에이전트 확인]

## 6. 후속 OpenSpec change 후보

1. `b-m2-backup-read-errors`: 읽기 실패와 삭제를 구분한다
2. `p1-incremental-tag-index`: 쓰기 시 인덱스를 증분 갱신한다
3. `d1-slug-byte-limit`: slug를 바이트 기준으로 제한한다
4. `b-h1-backup-symlink-escape`, `m1-m2-sync-checkout-safety`
5. 문서 정합(`[architecture]` 커밋): 레이아웃 갱신, 위키 모순 2건, 깨진 앵커 1건
