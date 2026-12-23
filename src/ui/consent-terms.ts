// 동의 개편 플로우 공용 값 — 체크 상태 · 안내 문구 · 약관 전문 문구.
// (화면 파일은 컴포넌트만 내보내야 개발 서버 새로고침이 동작해 값은 여기 둔다.)
//
// 약관 전문 문구 — 사업기획 전달 자료「약국서비스동의 v2.5」(2026-12-01) 03_약관 그대로.
//   01 약국 서비스 개인정보 수집·이용(필수)
//   02 약국 광고성 정보 수신(선택)
//   03 크레소티 광고성 정보 수신(선택)
// v2.5 에서 복약안내는 선택 항목이 아니라 필수(약국 서비스)에 포함된다.
//
// 네이버(PharmPointFrontPlugin-Naver)와 토스(PharmPointFrontPlugin)가 같은 파일을 쓴다.
// 고칠 때는 두 저장소의 src/ui/consent-terms.ts 를 함께 고친다.
//
// "[약국명]" 은 화면에 그릴 때 매장명으로 바꾼다(fillStore).
// 버전 줄은 자료의 "버전 2.5 · 검토용" 에서 "검토용" 을 뺀 값이다.
// 동의 상자의 "□" 는 화면에서 체크 상자로 그리므로 문구에서 뺐다.

/** 동의 항목. 만 14세 확인은 약관 전문이 없어 따로 둔다(ConsentChecks.age14). */
export type ConsentKey = "privacy" | "pharmacyAd" | "cresotyAd";

/** 약관 동의 화면의 체크 상태. */
export type ConsentChecks = Record<ConsentKey, boolean> & { age14: boolean };

/** 약관 동의 화면은 매번 모두 해제된 상태로 시작한다. */
export const EMPTY_CHECKS: ConsentChecks = {
  age14: false,
  privacy: false,
  pharmacyAd: false,
  cresotyAd: false,
};

/** 동의 항목 전체 (화면 순서). */
export const ALL_CONSENT_KEYS: readonly ConsentKey[] = ["privacy", "pharmacyAd", "cresotyAd"];

/**
 * 만 14세 확인을 받는지 — 필수 항목(privacy)을 띄울 때만.
 * 약관 동의 화면은 서버에 저장된 동의를 보고 다시 받아야 할 항목만 띄운다(shown).
 */
export function needsAge14(shown: readonly ConsentKey[]): boolean {
  return shown.includes("privacy");
}

/** 화면에 띄운 항목(과 만 14세 확인)이 모두 체크됐는지 (전체 동의 표시). */
export function isAllChecked(c: ConsentChecks, shown: readonly ConsentKey[] = ALL_CONSENT_KEYS): boolean {
  return (!needsAge14(shown) || c.age14) && shown.every((k) => c[k]);
}

/**
 * [동의] 를 누를 수 있는지.
 * 필수 항목을 띄웠으면 만 14세 확인과 필수가 체크돼야 한다.
 * 선택 항목만 띄웠으면 언제든 누를 수 있다 (체크하지 않은 항목은 거부로 저장).
 */
export function canAgree(c: ConsentChecks, shown: readonly ConsentKey[] = ALL_CONSENT_KEYS): boolean {
  return !needsAge14(shown) || (c.age14 && c.privacy);
}

/** 서버 날짜 yyyyMMdd → 화면 날짜 YYYY-MM-DD. 형식이 다르면 null. */
export function ymdDashed(ymd: string): string | null {
  return /^\d{8}$/.test(ymd) ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : null;
}

/** 오늘 날짜 YYYY-MM-DD (단말 현지 시각) — 동의 처리 완료 화면의 의사표시일. */
export function todayYmd(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 날짜 yyyyMMdd (단말 현지 시각) — 마케팅 동의 요청 응답의 동의 날짜(`…Date`). */
export function ymdCompact(now: Date = new Date()): string {
  return todayYmd(now).replace(/-/g, "");
}

/** 약관 동의 화면 제목 아래 안내 — 흐름마다 다르다. */
export const CONSENT_SUBTITLE = {
  // 적립은 결제가 끝난 뒤라 v2.5 안내의 "동의하지 않아도 결제는 그대로 진행됩니다." 는 넣지 않는다.
  earn: "포인트·복약안내 등 약국 서비스 이용을 위한 동의입니다.",
  lookup: "포인트 조회를 위한 동의를 선택해 주세요.",
  use: "포인트 사용을 위한 동의를 선택해 주세요.",
  marketing: "포인트·복약안내 등 약국 서비스 이용을 위한 동의입니다.",
} as const;

/**
 * 번호 입력 화면의 확인 버튼 위 안내 (Figma 04-1 · 04-3).
 * 적립은 기존 회원이면 바로 적립된다는 설명이 붙어 세 줄이다.
 */
export function phoneInputCaption(earn: boolean): string[] {
  const base = "입력한 번호는 회원 확인에 사용하며, 신규 번호는 동의 완료 후 등록됩니다.";
  return earn
    ? [base, "기존 동의가 확인되면 바로 적립되며, 신규 등록 또는 동의 보완이", "필요한 경우 동의 화면으로 이어집니다."]
    : [base];
}

/** 번호 입력 화면 안내 — 약관 동의 없이 회원 확인만 하는 흐름 (조회 · 사용 · 고객 확인). */
export const MEMBER_CHECK_CAPTION = ["입력한 번호는 회원 확인에 사용합니다."];

/** 번호 입력 화면 안내 — 캣포스 휴대폰 번호 요청 (회원 확인 없이 번호만 전달). */
export const PHONE_RELAY_CAPTION = ["입력한 번호는 약국 포스로 전달됩니다."];

/** 굵은 이름표 + 본문 한 줄. label 만 있으면 이름표 한 줄, text 만 있으면 본문 한 줄. */
export type TermsLine = { label?: string; text?: string };

export type TermsBlock =
  | { kind: "p"; text: string }
  | { kind: "fields"; lines: TermsLine[] }
  /** 동의 상자 — 눌러서 체크하면 약관 동의 화면의 같은 항목도 체크된다. */
  | { kind: "agree"; text: string };

export type TermsSection = { head: string; blocks: TermsBlock[] };

export type TermsDoc = {
  key: ConsentKey;
  title: string;
  subtitle: string;
  sections: TermsSection[];
};

/** 약관 버전 번호 — 약관 전문에 표기된 번호. 마케팅 동의 요청 응답의 `…Version` 값으로도 보낸다. */
export const TERMS_VERSION_NO = "2.5";

export const TERMS_VERSION = `버전 ${TERMS_VERSION_NO}`;

const STORE_PLACEHOLDER = "[약국명]";

/** 문구 안의 "[약국명]" 을 매장명으로. */
export function fillStore(text: string, storeName: string): string {
  return text.split(STORE_PLACEHOLDER).join(storeName);
}

/**
 * 문자 발송 재위탁 업체명 — 바뀔 수 있어 한 곳에 모은다. 여기만 고치면 모든 약관 문구에 반영된다.
 *   system   문자 발송 시스템 운영
 *   carriers 문자 전송
 * 약관 문구에는 "주식회사 ○○" 와 "○○" 두 가지로 쓰인다.
 * 크레소티 광고 약관에 "${system}(문자 발송 시스템 운영)와" 가 있다 — 바꾼 이름이 받침으로 끝나면 "과" 로 고친다.
 */
export const SMS_VENDORS = {
  system: "페보",
  carriers: "나노아이티·KT",
} as const;

const V_SYSTEM = SMS_VENDORS.system;
const V_CARRIERS = SMS_VENDORS.carriers;

const PRIVACY: TermsDoc = {
  key: "privacy",
  title: "약국 서비스 개인정보 수집·이용 동의",
  subtitle: "약국 서비스 개인정보 수집·이용 동의",
  sections: [
    {
      head: "[필수 — 전화번호 기반 약국 서비스 이용]",
      blocks: [
        {
          kind: "fields",
          lines: [
            { label: "개인정보처리자:", text: "[약국명]" },
            { label: "목적:" },
            { text: "1. 입력한 전화번호를 통한 회원 식별 및 약국 서비스 등록·연동" },
            { text: "2. 포인트 등록·적립·사용·조회 및 부정 적립 방지 (해당 약국이 포인트 서비스를 운영하는 경우)" },
            { text: "3. 복약안내, 포인트 적립·사용·소멸 예정 등 약국 서비스 이용에 필요한 안내 문자 발송" },
            { label: "항목:", text: "휴대전화번호, 포인트 적립·사용·소멸 내역(포인트 운영 약국에 한함, 자동 생성·연동 포함)" },
            { label: "보유·이용 기간:", text: "동의 철회(회원 탈퇴) 시 또는 최종 거래일로부터 5년 중 먼저 도래하는 때" },
          ],
        },
        {
          kind: "p",
          text: "보유기간 만료 또는 처리 목적 달성 시 지체 없이 파기합니다. 법령상 보존 의무가 있는 기록은 해당 법령의 대상·기간에 따라 별도 보관하며, 광고에 사용하지 않습니다.",
        },
        {
          kind: "fields",
          lines: [
            {
              label: "거부권:",
              text: "동의하지 않을 수 있습니다. 동의하지 않으면 포인트 적립·복약안내 등 약국 서비스를 이용할 수 없습니다. 약국 구매·결제는 제한되지 않습니다.",
            },
          ],
        },
        { kind: "agree", text: "위 개인정보 수집·이용에 동의합니다." },
      ],
    },
    {
      head: "[안내 문자의 성격]",
      blocks: [
        {
          kind: "p",
          text: "복약안내와 포인트 안내 문자는 약국 서비스 이용에 따른 안내로서 광고성 정보가 아닙니다. 할인·쿠폰·이벤트 등 광고 내용은 포함하지 않으며, 광고성 안내는 별도의 광고성 정보 수신 동의가 있는 경우에만 발송합니다.",
        },
        {
          kind: "p",
          text: "복약안내 문자에는 의약품명·질병명 등 건강에 관한 정보를 적지 않습니다. 복약안내의 상세 내용은 문자에 포함된 링크를 통해 팜페이(웹·앱)에서 회원가입 후 확인하며, 조제 내역 등 건강에 관한 정보의 수집·이용 동의는 팜페이(웹·앱) 회원가입 시 별도로 받습니다.",
        },
        { kind: "p", text: "복약안내 문자 발송은 약국이 팜인사이트 서비스를 이용하는 경우에 한합니다." },
        { kind: "p", text: "복약안내·포인트 안내 문자를 포함한 모든 문자는 21시부터 다음 날 8시까지 발송하지 않습니다." },
      ],
    },
    {
      head: "[복약안내 문자 수신 중단]",
      blocks: [
        {
          kind: "p",
          text: "복약안내 문자는 각 문자에 포함된 중단 링크, 해당 약국 또는 크레소티 고객센터(1588-7599)를 통해 언제든 받지 않도록 설정할 수 있습니다. 복약안내 수신을 중단해도 약국 서비스 회원 자격과 포인트 이용은 유지됩니다.",
        },
      ],
    },
    {
      head: "[개인정보 처리 위탁 안내]",
      blocks: [
        {
          kind: "fields",
          lines: [
            { label: "수탁자:", text: "주식회사 크레소티" },
            {
              label: "업무:",
              text: "약국 서비스 회원·동의 관리 시스템 개발·운영·유지보수, 포인트 적립·사용·조회·관리(포인트 운영 약국), 팜페이(웹·앱)의 회원 본인 포인트 조회 지원, 약국 명의 복약안내 등 서비스 안내 문자 발송 대행, 별도 동의가 있는 고객에 대한 약국 명의 광고성 정보 발송 대행",
            },
            {
              label: "재위탁:",
              text: `주식회사 ${V_SYSTEM}(문자 발송 시스템 운영), 주식회사 ${V_CARRIERS}(문자 전송) — 문자 발송 및 결과 처리 업무`,
            },
            {
              label: "처리기간:",
              text: "약국의 적법한 보유기간 및 위탁업무 수행에 필요한 범위. 위탁 종료 시 반환 또는 파기하며, 별도 법적 보존 의무가 있으면 해당 범위에 한해 분리 보관합니다.",
            },
          ],
        },
        {
          kind: "p",
          text: "크레소티는 이 위탁에 따라 처리하는 정보를 자체 마케팅에 사용하지 않습니다. 크레소티 자체 마케팅은 고객이 별도로 직접 제공하고 동의한 정보에 한합니다.",
        },
      ],
    },
    {
      head: "[서비스 종료]",
      blocks: [
        {
          kind: "p",
          text: "약국 폐업 또는 해당 약국 서비스 종료 시 해당 서비스의 개인정보는 위탁 종료 및 보유·파기 기준에 따라 반환 또는 파기합니다. 다른 약국의 서비스, 크레소티에 별도로 동의한 마케팅, 독립적으로 가입한 팜페이 계정은 자동 탈퇴·철회되지 않으며 각각의 계약·동의에 따릅니다.",
        },
      ],
    },
    {
      head: "[서비스 안내]",
      blocks: [
        {
          kind: "p",
          text: "전화번호를 입력하고 약국 서비스 필수 동의를 완료하면 별도의 가입 절차 없이 입력한 번호로 약국 서비스가 등록·연동됩니다. 기존 회원은 해당 번호의 기존 정보와 연결합니다. 번호 입력만으로 필수 동의를 받은 것으로 처리하지 않습니다.",
        },
        { kind: "p", text: "마케팅 등 선택 동의를 거절해도 약국 서비스 이용에는 불이익이 없습니다." },
        {
          kind: "p",
          text: "포인트는 포인트 서비스를 운영하는 약국에서만 적립·사용하며, 해당 약국의 건강기능식품·화장품·의약외품 등 비의약품 구매에만 적립·사용합니다. 의약품 구매대금에는 사용하지 않습니다. 실제 적립은 해당 약국의 적립 대상·기준에 따릅니다.",
        },
        {
          kind: "p",
          text: "포인트는 적립한 약국에서 사용하며, 현금 환급·양도·타 회원 합산은 불가합니다. 크레소티의 팜페이포인트와 별개입니다.",
        },
        { kind: "p", text: "유효기간·소멸 기준은 해당 약국의 기준에 따릅니다. 회원 탈퇴 시 보유 포인트는 소멸됩니다." },
        { kind: "p", text: "만 14세 미만은 법정대리인 동의 없이 가입할 수 없습니다. 셀프 가입 절차는 만 14세 이상을 대상으로 합니다." },
      ],
    },
    {
      head: "[권리 행사]",
      blocks: [
        { kind: "p", text: "개인정보 열람·정정·삭제·처리정지 및 동의철회를 요청할 수 있습니다." },
        { kind: "fields", lines: [{ label: "문의:", text: "해당 약국 또는 크레소티 고객센터 1588-7599" }] },
      ],
    },
  ],
};

const PHARMACY_AD: TermsDoc = {
  key: "pharmacyAd",
  title: "약국 광고성 정보 수신 동의",
  subtitle: "약국 마케팅 목적 개인정보 이용 및 광고성 정보 수신 동의",
  sections: [
    {
      head: "[선택 — 혜택 안내 문자 받기]",
      blocks: [
        { kind: "p", text: "이 동의는 마케팅 목적의 개인정보 이용 동의와 광고성 정보 수신 동의를 함께 받는 것입니다." },
        {
          kind: "fields",
          lines: [
            { label: "개인정보처리자:", text: "[약국명]" },
            { label: "목적:", text: "해당 약국의 할인·쿠폰 이벤트·포인트 혜택 등 광고성 정보 안내" },
            { label: "항목:", text: "휴대전화번호" },
            {
              label: "보유·이용 기간:",
              text: "동의 철회, 약국 서비스 동의 철회(회원 탈퇴), 해당 약국 광고 서비스 종료 또는 처리 목적 달성 중 먼저 도래하는 때까지 (광고성 정보 수신 의사는 2년마다 확인합니다)",
            },
            { label: "발송 주체:", text: "[약국명] / 발송 대행: 주식회사 크레소티" },
            { label: "수신 채널:", text: "문자메시지(SMS·LMS·MMS·RCS)" },
            { label: "거부권:", text: "동의하지 않아도 약국 결제와 약국 서비스(포인트·복약안내)는 그대로 이용할 수 있습니다." },
          ],
        },
        { kind: "agree", text: "약국 마케팅 목적 개인정보 이용 및 광고성 정보 문자 수신에 동의합니다." },
      ],
    },
    {
      head: "[철회]",
      blocks: [
        {
          kind: "p",
          text: "각 광고 문자에 안내된 무료 수신거부 080 번호 또는 수신거부 링크로 언제든 철회할 수 있으며, 해당 약국 또는 크레소티 고객센터(1588-7599)로도 요청할 수 있습니다. 철회 시 해당 목적의 이용과 광고 발송을 즉시 중단합니다.",
        },
        {
          kind: "p",
          text: "수신을 거부하면 해당 약국의 광고 문자 수신이 중단됩니다. 다른 약국의 광고 문자, 복약안내·포인트 안내 문자와 크레소티 광고 수신 여부는 변경되지 않습니다.",
        },
      ],
    },
    {
      head: "[처리 범위]",
      blocks: [
        {
          kind: "p",
          text: "이 동의는 크레소티 자체 광고에 대한 동의가 아닙니다. 크레소티는 약국의 위탁 범위에서만 발송을 대행하며, 이 동의로 수집한 정보를 자체 마케팅에 사용하지 않습니다.",
        },
        {
          kind: "p",
          text: "광고 문자에는 「(광고)」 표시, 발송 주체, 무료 수신거부 방법(080 번호 또는 수신거부 링크)을 표기하며, 21시부터 다음 날 8시까지는 발송하지 않습니다.",
        },
      ],
    },
    {
      head: "[서비스 종료와 발송 위탁]",
      blocks: [
        {
          kind: "p",
          text: "약국 폐업 또는 해당 약국 광고 발송 서비스 종료 시 광고·예약 발송을 중단하고 해당 목적의 정보를 보유·파기 기준에 따라 처리합니다. 다른 약국과 크레소티의 동의는 자동 철회되지 않습니다.",
        },
        {
          kind: "p",
          text: `크레소티는 크레소티 문자 발송 시스템과 팜인사이트 문자 발송 시스템(${V_SYSTEM})을 통해 문자 전송사업자(${V_CARRIERS})로 문자 발송 및 결과 처리를 대행하며, 광고주에게 수신자 전화번호를 제공하지 않습니다.`,
        },
      ],
    },
  ],
};

const CRESOTY_AD: TermsDoc = {
  key: "cresotyAd",
  title: "크레소티 광고성 정보 수신 동의",
  subtitle: "크레소티 마케팅 목적 개인정보 수집·이용 및 광고성 정보 수신 동의",
  sections: [
    {
      head: "[선택 — 제휴 혜택 문자 받기]",
      blocks: [
        { kind: "p", text: "이 동의는 마케팅 목적의 개인정보 수집·이용 동의와 광고성 정보 수신 동의를 함께 받는 것입니다." },
        {
          kind: "fields",
          lines: [
            { label: "개인정보처리자:", text: "주식회사 크레소티" },
            { label: "수집 경로:", text: "고객이 커넥트 화면에서 크레소티에 별도로 제공하는 휴대전화번호" },
            { label: "목적:", text: "크레소티 및 제휴사의 혜택·이벤트, 보험 등 제휴상품 프로모션 안내 (광고성 정보)" },
            { label: "항목:", text: "휴대전화번호" },
            {
              label: "보유·이용 기간:",
              text: "동의 철회, 크레소티 해당 마케팅 서비스 종료 또는 처리 목적 달성 중 먼저 도래하는 때까지 (광고성 정보 수신 의사는 2년마다 확인합니다)",
            },
            { label: "발송 주체:", text: "주식회사 크레소티" },
            { label: "수신 채널:", text: "문자메시지(SMS·LMS·MMS·RCS)" },
            { label: "거부권:", text: "동의하지 않아도 약국 결제와 약국 서비스(포인트·복약안내) 이용에 불이익이 없습니다." },
          ],
        },
        { kind: "agree", text: "크레소티 마케팅 목적 개인정보 수집·이용 및 광고성 정보 문자 수신에 동의합니다." },
        {
          kind: "p",
          text: "각 광고 문자에는 「(광고)」 표시, 발송 주체, 무료 수신거부 방법(080 번호 또는 수신거부 링크)을 포함하며, 21시부터 다음 날 8시까지는 발송하지 않습니다.",
        },
      ],
    },
    {
      head: "[약국 서비스와의 구분]",
      blocks: [
        {
          kind: "p",
          text: "이 동의는 약국의 개인정보 수집·이용 동의와 별개입니다. 크레소티는 고객이 직접 제공하고 별도로 동의한 번호만 해당 목적으로 이용합니다. 약국의 처방·질환·조제·구매 및 포인트 내역은 이 동의의 수집 대상이 아닙니다.",
        },
        { kind: "p", text: "약국 서비스 위탁정보를 동의 없이 크레소티 마케팅 정보로 전환하지 않습니다." },
        {
          kind: "p",
          text: "이 동의는 제3자에 대한 개인정보 제공 동의가 아닙니다. 보험사·보험대리점 등 제휴사에 개인정보를 제공하거나 보험 가입을 처리하는 경우에는 실제 제공받는 자, 목적, 항목, 보유기간을 안내하고 별도 동의를 받습니다. 프로모션 문자 수신만으로 가입되거나 정보가 제공되지 않습니다.",
        },
      ],
    },
    {
      head: "[철회와 파기]",
      blocks: [
        {
          kind: "p",
          text: "개인정보 열람·정정·삭제·처리정지 및 동의철회를 요청할 수 있습니다. 각 광고 문자에 안내된 무료 수신거부 080 번호 또는 수신거부 링크로 언제든 철회할 수 있으며, 크레소티 고객센터(1588-7599)로도 요청할 수 있습니다.",
        },
        {
          kind: "p",
          text: "철회, 해당 마케팅 서비스 종료, 처리 목적 달성 또는 기간 만료 후 해당 목적의 이용·광고 발송을 중단하고 지체 없이 파기합니다. 법령상 별도 보존 의무가 있는 정보는 해당 근거와 기간에 한해 분리 보관합니다.",
        },
        {
          kind: "p",
          text: "어느 약국에서 동의했든, 수신을 거부하면 크레소티 광고는 모두 중단합니다. 크레소티 광고의 수신거부(080 번호 또는 링크)는 크레소티 광고에만 적용됩니다. 크레소티 동의철회는 약국 서비스 동의의 철회, 포인트 탈퇴 또는 약국 광고 수신거부로 처리되지 않습니다.",
        },
        { kind: "fields", lines: [{ label: "문의 및 철회 접수:", text: "크레소티 고객센터 1588-7599" }] },
      ],
    },
    {
      head: "[독립된 동의와 문자 발송]",
      blocks: [
        {
          kind: "p",
          text: "수집 약국의 폐업·서비스 해지 또는 포인트 서비스 종료만으로 이 동의가 철회되지는 않습니다. 크레소티는 이 동의의 목적과 보유기간 안에서만 정보를 이용합니다.",
        },
        {
          kind: "p",
          text: `크레소티가 광고 내용을 받아 직접 발송하며, 문자 발송·결과 처리는 크레소티의 위탁을 받은 ${V_SYSTEM}(문자 발송 시스템 운영)와 ${V_CARRIERS}(문자 전송)를 통해 수행합니다. 광고주에게 수신자 전화번호를 제공하지 않습니다. 별도 프로모션에서 제공 동의를 받은 경우에만 고지한 업체와 범위로 제공합니다.`,
        },
      ],
    },
  ],
};

export const TERMS_DOCS: Record<ConsentKey, TermsDoc> = {
  privacy: PRIVACY,
  pharmacyAd: PHARMACY_AD,
  cresotyAd: CRESOTY_AD,
};
