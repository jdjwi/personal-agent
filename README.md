# Personal Agent

> **⚠️ 먼저 읽어 주세요 — 카카오톡 약관**
> 카카오톡에는 일반 단톡방용 공식 봇 API가 없어서, 이 프로젝트는 **봇 전용 카카오 계정**을 비공식 클라이언트로 로그인시켜 씁니다. 카카오 운영정책은 비공식 프로그램으로 프로토콜을 호출하는 것, 가상번호·에뮬레이터 가입, 대량 발송을 이용 제한(영구 포함) 사유로 둡니다. 쓰는 사람이 위험을 이해하고 직접 판단해야 하며, **본인 주 계정으로는 절대 쓰지 마세요.** 이 프로젝트는 카카오와 관련이 없습니다.
>
> *English: KakaoTalk has no official bot API for regular group chats. This project logs a dedicated bot account in with an unofficial client, which Kakao's policy lists as grounds for (possibly permanent) account restrictions. Use at your own risk and never with your main account. Not affiliated with Kakao.*

메신저 단톡방에 사람처럼 초대해서 쓰는 **셀프호스팅 개인·팀 AI 에이전트**입니다. 지금은 카카오톡을 지원하고, 다른 메신저는 채널 어댑터로 붙일 수 있게 설계했어요. 두뇌는 Claude입니다.

> English: A self-hosted personal/team AI agent you invite into a group chat like a person (KakaoTalk first). Memory per room, scheduling, Google Calendar invites, an encrypted Vault, MCP/HTTP connections to your existing infra, per-person cloud computers with browser automation, and a "propose → show risks → approve" policy instead of refusals. MIT.

> 준비물: **봇 전용 전화번호(월 몇천 원)**, 계속 켜 둘 Mac, Claude API 키 → [자세히](#준비물)

## 할 수 있는 것

- **대화:** `@이름`으로 부르면 답해요. 개인톡은 부르지 않아도 답하고, 이어지는 대화는 태그 없이도 알아들어요. 사진과 PDF도 읽어요.
- **기억:** 방마다 완전히 분리된 기억(규칙, 사람, 일정, 선호)을 둬요. 지난 대화를 검색하고, 하루 요약과 야간 기억 정리를 해요.
- **일정:** 약속을 정리하고 구글 캘린더 정식 초대를 보내요. 예약 알림과 예약 AI 작업(매일, 평일, 매주)도 돼요.
- **연결:** 원격 MCP 서버(GitHub, Linear, Notion, 사내 MCP 등)와 REST API를 호출할 수 있어요. 반대로 우리 인프라가 에이전트에게 말을 거는 게이트웨이 API도 있어요.
- **클라우드 컴퓨터:** 팀 공용 서버에서 명령을 실행하고, **각자의 개인 클라우드 컴퓨터**에서 브라우저 작업(홈택스, 사내 시스템 등)을 해요. 개인 컴퓨터는 주인만 쓸 수 있어요.
- **건강 데이터(애플워치):** 아이폰 '건강' 앱의 수면·심박·HRV·걸음·운동 기록을 받아, 본인과의 1:1 대화에서 컨디션을 판단해요(평소 28일과 비교). 전용 아이폰 앱 `ios/HealthLink` 또는 Health Auto Export 앱으로 보내요.
- **Vault:** 비밀값을 암호화해 보관해요. 모델은 값을 보지 못하고, 허용된 호스트로만 주입돼요.
- **안전:** 위험한 작업은 거절하지 않고 **리스크를 설명한 뒤 승인**받아요. 비용 한도, 보관 기간, 실행 기록, 회귀 평가도 있어요.

## 구조

```
 메신저(카카오톡…) ──▶ 채널 어댑터 ──▶ 게이트웨이(src/index.ts) ──▶ 에이전트 코어(src/brain.ts) ──▶ Claude API
        ▲                                │                               │  도구: 기억·검색·캘린더·작업·연결·컴퓨터·브라우저
        └──────── 답장 ◀─────────────────┘                               │  서버 도구: 웹 검색, 링크 열기, 원격 MCP
 다른 인프라 ──HTTP──▶ 게이트웨이 API(src/gateway.ts, 127.0.0.1)           ▼
                                                     data/: 방별 기억·아카이브·요약·작업·초안, Vault(암호화)
```

자세한 설계 근거(OpenClaw, nanobot, Infisical Agent Vault, Anthropic context engineering 등)는 [docs/architecture.md](docs/architecture.md)에 있어요.

## 준비물

설치하기 전에 아래가 있어야 해요.

| 준비물 | 설명 | 비용 |
|---|---|---|
| **봇 전용 전화번호** | 봇은 사람 계정과 따로인 카카오 계정을 써서, **번호가 하나 더 필요해요.** 통신사 '투넘버'류 부가서비스로 받으면 돼요 (예: SKT 넘버플러스II, KT 투넘버, LG U+ 듀얼넘버). 인증 문자는 지금 쓰는 폰으로 와요. 보드에서 Aside(브라우저 에이전트)에게 가입을 맡길 수도 있어요. 가상번호는 카카오가 막아요. | 월 몇천 원 (예: SKT 넘버플러스II 월 3,850원) |
| **안드로이드 기기 또는 에뮬레이터** | 봇 카카오 계정을 처음 가입할 때만 필요해요. 남는 안드로이드 폰이 가장 안전하고, 없으면 Mac 의 안드로이드 에뮬레이터로도 돼요 (카카오가 에뮬레이터 가입을 제한할 수 있어요). | 무료 (폰이 있으면) |
| **계속 켜 둘 Mac 1대** | 봇과 보드가 이 Mac 에서 돌아가요. **Mac 이 꺼지거나 잠자면 봇도 멈춰요** (켜지면 놓친 메시지에 답해요). 리눅스 서버도 되지만 `PA_VAULT_KEY` 를 따로 줘야 해요. | — |
| **Claude API 키** | [Anthropic Console](https://console.anthropic.com) 에서 만들어요. AI 는 쓴 만큼 비용이 나가요. 기본 한도는 하루 $2, 한 달 $15 이고 보드 '사용량'에서 바꿀 수 있어요. | 쓴 만큼 (기본 한도 월 $15) |
| **(선택) 메일 계정** | 문제가 생겼을 때 알림 메일과 캘린더 초대 메일을 보내요. Gmail 이면 앱 비밀번호가 필요해요. | 무료 |

그리고 터미널을 조금 쓸 줄 알아야 해요 (명령 몇 줄 복사·붙여넣기).

## 빠른 시작 (macOS)

```bash
git clone https://github.com/jdjwi/personal-agent.git && cd personal-agent
npm ci
npm run setup        # .env 생성 → 보드(웹)를 켜고 운영자 로그인 링크를 브라우저로 열어요
```

설치 직후 보드의 **설치 마무리** 화면이 다음 단계를 차례로 안내해요. 끝난 단계는 실제 상태를 보고 자동으로 체크돼요(터미널에서 해도 체크됨).

| 단계 | 보드에서 하는 일 |
|---|---|
| 1. Claude API 키 | 키를 붙여넣으면 한 번 확인하고 Vault 에 넣어요 |
| 2. 메신저 연결 | `npm run login` 한 줄 (봇 계정 기기 인증이 필요해서 터미널) — 끝나면 자동 체크 |
| 3. 내 클라우드 컴퓨터 | Hetzner/DigitalOcean 토큰을 한 번 넣으면 **[만들기] 한 번**: VM 생성 → 준비 스크립트 → SSH 키 자동 생성(Vault) → 등록. 이미 서버가 있으면 보드가 주는 한 줄을 서버에서 실행하고 주소만 넣어요 |
| 4. 서비스 연결 | 카탈로그의 **[연결] 한 번** → 그 서비스 허용 창 → 끝. 토큰은 자동으로 Vault 에 들어가고 자동 갱신돼요 |
| 5. 팀 초대 | 단톡방에 봇을 초대해요. 멤버는 봇에게 개인톡으로 `/보드` 를 보내면 **각자의 보드** 링크를 받아요 |

연결은 채팅으로도 돼요. 보드 채팅에서 "노션 연결해줘"라고 하면 [연결] 버튼 카드가, "홈택스 비밀번호 넣을게"라고 하면 대화·AI를 거치지 않는 입력칸이, 위험한 작업이면 리스크와 [승인]/[보류] 카드가 나와요.

터미널로만 하고 싶으면 예전 방식도 그대로 돼요:

```bash
npm run vault -- set ANTHROPIC_API_KEY --hosts api.anthropic.com
openssl rand -hex 24 | npm run vault -- set GATEWAY_TOKEN
```

1. **봇 계정:** 봇 전용 카카오 계정을 만들어요(새 번호, 기기 1대 또는 안드로이드 에뮬레이터). 메인 기기에서 기기 인증이 필요해요.
2. **로그인:** `KAKAO_PW_FILE=<비밀번호파일> node --env-file=.env scripts/login-bot.ts <카카오계정>`을 실행하고, 화면에 나온 코드를 메인 기기에 입력해요.
3. **방 초대:** 봇 계정과 친구를 맺고 단톡방에 초대해요.
4. **확인:** `npm test && npm run eval`로 단위 테스트와 실제 Claude 시나리오 평가를 돌려요.
5. **상시 실행:** `bash scripts/install-launchd.sh`로 Mac 로그인 시 자동 실행되게 하고, 이후 갱신은 `npm run deploy`로 해요.

### 채팅 명령 (AI를 거치지 않음)

```
/vault set HOMETAX_ID www.hometax.go.kr 내아이디      # 개인톡에서만. 내 개인 비밀로 저장
/vault list
/vault rm HOMETAX_ID
```

### 개인 클라우드 컴퓨터 붙이기

보드의 **컴퓨터 → 컴퓨터 만들기**가 가장 쉬워요(위 표 3번). 손으로 하려면:

1. Ubuntu VM을 하나 만들고 `sudo bash scripts/provision-computer.sh "<에이전트용 공개키>"`를 실행해요.
2. 개인톡에서 `/vault set SSH_KEY_ME - <개인키 내용>`으로 개인키를 넣고, 비서에게 "내 클라우드 컴퓨터 등록해줘 (호스트, 사용자 agent, 키 SSH_KEY_ME)"라고 말해요.
3. 이후 "홈택스에서 ○○ 해줘"라고 하면 리스크를 안내하고 승인을 받은 뒤, 정해진 시간 동안 브라우저 세션을 열어요. 로그인 정보는 `/vault`로 넣은 값을 `browser_type_secret`이 넣어요.

### 다른 인프라에서 에이전트 부르기

```bash
curl -s http://127.0.0.1:18790/v1/notify -H "Authorization: Bearer $TOKEN" -d '{"text":"배포 완료 ✅"}'
curl -s http://127.0.0.1:18790/v1/chat   -H "Authorization: Bearer $TOKEN" -d '{"conversation":"ci","message":"어제 실패한 배포 원인 정리해줘"}'
```

### 원클릭 연결 카탈로그

MCP 표준 OAuth(보호 자원 메타데이터 → 동적 클라이언트 등록 → PKCE)를 지원하는 공식 원격 MCP 서버만 넣었어요. `npm run check-catalog` 가 각 서버에서 로그인 직전 단계까지 실제로 확인해요(2026-12-01: 17개 통과).
Notion, Linear, Jira·Confluence, monday.com, Granola, Airtable, Sentry, Vercel, Supabase, Cloudflare, PostHog, Hugging Face, Canva, Webflow, Stripe, PayPal, Intercom + GitHub(토큰).
**앱 등록 후 원클릭:** Gmail·Google 캘린더·Google 드라이브·Slack·Asana·Box 는 자동 등록이 없어서, 운영자가 그 서비스 개발자 화면에서 OAuth 앱을 **한 번** 만들고 client id(와 secret)를 보드의 [앱 등록]에 넣어요. 보드가 등록할 리다이렉트 주소를 보여줘요. 그 뒤로는 팀 모두 [연결] 한 번이에요. 구글은 꼭 필요한 권한만 요청해요(메일 읽기·초안, 일정, 드라이브 읽기).
리다이렉트 주소는 바뀌면 안 되니, 앱 등록 연결을 멤버 폰에서도 쓰려면 고정 `BOARD_URL` 을 쓰세요(임시 터널 주소는 재시작마다 바뀜).
원클릭이 안 되는 곳: Figma(허가된 클라이언트만 받음). 보드의 "직접 추가"나 채팅으로 토큰 방식 연결을 해요.

### 각자 온보딩 (멤버)

멤버는 봇에게 개인톡으로 `/보드` → 자기 보드의 **설치 마무리**에서 각자 단계를 해요:
1. **로그인 넣기:** 카탈로그(64개 서비스)에서 고르고 아이디·비밀번호만.
2. **서비스 연결:** 노션·리니어 등 [연결] 한 번.
3. **내 클라우드 컴퓨터 / 내 폰:** 필요할 때. 폰은 에이전트 컴퓨터의 안드로이드 에뮬레이터라 무료, 처음 한 번 구글 로그인·앱 문자 인증은 본인이.
4. **인증문자 자동 전달:** 아이폰 '단축어' 자동화(메시지에 '인증' 포함 → 각자 전용 주소로 보내기) 또는 안드로이드 문자 전달 앱. 에이전트가 인증번호 칸을 직접 채워요. 문자 원문은 저장하지 않고 코드만 10분, 모델은 코드도 못 봐요. 보드가 바깥에서 열려 있어야 폰에서 닿아요.

운영자는 그 위에 Claude 키, 메신저(봇 번호 — Aside 로 맡길 수 있음 — 로그인, 단톡방), 팀 초대를 한 번 해요.

### 보드를 폰에서 열기

보드 홈의 **"폰·다른 컴퓨터에서도 열기"** 스위치를 켜면(운영자) Cloudflare 임시 터널로 https 주소가 생겨요. 계정이 필요 없고, `cloudflared` 는 처음 켤 때 공식 GitHub 릴리스에서 받아요.
- 로그인은 여전히 개인톡 `/보드` 일회용 링크로만 되고, `/v1` API 는 터널로 열리지 않아요.
- 임시 주소라 에이전트를 다시 켜면 주소가 바뀌어요(멤버는 `/보드` 로 새 링크).
- **고정 주소 (권장):** `npm run fixed-address` — Tailscale Funnel 로 `https://personal-agent.<tailnet>.ts.net` 같은 안 바뀌는 주소를 무료로 만들고 `.env` 의 `BOARD_URL` 에 넣은 뒤 다시 켭니다. 처음 한 번 로그인 링크와 'Enable Funnel' 링크만 누르면 됩니다(관리자 권한·도메인 필요 없음). 아이폰 단축어·OAuth 리디렉션처럼 주소가 박히는 기능은 고정 주소를 쓰세요.
- 이미 도메인이 있으면 Cloudflare 이름 있는 터널 주소를 `BOARD_URL` 에 직접 넣어도 됩니다.

### 애플워치 건강 데이터

아이폰은 건강 데이터를 바깥으로 직접 보내는 API 가 없어서, 아이폰 앱이 각자 전용 주소(`/health-data/<토큰>`)로 보내요. 보드의 **건강 데이터** 화면에 주소와 연결 버튼이 있어요.
- **전용 앱 '건강 연결' (`ios/HealthLink`, 무료):** SwiftUI + HealthKit. 보드에서 '이 아이폰에 연결' → 앱에서 '허용하고 시작' 이면 끝. 새 기록이 생기면 아이폰이 앱을 깨워 보내요. 맥에서 `npm run ios -- --weekly` 로 설치해요(무료 Apple ID 는 서명이 7일이면 만료돼서 6일마다 다시 설치). 자세한 건 [`ios/README.md`](ios/README.md).
- **Health Auto Export (유료 앱):** REST API 자동화에 같은 주소, JSON v2, 시간별 묶음.
- 기록은 `data/health/` 에만 저장(400일 보관), 에이전트는 본인과의 대화에서만 꺼내 써요. 보드에서 전부 지울 수 있어요.

## 폴더

| 경로 | 내용 |
|---|---|
| `src/index.ts` | 카카오톡 채널 + 게이트웨이(라우팅, 예산, 예약 작업, 야간 작업, 재연결) |
| `src/brain.ts` | 에이전트 코어(컨텍스트 조립, 도구, 실행 기록) |
| `src/memory.ts` `archive.ts` `digest.ts` `dream.ts` | 방별 기억, 대화 아카이브, 하루 요약, 야간 기억 정리 |
| `src/pending.ts` | 초안 → 리스크 → 승인 → 실행 |
| `src/vault.ts` `commands.ts` | Vault, `/vault` 명령 |
| `src/connections.ts` `computers.ts` `browser.ts` | MCP·HTTP 연결, SSH 서버, 개인 컴퓨터 브라우저(Playwright MCP) |
| `src/gateway.ts` | 인바운드 HTTP API |
| `src/health.ts`, `ios/HealthLink/` | 애플워치 건강 데이터 받기·요약, 전용 아이폰 앱 |
| `src/skills.ts`, `skills/` | 필요할 때만 불러오는 스킬 |
| `scripts/` | 로그인, Vault CLI, 평가, 배포, 컴퓨터 준비, CSV 가져오기 |

## 리스크

반드시 [SECURITY.md](SECURITY.md)를 읽어 주세요. 특히 비공식 메신저 프로토콜과 AI 처리 경로에 관한 내용이에요.

## 라이선스

MIT
