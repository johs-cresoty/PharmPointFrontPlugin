/**
 * 마케팅 수신 동의 요청 — 요청 검사 · 응답 data 만들기 (marketing-consent-spec-v2-toss.md 3장).
 *
 * 네이버(src/pos/marketing-codec.ts)와 규칙이 같다. 고칠 때는 두 저장소를 함께 고친다.
 *
 *   요청  MARKETING_CONSENT_REQ { phone, customerCode }  — 둘 다 필수
 *   응답  MARKETING_CONSENT_ACK { phone, customerCode, 항목별 동의 여부 · 날짜 · 약관 버전 }  — 서버 저장 성공
 *         FAIL { code, message }  — 취소 · 저장 실패 · 서버 응답 시간 초과
 */
import { TERMS_VERSION_NO, type ConsentKey } from "../../ui/consent-terms";
import type { ConsentState } from "../../features/terms-consent/terms-consent.service";

/**
 * 검사를 통과한 요청.
 *   consent — 요청의 번호로 약관 동의 화면부터
 *   input   — phone 이 "0100" 으로 시작 (명세 3.5.1 예외). 번호 없는 요청처럼 휴대폰 번호 입력부터
 */
export type MarketingRequest =
  | { kind: "consent"; phone: string; customerCode: string }
  | { kind: "input"; customerCode: string };

/** 번호 없는 요청으로 처리하는 phone 앞자리 (명세 3.5.1). */
const NO_PHONE_PREFIX = "0100";

/**
 * 요청 data 검사. 명세에 맞지 않으면 null (화면 없이 FAIL(CANCEL) 회신).
 *   customerCode — 비어 있지 않은 문자열
 *   phone        — "0100" 으로 시작하면 예외(번호 입력부터), 아니면 숫자 11자리
 */
export function parseMarketingRequest(data: Record<string, unknown>): MarketingRequest | null {
  const { phone, customerCode } = data;
  if (typeof customerCode !== "string" || customerCode.trim() === "") return null;
  if (typeof phone !== "string") return null;
  if (phone.startsWith(NO_PHONE_PREFIX)) return { kind: "input", customerCode };
  if (!/^\d{11}$/.test(phone)) return null;
  return { kind: "consent", phone, customerCode };
}

/** 검사에 걸린 이유 (로그용 — 값은 남기지 않는다). */
export function describeInvalidRequest(data: Record<string, unknown>): string {
  const { phone, customerCode } = data;
  if (typeof customerCode !== "string" || customerCode.trim() === "") return "customerCode 없음";
  if (typeof phone !== "string") return "phone 없음";
  return "phone 이 숫자 11자리가 아님";
}

/** FAIL 사유 코드 · 문구 (명세 3.7). 사유는 code 로 구분한다. */
export const MARKETING_FAIL = {
  CANCEL:         { code: "CANCEL",         message: "동의작업을 취소하였습니다." },
  SAVE_FAILED:    { code: "SAVE_FAILED",    message: "동의 작업 저장에 실패하였습니다." },
  SERVER_TIMEOUT: { code: "SERVER_TIMEOUT", message: "처리 결과를 확인하지 못했습니다." },
} as const;

export type MarketingFailCode = keyof typeof MARKETING_FAIL;

/**
 * MARKETING_CONSENT_ACK 의 data (명세 3.6) — 서버에 저장된 동의 상태.
 * 저장 응답(또는 이미 모두 동의해 화면을 띄우지 않았으면 조회 응답)의 항목별 상태를 그대로 싣는다.
 * 동의하지 않은 항목의 날짜는 "". 약관 버전은 동의 여부와 관계없이 항상 보낸다
 * (저장된 적 없는 항목은 현재 약관 버전).
 */
export function marketingAckData(phone: string, customerCode: string, state: ConsentState): Record<string, unknown> {
  const item = (k: ConsentKey) => {
    const r = state[k];
    const agreed = r?.agreed ?? false;
    return { agreed, date: agreed ? (r?.consentDate ?? "") : "", version: r?.version || TERMS_VERSION_NO };
  };
  const privacy = item("privacy");
  const pharmacy = item("pharmacyAd");
  const cresoty = item("cresotyAd");
  return {
    phone,
    customerCode,
    privacyRequired:        privacy.agreed,
    privacyRequiredDate:    privacy.date,
    privacyRequiredVersion: privacy.version,
    pharmacyAd:             pharmacy.agreed,
    pharmacyAdDate:         pharmacy.date,
    pharmacyAdVersion:      pharmacy.version,
    cresotyAd:              cresoty.agreed,
    cresotyAdDate:          cresoty.date,
    cresotyAdVersion:       cresoty.version,
  };
}
