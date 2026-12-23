/**
 * AppSession — 소켓 이벤트 → 화면 라우팅 결정 (Android AppViewModel.handleSocketEvent 대응).
 *
 * 역할:
 *   1. SocketGateway 이벤트 구독 → TransactionParser 로 파싱
 *   2. 화면 진입 args 를 만들어 상위 라우터 콜백에 전달
 *   3. 적립 활성/최소 사용 포인트 설정 참조해서 필터링
 *
 * 앱 lifecycle 에 하나로 붙어 SocketGateway 도 함께 관리 (SPA 전환 후 세션 유지).
 */
import { SocketGateway } from "../../pos/socket-gateway";
import { SocketEvent } from "../../pos/socket-events";
import { log } from "../../utils/log";
import {
  parseCatComplex,
  parseCatSingle,
  parseCatUsePoint,
  parseTerminalComplex,
  parseTerminalSingle,
  parseTerminalUsePoint,
  type TransactionData,
} from "../../pos/protocol/transaction-parser";
import { getPointSaveSetting } from "../point-settings/point-settings.service";
import { PointUseSource } from "../point-use/point-use.service";
import type {
  CatEventPayload,
  TerminalEventPayload,
  TerminalBarcodePayload,
  TerminalCartPayload,
} from "../../pos/socket-gateway";
import type { BarcodeDisplayData } from "../../pos/protocol/terminal-codec";
import { parseCartData, type CartData } from "../../pos/cart-types";
import { describeInvalidRequest, parseMarketingRequest, type MarketingRequest } from "../../pos/protocol/marketing-consent";

// ─── 화면 라우팅 콜백 타입 ───────────────────

export type NavigateSavePointArgs = {
  source:      "TERMINAL" | "CAT";
  paymentType: "SINGLE" | "MULTIPLE";
  transactionData: TransactionData;
};

export type NavigateLookupArgs = {
  source: "TERMINAL" | "CAT";
  transactionData: TransactionData;
};

export type NavigateUsePointArgs = {
  source:    "CAT_WITH_CUSTOMER";
  balance:   number;
  payAmount: number;
  minPoint:  number;
  isMinPointEnabled: boolean;
};

export type NavigateCatRequestArgs =
  | { mode: "CAT_REQUEST_NUM" | "CAT_REQUEST_CUSTOMER" }
  /** 캣포스 MARKETING_CONSENT_REQ — 검사를 통과한 요청 (phone · customerCode). */
  | { mode: "CAT_MARKETING_CONSENT"; request: MarketingRequest }
  /** 단말기 011 — 번호 없음, 응답 없음. */
  | { mode: "TERMINAL_MARKETING_CONSENT" };

export type AppSessionHandlers = {
  onNavigateToSavePoint?:  (args: NavigateSavePointArgs) => void;
  onNavigateToLookup?:     (args: NavigateLookupArgs) => void;
  onNavigateToUsePoint?:   (args: NavigateUsePointArgs) => void;
  onNavigateToCatRequest?: (args: NavigateCatRequestArgs) => void;
  onCatDisconnect?:        () => void;
  /**
   * CART_UPDATE · 단말기 007 — 첫 수신 시 가격표시기 진입, 이후 실시간 갱신.
   * source 는 진단 기록에 남길 출처 — "캣포스" 또는 "단말기 0012"(장바구니 번호).
   */
  onCartUpdate?:           (cart: CartData, source: string) => void;
  /** CART_CLEAR · 단말기 008 — 결제 개시 직전. 대기화면으로 복귀. source 는 "캣포스" 또는 "단말기". */
  onCartClear?:            (source: string) => void;
  /** TRM 005 — 바코드 표시 요청. 화면 진입 후 006 회신은 세션이 담당. */
  onBarcodeDisplay?:       (barcode: BarcodeDisplayData) => void;
  /** TRM 999 — 화면 미노출 요청. 단말기 유래 화면만 닫는다. */
  onTerminalHideScreen?:   () => void;
};

// ─── 세션 상태 ───────────────────────────────

let started = false;
let unsubscribes: Array<() => void> = [];

/** 현재 적립 활성 (PointSettingsService 결과 캐시). 미설정 시 true. */
let isSaveEnabled = true;
let minPoint = 0;
let isMinPointEnabled = false;

/** 외부에서 최소 사용 포인트 등 설정 주입 (Home 등에서 AppConfigService 값 전달). */
export function setConfig(cfg: { isSave?: boolean; minPoint?: number; isMinPointEnabled?: boolean }): void {
  if (typeof cfg.isSave === "boolean") isSaveEnabled = cfg.isSave;
  if (Number.isFinite(cfg.minPoint))   minPoint = cfg.minPoint!;
  if (typeof cfg.isMinPointEnabled === "boolean") isMinPointEnabled = cfg.isMinPointEnabled;
}

/** 서버에서 적립 활성 여부 조회 후 세션에 반영. */
export async function refreshConfig(): Promise<void> {
  try {
    const save = await getPointSaveSetting();
    if (save.success) isSaveEnabled = save.isSave;
  } catch (e) {
    console.warn("[AppSession] getPointSaveSetting fail", e);
  }
}

/**
 * 단말기 적립 요청(001 · 002)을 화면 없이 넘길지. 넘길 때는 이유를 남긴다.
 *
 * 조건은 안드로이드 앱과 같다. 예전에는 조용히 넘겨서, 진단에는 '받았는데 반응이 없다' 로만 보였다.
 */
function skipTerminalEarn(isAfterUse: boolean, otc: number): boolean {
  const reason =
    isAfterUse     ? "포인트를 쓰고 결제한 건이라 적립 대상 아님(포인트사용여부 1)" :
    !isSaveEnabled ? "매장 적립 설정이 꺼져 있음" :
    otc === 0      ? "적립 대상 금액(OTC)이 0원" :
    null;
  if (reason) log.status(`[팜포인트·적립] 화면 안 띄움 — ${reason}`);
  return reason !== null;
}

// ─── 이벤트 등록 ─────────────────────────────

export function start(handlers: AppSessionHandlers = {}): void {
  if (started) return;
  started = true;

  const E = SocketEvent;
  const reg = (
    event: string,
    fn: (payload: CatEventPayload | TerminalEventPayload | TerminalBarcodePayload | TerminalCartPayload) => void,
  ) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    unsubscribes.push(SocketGateway.on(event as any, fn));
  };

  // ── TERMINAL ─────────────────────────────

  reg(E.TerminalEarnPointSingle, (payload) => {
    const { fields } = payload as TerminalEventPayload;
    const isAfterUse = (fields[7] ?? "0") === "1";
    const otc = parseInt(fields[5] ?? "0", 10) || 0;
    if (skipTerminalEarn(isAfterUse, otc)) return;

    const td = parseTerminalSingle(fields);
    handlers.onNavigateToSavePoint?.({
      source: PointUseSource.TERMINAL, paymentType: "SINGLE", transactionData: td,
    });
  });

  reg(E.TerminalEarnPointComplex, (payload) => {
    const { fields } = payload as TerminalEventPayload;
    const isAfterUse = (fields[7] ?? "0") === "1";
    const otc = parseInt(fields[5] ?? "0", 10) || 0;
    if (skipTerminalEarn(isAfterUse, otc)) return;

    const td = parseTerminalComplex(fields);
    handlers.onNavigateToSavePoint?.({
      source: PointUseSource.TERMINAL, paymentType: "MULTIPLE", transactionData: td,
    });
  });

  reg(E.TerminalUsePoint, (payload) => {
    const { fields } = payload as TerminalEventPayload;
    const td = parseTerminalUsePoint(fields);
    handlers.onNavigateToLookup?.({
      source: PointUseSource.TERMINAL, transactionData: td,
    });
  });

  // 005 — 바코드 표시 요청. 명세상 수신 즉시 006 회신.
  reg(E.TerminalBarcodeDisplay, (payload) => {
    const { barcode } = payload as TerminalBarcodePayload;
    handlers.onBarcodeDisplay?.(barcode);
    SocketGateway.sendTerminalBarcodeAck("0000");
  });

  // 999 — 화면 미노출 요청. 응답 전문은 없다(게이트웨이 자동 ACK 로 끝).
  // 011 — 마케팅 수신 동의 요청. 휴대폰 번호 입력부터. 응답 전문은 없다(게이트웨이 자동 ACK 로 끝).
  reg(E.TerminalMarketingConsent, () => {
    handlers.onNavigateToCatRequest?.({ mode: "TERMINAL_MARKETING_CONSENT" });
  });

  reg(E.TerminalHideScreen, () => {
    handlers.onTerminalHideScreen?.();
  });

  // 007 · 008 — 단말기 가격표시기. 응답 전문은 없다(게이트웨이 자동 ACK 로 끝).
  // 화면 처리는 캣포스 CART_UPDATE · CART_CLEAR 와 같다.
  reg(E.TerminalCartUpdate, (payload) => {
    const { cart, cartNo } = payload as TerminalCartPayload;
    handlers.onCartUpdate?.(cart, `단말기 ${cartNo}`);
  });

  reg(E.TerminalCartClear, () => {
    handlers.onCartClear?.("단말기");
  });

  // ── CAT ──────────────────────────────────

  reg(E.CatConnect, () => {
    // Android AppViewModel.sendCatConnectAck: CONNECT_ACK 회신
    SocketGateway.sendCATOk();
  });

  reg(E.CatRequestNum, () => {
    handlers.onNavigateToCatRequest?.({ mode: "CAT_REQUEST_NUM" });
  });

  reg(E.CatRequestCustomer, () => {
    handlers.onNavigateToCatRequest?.({ mode: "CAT_REQUEST_CUSTOMER" });
  });

  // phone · customerCode 가 명세에 맞지 않는 요청은 화면 없이 FAIL(CANCEL) — 캣포스가 응답을 기다리며 멈추지 않게.
  reg(E.CatMarketingConsent, (payload) => {
    const { data } = payload as CatEventPayload;
    const request = parseMarketingRequest(data);
    if (!request) {
      log.status(`[팜포인트·마케팅 동의] 화면 안 띄움 — 요청 형식 오류(${describeInvalidRequest(data)}) → 취소 회신 · 확인 필요: 캣포스`);
      void SocketGateway.sendCATMarketingFail("CANCEL");
      return;
    }
    handlers.onNavigateToCatRequest?.({ mode: "CAT_MARKETING_CONSENT", request });
  });

  reg(E.CatDisconnect, () => {
    handlers.onCatDisconnect?.();
  });

  reg(E.CatEarnPointSingle, (payload) => {
    const { data } = payload as CatEventPayload;
    const td = parseCatSingle(data);
    handlers.onNavigateToSavePoint?.({
      source: PointUseSource.CAT, paymentType: "SINGLE", transactionData: td,
    });
  });

  reg(E.CatEarnPointComplex, (payload) => {
    const { data } = payload as CatEventPayload;
    const td = parseCatComplex(data);
    handlers.onNavigateToSavePoint?.({
      source: PointUseSource.CAT, paymentType: "MULTIPLE", transactionData: td,
    });
  });

  reg(E.CatUsePointNoCustomer, (payload) => {
    const { data } = payload as CatEventPayload;
    const td = parseCatUsePoint(data);
    handlers.onNavigateToLookup?.({
      source: PointUseSource.CAT, transactionData: td,
    });
  });

  reg(E.CatUsePointWithCustomer, (payload) => {
    const { data } = payload as CatEventPayload;
    const balance   = parseInt(String(data.balance   ?? "0"), 10) || 0;
    const payAmount = parseInt(String(data.payAmount ?? "0"), 10) || 0;
    handlers.onNavigateToUsePoint?.({
      source: PointUseSource.CAT_WITH_CUSTOMER,
      balance, payAmount, minPoint, isMinPointEnabled,
    });
  });

  // ── 고객 가격표시기 ─────────────────────────
  reg(E.CatCartUpdate, (payload) => {
    const { data } = payload as CatEventPayload;
    const cart = parseCartData(data);
    handlers.onCartUpdate?.(cart, "캣포스");
  });

  reg(E.CatCartClear, () => {
    handlers.onCartClear?.("캣포스");
  });

  SocketGateway.start().catch((e) => console.error("[AppSession] socket start fail", e));
  void refreshConfig();
}

export async function stop(): Promise<void> {
  if (!started) return;
  unsubscribes.forEach((off) => { try { off(); } catch { /* noop */ } });
  unsubscribes = [];
  started = false;
  await SocketGateway.stop();
}
