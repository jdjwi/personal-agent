/**
 * 로그인 카탈로그: 사람마다 같은 부분(서비스 이름, 로그인 사이트, 안드로이드 앱 패키지)을 미리 넣어 둔 목록.
 * 사람은 서비스를 고르고 아이디·비밀번호만 넣으면 된다. 에이전트는 이 정보로 "지금 화면이 어느 서비스인지" 알아본다.
 * sites 는 로그인 화면이 뜨는 호스트들 (와일드카드 *.도메인 포함), apps 는 Google Play 패키지 이름.
 * 앱 패키지는 scripts/check-login-catalog.ts 로 Google Play 에 실제로 있는지 확인한다.
 */
export type LoginCategory = "기본" | "쇼핑" | "금융" | "공공" | "생활" | "교통·여행" | "SNS·업무" | "콘텐츠" | "통신";

export interface LoginPreset {
  id: string;
  name: string;
  category: LoginCategory;
  sites: string[];
  apps: string[];
  /** 아이디 대신 쓰는 것 (예: 휴대폰 번호, 이메일) — 입력칸 안내용 */
  idHint?: string;
  /** 비밀번호 대신 다른 방식이 흔한 곳 (간편인증, 카카오 로그인 등) — 미리 알려줌 */
  note?: string;
}

const d = (domain: string) => [domain, `*.${domain}`];

export const LOGIN_CATALOG: LoginPreset[] = [
  // 기본 계정
  { id: "google", name: "Google", category: "기본", sites: ["accounts.google.com"], apps: ["com.google.android.gms"], idHint: "이메일", note: "새 기기 로그인은 휴대폰 확인을 물을 수 있어요" },
  { id: "naver", name: "네이버", category: "기본", sites: d("naver.com"), apps: ["com.nhn.android.search"] },
  { id: "kakao", name: "카카오계정", category: "기본", sites: d("kakao.com"), apps: ["com.kakao.talk"], idHint: "이메일 또는 전화번호" },
  { id: "apple", name: "Apple ID", category: "기본", sites: ["appleid.apple.com", "idmsa.apple.com"], apps: [], idHint: "이메일" },
  { id: "microsoft", name: "Microsoft", category: "기본", sites: ["login.live.com", "login.microsoftonline.com"], apps: [], idHint: "이메일" },

  // 쇼핑
  { id: "coupang", name: "쿠팡", category: "쇼핑", sites: d("coupang.com"), apps: ["com.coupang.mobile"], idHint: "이메일" },
  { id: "coupangeats", name: "쿠팡이츠", category: "쇼핑", sites: d("coupangeats.com"), apps: ["com.coupang.mobile.eats"], idHint: "이메일" },
  { id: "baemin", name: "배달의민족", category: "쇼핑", sites: d("baemin.com"), apps: ["com.sampleapp"] },
  { id: "yogiyo", name: "요기요", category: "쇼핑", sites: d("yogiyo.co.kr"), apps: ["com.fineapp.yogiyo"] },
  { id: "11st", name: "11번가", category: "쇼핑", sites: d("11st.co.kr"), apps: ["com.elevenst"] },
  { id: "gmarket", name: "G마켓", category: "쇼핑", sites: d("gmarket.co.kr"), apps: ["com.ebay.kr.gmarket"] },
  { id: "auction", name: "옥션", category: "쇼핑", sites: d("auction.co.kr"), apps: ["com.ebay.kr.auction"] },
  { id: "ssg", name: "SSG.COM", category: "쇼핑", sites: d("ssg.com"), apps: ["kr.co.ssg"] },
  { id: "kurly", name: "컬리", category: "쇼핑", sites: d("kurly.com"), apps: ["com.dbs.kurly.m2"] },
  { id: "musinsa", name: "무신사", category: "쇼핑", sites: d("musinsa.com"), apps: ["com.musinsa.store"] },
  { id: "ohou", name: "오늘의집", category: "쇼핑", sites: d("ohou.se"), apps: ["net.bucketplace"] },
  { id: "daangn", name: "당근", category: "쇼핑", sites: d("daangn.com"), apps: ["com.towneers.www"], idHint: "휴대폰 번호", note: "문자 인증으로 로그인해요" },
  { id: "oliveyoung", name: "올리브영", category: "쇼핑", sites: d("oliveyoung.co.kr"), apps: ["com.oliveyoung"] },
  { id: "starbucks", name: "스타벅스", category: "쇼핑", sites: d("starbucks.co.kr"), apps: ["com.starbucks.co"] },
  { id: "banapresso", name: "바나프레소", category: "쇼핑", sites: d("banapresso.com"), apps: ["com.banaple.foodproapp.banapresso"] },
  { id: "megacoffee", name: "메가MGC커피", category: "쇼핑", sites: d("mega-mgccoffee.com"), apps: ["co.kr.waldlust.megacoffee"] },

  // 금융
  { id: "toss", name: "토스", category: "금융", sites: d("toss.im"), apps: ["viva.republica.toss"], idHint: "휴대폰 번호", note: "간편인증·문자 인증 위주예요" },
  { id: "kakaobank", name: "카카오뱅크", category: "금융", sites: d("kakaobank.com"), apps: ["com.kakaobank.channel"], note: "앱 비밀번호·생체 인증 위주예요" },
  { id: "kakaopay", name: "카카오페이", category: "금융", sites: d("kakaopay.com"), apps: ["com.kakaopay.app"] },
  { id: "naverpay", name: "네이버페이", category: "금융", sites: d("pay.naver.com"), apps: ["com.naverfin.payapp"] },
  { id: "kbstar", name: "KB스타뱅킹", category: "금융", sites: d("kbstar.com"), apps: ["com.kbstar.kbbank"], note: "인증서·간편비밀번호 위주예요" },
  { id: "shinhan", name: "신한 SOL뱅크", category: "금융", sites: d("shinhan.com"), apps: ["com.shinhan.sbanking"], note: "인증서·간편비밀번호 위주예요" },
  { id: "woori", name: "우리WON뱅킹", category: "금융", sites: d("wooribank.com"), apps: ["com.wooribank.smart.npib"], note: "인증서·간편비밀번호 위주예요" },
  { id: "hana", name: "하나원큐", category: "금융", sites: d("kebhana.com"), apps: ["com.hanabank.oqf"], note: "인증서·간편비밀번호 위주예요" },
  { id: "hyundaicard", name: "현대카드", category: "금융", sites: d("hyundaicard.com"), apps: ["com.hyundaicard.appcard"] },
  { id: "shinhancard", name: "신한카드 (신한 SOL페이)", category: "금융", sites: d("shinhancard.com"), apps: ["com.shcard.smartpay"] },
  { id: "samsungcard", name: "삼성카드 (모니모)", category: "금융", sites: d("samsungcard.com"), apps: ["net.ib.android.smcard"] },
  { id: "kbcard", name: "KB국민카드", category: "금융", sites: d("kbcard.com"), apps: ["com.kbcard.cxh.appcard"] },

  // 공공
  { id: "hometax", name: "홈택스", category: "공공", sites: d("hometax.go.kr"), apps: ["kr.go.nts.android"], note: "간편인증(카카오·네이버 등)도 많이 써요" },
  { id: "gov24", name: "정부24", category: "공공", sites: d("gov.kr"), apps: ["kr.go.minwon.m"] },
  { id: "nhis", name: "국민건강보험 (건강보험25시)", category: "공공", sites: d("nhis.or.kr"), apps: ["kr.or.nhic"] },
  { id: "nps", name: "국민연금", category: "공공", sites: d("nps.or.kr"), apps: ["kr.or.nps.smart"] },
  { id: "wetax", name: "위택스", category: "공공", sites: d("wetax.go.kr"), apps: ["kr.go.wetax.android"] },

  // 생활
  { id: "kakaot", name: "카카오 T", category: "생활", sites: [], apps: ["com.kakao.taxi"], note: "카카오계정으로 로그인해요" },
  { id: "socar", name: "쏘카", category: "생활", sites: d("socar.kr"), apps: ["socar.Socar"] },
  { id: "yanolja", name: "야놀자", category: "교통·여행", sites: d("yanolja.com"), apps: ["com.cultsotry.yanolja.nativeapp"] },
  { id: "goodchoice", name: "여기어때", category: "교통·여행", sites: d("goodchoice.kr"), apps: ["kr.goodchoice.abouthere"] },
  { id: "korail", name: "코레일톡", category: "교통·여행", sites: d("letskorail.com"), apps: ["com.korail.talk"], idHint: "회원번호·이메일·휴대폰" },
  { id: "srt", name: "SRT", category: "교통·여행", sites: d("etk.srail.kr"), apps: ["kr.co.srail.newapp"], idHint: "회원번호·이메일·휴대폰" },
  { id: "koreanair", name: "대한항공", category: "교통·여행", sites: d("koreanair.com"), apps: ["com.koreanair.passenger"] },
  { id: "cgv", name: "CGV", category: "콘텐츠", sites: d("cgv.co.kr"), apps: ["co.kr.cgv.cjcgv"] },
  { id: "megabox", name: "메가박스", category: "콘텐츠", sites: d("megabox.co.kr"), apps: ["com.megabox.mop"] },

  // 콘텐츠
  { id: "netflix", name: "넷플릭스", category: "콘텐츠", sites: d("netflix.com"), apps: ["com.netflix.mediaclient"], idHint: "이메일" },
  { id: "youtube", name: "YouTube", category: "콘텐츠", sites: ["accounts.google.com"], apps: ["com.google.android.youtube"], note: "Google 계정으로 로그인해요" },
  { id: "tving", name: "티빙", category: "콘텐츠", sites: d("tving.com"), apps: ["net.cj.cjhv.gs.tving"] },
  { id: "wavve", name: "웨이브", category: "콘텐츠", sites: d("wavve.com"), apps: ["kr.co.captv.pooqV2"] },
  { id: "coupangplay", name: "쿠팡플레이", category: "콘텐츠", sites: d("coupangplay.com"), apps: ["com.coupang.mobile.play"], note: "쿠팡 계정으로 로그인해요" },
  { id: "melon", name: "멜론", category: "콘텐츠", sites: d("melon.com"), apps: ["com.iloen.melon"] },

  // SNS·업무
  { id: "instagram", name: "Instagram", category: "SNS·업무", sites: d("instagram.com"), apps: ["com.instagram.android"] },
  { id: "facebook", name: "Facebook", category: "SNS·업무", sites: d("facebook.com"), apps: ["com.facebook.katana"] },
  { id: "x", name: "X (트위터)", category: "SNS·업무", sites: [...d("x.com"), ...d("twitter.com")], apps: ["com.twitter.android"] },
  { id: "linkedin", name: "LinkedIn", category: "SNS·업무", sites: d("linkedin.com"), apps: ["com.linkedin.android"] },
  { id: "github", name: "GitHub", category: "SNS·업무", sites: ["github.com"], apps: ["com.github.android"] },
  { id: "notion", name: "Notion", category: "SNS·업무", sites: d("notion.so"), apps: ["notion.id"] },
  { id: "slack", name: "Slack", category: "SNS·업무", sites: d("slack.com"), apps: ["com.Slack"] },
  { id: "discord", name: "Discord", category: "SNS·업무", sites: d("discord.com"), apps: ["com.discord"] },
  { id: "remember", name: "리멤버", category: "SNS·업무", sites: d("rememberapp.co.kr"), apps: ["kr.co.rememberapp"] },
  { id: "wanted", name: "원티드", category: "SNS·업무", sites: d("wanted.co.kr"), apps: ["com.wanted.android.wanted"] },

  // 통신
  { id: "tworld", name: "T world (SKT)", category: "통신", sites: d("tworld.co.kr"), apps: ["com.sktelecom.minit"] },
  { id: "kt", name: "마이케이티", category: "통신", sites: d("kt.com"), apps: ["com.ktshow.cs"] },
  { id: "lguplus", name: "U+one (LG U+)", category: "통신", sites: d("lguplus.com"), apps: ["com.lguplus.mobile.cs"] },
];

export function loginPreset(id: string): LoginPreset | undefined {
  return LOGIN_CATALOG.find((p) => p.id === id);
}

/** 지금 화면(앱 패키지 또는 사이트 호스트)이 카탈로그의 어느 서비스인지 */
export function presetFor(where: { app?: string; host?: string }): LoginPreset | undefined {
  const host = where.host?.toLowerCase();
  return LOGIN_CATALOG.find(
    (p) =>
      (where.app && p.apps.includes(where.app)) ||
      (host && p.sites.some((s) => (s.startsWith("*.") ? host.endsWith(s.slice(1)) || host === s.slice(2) : host === s))),
  );
}
