/**
 * SerialTransport — Toss Front SDK Serial API 래퍼 (리더기 모드 라우터).
 *
 * 한 시리얼 스트림에 두 종류 전문이 섞여 들어온다:
 *   1) 팜포인트(TRM) 전문 — 우리가 처리 (적립/사용). STX + "XX" + 4자리 ASCII 길이 + "TRM" ...
 *   2) 그 외(KIS 등 결제) 전문 — VAN 모듈로 중계. STX + CmdID(0x31/0x9C…) ...
 *
 * 라우팅 원칙 (토스 SDK VAN 가이드):
 *   - TRM 시그니처(STX + "XX" + 숫자4)로 시작하는 완성 프레임 → onFrame (우리 처리, VAN 미전송)
 *   - TRM 이 아닌 구간(KIS 등)          → onVanForward (바이트·순서 보존 그대로 VAN 중계)
 *
 * chunk 경계가 전문 경계와 달라도 안전하도록 버퍼 기반으로 라우팅한다.
 *   - TRM 선두(STX / STX+X)가 chunk 끝에 걸리면 그 꼬리는 '보류'해 다음 chunk 와 합쳐 재판단
 *     (TRM 선두를 KIS 로 오전송하지 않기 위함)
 *   - 미완성 잔여가 오래 남으면(수신 타임아웃) KIS 잔여로 간주해 VAN 으로 흘려보냄
 */
import { SocketConfig as cfg } from "../socket-config";
import { SocketConstants as C } from "../protocol/socket-constants";
import { StorageKeys } from "../../shared/constants/storage-keys";
import { findPiiByteRanges, maskPiiText } from "../../utils/pii-mask";
import { log } from "../../utils/log";
import { noteTerminalRx, setLinkStatus } from "../../monitoring/link-status";

// 버퍼 상한 — TRM 시그니처를 못 찾고 과다 누적되는 상황 방어.
const MAX_BUFFER_BYTES = 4096;
const RECV_TIMEOUT_MS  = 3000;

const XX = 0x58; // 'X'

export type SerialTransportHandlers = {
  /** 팜포인트(TRM) 완성 프레임 — 우리가 처리. */
  onFrame: (bytes: Uint8Array) => void;
  /** TRM 이 아닌 원본 바이트(KIS 등) — VAN 모듈로 중계. 순서/바이트 보존. */
  onVanForward?: (bytes: Uint8Array) => void;
  onError?: (e: unknown) => void;
};

export type SerialTransport = {
  start(): Promise<void>;
  stop():  Promise<void>;
  send(bytes: Uint8Array | number[]): Promise<void>;
  /** 마지막으로 포트를 연 통신 속도. 아직 열지 않았으면 null. */
  baudRate(): number | null;
};

// 바이트 로그용 — hex / 가독 텍스트 변환 (게이트웨이 브릿지 로그에서 재사용).
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

/**
 * 로그용 hex 덤프 — 휴대폰 번호에 해당하는 바이트를 "**" 로 가린다.
 *
 * 004(사용결과) 같은 전문에는 고객 전화번호가 ASCII 로 들어간다.
 * 프레임 구조(STX·마커·길이·플래그·CMD·FS·ETX·LRC)는 그대로 보여 진단 가치를 유지하면서
 * 개인정보만 제거한다. 로그에 남는 hex 는 전부 이 함수를 거친다.
 */
export function toHexMasked(bytes: Uint8Array): string {
  const ranges = findPiiByteRanges(bytes);
  if (ranges.length === 0) return toHex(bytes);

  const masked = new Set<number>();
  for (const [start, end] of ranges) {
    for (let i = start; i < end; i++) masked.add(i);
  }
  return Array.from(bytes, (b, i) =>
    masked.has(i) ? "**" : b.toString(16).padStart(2, "0").toUpperCase(),
  ).join(" ");
}

/** 두 수신 chunk 가 바이트까지 같은지. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function isDigit(b: number): boolean {
  return b >= 0x30 && b <= 0x39;
}

// ── 연동 상태 로그 ──────────────────────────────
//
// 단말기는 결제할 때 결제모듈 전문을 몰아 보내고, 쉬는 동안에는 아무것도 보내지 않는다.
// (예전에는 수 초마다 폴링이 온다고 보고 '15초 무신호 = 끊김' 으로 판정했으나, 실단말에서
//  결제가 끝나면 신호가 멎는 것이 확인돼 판정을 뗐다. 쉬는 것과 끊긴 것이 구별되지 않는다.)
// 그래서 여기서는 두 가지만 남긴다.
//   1) 신호가 들어오기 시작한 시점과, 받는 동안의 일정 주기 수신량
//   2) 전문 내용 — 직전과 다른 전문일 때만 (같은 전문 반복은 횟수로 접음)
// 마지막으로 받은 시각은 link-status 에 따로 적어 진단에서 결제 시각과 비교한다.

/** 받는 동안 남기는 수신량 로그 주기. */
const LINK_ALIVE_LOG_MS = 60_000;

/**
 * 수신 콜백이 약속한 모양({ data: 바이트 })이 아닐 때, 받은 값을 그대로 풀어 적는다.
 * 바이트 배열은 hex, 글자는 그대로 (휴대폰 번호로 보이는 구간만 가림).
 */
function describeRaw(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return String(v);
  if (v instanceof Uint8Array || v instanceof ArrayBuffer || Array.isArray(v)) {
    const arr = Array.from(v instanceof ArrayBuffer ? new Uint8Array(v) : (v as ArrayLike<unknown>));
    if (arr.every((x) => typeof x === "number" && x >= 0 && x <= 255)) {
      return `bytes(${arr.length}) ${toHexMasked(Uint8Array.from(arr as number[]))}`;
    }
    return `array(${arr.length}) [${arr.map((x) => describeRaw(x, depth + 1)).join(", ")}]`;
  }
  if (typeof v === "string") return `"${maskPiiText(v)}"`;
  if (typeof v === "object" && depth < 2) {
    return `{ ${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${describeRaw(x, depth + 1)}`).join(", ")} }`;
  }
  return `${typeof v}(${maskPiiText(String(v))})`;
}

/** 받은 시각 (시:분:초.밀리초). 로그 뷰어는 초까지만 보여 전문 사이 간격을 알 수 없어 함께 적는다. */
function clockMs(now: number): string {
  const d = new Date(now);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/**
 * 형식이 깨진 팜포인트 전문 — 운영 진단(log.status)에도 남긴다.
 * 같은 줄이 연달아 나오면 접고, 다른 줄이 나올 때 반복 횟수를 함께 남긴다.
 */
function createBrokenTrmLogger(): (reason: string, bytes: Uint8Array) => void {
  let lastLine = "";
  let repeat   = 0;
  return (reason, bytes) => {
    const line =
      `[단말기] 팜포인트 전문 형식 깨짐 → 처리 못 함(결제모듈로 넘어감) — ${reason}` +
      ` · 받은 앞부분: ${trmHeadLabel(bytes)} · 확인 필요: 단말기`;
    if (line === lastLine) { repeat += 1; return; }
    if (repeat > 0) log.status(`[단말기] ↑ 같은 형식 오류 ${repeat}회 더`);
    log.status(line);
    lastLine = line;
    repeat   = 0;
  };
}

/**
 * 팜포인트 전문 머리의 플래그 · CMD (예: "TRM 008"). 본문은 개인정보가 섞일 수 있어 보지 않는다.
 * 머리 = STX(1) + "XX"(2) + 길이(4) + 플래그(3) + CMD(3).
 */
function trmHeadLabel(bytes: Uint8Array): string {
  // 덜 받았으면 "못 받음", 받았는데 글자가 아니면 "읽을 수 없음".
  const ascii = (name: string, from: number, len: number): string => {
    if (bytes.length < from + len) return `${name} 못 받음`;
    let s = "";
    for (let i = from; i < from + len; i++) {
      const b = bytes[i];
      if (b < 0x20 || b > 0x7e) return `${name} 읽을 수 없음`;
      s += String.fromCharCode(b);
    }
    return s;
  };
  return `${ascii("플래그", 7, 3)} ${ascii("CMD", 10, 3)}`;
}

/** 길이 헤더 4자리 (STX + "XX" 다음). 숫자가 아니면 null. */
function readTrmLength(bytes: Uint8Array): number | null {
  if (bytes.length < 7) return null;
  for (let i = 3; i < 7; i++) if (!isDigit(bytes[i])) return null;
  return parseInt(String.fromCharCode(bytes[3], bytes[4], bytes[5], bytes[6]), 10);
}

/**
 * SDK 호출이 응답하지 않고 멈추는 경우가 있어(실단말 sdk.serial.open 무응답 관측),
 * 정리 경로에서는 반드시 시간 제한을 걸어 다음 단계로 넘어간다.
 */
function withTimeout(p: Promise<unknown>, ms: number, label: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const guard = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[serial] ⚠️ ${label} ${ms}ms 초과 — 응답 없음(건너뜀)`);
      resolve();
    }, ms);
  });
  // 먼저 끝난 쪽으로 진행하고, 남은 타이머는 반드시 해제한다(뒤늦은 오탐 경고 방지).
  return Promise.race([Promise.resolve(p).then(() => undefined), guard])
    .finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * 포트를 열 통신 속도. 토스 관리자 '플러그인 설정'에서 고른 값(sdk.storage)이 있으면 그 값,
 * 없거나 읽지 못하면 기본값(SocketConfig.baudRate).
 * 저장소가 응답하지 않으면 포트를 못 여는 일이 없도록 2초 뒤 기본값으로 연다.
 */
async function loadBaudRate(): Promise<number> {
  let saved: unknown;
  try {
    const item = await Promise.race([
      sdk.storage.get({ key: StorageKeys.BAUD_RATE }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    saved = item?.value;
  } catch (e) {
    console.warn("[serial] 통신 속도 설정 읽기 실패 — 기본값 사용", e);
  }
  const n = Number(saved);
  return Number.isInteger(n) && n > 0 ? n : cfg.baudRate;
}

/**
 * TRM 프레임 시그니처(STX + "XX" + 숫자4) 위치를 찾는다.
 *   index    : 시그니처(또는 그 접두)의 시작 STX 위치. 없으면 -1.
 *   complete : 시그니처 7바이트(STX+XX+숫자4)를 버퍼가 다 담고 있으면 true,
 *              chunk 끝에 걸려 접두만 매칭되면 false(→ 더 받아야 판단).
 */
function findTrmSignature(buf: Uint8Array): { index: number; complete: boolean } {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== C.COMM_STX) continue;
    // STX 다음: XX XX d d d d (총 6바이트) 검사
    let matched = true;
    let complete = true;
    for (let k = 0; k < 6; k++) {
      const pos = i + 1 + k;
      if (pos >= buf.length) { complete = false; break; } // 접두만 매칭 — 더 받아야 판단
      const b = buf[pos];
      const ok = k < 2 ? b === XX : isDigit(b);
      if (!ok) { matched = false; break; }
    }
    if (!matched) continue;      // 이 STX 는 TRM 시작 아님(=KIS 데이터 속 0x02) → 다음 후보
    return { index: i, complete };
  }
  return { index: -1, complete: false };
}

export function createSerialTransport({ onFrame, onVanForward, onError }: SerialTransportHandlers): SerialTransport {

  const state = {
    opened:    false,
    // open 을 '시도했는지'. open 이 멈춰 opened 가 false 인 채로도 close 를 태우기 위함.
    attempted: false,
    buffer:    new Uint8Array(0),
    unlisten:  null as (() => void) | null,
    idleTimer: null as ReturnType<typeof setTimeout> | null,
    onUnload:  null as (() => void) | null,
    onResume:  null as (() => void) | null,
    // 페이지가 내려가며 포트를 닫은 상태. 같은 페이지로 돌아오면(pageshow) 다시 연다.
    suspended: false,
    // 이번에 포트를 연 통신 속도. 이 단말은 open 응답이 오지 않아 "open OK" 줄로는 알 수 없어
    // 기동 로그에 따로 남긴다.
    baudRate:  null as number | null,
  };

  // 단말기 신호 상태. 전문 내용과 무관하게 '뭐라도 들어왔는가'만 본다.
  const link = {
    alive:        false,
    rxSinceLog:   0,
    lastAliveLog: 0,
  };

  // 수신 원본 로그 (개발 · build:verbose 빌드에서만).
  // 바로 앞과 똑같은 데이터가 연달아 오면 찍지 않고 세기만 하다가, 다른 데이터가 오면
  // "같은 데이터 N회 더" 한 줄을 남긴다. 결제모듈 주기 신호(예: 02 31 00 00 33)가 로그를 덮지 않게.
  // 비교는 가리기 전 원본 바이트로 한다 (번호만 다른 전문이 같은 것으로 접히지 않게).
  let rxSeq    = 0;
  let lastRxAt = 0;
  let lastRx: Uint8Array | null = null;
  let rxRepeat = 0;
  const logBrokenTrm = createBrokenTrmLogger();

  /** 수신이 있을 때마다 호출. 처음 들어온 시점과 주기 수신량만 남긴다. */
  function noteSignal(): void {
    const now = Date.now();
    link.rxSinceLog += 1;
    noteTerminalRx();

    if (!link.alive) {
      link.alive        = true;
      link.lastAliveLog = now;
      link.rxSinceLog   = 1;
      setLinkStatus("결제단말기", "연결됨");
      log.status("[단말기] 신호 들어옴 — 연결 확인");
    } else if (now - link.lastAliveLog >= LINK_ALIVE_LOG_MS) {
      const sec = Math.round((now - link.lastAliveLog) / 1000);
      log.debug(`[연동] 결제단말기 수신 — 최근 ${sec}초간 ${link.rxSinceLog}건`);
      link.lastAliveLog = now;
      link.rxSinceLog   = 0;
    }
  }


  function appendBuffer(chunk: Uint8Array): void {
    const merged = new Uint8Array(state.buffer.length + chunk.length);
    merged.set(state.buffer, 0);
    merged.set(chunk, state.buffer.length);
    state.buffer = merged;
  }

  function forwardVan(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    // TRM 으로 인식되지 않아 VAN 으로 넘기는 구간. 받은 원본은 수신 로그(<= RX)에 이미 hex 로 남으므로
    // 여기서는 따로 찍지 않는다 (같은 내용이 두 줄씩 쌓여 로그를 읽기 어려웠다).
    try { onVanForward?.(bytes); }
    catch (e) { onError?.(e); }
  }

  // 수신 타임아웃 — 미완성 잔여가 오래 남으면 KIS 잔여로 간주해 VAN 으로 흘려보낸다.
  function scheduleIdleReset(): void {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      if (state.buffer.length > 0) {
        log.debug(`[serial] 수신 타임아웃 — 잔여 (${state.buffer.length} bytes) VAN 중계`);
        // 버퍼 맨 앞이 팜포인트 전문 시작(STX + "XX" …)이면 전문이 중간에 끊긴 것이다.
        if (findTrmSignature(state.buffer).index === 0) {
          const len = readTrmLength(state.buffer);
          logBrokenTrm(
            len !== null
              ? `끝까지 오지 않음(길이 값 ${len} 기준 ${len + 1}바이트 중 ${state.buffer.length}바이트만 받음)`
              : `앞부분만 오고 끊김(${state.buffer.length}바이트)`,
            state.buffer,
          );
        }
        forwardVan(state.buffer);
        state.buffer = new Uint8Array(0);
      }
    }, RECV_TIMEOUT_MS);
  }

  // 버퍼를 스캔하며 TRM 프레임은 onFrame, 나머지(KIS)는 onVanForward 로 라우팅.
  function processBuffer(): void {
    while (state.buffer.length > 0) {
      const buf = state.buffer;

      // 0) 버퍼 상한 초과 — TRM 시그니처 못 찾고 과다 누적 → 마지막 STX 이전은 KIS 로 흘려보냄
      if (buf.length > MAX_BUFFER_BYTES) {
        const lastStx = buf.lastIndexOf(C.COMM_STX);
        if (lastStx > 0) { forwardVan(buf.slice(0, lastStx)); state.buffer = buf.slice(lastStx); continue; }
        forwardVan(buf); state.buffer = new Uint8Array(0); return;
      }

      // 1) TRM 시그니처 탐색
      const sig = findTrmSignature(buf);

      if (sig.index < 0) {
        // TRM 후보 전혀 없음 → 전부 KIS(VAN). 버퍼 비움.
        forwardVan(buf);
        state.buffer = new Uint8Array(0);
        return;
      }

      if (sig.index > 0) {
        // 시그니처 앞부분 = KIS → VAN, 시그니처 위치로 정렬
        forwardVan(buf.slice(0, sig.index));
        state.buffer = buf.slice(sig.index);
        continue;
      }

      // buf[0] = TRM 시그니처 시작
      if (!sig.complete) return; // 시그니처가 chunk 끝에 걸림 → 더 받기(선두 보류)

      // 2) 길이 파싱 [3..6]
      const pktLen = parseInt(
        String.fromCharCode(buf[3], buf[4], buf[5], buf[6]), 10,
      );
      if (!Number.isFinite(pktLen) || pktLen < 11 || pktLen > MAX_BUFFER_BYTES) {
        // 비정상 길이 → 오탐. 이 STX 1바이트를 KIS 로 흘리고 재동기화.
        logBrokenTrm(`길이 값 이상(${String(pktLen).padStart(4, "0")})`, buf);
        forwardVan(buf.slice(0, 1));
        state.buffer = buf.slice(1);
        continue;
      }

      // 3) ETX + LRC 까지 = pktLen + 1
      const frameLen = pktLen + 1;
      if (buf.length < frameLen) return; // 프레임 미완 → 더 받기

      if (buf[pktLen - 1] !== C.COMM_ETX) {
        // ETX 위치 어긋남 → 오탐. 1바이트 흘리고 재동기화.
        logBrokenTrm(`길이 값 ${pktLen}인데 그 위치(${pktLen}번째 바이트)에 ETX 없음`, buf);
        forwardVan(buf.slice(0, 1));
        state.buffer = buf.slice(1);
        continue;
      }

      const frame = buf.slice(0, frameLen);
      state.buffer = buf.slice(frameLen);
      try { onFrame(frame); }
      catch (e) { onError?.(e); }
    }
  }

  /**
   * 페이지 종료 시 포트 반납. 종료 중이라 await 를 걸 수 없으므로 요청만 던진다.
   * (토스 공식 멀티패드 예제와 동일한 방식. WebView 는 beforeunload 가 안 뜨는 경우가 있어 pagehide 도 함께 건다.)
   */
  /**
   * 페이지가 내려갈 때 포트를 반납하고, 같은 페이지로 돌아오면 다시 연다.
   *
   * 내려갈 때 닫지 않으면 포트가 네이티브에 남아 다음 실행의 open 이 무응답이 된다.
   * 그런데 토스 설정(우측 상단 4번 탭)에 다녀오면 이 웹뷰는 새로 뜨지 않고 살아서 돌아온다
   * (pagehide → pageshow). 예전에는 닫기만 하고 다시 열지 않아, 돌아온 뒤로는 단말기 신호를
   * 하나도 받지 못한 채 재시작 전까지 멈춰 있었다. 그래서 닫을 때 표시해 두고 돌아오면 다시 연다.
   *
   * 결제 화면이 위를 덮는 경우처럼 pagehide 없이 가려지기만 한 때는 포트를 건드리지 않는다
   * (그 사이에도 결제 전문을 결제모듈로 넘겨야 한다).
   */
  function registerUnloadClose(): void {
    if (typeof window === "undefined" || state.onUnload) return;
    state.onUnload = () => {
      if (state.suspended) return;
      state.suspended = true;
      try { state.unlisten?.(); } catch { /* noop */ }
      state.unlisten = null;
      try { void sdk.serial.close(); } catch { /* noop */ }
      state.opened    = false;
      state.attempted = false;
      state.buffer    = new Uint8Array(0);
      if (state.idleTimer) { clearTimeout(state.idleTimer); state.idleTimer = null; }
      link.alive = false;
      setLinkStatus("결제단말기", "화면 이탈");
      log.status("[팜포인트] 화면 벗어남 → 시리얼 포트 닫음");
    };
    state.onResume = () => {
      if (!state.suspended || document.visibilityState === "hidden") return;
      state.suspended = false;
      log.status("[팜포인트] 화면 복귀 → 시리얼 포트 다시 엶");
      setLinkStatus("결제단말기", "연결 대기 중");
      start().catch((e) => console.error("[serial] ❌ 화면 복귀 후 다시 열기 실패", e));
    };
    window.addEventListener("beforeunload", state.onUnload);
    window.addEventListener("pagehide",     state.onUnload);
    window.addEventListener("pageshow",     state.onResume);
    document.addEventListener("visibilitychange", state.onResume);
  }

  function unregisterUnloadClose(): void {
    if (typeof window === "undefined" || !state.onUnload) return;
    window.removeEventListener("beforeunload", state.onUnload);
    window.removeEventListener("pagehide",     state.onUnload);
    if (state.onResume) {
      window.removeEventListener("pageshow", state.onResume);
      document.removeEventListener("visibilitychange", state.onResume);
    }
    state.onUnload  = null;
    state.onResume  = null;
    state.suspended = false;
  }

  async function start(): Promise<void> {
    if (state.opened) return;

    // open 이 멈춘 채 페이지가 내려가면 close 가 호출되지 않아 포트가 네이티브에 남는다.
    // 그 상태에서 다음 실행의 open 이 무응답이 되므로, 종료 훅을 open 보다 '먼저' 걸어둔다.
    registerUnloadClose();

    // 이전 인스턴스가 물고 있을 수 있는 포트를 선행 회수. close 자체가 멈출 수 있어 시간 제한을 건다.
    state.attempted = true;
    try {
      await withTimeout(sdk.serial.close(), 2000, "선행 close");
    } catch (e) {
      /* 열린 포트가 없으면 close 가 실패한다 — 정상 경로다 */
    }

    // intercept: true — 수신 전문을 플러그인이 먼저 가로채 팜포인트(TRM)/KIS 로 분기하기 위한 설정.
    // (토스 리더기 모드 필수 파라미터. 이게 없으면 아무 수신도 못 함.)
    //
    // ⚠️ open 을 await 하지 않는다 — 토스 공식 멀티패드 예제와 동일한 방식.
    //    실단말에서 open 의 Promise 가 해소되지 않는 사례가 있어(resolve/reject 둘 다 없음),
    //    await 하면 아래 listen 등록 줄까지 도달하지 못해 수신이 영영 불가능해진다.
    //    포트 자체는 열려 있을 수 있으므로 응답을 기다리지 말고 리스너부터 건다.
    const baudRate = await loadBaudRate();
    state.baudRate = baudRate;
    const openWatchdog = setTimeout(() => {
      log.debug(`[serial] open 응답 대기 생략 — 리스너로 수신 진행 (baudRate=${baudRate})`);
    }, 5000);
    try {
      // 결과는 로그로만 관찰한다(진행을 막지 않음). 동기 throw 도 잡는다.
      Promise.resolve(sdk.serial.open({ baudRate, intercept: true }))
        .then(() => {
          clearTimeout(openWatchdog);
          log.info(`[serial] open OK — baudRate=${baudRate}, intercept=true`);
        })
        .catch((e) => {
          clearTimeout(openWatchdog);
          console.error(`[serial] ❌ open 실패 — baudRate=${baudRate}, intercept=true`, e);
        });
    } catch (e) {
      clearTimeout(openWatchdog);
      console.error("[serial] ❌ open 호출 예외", e);
    }

    // open 응답과 무관하게 즉시 리스너 등록 (예제 방식).
    state.opened = true;
    state.unlisten = sdk.serial.listen((params) => {
      const chunk = params?.data;
      if (!chunk || chunk.length === 0) {
        // 약속한 모양이 아니어도 받은 것은 그대로 남긴다 (처리는 하지 않는다).
        const at = Date.now();
        log.debug(`[serial] <= RX (data 없음 · 처리 안 함) ${clockMs(at)} 받은 값: ${describeRaw(params)}`);
        return;
      }
      const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      // 연동 생존 신호 — 전문 종류와 무관하게 뭐라도 들어오면 연결은 살아있는 것이다.
      noteSignal();
      // 시리얼로 들어온 원본 chunk — TRM/KIS 판별 전 단계. 단말기가 보낸 건 명세 형식과 관계없이 전부
      // 받은 단위 그대로 남긴다. 단, 바로 앞과 똑같은 데이터가 연달아 오면 접는다 (위 rxRepeat).
      // 순번 · 받은 시각(밀리초) · 직전 수신과의 간격을 함께 적어 전문 사이 간격을 볼 수 있게 한다.
      // 순번은 접힌 것도 센다 — #1 다음 #151 이면 그 사이 같은 데이터가 149번 온 것.
      // 길이는 hex 와 헷갈리지 않게 괄호로 분리한다 ("5B" 를 0x5B 로 오독하는 것 방지).
      // 휴대폰 번호로 보이는 구간만 ** 로 가린다 (toHexMasked).
      const rxAt = Date.now();
      rxSeq += 1;
      const gap = lastRxAt ? ` (+${rxAt - lastRxAt}ms)` : "";
      if (lastRx && sameBytes(lastRx, u8)) {
        rxRepeat += 1;
      } else {
        if (rxRepeat > 0) {
          log.debug(`[serial] <= RX ↑ 바로 위와 같은 데이터 ${rxRepeat}회 더 (마지막 ${clockMs(lastRxAt)})`);
        }
        log.debug(`[serial] <= RX #${rxSeq} ${clockMs(rxAt)}${gap} (${u8.length} bytes) ${toHexMasked(u8)}`);
        lastRx   = u8.slice();
        rxRepeat = 0;
      }
      lastRxAt = rxAt;
      try {
        appendBuffer(u8);
        processBuffer(); // TRM → onFrame, KIS → onVanForward
        // 미완성 잔여(TRM 선두 보류분 등)가 있으면 수신 타임아웃 예약, 없으면 해제.
        if (state.buffer.length > 0) scheduleIdleReset();
        else if (state.idleTimer) { clearTimeout(state.idleTimer); state.idleTimer = null; }
      } catch (e) {
        onError?.(e);
      }
    });
  }

  async function stop(): Promise<void> {
    // 종료 · 복귀 훅은 무조건 먼저 뗀다. 페이지가 내려가며 이미 포트를 닫아 둔 상태(suspended)에서
    // 아래 조기 반환으로 훅이 남으면, 버려진 이 인스턴스가 복귀 때 포트를 따로 다시 열어
    // 새 인스턴스와 리스너가 둘이 된다(같은 전문을 결제모듈로 두 번 넘긴다).
    unregisterUnloadClose();
    // opened 가 아니어도 '열기를 시도했다면' 반드시 close 를 태운다.
    // (open 무응답 시 opened 가 false 로 남아, 예전에는 close 가 아예 호출되지 않았다 → 포트 누수)
    if (!state.opened && !state.attempted) return;
    if (state.idleTimer)  { clearTimeout(state.idleTimer);  state.idleTimer  = null; }
    link.alive = false;
    try { state.unlisten?.(); } catch { /* noop */ }
    state.unlisten = null;
    try {
      await withTimeout(sdk.serial.close(), 2000, "close");
      log.info("[serial] close 완료 — 포트 반납");
    } catch (e) {
      console.warn("[serial] close 실패", e);
    } finally {
      state.opened    = false;
      state.attempted = false;
      state.buffer    = new Uint8Array(0);
    }
  }

  async function send(bytes: Uint8Array | number[]): Promise<void> {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    if (!state.opened) {
      console.warn(`[serial] ⚠️ TX 취소 — 포트 미오픈. 폐기 (${u8.length} bytes) ${toHexMasked(u8)}`);
      return;
    }
    try {
      await sdk.serial.write({ data: u8 });
    } catch (e) {
      console.error(`[serial] ❌ TX 실패 (${u8.length} bytes) ${toHexMasked(u8)}`, e);
      throw e;
    }
  }

  return { start, stop, send, baudRate: () => state.baudRate };
}
