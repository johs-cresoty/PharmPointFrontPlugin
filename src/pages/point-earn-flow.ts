/**
 * PointEarnFlow 뷰 — CAT/TERMINAL 적립 요청 후 진입.
 *
 * 흐름:
 *   1) sessionStorage 컨텍스트 로드 (source / transactionData)
 *   2) estimate 병렬 시작 (badge 표시용)
 *   3) 사용자 휴대폰 번호 입력 → (회원 조회 · 약관 동의 조회로 다시 받을 항목만 약관 동의)
 *      → commitWithFallback → (약관 동의를 받았으면 적립 응답의 고객코드로 동의 저장) → Result 로 이동
 *      이미 모두 동의했으면 번호 입력 [확인] → 바로 적립.
 *
 * 번호 입력 화면은 새 디자인(Figma 04-3, src/ui/phone-input). 결제금액 + 적립예상 배지.
 */
import { commitWithFallback, estimate, cancelEarn, type CommitCommand } from "../features/point-earn/point-earn.service";
import { CancelMessage, PointUseSource, type PointUseSourceType } from "../features/point-use/point-use.service";
import { goEarnSuccess } from "../features/result-page/result-navigator";
import type { TransactionData } from "../pos/protocol/transaction-parser";
import type { EstimateResult } from "../features/point-transaction/point-transaction.service";
import { navigate, onCleanup } from "../router";
import { getInactivityTimeoutSeconds } from "../features/app-config/app-config.service";
import { showPhoneInput, type PhoneSubmitOutcome } from "../ui/phone-input";
import { CONSENT_SUBTITLE, todayYmd, ymdDashed, type ConsentChecks, type ConsentKey } from "../ui/consent-terms";
import type { EarnConsentSummary } from "../ui/ResultScreen";
import { planConsent } from "../features/terms-consent/consent-plan";
import { saveTermsConsent } from "../features/terms-consent/terms-consent.service";
import { hideScreen } from "../ui/stage";
import { log } from "../utils/log";
import { maskPhone } from "../utils/pii-mask";

const CTX_KEY = "pharm_earn_point_ctx";

/**
 * 진단 기록에 남길 승인번호.
 *
 * 약국 문의는 "몇 시에 얼마 결제한 손님"으로 들어온다. 승인번호는 영수증에 찍혀 있어
 * 그 말과 로그를 1:1 로 맞출 수 있는 유일한 값이다. 개인정보가 아니라 그대로 남긴다.
 * 복합결제는 승인이 둘이라 함께 적는다.
 */
function approvalLabel(td: TransactionData): string {
  if (td.payments) {
    const nums = td.payments.map((p) => p.appNum).filter(Boolean);
    if (nums.length) return nums.join("+");
  }
  return td.appNum || "없음";
}

type EarnContext = {
  source:          PointUseSourceType;
  paymentType?:    "SINGLE" | "MULTIPLE";
  transactionData: TransactionData;
};

function loadContext(): EarnContext | null {
  try {
    const raw = sessionStorage.getItem(CTX_KEY);
    return raw ? (JSON.parse(raw) as EarnContext) : null;
  } catch { return null; }
}
function clearContext(): void { sessionStorage.removeItem(CTX_KEY); }

function returnToIdle(): void { clearContext(); navigate("/"); }

/** 보관된 컨텍스트가 단말기(TRM) 유래인지. TRM 999(화면 미노출) 판별용. */
export function isTerminalEarnContext(): boolean {
  return loadContext()?.source === PointUseSource.TERMINAL;
}

/** 컨텍스트 폐기 — 외부(999 등)에서 이 화면을 강제 종료할 때. */
export function clearEarnContext(): void { clearContext(); }

async function getStoreName(): Promise<string> {
  try { const m = await sdk.app.getMerchant(); return m?.name ?? ""; }
  catch { return ""; }
}

export async function renderPointEarnFlow(): Promise<void> {
  const ctx = loadContext();
  if (!ctx) {
    log.status("[팜포인트] ❌ 적립 화면 못 띄움 — 요청 정보가 비어 있음 · 확인 필요: 플러그인(프론트)");
    returnToIdle();
    return;
  }

  const payAmount = parseInt(String(ctx.transactionData.payAmount ?? "0"), 10) || 0;

  // 적립 화면이 실제로 떴다는 기록. 승인번호가 있어 영수증과 대조된다.
  log.status(`[팜포인트·적립] 요청 접수 — 결제 ${payAmount.toLocaleString()}원 · 승인 ${approvalLabel(ctx.transactionData)}`);

  // 고객이 끝까지 가지 않은 경우. "화면은 떴는데 적립이 안 됐다"는 문의에서
  // 중단인지 실패인지를 가르는 줄이다.
  const abortEarn = (reason: string): void => {
    log.status(`[팜포인트·적립] 중단 — ${reason}`);
    void cancelEarn({ source: ctx.source, message: CancelMessage.back });
    returnToIdle();
  };

  // estimate 병렬 시작 — badge 채우기용
  const estimatePromise: Promise<EstimateResult> = estimate(ctx.transactionData)
    .catch((e) => { console.warn("[earn-flow] estimate error", e); return { success: false, error: String(e) } as EstimateResult; });

  const inactivitySec = await getInactivityTimeoutSeconds();
  const header = { kind: "pay" as const, amount: payAmount, estimatePoint: null as number | null };

  // 예상 조회가 늦게 끝나 이미 다른 화면으로 넘어갔으면 배지를 그리지 않는다 (무대를 다시 띄우지 않게).
  let active = true;
  const screen = showPhoneInput({
    header,
    consentSubtitle: CONSENT_SUBTITLE.earn,
    earn: true,
    inactivitySec,
    // 다시 받을 항목만 띄운다. 회원 조회의 고객코드는 쓰지 않는다 — 저장은 적립 응답의 고객코드로 한다.
    prepareConsent: async (phone) => (await planConsent({ phone })).shown,
    onSubmit: (phone, checks, shown) => submitEarn(ctx, phone, estimatePromise, { checks, shown }),
    onClose: () => abortEarn("고객이 뒤로가기"),
    onTimeout: () => abortEarn(`고객이 ${inactivitySec}초간 조작 없음`),
  });

  // 배지는 유효한 예상 포인트(1P 이상)를 받았을 때만 노출한다.
  // 조회 실패거나 0P 면 "0P 적립예상" 대신 아무것도 보이지 않게 둔다.
  void estimatePromise.then((est) => {
    const p = est.success && est.data ? parseInt(String(est.data.pointAmount ?? "0"), 10) || 0 : 0;
    if (p > 0) {
      if (active) screen.update({ header: { ...header, estimatePoint: p } });
      log.status(`[팜포인트·적립] 적립예상 ${p.toLocaleString()}P`);
    } else {
      // "적립예상이 안 보인다"는 문의의 근거. 조회가 실패한 것인지 원래 0P 인지 갈린다.
      log.status(`[팜포인트·적립] 적립예상 표시 안 함 — ${est.success ? "적립 대상 금액 아님(0P)" : `조회 실패: ${est.error || "사유 미상"}`}`);
      log.info(`[earn-flow] 적립예상 미표시 (success=${est.success}, point=${p})`);
    }
  });

  onCleanup(() => { active = false; hideScreen(); });
}

/**
 * 적립 확정. 번호 11자리 · 동의 여부는 화면이 이미 확인했다(조건이 안 되면 확인 버튼이 눌리지 않음).
 * 실패는 서버 오류 팝업으로 알린다 — 예전처럼 캣포스에는 취소를 회신한다.
 */
async function submitEarn(
  ctx: EarnContext,
  phone: string,
  estimatePromise: Promise<EstimateResult>,
  consent: { checks: ConsentChecks; shown: ConsentKey[] },
): Promise<PhoneSubmitOutcome> {

  const td = ctx.transactionData;
  let sleSeq = "";
  let estimatedPoint = 0;
  try {
    const est = await estimatePromise;
    if (est.success && est.data) {
      sleSeq = est.data.sleSeq ?? "";
      estimatedPoint = parseInt(String(est.data.pointAmount ?? "0"), 10) || 0;
    }
  } catch (e) {
    console.warn("[earn-flow] estimate failed, continuing", e);
  }

  const cmd: CommitCommand = {
    customerPhone:     phone,
    transactionDate:   td.trnDate || "",
    sleSeq,
    transactionGubn:   td.trnGubn || "",
    transactionTime:   td.trnTime || "",
    transactionAmount: td.payAmount || 0,
    approvalNumber:    td.appNum || "",
    payments:          td.payments,
  };

  const result = await commitWithFallback(cmd);
  if (!result.success) {
    const errMsg = result.error || "적립 실패";
    // 어느 번호가 왜 실패했는지. 약국 문의에 되묻지 않고 답하려면 사유가 있어야 한다.
    log.status(`[팜포인트·적립] ❌ 실패 — ${maskPhone(phone)} · 승인 ${approvalLabel(td)} · ${errMsg} · 확인 필요: 서버(API)`);
    void cancelEarn({ source: ctx.source, message: errMsg });
    return "server";
  }

  const balancePoint = parseInt(result.data.pointBalance, 10) || 0;
  const earnPoint    = estimatedPoint || parseInt(result.data.pointAmount, 10) || 0;
  const customerName = result.data.customerName || "";
  const storeName    = await getStoreName();

  // 이름은 남기지 않는다. 뒷 4자리만으로 약국이 말한 손님과 맞출 수 있다.
  log.status(
    `[팜포인트·적립] 완료 — ${maskPhone(phone)} · 승인 ${approvalLabel(td)} · ` +
    `${earnPoint.toLocaleString()}P 적립 · 잔액 ${balancePoint.toLocaleString()}P`,
  );

  // 약관 동의를 받았으면 적립 응답의 고객코드로 저장한다 (미등록 번호는 적립 때 임시 고객으로 등록된다).
  // 동의한 항목이 있으면 저장을 기다려, 저장됐을 때만 적립 완료에 동의 결과를 함께 보인다(08-7).
  const saved = consent.shown.length ? await saveEarnConsent(phone, result.data.customerCode, consent) : null;

  clearContext();
  goEarnSuccess({
    earnPoint, storeName, balancePoint, customerName,
    ...(saved ? { consent: { storeName, ...saved } } : {}),
  });
  return "done";
}

/**
 * 적립 뒤 약관 동의 저장. 반환값은 적립 완료 화면(08-7)에 보일 동의 결과 — null 이면 기존 적립 완료 화면.
 *   동의한 항목이 있음 → 저장을 기다린다. 성공하면 동의 결과, 실패하면 null
 *   동의한 항목이 없음([동의 안함] — 모두 거부) → 저장을 기다리지 않는다. null
 * 저장 실패는 기록만 남긴다 (동의 기록이 없으니 다음 방문 때 다시 받는다).
 */
async function saveEarnConsent(
  phone: string,
  customerCode: string,
  consent: { checks: ConsentChecks; shown: ConsentKey[] },
): Promise<Omit<EarnConsentSummary, "storeName"> | null> {
  const codeLabel = customerCode ? "있음" : "없음";
  const save = () => saveTermsConsent({ phone, customerCode: customerCode || undefined }, consent.shown, consent.checks);
  const onFail = (e: unknown) => {
    console.error("[earn-flow] 적립 후 동의 저장 실패:", e);
    log.status(`[팜포인트·약관동의] 적립 후 동의 저장 실패 — 고객코드 ${codeLabel}: ${(e as Error).message}`);
  };

  const agreed = consent.shown.filter((k) => consent.checks[k]);
  if (agreed.length === 0) {
    save()
      .then(() => log.status(`[팜포인트·약관동의] 적립 후 동의 저장 성공 — 모두 거부 · 고객코드 ${codeLabel}`))
      .catch(onFail);
    return null;
  }
  try {
    const saved = await save();
    log.status(`[팜포인트·약관동의] 적립 후 동의 저장 성공 — 고객코드 ${codeLabel}`);
    return {
      // 선택 동의 건수 — 이번에 동의한 선택 항목(약국 광고 · 크레소티 광고).
      optionalCount: agreed.filter((k) => k !== "privacy").length,
      // 의사표시일 — 서버가 기록한 날짜 (이번에 저장한 항목은 모두 같은 날).
      date: ymdDashed(saved[agreed[0]]?.consentDate ?? "") ?? todayYmd(),
    };
  } catch (e) {
    onFail(e);
    return null;
  }
}
