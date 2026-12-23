/**
 * 약관 동의 화면을 띄울지, 어떤 항목을 띄울지, 어떤 고객코드로 조회 · 저장할지 정한다.
 *
 * 1) 회원 조회(GET /api/terminals/customers)로 그 번호의 고객코드를 확인한다.
 *    - 요청에 고객코드가 있으면(캣포스 마케팅 동의 요청) 회원 목록에 있을 때만 그 고객코드를 쓴다.
 *      목록에 없으면 고객코드 없이.
 *    - 요청에 고객코드가 없으면 1명 → 그 고객코드, 0명 → 고객코드 없이,
 *      여러 명 → 회원 목록 첫 번째 고객코드.
 * 2) 그 고객코드로 약관 동의를 조회해 다시 받아야 할 항목만 띄운다.
 *    하나도 없으면 띄우지 않는다.
 * 회원 조회 · 동의 조회가 실패하면 전체 항목을 띄운다 (다른 사람의 동의를 보고 건너뛰지 않게).
 *
 * 네이버(src/api/consent-plan.ts)와 규칙이 같다. 고칠 때는 두 저장소를 함께 고친다.
 */
import { listCustomerCodes } from "../point-inquiry/point-inquiry.service";
import { pendingConsentKeys, queryTermsConsent, type ConsentState } from "./terms-consent.service";
import { ALL_CONSENT_KEYS, type ConsentKey } from "../../ui/consent-terms";
import { log } from "../../utils/log";

export type ConsentPlan = {
  /** 조회 · 저장에 쓸 고객코드. 회원이 없거나 요청의 고객코드가 회원 목록에 없으면 undefined. */
  customerCode?: string;
  /** 약관 동의 화면에 띄울 항목. 비어 있으면 화면을 띄우지 않는다. */
  shown: ConsentKey[];
  /** 서버에 저장된 동의 (조회했을 때만). 띄울 항목이 없을 때 회신 날짜에 쓴다. */
  state: ConsentState | null;
};

const SHOW_ALL = (customerCode?: string): ConsentPlan => ({ customerCode, shown: [...ALL_CONSENT_KEYS], state: null });

export async function planConsent(input: {
  phone: string;
  /** 요청에 실려 온 고객코드 (캣포스 마케팅 동의 요청). */
  requestCustomerCode?: string;
}): Promise<ConsentPlan> {
  let codes: string[];
  try {
    codes = await listCustomerCodes(input.phone);
  } catch (e) {
    console.error("[약관동의] 회원 조회 실패 — 전체 항목을 띄운다:", e);
    log.status("[팜포인트·약관동의] 회원 조회 실패 — 전체 항목을 띄움");
    return SHOW_ALL();
  }

  let customerCode: string | undefined;
  if (input.requestCustomerCode) {
    customerCode = codes.includes(input.requestCustomerCode) ? input.requestCustomerCode : undefined;
    if (!customerCode) log.status(`[팜포인트·약관동의] 요청의 고객코드가 회원 목록에 없음 (회원 ${codes.length}명) — 고객코드 없이 조회`);
  } else {
    // 0명 → 고객코드 없이, 1명 이상 → 회원 목록 첫 번째 고객코드.
    customerCode = codes[0];
    if (codes.length > 1) log.status(`[팜포인트·약관동의] 같은 번호의 회원 ${codes.length}명 — 첫 번째 고객코드로 조회`);
  }

  let state: ConsentState;
  try {
    state = await queryTermsConsent({ phone: input.phone, customerCode });
  } catch (e) {
    console.error("[약관동의] 동의 조회 실패 — 전체 항목을 띄운다:", e);
    log.status("[팜포인트·약관동의] 동의 조회 실패 — 전체 항목을 띄움");
    return SHOW_ALL(customerCode);
  }
  const shown = pendingConsentKeys(state);
  log.status(
    `[팜포인트·약관동의] 고객코드 ${customerCode ? "있음" : "없음"} · 다시 받을 항목 ${shown.length ? shown.join(",") : "없음"}`,
  );
  return { customerCode, shown, state };
}
