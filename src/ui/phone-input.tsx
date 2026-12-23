/**
 * 휴대폰 번호 입력 → 약관 동의 (→ 동의 처리 완료) 화면을 새 디자인으로 띄운다
 * (Template API renderInputPage + 오버레이 대체, Figma 동의 개편 플로우).
 *
 * 화면은 네이버와 같은 PhoneInputView · ConsentView · TermsView · ConsentDoneView · Popups 를 쓴다.
 * 여기서는 토스 흐름에 맞춰 단계 · 입력값 · 체크 상태 · 처리 중 · 결과별 안내 · 무입력 타이머를 관리한다.
 *
 *   번호 입력 [확인]        → (checkMember 가 있으면 회원 확인) → 약관 동의 (매번 모두 해제로 시작)
 *   약관 동의 [동의 안함]    → 번호 입력으로 (취소 회신 없음, 입력 번호 유지). onDecline 이 있으면 그것을 부른다
 *                            선택 항목만 띄웠으면 띄운 항목을 모두 거부로 (onAgree → 다음)
 *   약관 동의 [동의]        → (onAgree 처리를 기다림) → 다음 (만 14세 · 필수가 체크돼야 눌린다)
 *   다음                    → consentDone 이면 동의 처리 완료 화면, [확인] · 자동 닫힘 때 onSubmit (마케팅)
 *                            아니면 바로 onSubmit (적립 — 동의 처리 완료 화면 없음)
 *
 * startAtConsent 면 번호 입력 없이 initialPhone 으로 약관 동의부터 시작한다 (마케팅 동의 요청).
 *
 * prepareConsent 가 있으면 약관 동의 화면 전에 띄울 항목을 정한다 (회원 조회 · 약관 동의 조회).
 *   다시 받아야 할 항목만 띄우고, 하나도 없으면 약관 동의 없이
 *   onConsentSkipped → 다음 (없으면 onSubmit — 적립은 바로 적립). startAtConsent 면 그동안 확인 중 화면.
 *
 * skipConsent 면 약관 동의 · 동의 처리 완료 없이 번호 입력 [확인] → (회원 확인) → 바로 onSubmit.
 * 약관 동의는 적립 · 마케팅 동의 요청에서만 받는다.
 *
 * 회원 확인(checkMember)은 조회 · 사용만 넘긴다. 미등록이면 번호 입력 화면에 "등록된 회원이 없습니다".
 * 서버 호출과 회신은 부르는 쪽(checkMember · onSubmit)이 맡고, 결과만 돌려준다.
 *   done     — 다음 화면으로 넘어갔다 (이 화면은 그대로 둔다. 넘어간 화면이 덮는다)
 *   notFound — 번호 입력으로 돌아가 입력란 아래 "등록된 회원이 없습니다" (번호를 고치면 사라진다)
 *   network  — 네트워크 팝업 (지금 보이는 화면 위, 닫기)
 *   server   — 서버 오류 팝업 (지금 보이는 화면 위, 닫기)
 */
import { useEffect, useRef, useState } from "react";
import PhoneInputView, { type PhoneInputHeader } from "./PhoneInputView";
import ConsentView from "./ConsentView";
import ConsentDoneView from "./ConsentDoneView";
import { resultSeconds } from "./show-result";
import TermsView from "./TermsView";
import {
  ALL_CONSENT_KEYS,
  EMPTY_CHECKS,
  TERMS_DOCS,
  isAllChecked,
  needsAge14,
  phoneInputCaption,
  todayYmd,
  type ConsentChecks,
  type ConsentKey,
} from "./consent-terms";
import { InactivityPopup, NetworkErrorPopup, PointUnavailablePopup, ServerErrorPopup } from "./Popups";
import { showScreen } from "./stage";
import { useInactivity } from "./use-inactivity";
import { reportCaughtError } from "../monitoring/sentry";

export type PhoneSubmitOutcome = "done" | "notFound" | "network" | "server";

/**
 * 약관 동의 [동의] · [동의 안함] · 동의 생략(이미 모두 동의) 처리 결과.
 *   continue — 다음으로 (consentDone 이면 동의 처리 완료 화면, 아니면 onSubmit).
 *              consentDate(YYYY-MM-DD)가 있으면 의사표시일로 쓴다 (서버가 기록한 날짜).
 *              checks 가 있으면 동의 처리 완료 화면의 선택 동의 목록으로 쓴다 (동의 생략 때 저장된 동의).
 *   stop     — 부른 쪽이 다른 화면으로 넘겼으니 그대로 둔다
 */
export type AgreeResult = { next: "continue"; consentDate?: string; checks?: ConsentChecks } | { next: "stop" };

/** 약관 동의 전 회원 확인 결과. member 면 약관 동의로 넘어간다. */
export type MemberCheckOutcome = "member" | Exclude<PhoneSubmitOutcome, "done">;

export type PhoneInputOptions = {
  header: PhoneInputHeader;
  /** 약관 동의 화면 제목 아래 안내 (흐름마다 다르다). */
  consentSubtitle: string;
  /** 적립 흐름 — 번호 입력 화면 안내가 세 줄이 된다 (Figma 04-3). */
  earn?: boolean;
  /** 무입력 대기 시간(초). 마지막 5초는 "대기화면으로 이동합니다" 팝업. 0 이하면 끈다. */
  inactivitySec: number;
  /** 번호 입력 [확인] — 약관 동의 전 회원 확인 (조회 · 사용). 없으면 바로 약관 동의로. */
  checkMember?: (phone: string) => Promise<MemberCheckOutcome>;
  /**
   * 약관 동의를 받지 않는다 — 번호 입력 [확인] → (회원 확인) → 바로 onSubmit.
   * 휴대폰 번호 요청 · 고객 확인 · 조회 · 사용.
   */
  skipConsent?: boolean;
  /** 번호 입력 화면 확인 버튼 위 안내. 없으면 약관 동의 흐름의 기본 문구(phoneInputCaption). */
  caption?: string[];
  /**
   * 약관 동의 화면 전 — 띄울 항목을 정한다 (회원 조회 · 약관 동의 조회). 없으면 전체 항목.
   * 빈 배열이면 약관 동의 없이 onConsentSkipped (없으면 onSubmit).
   */
  prepareConsent?: (phone: string) => Promise<ConsentKey[]>;
  /** 띄울 항목이 없을 때 (이미 모두 동의). 없으면 onSubmit 을 부른다. */
  onConsentSkipped?: (phone: string) => Promise<AgreeResult>;
  /**
   * 약관 동의 뒤 동의 처리 완료 화면을 보인다 (마케팅 수신동의). [확인] 을 누르거나 자동 닫힘 시간이 지나면 onSubmit.
   * 없으면 동의 처리 완료 화면 없이 바로 onSubmit (적립).
   */
  consentDone?: boolean;
  /**
   * 약관 동의 [동의] — 끝날 때까지 [동의] 에 처리 중 표시 (마케팅 동의 요청의 서버 저장 · 회신).
   * shown 은 화면에 띄운 항목 (저장할 항목).
   */
  onAgree?: (phone: string, consent: ConsentChecks, shown: ConsentKey[]) => Promise<AgreeResult>;
  /** 약관 동의 [동의 안함]. 없으면 번호 입력으로 돌아간다. */
  onDecline?: () => void;
  /** 번호 입력 없이 약관 동의부터 시작 (initialPhone 필수). */
  startAtConsent?: boolean;
  /** 처음 보일 번호. 없으면 "010". */
  initialPhone?: string;
  /**
   * 약관 동의 다음 처리 — 입력 번호, 약관 동의 체크 상태, 화면에 띄운 항목을 넘긴다.
   * consentDone 이면 동의 처리 완료 [확인] 때, 아니면 [동의] · [동의 안함] 직후에 부른다.
   * 약관 동의를 받지 않았으면(skipConsent · 띄울 항목 없음) shown 은 빈 배열.
   */
  onSubmit: (phone: string, consent: ConsentChecks, shown: ConsentKey[]) => Promise<PhoneSubmitOutcome>;
  /** 번호 입력 화면의 X 버튼. */
  onClose: () => void;
  /** 무입력으로 시간이 다 됨. */
  onTimeout: () => void;
  /** 진입하자마자 띄울 "포인트를 사용할 수 없어요" 팝업 (결제금액 < 최소 사용 포인트). */
  pointUnavailable?: { payAmount: number; minPoint: number; onConfirm: () => void };
};

const MAX_PHONE = 11;

/** 매장명을 못 받았을 때 "○○약국" 자리에 쓰는 이름 (네이버 기본 매장명과 같다). */
const FALLBACK_STORE_NAME = "약국";

/** 서버에 닿지 못한 실패인지 (연결 불가 · 응답 지연). 네이버 PhoneNumberInput 과 같은 기준. */
export function isUnreachable(e: unknown): boolean {
  const err = e as { code?: string; response?: unknown };
  if (err?.response) return false;
  return err?.code === "ERR_NETWORK" || err?.code === "ECONNABORTED" || err?.code === "ETIMEDOUT";
}

export type PhoneInputHandle = {
  /** 화면 일부만 바꾼다 (예: 적립예상 포인트가 늦게 도착). 입력값 등 화면 상태는 유지된다. */
  update: (patch: Partial<PhoneInputOptions>) => void;
};

let screenSeq = 0;

export function showPhoneInput(opts: PhoneInputOptions): PhoneInputHandle {
  let current = opts;
  // 부를 때마다 새 화면이다. key 가 같으면 React 가 이전 화면의 입력값 · 처리 중 상태를 이어 쓴다.
  const key = ++screenSeq;
  const render = () => showScreen(<PhoneInputScreen key={key} {...current} />);
  render();
  return {
    update: (patch) => {
      current = { ...current, ...patch };
      render();
    },
  };
}

// checking — 번호 입력 없이 시작하는 마케팅 동의 요청이 띄울 항목을 정하는 동안 (prepareConsent).
type Step = "checking" | "input" | "consent" | "done";

function PhoneInputScreen(o: PhoneInputOptions) {
  const atConsent = !!(o.startAtConsent && o.initialPhone);
  const [step, setStep] = useState<Step>(atConsent ? (o.prepareConsent ? "checking" : "consent") : "input");
  const [phone, setPhone] = useState(o.initialPhone ?? "010");
  const [checks, setChecks] = useState<ConsentChecks>(EMPTY_CHECKS);
  // 약관 동의 화면에 띄운 항목 — 다시 받아야 할 항목만 (prepareConsent).
  const [shown, setShown] = useState<ConsentKey[]>([...ALL_CONSENT_KEYS]);
  // 열려 있는 약관 전문. null 이면 약관 동의 화면만 보인다.
  const [terms, setTerms] = useState<ConsentKey | null>(null);
  // 의사표시일 — [동의] 를 누른 날 (서버가 기록한 날짜를 받으면 그 날).
  const [consentDate, setConsentDate] = useState("");
  /** 동의 처리 완료 화면 자동 닫힘까지 초 (결과 화면 대기 시간). */
  const [doneSeconds, setDoneSeconds] = useState(0);
  const [storeName, setStoreName] = useState(FALLBACK_STORE_NAME);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [errorPopup, setErrorPopup] = useState<"network" | "server" | null>(null);
  const [unavailable, setUnavailable] = useState(o.pointUnavailable ?? null);

  // 매장명 — "○○약국" · "[약국명]" 자리에 쓴다. 못 받으면 기본 이름.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const m = await sdk.app.getMerchant();
        if (!cancelled && m?.name) setStoreName(m.name);
      } catch (e) {
        console.warn("[PhoneInput] 매장명 조회 실패", e);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const canConfirm = phone.length === MAX_PHONE && !loading;

  const edit = (next: (p: string) => string) => {
    setNotFound(false);
    setPhone(next);
  };

  // 번호 입력 [확인] → (회원 확인) → 약관 동의. 약관 동의 화면은 매번 모두 해제된 상태로 시작한다.
  const toConsent = async () => {
    if (!canConfirm) return;
    if (o.checkMember) {
      setLoading(true);
      let outcome: MemberCheckOutcome;
      try {
        outcome = await o.checkMember(phone);
      } catch (e) {
        console.error("[PhoneInput] 회원 확인 실패:", e);
        outcome = isUnreachable(e) ? "network" : "server";
        // 서버에 닿지 못한 경우(약국 네트워크)는 올리지 않는다 — 코드 · 서버 문제가 아니고 건수만 쌓인다.
        if (outcome === "server") reportCaughtError("번호 입력 · 회원 확인", e);
      }
      setLoading(false);
      if (outcome === "notFound") {
        setNotFound(true);
        return;
      }
      if (outcome !== "member") {
        setErrorPopup(outcome);
        return;
      }
    }
    if (o.skipConsent) {
      await finish(() => o.onSubmit(phone, checks, []), "동의 처리 완료 · 처리");
      return;
    }
    await beginConsent(phone);
  };

  // 약관 동의 시작 — 띄울 항목을 정한다. 없으면 약관 동의를 건너뛴다.
  const beginConsent = async (ph: string) => {
    let keys: ConsentKey[] = [...ALL_CONSENT_KEYS];
    if (o.prepareConsent) {
      setLoading(true);
      try {
        keys = await o.prepareConsent(ph);
      } catch (e) {
        // 부르는 쪽이 실패를 전체 항목으로 바꿔 돌려준다. 던졌다면 코드 오류 — 안전하게 전체 항목.
        console.error("[PhoneInput] 띄울 항목 확인 실패:", e);
        reportCaughtError("약관 동의 · 띄울 항목 확인", e);
      }
      setLoading(false);
    }
    if (keys.length === 0) {
      const skipped = o.onConsentSkipped;
      if (!skipped) {
        await finish(() => o.onSubmit(ph, EMPTY_CHECKS, []), "약관 동의 생략 · 처리");
        return;
      }
      let res: AgreeResult;
      try {
        res = await skipped(ph);
      } catch (e) {
        // 부르는 쪽이 결과별로 처리하고 던지지 않는다. 던졌다면 코드 오류다.
        console.error("[PhoneInput] 동의 생략 처리 실패:", e);
        reportCaughtError("약관 동의 생략 · 처리", e);
        return;
      }
      if (res.next === "stop") return;
      setShown([]); // 약관 동의를 받지 않았다 — onSubmit 에는 빈 배열
      await afterConsent(res.checks ?? EMPTY_CHECKS, res, "약관 동의 생략 · 처리", []);
      return;
    }
    setShown(keys);
    setChecks(EMPTY_CHECKS);
    setTerms(null);
    setStep("consent");
  };

  // 번호 입력 없이 시작하는 마케팅 동의 요청 — 띄울 항목부터 정한다 (한 번만).
  const checkStarted = useRef(false);
  useEffect(() => {
    if (step !== "checking" || checkStarted.current || !o.initialPhone) return;
    checkStarted.current = true;
    void beginConsent(o.initialPhone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleAll = () => {
    const next = !isAllChecked(checks, shown);
    setChecks((c) => {
      const n = { ...c, age14: needsAge14(shown) ? next : c.age14 };
      for (const k of shown) n[k] = next;
      return n;
    });
  };
  const toggle = (key: keyof ConsentChecks) => setChecks((c) => ({ ...c, [key]: !c[key] }));

  // onAgree (마케팅 동의 요청의 서버 저장 · 회신). 없으면 바로 continue.
  // "stop" 이면 다른 화면이 덮는다 — 처리 중 표시는 그대로 둔다.
  const runAgree = async (c: ConsentChecks): Promise<AgreeResult> => {
    if (!o.onAgree) return { next: "continue" };
    setLoading(true);
    let res: AgreeResult;
    try {
      res = await o.onAgree(phone, c, shown);
    } catch (e) {
      // 부르는 쪽이 결과별로 처리하고 던지지 않는다. 던졌다면 코드 오류다.
      console.error("[PhoneInput] 동의 처리 실패:", e);
      reportCaughtError("약관 동의 · 처리", e);
      res = { next: "stop" };
    }
    if (res.next === "continue") setLoading(false);
    return res;
  };

  // 약관 동의 다음 — consentDone 이면 동의 처리 완료 화면 (c 가 선택 동의 목록), 아니면 바로 onSubmit.
  const afterConsent = async (
    c: ConsentChecks,
    res: { consentDate?: string },
    where: string,
    keys: ConsentKey[] = shown,
  ) => {
    if (!o.consentDone) {
      await finish(() => o.onSubmit(phone, c, keys), where);
      return;
    }
    // 자동 닫힘 — 결과 화면과 같은 설정값(결과 화면 대기 시간).
    setDoneSeconds(await resultSeconds());
    setChecks(c);
    setConsentDate(res.consentDate ?? todayYmd());
    setStep("done");
  };

  const agree = async () => {
    if (loading) return;
    const c = checks;
    const res = await runAgree(c);
    if (res.next === "stop") return;
    await afterConsent(c, res, "약관 동의 · 처리");
  };

  // [동의 안함] — 선택 항목만 띄웠으면 띄운 항목을 모두 거부로 처리하고 다음으로
  // (체크해 둔 항목은 무시). 필수 항목을 띄웠으면 번호 입력으로 (onDecline 이 있으면 그것).
  const decline = async () => {
    if (loading) return;
    if (needsAge14(shown)) {
      if (o.onDecline) o.onDecline();
      else setStep("input");
      return;
    }
    setChecks(EMPTY_CHECKS);
    const res = await runAgree(EMPTY_CHECKS);
    if (res.next === "stop") return;
    await afterConsent(EMPTY_CHECKS, res, "약관 동의 거부 · 처리");
  };

  // 동의 처리 완료 [확인] → 서버 호출 · 회신.
  const submit = () => finish(() => o.onSubmit(phone, checks, shown), "동의 처리 완료 · 처리");

  // 서버 호출 · 회신을 기다려 결과별로 안내한다.
  const finish = async (run: () => Promise<PhoneSubmitOutcome>, where: string) => {
    if (loading) return;
    setLoading(true);
    let outcome: PhoneSubmitOutcome;
    try {
      outcome = await run();
    } catch (e) {
      console.error("[PhoneInput] 처리 실패:", e);
      outcome = isUnreachable(e) ? "network" : "server";
      // 서버에 닿지 못한 경우(약국 네트워크)는 올리지 않는다 — 코드 · 서버 문제가 아니고 건수만 쌓인다.
      if (outcome === "server") reportCaughtError(where, e);
    }
    if (outcome === "done") return; // 다음 화면이 덮는다. 처리 중 표시는 그대로 둔다.
    setLoading(false);
    if (outcome === "notFound") {
      // 번호 입력으로 돌아가 안내한다. 다시 진행하면 동의부터 다시 받는다.
      setStep("input");
      setNotFound(true);
    } else setErrorPopup(outcome);
  };

  // ── 무입력 타이머 ── 화면 어디를 눌러도 처음부터. 처리 중 · 팝업 중에는 멈춘다.
  // 약관 처리 완료 화면은 자체 N초 자동 꺼짐이 있어 무입력 타이머(팝업)를 쓰지 않는다.
  const paused = loading || !!errorPopup || !!unavailable || step === "done";
  const { warnLeft, activity, reset: resetTimer } = useInactivity(o.inactivitySec, paused, o.onTimeout);

  // 오류 · 무입력 팝업은 지금 보이는 단계 위에 뜬다.
  const popups = (
    <>
      {errorPopup === "network" && <NetworkErrorPopup onClose={() => setErrorPopup(null)} />}
      {errorPopup === "server" && <ServerErrorPopup onClose={() => setErrorPopup(null)} />}
      {warnLeft !== null && <InactivityPopup remaining={warnLeft} onContinue={resetTimer} />}
    </>
  );

  return (
    <div className="h-full w-full" onPointerDown={activity}>
      {/* 띄울 항목 확인 중 — 번호 입력 없이 시작하는 마케팅 동의 요청. 무입력 타이머는 멈춘다(loading) */}
      {step === "checking" && (
        <div className="relative flex h-full w-full items-center justify-center bg-white" role="status" aria-label="확인 중">
          <div className="size-[48px] animate-spin rounded-full border-4 border-solid border-ui-primary border-t-transparent" />
          {popups}
        </div>
      )}

      {step === "input" && (
        <PhoneInputView
          header={o.header}
          phone={phone}
          notice={notFound ? "등록된 회원이 없습니다" : null}
          onDigit={(d) => edit((p) => (p.length < MAX_PHONE ? p + d : p))}
          onDelete={() => edit((p) => p.slice(0, -1))}
          onDeleteAll={() => edit(() => "")}
          caption={o.caption ?? phoneInputCaption(!!o.earn)}
          canConfirm={canConfirm}
          loading={loading}
          onConfirm={() => void toConsent()}
          onClose={o.onClose}
        >
          {unavailable && (
            <PointUnavailablePopup
              payAmount={unavailable.payAmount}
              minPoint={unavailable.minPoint}
              onConfirm={() => {
                setUnavailable(null);
                unavailable.onConfirm();
              }}
            />
          )}
          {popups}
        </PhoneInputView>
      )}

      {step === "consent" && (
        <ConsentView
          subtitle={o.consentSubtitle}
          storeName={storeName}
          checks={checks}
          shown={shown}
          onToggleAll={toggleAll}
          onToggle={toggle}
          onOpenTerms={setTerms}
          onAgree={() => void agree()}
          onDecline={() => void decline()}
          loading={loading}
        >
          {terms && (
            <TermsView
              doc={TERMS_DOCS[terms]}
              storeName={storeName}
              checked={checks[terms]}
              onToggle={() => toggle(terms)}
              onBack={() => setTerms(null)}
              onClose={() => setTerms(null)}
            />
          )}
          {popups}
        </ConsentView>
      )}

      {step === "done" && (
        <ConsentDoneView storeName={storeName} checks={checks} date={consentDate} loading={loading} seconds={doneSeconds} onConfirm={submit}>
          {popups}
        </ConsentDoneView>
      )}
    </div>
  );
}
