/**
 * Home 뷰 — 대기 화면 (새 디자인 Figma 01-1, src/ui/idle).
 *
 * 특수 진입 (CAT_REQUEST_NUM / CAT_REQUEST_CUSTOMER) 은 sessionStorage 로 신호받아
 * phone/customer 입력 서브뷰로 전환.
 */
import {
  getIdleThemeIndex,
  getInactivityTimeoutSeconds,
  getMyImages,
  getMyThemeImageIds,
  getMyThemeIntervalSeconds,
  getPointUseConfig,
  isLookupEnabled,
  myThemeImageUrls,
} from "../features/app-config/app-config.service";
import { refreshPriceDisplayTheme } from "./price-display";
import { setConfig as setAppSessionConfig } from "../features/app-session/app-session.service";
import { getPointBalance } from "../features/point-inquiry/point-inquiry.service";
import { SocketGateway } from "../pos/socket-gateway";
import { navigate, onCleanup } from "../router";
import { isUnreachable, showPhoneInput } from "../ui/phone-input";
import { CONSENT_SUBTITLE, EMPTY_CHECKS, MEMBER_CHECK_CAPTION, PHONE_RELAY_CAPTION, ymdDashed } from "../ui/consent-terms";
import { marketingAckData, type MarketingRequest } from "../pos/protocol/marketing-consent";
import {
  classifySaveError,
  saveTermsConsent,
  type ConsentState,
  type SaveOutcome,
} from "../features/terms-consent/terms-consent.service";
import { planConsent } from "../features/terms-consent/consent-plan";
import { reportCaughtError } from "../monitoring/sentry";
import { log } from "../utils/log";
import { checkMember } from "./member-check";
import { hideScreen } from "../ui/stage";
import { showIdle } from "../ui/idle";
import { lockAdmin, unlockAdmin } from "../features/admin/admin-session";

const CAT_REQ_KEY = "pharm_cat_request_mode";

// 대기화면 활성 여부. 입력/약관 서브뷰에선 false.
// (pageshow/visibilitychange 시 syncIdleConfig 가 입력 화면 위에 대기화면을 다시 그리는 걸 막는다.)
let idleActive = false;
// 대기화면에 보일 매장명 (토스 매장 정보). 매장명은 늘 보인다 — 길게 눌러 관리자로 들어가는 자리다.
// 아직 못 읽었으면 null.
let idleStoreName: string | null = null;
// 대기화면 배경 테마 (환경설정 > 테마설정). 0 = 테마A, 5 = MY 테마.
let idleThemeIndex = 0;
// MY 테마로 보일 사진 주소 (고른 순서) · 전환 시간. MY 테마가 아니면 빈 배열.
let idleMyImageUrls: string[] = [];
let idleMyIntervalSeconds = 5;
// [포인트 조회] 버튼 노출 (환경설정 > 포인트 설정 > 포인트 조회 기능 사용 여부).
// 아직 못 읽었으면 null — 읽기 전에는 보이지 않는다(미사용 매장에서 버튼이 잠깐 보였다 사라지지 않게).
let idleLookupEnabled: boolean | null = null;

// 무동작 타임아웃(설정값 "미동작 시 대기 시간") — 입력/약관 화면이 각자 센다. renderHome 진입 시 갱신.
let inactivityDuration = 30;

// 캣포스 마케팅 동의 요청 — main.ts 가 화면 전환 직전에 넣고 renderHome 이 꺼내 쓴다.
// 번호 · 고객코드가 담겨 있어 sessionStorage 가 아니라 메모리로만 넘긴다.
let pendingMarketingRequest: MarketingRequest | null = null;

/** 마케팅 동의 요청을 넘긴다 (다른 요청이면 null). */
export function setMarketingRequest(request: MarketingRequest | null): void {
  pendingMarketingRequest = request;
}

// 마케팅 동의 흐름 번호. 대기화면 복귀 · 다른 화면 · 새 요청마다 바뀐다.
// 서버 저장을 기다리는 사이 캣포스 취소(CANCEL) 등으로 화면이 바뀌었으면 늦게 끝난 저장의 회신을 보내지 않는다.
let marketingFlowSeq = 0;

// ─── 대기화면 렌더 ─────────────────────────

function drawIdle(): void {
  showIdle({
    themeIndex: idleThemeIndex,
    myImageUrls: idleMyImageUrls,
    myIntervalSeconds: idleMyIntervalSeconds,
    storeName: idleStoreName,
    onLookup: () => { navigate("/member-search"); },
    showLookup: idleLookupEnabled === true,
    // 관리자 비밀번호 팝업이 떠 있는 동안은 대기 상태가 아니다 — 카트가 와도 가격표시기로 바꾸지 않는다.
    onAdminOpenChange: (open) => { idleActive = !open; },
    onAdminEnter: () => {
      unlockAdmin();
      navigate("/settings");
    },
    // 오른쪽 위 4번 탭 — 토스 단말 설정 화면
    onOpenDeviceSettings: () => {
      void sdk.app.openSetting().catch((e) => console.warn("[Home] 토스 설정 열기 실패", e));
    },
  });
}

async function renderIdle(): Promise<void> {
  marketingFlowSeq++;
  hideScreen();    // 입력 · 결과 화면이 떠 있었다면 내린다 (새 화면으로 다시 띄운다)
  lockAdmin();     // 대기화면으로 돌아오면 관리자 진입 권한을 회수한다
  idleActive = true;
  drawIdle();

  await syncIdleConfig();
}

/**
 * 대기화면 관련 설정 재조회 & 반영.
 * Toss 웹뷰는 관리자 설정 화면 → 대기화면 복귀 시 webview 컨텍스트를 살려둔 채 돌아오므로
 * 라우터 render 함수가 재실행되지 않음. visibilitychange/pageshow 시점에 이 함수를 다시 호출해
 * 설정 변경 사항이 즉각 반영되게 한다.
 */
async function syncIdleConfig(): Promise<void> {
  try {
    const cfg = await getPointUseConfig();
    setAppSessionConfig({ minPoint: cfg.minPoint, isMinPointEnabled: cfg.isMinPointEnabled });
  } catch (e) { console.warn("[Home] config sync fail", e); }

  // 매장명을 못 읽으면 이전에 읽은 이름을 그대로 둔다.
  const storeName = await loadStoreName();
  if (storeName) idleStoreName = storeName;
  idleThemeIndex = await getIdleThemeIndex();
  const [myImages, myIds, myInterval] = await Promise.all([getMyImages(), getMyThemeImageIds(), getMyThemeIntervalSeconds()]);
  idleMyImageUrls = myThemeImageUrls(idleThemeIndex, myImages, myIds);
  idleMyIntervalSeconds = myInterval;
  idleLookupEnabled = await isLookupEnabled();
  if (idleActive) drawIdle();

  // 가격표시 테마도 미리 읽어 둔다 — 카트가 오면 기다리지 않고 맞는 테마로 그린다.
  void refreshPriceDisplayTheme();
}

async function loadStoreName(): Promise<string> {
  try {
    const m = await sdk.app.getMerchant();
    return m?.name ?? "";
  } catch (e) {
    console.warn("[Home] 매장명 조회 실패", e);
    return "";
  }
}

// ─── CAT_REQUEST_NUM (휴대폰만) ──────────

/** 입력 서브뷰 공통 — 취소(X · 무입력)는 캣포스에 FAIL 회신 후 대기화면. */
function cancelToIdle(): void {
  SocketGateway.sendCATFail("입력을 취소하였습니다.");
  void renderIdle();
}

// 번호 입력 [확인] → 번호 회신 → 대기화면. 약관 동의 화면은 띄우지 않는다. 무입력 타이머도 화면이 직접 관리한다.
function renderPhoneInput(): void {
  idleActive = false;

  showPhoneInput({
    header: { kind: "title", text: "휴대폰 번호를 입력하세요" },
    consentSubtitle: CONSENT_SUBTITLE.lookup,
    skipConsent: true,
    caption: PHONE_RELAY_CAPTION,
    inactivitySec: inactivityDuration,
    onSubmit: async (phone) => {
      await SocketGateway.sendCATPhoneNumber(phone);
      void renderIdle();
      return "done";
    },
    onClose: cancelToIdle,
    onTimeout: cancelToIdle,
  });
}

// ─── CAT_REQUEST_CUSTOMER (조회 → 회원코드 응답) ─
// 번호 입력 → 회원 확인 → 고객코드 회신. 약관 동의는 받지 않는다. 미가입은 번호 입력에서 안내(05-1).

function renderCustomerLookup(): void {
  idleActive = false;

  showPhoneInput({
    header: { kind: "title", text: "휴대폰 번호를 입력하세요" },
    consentSubtitle: CONSENT_SUBTITLE.lookup,
    skipConsent: true,
    caption: MEMBER_CHECK_CAPTION,
    inactivitySec: inactivityDuration,
    checkMember: (phone) => checkMember(phone, "조회"),
    onSubmit: async (phone) => {
      const res = await getPointBalance(phone);
      if (!res.success || !res.customer) {
        return res.success === false && !res.notFound ? "server" : "notFound";
      }
      await SocketGateway.sendCATCustomerInfo(phone, res.customer.customerCode ?? "");
      void renderIdle();
      return "done";
    },
    onClose: cancelToIdle,
    onTimeout: cancelToIdle,
  });
}

// ─── 마케팅 수신 동의 요청 (marketing-consent-spec-v2-toss.md) ─
// 캣포스 MARKETING_CONSENT_REQ { phone, customerCode }
//   약관 동의 [동의] → 서버 저장 → 성공: ACK 회신 → 동의 처리 완료 → [확인] 대기화면 (입력 완료 결과 화면 없음)
//                                → 실패 · 응답 시간 초과: FAIL(SAVE_FAILED · SERVER_TIMEOUT) → 대기화면
//   서버 요청 전 종료([동의 안함] · 닫기(X) · 입력 시간 초과) → FAIL(CANCEL) → 대기화면
//   선택 항목만 띄웠을 때의 [동의 안함] 은 띄운 항목을 모두 거부로 저장 → ACK → 동의 처리 완료 (선택 동의 목록 없음)
//   phone 이 "0100" 으로 시작하면 번호 입력부터 (명세 3.5.1). 이때 [동의 안함] 은 번호 입력으로 돌아간다.
//   캣포스 취소(CANCEL) → 대기화면, 응답 없음 (main.ts onCatDisconnect). 저장 중이었어도 회신하지 않는다.
// 단말기 011 — 번호 입력부터. 서버 저장은 하고 단말기로는 아무것도 보내지 않는다.
// 한 요청에 회신은 ACK · FAIL 중 1건이다.
//
// 약관 동의 화면 전에 회원 조회 · 약관 동의 조회로 다시 받아야 할 항목만 띄운다 (consent-plan.ts).
// 이미 모두 동의했으면 약관 동의 없이 동의 처리 완료 — 저장된 선택 동의 항목과 저장된 동의일 중 가장 최근 날짜
// (캣포스 요청이면 저장된 동의로 ACK).

type MarketingSource =
  | { from: "cat"; request: MarketingRequest }
  | { from: "terminal" };

const SAVE_OUTCOME_LABEL: Record<SaveOutcome, string> = {
  saved:   "저장 성공",
  failed:  "저장 실패",
  timeout: "응답 시간 초과(저장 여부 모름)",
};

function renderMarketingConsent(src: MarketingSource): void {
  idleActive = false;
  const seq = ++marketingFlowSeq;
  const cat = src.from === "cat" ? src.request : null;
  // 요청의 번호로 약관 동의부터 시작하는지 (0100 예외 · 단말기는 번호 입력부터)
  const preset = cat?.kind === "consent" ? cat.phone : null;
  let replied = false;

  // 캣포스 요청에만 회신한다. 한 번만.
  const reply = (send: () => Promise<void>): void => {
    if (!cat || replied) return;
    replied = true;
    void send();
  };
  // 서버 요청 전 종료 — FAIL(CANCEL) 후 대기화면. 이미 회신했으면(ACK 뒤 완료 화면) 대기화면만.
  const cancel = (): void => {
    reply(() => SocketGateway.sendCATMarketingFail("CANCEL"));
    void renderIdle();
  };

  // 저장에 쓸 고객코드 — 띄울 항목을 정할 때 함께 정한다 (consent-plan).
  let consentCode: string | undefined;
  // 이미 모두 동의했을 때 회신에 쓸 저장된 동의.
  let skippedState: ConsentState = {};

  showPhoneInput({
    header: { kind: "title", text: "휴대폰 번호를 입력하세요" },
    consentSubtitle: CONSENT_SUBTITLE.marketing,
    consentDone: true,
    inactivitySec: inactivityDuration,
    startAtConsent: preset !== null,
    initialPhone: preset ?? undefined,
    onDecline: preset !== null ? cancel : undefined,
    prepareConsent: async (phone) => {
      // 요청의 번호로 시작한 캣포스 요청만 요청의 고객코드를 쓴다 (0100 예외는 번호를 새로 받았으므로 회원 조회로).
      const plan = await planConsent({
        phone,
        requestCustomerCode: cat?.kind === "consent" ? cat.customerCode : undefined,
      });
      consentCode = plan.customerCode;
      if (plan.shown.length === 0) skippedState = plan.state ?? {};
      return plan.shown;
    },
    // 이미 모두 동의 — 저장 없이 동의 처리 완료 화면 (저장된 동의). 캣포스 요청이면 저장된 동의로 ACK.
    onConsentSkipped: async (phone) => {
      if (seq !== marketingFlowSeq) return { next: "stop" };
      log.status(`[팜포인트·마케팅 동의] 이미 모두 동의 — 저장 없이 완료${cat ? "" : " (단말기 요청 — 회신 없음)"}`);
      if (cat) reply(() => SocketGateway.sendCATMarketingConsent(marketingAckData(phone, cat.customerCode, skippedState)));
      const latest = Object.values(skippedState).map((r) => r?.consentDate ?? "").filter(Boolean).sort().pop() ?? "";
      return {
        next: "continue",
        consentDate: ymdDashed(latest) ?? undefined,
        checks: { ...EMPTY_CHECKS, pharmacyAd: !!skippedState.pharmacyAd?.agreed, cresotyAd: !!skippedState.cresotyAd?.agreed },
      };
    },
    onAgree: async (phone, checks, shown) => {
      let outcome: SaveOutcome = "saved";
      let saved: ConsentState | null = null;
      try {
        saved = await saveTermsConsent({ phone, customerCode: consentCode }, shown, checks);
      } catch (e) {
        outcome = classifySaveError(e);
        console.error("[Home] 마케팅 동의 저장 실패:", e);
        // 서버에 닿지 못한 경우(약국 네트워크)는 올리지 않는다 — 건수만 쌓인다.
        if (outcome === "failed" && !isUnreachable(e)) reportCaughtError("마케팅 동의 · 서버 저장", e);
      }
      if (seq !== marketingFlowSeq) {
        log.status(`[팜포인트·마케팅 동의] ${SAVE_OUTCOME_LABEL[outcome]} — 그 사이 화면이 바뀌어(취소 등) 회신 안 함`);
        return { next: "stop" };
      }
      log.status(`[팜포인트·마케팅 동의] ${SAVE_OUTCOME_LABEL[outcome]}${cat ? "" : " (단말기 요청 — 회신 없음)"}`);
      if (saved) {
        if (cat) reply(() => SocketGateway.sendCATMarketingConsent(marketingAckData(phone, cat.customerCode, saved)));
        // 의사표시일 — 서버가 기록한 날짜 (이번에 저장한 항목은 모두 같은 날).
        return { next: "continue", consentDate: ymdDashed(saved[shown[0]]?.consentDate ?? "") ?? undefined };
      }
      reply(() => SocketGateway.sendCATMarketingFail(outcome === "timeout" ? "SERVER_TIMEOUT" : "SAVE_FAILED"));
      void renderIdle();
      return { next: "stop" };
    },
    // 동의 처리 완료 [확인] → 대기화면 (회신은 이미 했다).
    onSubmit: async () => {
      void renderIdle();
      return "done";
    },
    onClose: cancel,
    onTimeout: cancel,
  });
}

/**
 * 현재 Home 뷰가 대기화면인지. 입력·약관 서브뷰가 떠 있으면 false.
 *
 * Home 은 경로가 "/" 하나인데 대기화면·번호 입력·고객 조회·마케팅 동의를 모두 담고 있어,
 * 경로만으로는 고객이 조작 중인지 알 수 없다. 가격표시기 전환처럼 대기 상태에서만
 * 허용해야 하는 처리에서 이 값을 확인한다.
 */
/** 설정이 바뀌었을 때(앱 시작 시 서버 설정 반영 등) 대기화면 설정을 다시 읽는다. 대기화면이 아니면 다시 그리지 않는다. */
export function reloadIdleConfig(): void {
  void syncIdleConfig();
}

export function isIdleActive(): boolean {
  return idleActive;
}

// ─── 진입점 (라우터 등록용) ────────────

export async function renderHome(): Promise<void> {
  const mode = sessionStorage.getItem(CAT_REQ_KEY);
  sessionStorage.removeItem(CAT_REQ_KEY);

  // 입력 서브뷰로 갈 것이 확정된 시점에 먼저 내려둔다.
  // 아래 await 동안에도 소켓 콜백은 계속 도는데, 그때까지 대기화면으로 보이면
  // 그 사이 도착한 카트가 아직 뜨지도 않은 입력 화면을 가격표시기로 덮어쓴다.
  if (mode) idleActive = false;

  // 입력 서브뷰 무동작 타임아웃 duration = 설정값 (미리 로드, 실패 시 기본 30초 유지).
  try { inactivityDuration = await getInactivityTimeoutSeconds(); }
  catch { /* 기본값 유지 */ }

  if (mode === "CAT_REQUEST_NUM")            renderPhoneInput();
  else if (mode === "CAT_REQUEST_CUSTOMER")  renderCustomerLookup();
  else if (mode === "CAT_MARKETING_CONSENT") {
    const request = pendingMarketingRequest;
    pendingMarketingRequest = null;
    if (request) renderMarketingConsent({ from: "cat", request });
    else void renderIdle();
  }
  else if (mode === "TERMINAL_MARKETING_CONSENT") renderMarketingConsent({ from: "terminal" });
  else                                        void renderIdle();

  // 관리자 설정 화면에서 돌아오면 webview 가 살아있어 render 가 다시 안 돈다.
  // 포그라운드 복귀 시점에 설정을 다시 읽어 반영한다.
  const onVisibility = (): void => {
    if (document.visibilityState === "visible") void syncIdleConfig();
  };
  const onPageShow = (): void => { void syncIdleConfig(); };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", onPageShow);

  onCleanup(() => {
    // 다른 경로로 떠났다 — 늦게 끝난 syncIdleConfig 가 대기화면을 다시 띄우지 않게.
    idleActive = false;
    // 늦게 끝난 마케팅 동의 저장이 회신 · 화면 전환을 하지 않게.
    marketingFlowSeq++;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", onPageShow);
    hideScreen();
  });
}
