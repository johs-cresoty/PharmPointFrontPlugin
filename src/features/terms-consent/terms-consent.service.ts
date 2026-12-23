/**
 * 약관 동의 조회 · 저장 API (terms-consent-api-spec.md).
 *
 *   조회 POST /api/v1/plugin/terms-consent/query — 약국 + 번호 + 고객코드(없으면 "")가 같은 동의만
 *   저장 POST /api/v1/plugin/terms-consent       — 보낸 항목만 저장, 응답은 저장 뒤 전체 상태
 *
 * 휴대폰 번호가 URL(접근 로그)에 남지 않게 조회도 POST 본문으로 보낸다.
 * 고객코드는 누구인지 확실할 때만 보낸다 (consent-plan.ts).
 * 사업자등록번호는 인증된 약국의 값(currentTaxNo)을 쓴다.
 *
 * 네이버(src/api/terms-consent.ts)와 규칙이 같다. 고칠 때는 두 저장소를 함께 고친다.
 */
import { apiClient } from "../../api/client";
import { currentTaxNo } from "../../api/config";
import type { ApiEnvelope } from "../../api/types";
import { ALL_CONSENT_KEYS, TERMS_VERSION_NO, type ConsentChecks, type ConsentKey } from "../../ui/consent-terms";

/** 서버 항목 코드 ↔ 화면 항목. */
const TYPE_BY_KEY: Record<ConsentKey, string> = {
  privacy:    "PRIVACY_REQUIRED",
  pharmacyAd: "PHARMACY_AD",
  cresotyAd:  "CRESOTY_AD",
};

/** 서버에 저장된 항목 하나 (화면 항목으로 바꾼 것). */
export type ConsentRecord = {
  key: ConsentKey;
  agreed: boolean;
  version: string;
  /** 마지막으로 동의 또는 거부한 날 yyyyMMdd (서버 기준 한국 날짜). */
  consentDate: string;
};

/** 항목별 저장 상태. 저장된 적 없는 항목은 없다. */
export type ConsentState = Partial<Record<ConsentKey, ConsentRecord>>;

type ConsentsData = { consents?: unknown };

type Target = {
  phone: string;
  /** 고객코드 (CST_CODE). 모르면 undefined — 보내지 않는다. */
  customerCode?: string;
};

function body(t: Target): Record<string, string> {
  const b: Record<string, string> = { businessRegistrationNumber: currentTaxNo(), phone: t.phone };
  if (t.customerCode) b.customerCode = t.customerCode;
  return b;
}

/** 응답의 consents 를 항목별 상태로. 모르는 항목 · 형식이 다른 값은 버린다 (서버가 항목을 먼저 늘려도 깨지지 않게). */
function toState(data: ConsentsData | null | undefined): ConsentState {
  const raw = data?.consents;
  const list = Array.isArray(raw) ? raw : null;
  if (!list) throw new Error("terms-consent: consents 없음");
  const state: ConsentState = {};
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const key = ALL_CONSENT_KEYS.find((k) => TYPE_BY_KEY[k] === r.type);
    if (!key || typeof r.agreed !== "boolean") continue;
    state[key] = {
      key,
      agreed: r.agreed,
      version: typeof r.version === "string" ? r.version : "",
      consentDate: typeof r.consentDate === "string" ? r.consentDate : "",
    };
  }
  return state;
}

/** 조회. 저장된 동의가 없으면 빈 상태. 실패하면 던진다. */
export async function queryTermsConsent(t: Target): Promise<ConsentState> {
  const { data } = await apiClient.post<ApiEnvelope<ConsentsData>>("/api/v1/plugin/terms-consent/query", body(t));
  if (data.CODE !== "0000") throw new Error(`queryTermsConsent failed: ${data.CODE} ${data.MSG}`);
  return toState(data.DATA);
}

/**
 * 저장. 화면에 띄운 항목(shown)만 보낸다 — 체크한 항목은 동의, 체크 안 한 항목은 거부.
 * @returns 저장 뒤 전체 상태 (보내지 않은 항목 포함). 실패하면 던진다.
 */
export async function saveTermsConsent(
  t: Target,
  shown: readonly ConsentKey[],
  checks: ConsentChecks,
): Promise<ConsentState> {
  const consents = shown.map((k) => ({ type: TYPE_BY_KEY[k], agreed: checks[k], version: TERMS_VERSION_NO }));
  const { data } = await apiClient.post<ApiEnvelope<ConsentsData>>("/api/v1/plugin/terms-consent", {
    ...body(t),
    consents,
  });
  if (data.CODE !== "0000") throw new Error(`saveTermsConsent failed: ${data.CODE} ${data.MSG}`);
  return toState(data.DATA);
}

/**
 * 다시 받아야 할 항목 — 저장된 적 없음 · 거부 · 약관 버전이 바뀜.
 * 하나도 없으면 약관 동의 화면을 띄우지 않는다.
 */
export function pendingConsentKeys(state: ConsentState): ConsentKey[] {
  return ALL_CONSENT_KEYS.filter((k) => {
    const r = state[k];
    return !r || !r.agreed || r.version !== TERMS_VERSION_NO;
  });
}

/**
 * 저장 결과.
 *   saved   — 저장 성공
 *   failed  — 저장 실패 (서버가 실패로 회신 · 서버에 닿지 못함)
 *   timeout — 서버 응답 시간 초과. 저장 여부를 알 수 없다
 */
export type SaveOutcome = "saved" | "failed" | "timeout";

/**
 * 저장 호출이 던진 오류를 결과로 나눈다.
 * 요청은 보냈는데 응답이 시간 안에 안 온 경우만 timeout — 서버에서 저장됐을 수 있다.
 * 연결 자체를 못 한 경우(ERR_NETWORK)는 서버에 닿지 않았으므로 failed.
 */
export function classifySaveError(e: unknown): Exclude<SaveOutcome, "saved"> {
  const err = e as { code?: string; response?: unknown };
  if (!err?.response && (err?.code === "ECONNABORTED" || err?.code === "ETIMEDOUT")) return "timeout";
  return "failed";
}
