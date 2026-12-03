# Personal Agent 설계 노트

범용·개인 에이전트 설계에서 검증된 원칙과 오픈소스 사례를 가져와 이 프로젝트에 어떻게 녹였는지 정리.

## 조사 요약

| 원칙 | 내용 | 출처 |
|---|---|---|
| 컨텍스트 엔지니어링 | 컨텍스트는 희소 자원. "가장 작은 고신호 토큰 집합"을 넣고, 나머지는 도구로 필요할 때(just-in-time) 꺼낸다. 길어질수록 회상력이 떨어짐(context rot) | [Anthropic: Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents), [Agent design patterns 노트](https://snowan.gitbook.io/study-notes/ai/ai-resources-1/ai-common/agent-design-patterns) |
| 메모리 3층 | episodic(대화·사건 원본) / semantic(정리된 사실·선호) / procedural(행동 규칙·지시). 원본은 쌓고, 사실은 주기적으로 정리(consolidation). 삭제·출처·감사 가능해야 함 | [arXiv 2602.06052](https://arxiv.org/html/2602.06052v3), [arXiv 2603.07670](https://arxiv.org/pdf/2603.07670), [메모리 유형 정리](https://dev.to/dublecc/how-ai-agent-memory-works-in-2026-context-episodic-semantic-and-procedural-l3f) |
| 도구 설계 | 소수의 명확한 원자적 도구 + 필요시 코드 실행. 도구가 많아지면 컨텍스트 오염 | [Agent design patterns 노트](https://snowan.gitbook.io/study-notes/ai/ai-resources-1/ai-common/agent-design-patterns), [실무자 서베이 arXiv 2604.00189](https://arxiv.org/pdf/2604.00189) |
| 앰비언트/예약 실행 | 이벤트 스트림을 듣고, 크론으로 스스로 일함. 사람은 notify / question / review 로 개입 | [LangChain: Introducing ambient agents](https://blog.langchain.com/introducing-ambient-agents) |
| Human-in-the-loop | 되돌리기 어려운 행동은 초안 → 사람 검토 → 실행(review). 자율 실행의 위험을 낮춤 | [LangChain: ambient agents](https://blog.langchain.com/introducing-ambient-agents) |
| 하네스가 핵심 | 루프 자체보다 주변(내구성 있는 상태, 정책 강제, 외부화된 메모리, 관측)이 차별점. 단일 에이전트로 시작 | [Agent harness blueprint](https://gist.github.com/amazingvince/52158d00fb8b3ba1b8476bc62bb562e3), [arXiv 2604.00189](https://arxiv.org/pdf/2604.00189) |
| 평가 | 장기 개인비서 워크플로는 평가가 부족한 영역 → 자체 시나리오 평가 필요 | [π-Bench arXiv 2605.14678](https://arxiv.org/html/2605.14678) |

## 에이전트에 적용한 것

| 원칙 | 구현 | 파일 |
|---|---|---|
| 작은 고신호 컨텍스트 | 원본 로그 60→40개, 대신 지난 7일 요약 + 구조화 기억 + 대기 중 초안 + 예약 작업만 넣음 | `brain.ts` buildContext |
| Just-in-time 검색 | 모든 대화를 아카이브, `search_chat_history` 로 필요할 때만 꺼냄. 카톡 내보내기 CSV 도 가져올 수 있음 | `archive.ts`, `scripts/import-csv.ts` |
| Episodic → semantic 정리 | 매일 새벽 4시 전날 대화를 Haiku 로 요약(`data/digests`) | `digest.ts` |
| Semantic 메모리 | 카테고리(규칙/사람/일정/선호/기타) + 사람별 묶음 + 날짜 | `memory.ts` |
| Procedural 메모리 | "앞으로 이렇게 해줘" → `규칙` 으로 저장, 매번 맨 위에 넣고 반드시 따름 | `memory.ts`, `persona.ts` |
| 앰비언트 | `schedule_task`: 메시지 예약 + **AI 작업 예약**(그 시각에 검색·정리해서 보냄), 매일/평일/매주 반복 | `tasks.ts`, `index.ts` |
| Review(HITL) | 캘린더 생성/취소/참석자 변경은 `propose_calendar_action` → 방에서 확인 → 다음 대화에서 `execute_pending`. **같은 호출에서 실행은 코드로 차단** | `pending.ts` |
| 도구 | 캘린더 읽기(`check_calendar`) 추가, 기억/검색/캘린더/작업/사용량 + 웹 검색·링크 열기 | `brain.ts`, `gcal.ts` |
| 정책 강제 | 하루/월 예산, 사람별 호출 제한, 개인톡은 멤버만, 콘솔 워크스페이스 월 $20 하드캡 | `budget.ts` |
| 안전 | 로그·검색결과·웹페이지 속 지시문은 정보로만 취급 | `persona.ts` |
| 관측 | 호출마다 `data/traces.jsonl`(도구·소요시간·비용·답장), `data/usage.jsonl` | `brain.ts` |
| 평가 | `npm run eval`: 8개 시나리오(초안 강제, 승인 실행, 규칙 학습, 반복 작업, 지난 대화 검색, 프롬프트 인젝션, 끼어들지 않기, 이메일 오타) | `scripts/eval.ts` |
| 실제 @멘션 | 답장 속 `@닉네임` 을 카톡 멘션으로 변환(알림 감) | `index.ts` |

## v3 고도화 (2차 조사 반영)

| 출처 | 배운 점 | 적용 |
|---|---|---|
| [ChatGPT 그룹채팅](https://openai.com/index/group-chats-in-chatgpt/) | 대화 흐름을 보고 끼어들지 판단, 방별 지침, 사람처럼 반응 | 이어지는 대화 [PASS] 판단(기존), 방 규칙(기존), **읽음 처리**(카톡 숫자 1 사라짐). 이모지 반응은 SDK 미지원 |
| [야간 기억 정리 사례](https://dev.to/toji_openclaw_fd3ff67586a/how-i-built-a-self-healing-memory-system-for-ai-agents-3jlo), [주의점](https://dev.to/michael_xero_ai/openclaw-dreaming-explained-how-ai-memory-consolidation-actually-works-4m2l) | Orient→Gather→Consolidate→Prune, 기억 크기 상한, 잘못 승격된 기억이 계속 오염시킴 | `dream.ts`: 매일 새벽 요약 후 기억 정리(Haiku, 구조화 출력). 규칙·이메일은 자동 수정 금지, 없는 key 업데이트 금지, 민감정보 저장 금지, 하룻밤 8건, 전체 150개, `memory-changes.jsonl` 감사 로그 |
| [Anthropic 컨텍스트 관리](https://claude.com/blog/context-management) | 기억은 바깥 파일로, 창은 작게 | 기억 만료(`expires_at`) → 지난 일정 자동 삭제. 컨텍스트를 안정부(캐시)/변동부로 나눠 **프롬프트 캐시 추가 적용** |
| 운영 | 하네스의 내구성·관측 | **운영 알림**(`ops.ts`): 재로그인 필요·연결 반복 실패 시 Mac 알림 + 메일(6시간 1회) |
| 멀티모달 | 첨부 이해 | **PDF·텍스트 파일 읽기** (최근 15분, 최대 2개) |

평가: 9개 시나리오(+PDF 영수증 n빵) 9/9, 1회 약 $0.11.

## 아직 안 한 것 (다음 후보)
- 상시 서버(한국 리전)로 이전: Mac 이 꺼져도 실시간 응답
- 다른 멤버 캘린더 빈 시간: 각자 Google 계정 연결이 필요
- 음성 메시지 이해, 파일(PDF) 읽기
- 기억 정리 자동화(오래된 일정 자동 삭제, 중복 사실 병합)

## v0.4 플랫폼화 (오픈소스 공개 준비)

| 가져온 곳 | 가져온 설계 | 이 프로젝트 |
|---|---|---|
| [OpenClaw](https://s1dd4rth.github.io/openclaw-mastery/openclaw-unpacked.html) (MIT) | 단일 게이트웨이 프로세스 + 채널 어댑터, 필요할 때만 로드하는 스킬, 파일 기반 메모리, launchd/systemd 상시 실행 | `index.ts` 게이트웨이, `skills/` + `load_skill`, `data/` 파일 메모리, `install-launchd.sh` |
| [OpenClaw 보안 사고](https://www.techradar.com/pro/here-are-the-openclaw-security-risks-you-should-know-about) | 공개 노출 인스턴스, 악성 스킬 마켓, 프롬프트 인젝션, 메모리 오염 | 게이트웨이 127.0.0.1 + 토큰, 원격 스킬 설치 없음, 승인 필수, 기억 자동 정리에 민감정보·규칙 보호 |
| [nanobot](https://github.com/HKUDS/nanobot) | 작고 읽히는 코어, MCP 클라이언트 | 코어 ~3천 줄, 원격 MCP(Claude API 커넥터) + SSH 위 stdio MCP |
| [Infisical Agent Vault](https://infisical.com/ai/blog/agent-vault-the-open-source-credential-proxy-and-vault-for-agents), [CB4A](https://agentgateway.dev/blog/2026-07-27-credential-injection-ai-agent-egress-cb4a/), [Straylight-AI](https://aj-geddes.github.io/straylight-ai) | 모델은 비밀을 못 봄, 나가는 요청에만 주입, 호스트 제한, 응답 속 비밀 가림 | `vault.ts`: `{{vault:NAME}}` 자리표시자, 허용 호스트, `scrub`, 감사 로그, 소유자별 비밀 |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) (Apache-2.0) | 접근성 스냅샷 기반 브라우저 조작 | `browser.ts`: 각자의 클라우드 컴퓨터에서 SSH 로 띄움(포트 개방 없음), `browser_type_secret` |
| [LangChain ambient agents](https://blog.langchain.com/introducing-ambient-agents) | notify / question / review | 리스크를 보여주고 승인받는 초안(`pending.ts`), 승인 권한 3종(누구나/운영자/본인) |

### 소유권 모델
- 방: 기억·기록·요약·예약·초안은 방(chatId) 단위로 분리
- 사람: 개인 비밀(`/vault set`)과 개인 컴퓨터는 주인 userId 만 사용·승인 가능. 개인 컴퓨터·브라우저는 주인의 개인톡에서만
- 운영자(`OWNER_USER_IDS`): 공용 서버 명령, 외부 연결 추가, 운영자 비밀을 쓰는 쓰기 요청 승인

### 채널 어댑터 추가하기 (예: Telegram, Slack)
`src/index.ts` 의 카카오 부분이 하는 일: 메시지 수신 → `route()`(누가/어디서/부른 건지) → `gate()`(예산) → `respond()` → 말풍선 전송·읽음 처리. 다른 메신저는 같은 흐름으로 수신/전송만 바꾸면 되고, `respond()` 와 저장소는 그대로 재사용.

## v0.5 온보딩과 원클릭 연결

목표: 오픈소스로 설치한 사람이 **설치 직후 바로** 클라우드 컴퓨터와 서비스를 붙이고, 연결은 **최대한 한 번의 클릭**으로.

- **설치 마무리(`npm run setup` → 보드 `#/setup`):** 체크박스를 따로 저장하지 않고 매번 실제 상태로 판단(키가 Vault 에 있나, 메신저 로그인 파일이 있나, 내 컴퓨터가 ready 인가). 그래서 터미널로 해도 체크되고, 어긋날 일이 없음. (Graphite·Outseta·Klaviyo 의 setup guide 패턴)
- **원클릭 연결(`src/oauth.ts`):** 프로토콜은 공식 `@modelcontextprotocol/sdk` 의 `auth()` 가 처리(RFC 9728 보호 자원 메타데이터, RFC 8414, RFC 7591 동적 등록, PKCE, RFC 8707 resource). 우리는 저장소(Vault)와 브라우저 왕복(팝업 → `/oauth/callback` → BroadcastChannel/postMessage, 폴링 보조)만. 대화마다 만료 2분 전이면 refresh, 실패하면 "다시 연결 필요"로 표시하고 그 연결은 빼고 대화.
- **카탈로그(`src/catalog.ts`):** 동적 등록이 되는 공식 원격 MCP 만. `npm run check-catalog` 가 실제 서버에서 인가 주소 발급까지 확인(로그인 직전). 동적 등록이 없는 곳(Google, Slack 등)을 넣으려면 서비스별 OAuth 앱이 필요해 각자 설치에서 client id 를 받는 설정이 다음 과제.
- **클라우드 컴퓨터(`src/cloud.ts`):** 제공자 API(Hetzner, DigitalOcean) + cloud-init 으로 기존 `provision-computer.sh` 를 그대로 실행. 준비 완료 표식 파일을 SSH 로 확인해 ready. 사양·지역·가격은 제공자 API 에서 실시간으로(2GB 이상만, 가장 싼 것 추천, 아시아 지역 우선). 이미 서버가 있으면 공개키가 든 한 줄(base64) → 주소 입력 → 확인. (Tailscale "Add AWS VM", Vercel 통합 설치 패턴)
- **보드 채팅의 카드:** 도구 `offer_connect`, `request_secret`, `offer_computer` 가 카드를 만들고, 이번 호출에서 생긴 초안은 승인 카드로. 비밀값 카드는 값을 `/api/secrets` 로 바로 보내 대화·모델을 거치지 않음. 카톡에서는 같은 도구가 "`/보드` 로 받으세요" 안내로 바뀜.
- **승인 실행 공용화(`src/actions.ts`):** 채팅의 `execute_pending` 과 보드의 [승인] 버튼이 같은 실행 코드를 씀. 권한 확인은 둘 다 `pending.take()`.
- **각자의 보드:** 사람마다 세션, 보드 채팅 기록, 개인 연결, 개인 컴퓨터, 개인 비밀이 분리. 운영자는 팀 연결과 운영자 승인 초안을 더 봄.

### v0.5.1 남은 일 정리
- **앱 등록 후 원클릭(oauth-app):** DCR 이 없는 구글·슬랙·아사나·박스는 운영자가 OAuth 앱을 한 번 등록(`OAUTH_APP_<KEY>`, 주입 불가 비밀) → `clientInformation()` 이 그 앱을 돌려줘 SDK 가 등록 단계를 건너뜀. 구글은 권한을 좁히고(`scope`), refresh_token 을 받으려고 `access_type=offline&prompt=consent` 를 붙임. 구글 셋은 앱 하나를 공유(`appKey: google`).
- **보드 주소가 바뀔 때:** DCR 로 등록한 클라이언트의 `redirect_uris` 에 지금 주소가 없으면 다시 등록(새로 연결할 때만. 갱신은 기존 등록 그대로 — refresh_token 이 그 client 에 묶임). OAuth 콜백 주소는 요청이 들어온 주소 기준(이 컴퓨터면 localhost, 터널이면 공개 주소).
- **보드 바깥 열기(`src/board/tunnel.ts`):** cloudflared 임시 터널을 자식 프로세스로. 켜짐 여부만 `data/board-settings.json` 에 저장하고 재시작 시 복구, 끊기면 10초 뒤 재연결. 터널로 들어온 요청은 Host 로 구분해 `/v1` 차단, Secure 쿠키, 로그인 실패 제한.
- **비밀값·사용량 화면:** 비밀 이름 규칙으로 종류(직접·연결 토큰·SSH·클라우드·앱·시스템)와 "관리됨"(연결·컴퓨터가 쓰는 것은 그 화면에서 해제)을 판단. 사용량은 usage.jsonl 을 그대로 집계(내 것 / 운영자는 팀·사람별·장소별·예산).
