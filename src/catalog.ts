import type { ConnectAuth, ServiceCategory } from "./board/types.ts";

/**
 * 원클릭 연결 카탈로그 — 공식 원격 MCP 서버들.
 * oauth: MCP 표준 OAuth + 동적 클라이언트 등록(DCR)을 지원 → [연결] 한 번 → 서비스 로그인·허용 → 끝.
 * token: DCR 이 없어 토큰을 한 번 붙여넣어야 함.
 *
 * 2026-12-01 에 scripts/check-catalog.ts 로 실제 서버에서 확인함: 메타데이터 발견 → 동적 클라이언트 등록 → PKCE 인가 주소 발급까지
 * (로그인 직전 단계. 18개 중 17개 통과).
 * 뺀 것: Figma (DCR 이 허가된 클라이언트만 받음, 403 — 앱 등록으로도 안 됨).
 * oauth-app: 구글(Gmail·캘린더·드라이브)·Slack·Asana·Box 는 DCR 이 없어 운영자가 앱을 한 번 등록해야 함 (그 뒤로는 원클릭).
 */
export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  category: ServiceCategory;
  url: string;
  auth: ConnectAuth;
  tokenHelpUrl?: string;
  /** oauth-app: 앱 정보를 같이 쓰는 묶음 (구글 셋은 앱 하나) */
  appKey?: string;
  /** oauth-app: 앱을 만드는 곳 */
  appSetupUrl?: string;
  /** 요청할 권한 (없으면 서버가 알려준 전체 — 구글은 삭제 권한까지 달라고 해서 좁힘) */
  scope?: string;
}

export const CATALOG: CatalogEntry[] = [
  { id: "notion", name: "Notion", description: "페이지·데이터베이스를 찾고, 읽고, 새로 써요", category: "업무", url: "https://mcp.notion.com/mcp", auth: "oauth" },
  { id: "linear", name: "Linear", description: "이슈를 찾고 만들고, 상태를 바꿔요", category: "업무", url: "https://mcp.linear.app/mcp", auth: "oauth" },
  { id: "atlassian", name: "Jira · Confluence", description: "Jira 이슈와 Confluence 문서를 다뤄요", category: "업무", url: "https://mcp.atlassian.com/v1/mcp", auth: "oauth" },
  { id: "monday", name: "monday.com", description: "보드와 아이템을 보고 바꿔요", category: "업무", url: "https://mcp.monday.com/mcp", auth: "oauth" },
  { id: "granola", name: "Granola", description: "회의 노트와 결정 사항을 찾아요", category: "업무", url: "https://mcp.granola.ai/mcp", auth: "oauth" },
  { id: "airtable", name: "Airtable", description: "베이스의 표를 읽고 기록을 추가해요", category: "데이터", url: "https://mcp.airtable.com/mcp", auth: "oauth" },
  { id: "github", name: "GitHub", description: "저장소, 이슈, PR 을 보고 다뤄요", category: "개발", url: "https://api.githubcopilot.com/mcp/", auth: "token", tokenHelpUrl: "https://github.com/settings/personal-access-tokens/new" },
  { id: "sentry", name: "Sentry", description: "에러와 이슈를 찾아 원인을 봐요", category: "개발", url: "https://mcp.sentry.dev/mcp", auth: "oauth" },
  { id: "vercel", name: "Vercel", description: "배포와 프로젝트 상태를 확인해요", category: "개발", url: "https://mcp.vercel.com", auth: "oauth" },
  { id: "supabase", name: "Supabase", description: "프로젝트, 테이블, 로그를 봐요", category: "개발", url: "https://mcp.supabase.com/mcp", auth: "oauth" },
  { id: "cloudflare", name: "Cloudflare", description: "계정과 도메인, 워커 상태를 봐요", category: "개발", url: "https://mcp.cloudflare.com/mcp", auth: "oauth" },
  { id: "posthog", name: "PostHog", description: "제품 지표와 이벤트를 조회해요", category: "데이터", url: "https://mcp.posthog.com/mcp", auth: "oauth" },
  { id: "huggingface", name: "Hugging Face", description: "모델과 데이터셋, Spaces 를 찾아요", category: "데이터", url: "https://huggingface.co/mcp", auth: "oauth" },
  { id: "canva", name: "Canva", description: "디자인을 찾고 새로 만들어요", category: "디자인", url: "https://mcp.canva.com/mcp", auth: "oauth" },
  { id: "webflow", name: "Webflow", description: "사이트와 CMS 항목을 다뤄요", category: "디자인", url: "https://mcp.webflow.com/mcp", auth: "oauth" },
  { id: "stripe", name: "Stripe", description: "결제, 고객, 구독을 조회해요", category: "결제", url: "https://mcp.stripe.com", auth: "oauth" },
  { id: "paypal", name: "PayPal", description: "거래와 인보이스를 조회해요", category: "결제", url: "https://mcp.paypal.com/mcp", auth: "oauth" },
  { id: "intercom", name: "Intercom", description: "고객 대화와 문의를 찾아봐요", category: "업무", url: "https://mcp.intercom.com/mcp", auth: "oauth" },
  // ── 앱 등록 후 원클릭 (운영자가 그 서비스에 OAuth 앱을 한 번 만들어 client id 를 넣으면, 이후 모두 버튼 하나) ──
  { id: "gmail", name: "Gmail", description: "메일을 찾고 읽고, 초안을 써요", category: "업무", url: "https://gmailmcp.googleapis.com/mcp/v1", auth: "oauth-app", scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose", appKey: "google", appSetupUrl: "https://console.cloud.google.com/apis/credentials" },
  { id: "gcalendar", name: "Google 캘린더", description: "일정을 보고 만들어요", category: "업무", url: "https://calendarmcp.googleapis.com/mcp/v1", auth: "oauth-app", scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly", appKey: "google", appSetupUrl: "https://console.cloud.google.com/apis/credentials" },
  { id: "gdrive", name: "Google 드라이브", description: "문서와 파일을 찾아 읽어요 (읽기만)", category: "업무", url: "https://drivemcp.googleapis.com/mcp/v1", auth: "oauth-app", scope: "https://www.googleapis.com/auth/drive.readonly", appKey: "google", appSetupUrl: "https://console.cloud.google.com/apis/credentials" },
  { id: "slack", name: "Slack", description: "채널 메시지를 찾고 보내요", category: "업무", url: "https://mcp.slack.com/mcp", auth: "oauth-app", appSetupUrl: "https://api.slack.com/apps" },
  { id: "asana", name: "Asana", description: "작업과 프로젝트를 보고 바꿔요", category: "업무", url: "https://mcp.asana.com/v2/mcp", auth: "oauth-app", appSetupUrl: "https://app.asana.com/0/my-apps" },
  { id: "box", name: "Box", description: "파일과 폴더를 찾아 읽어요", category: "데이터", url: "https://mcp.box.com", auth: "oauth-app", appSetupUrl: "https://app.box.com/developers/console" },
];

export const appKeyOf = (e: CatalogEntry) => e.appKey ?? e.id;

export function catalogEntry(id: string): CatalogEntry | undefined {
  return CATALOG.find((c) => c.id === id);
}
