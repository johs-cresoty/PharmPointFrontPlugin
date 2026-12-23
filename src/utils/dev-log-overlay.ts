/**
 * 실시간 로그 상자 — dev zip(build:verbose) · 개발 서버 전용. 운영 · 제출용 빌드(npm run build)에는 들어가지 않는다.
 *
 * 왜: 실단말에서 inspect 없이 버그를 추적하려고, 콘솔로 남기는 로그를 화면 위 상자에 그대로 보여준다.
 *
 * 운영 빌드에서 빠지는 원리:
 *   맨 아래 `if (__LOG_VERBOSE__) install()` 한 줄만 바깥에 영향을 준다.
 *   npm run build 는 __LOG_VERBOSE__ 를 false 로 바꿔 넣으므로 이 분기와, 분기에서만 쓰는
 *   이 파일의 코드가 번들에서 통째로 빠진다. (빌드 후 dist/index.js 에 "개발 로그" 문구가 없어야 한다)
 *
 * main.ts 의 맨 첫 import 여야 한다:
 *   utils/log.ts 가 불러질 때 console.debug · console.log 를 묶어(bind) 두므로, 그보다 먼저
 *   console 을 감싸야 log.debug · log.info 줄도 상자에 들어온다.
 *   그래서 이 파일은 다른 모듈을 import 하지 않는다 (import 하면 그쪽이 먼저 실행된다).
 *
 * 보이는 내용: 기존 콘솔 로그 그대로. 로그를 만들 때 이미 휴대폰 번호 등을 가렸다(toHexMasked · maskPiiText).
 *
 * 사용법
 *   · 필터: 전체 / API(서버 요청·응답) / 단말기(시리얼로 주고받은 전문 · 처리 판단) / 캣포스(POS 웹소켓) / 경고·오류
 *   · 검색: 고른 필터 안에서 글자가 든 줄만 보이고, 찾은 글자는 노란색으로 칠한다.
 *   · 전문 줄은 hex 아래에 글자 보기(ASCII)를 함께 보인다. 제어문자는 [STX] · [ETX] · [FS] · [ACK] · [NAK] 처럼 이름으로.
 *   · 머리줄을 끌면 상자가 옮겨진다. [크게]/[작게] 로 목록 높이, [접기]/[펴기] 로 목록을 숨긴다.
 *   · 맨 아래를 보고 있을 때만 새 로그를 따라 내려가고, 위로 올려 보는 중이면 [↓ 새 로그 N] 버튼을 띄운다.
 *   · 상자가 덮은 자리는 아래 화면이 눌리지 않는다. 가리면 옮기거나 접는다.
 */

type Level = "log" | "info" | "debug" | "warn" | "error";
type Cat = "api" | "term" | "pos" | "etc";
type Dir = "rx" | "tx" | null;
type Filter = "all" | "api" | "term" | "pos" | "issue";

type Entry = {
  time: string;
  level: Level;
  cat: Cat;
  dir: Dir;
  /** hex 앞부분 (태그 포함 원문) */
  text: string;
  /** 줄 끝의 hex 바이트 (없으면 "") */
  hex: string;
};

/** 화면에 남기는 최대 줄 수. 넘으면 오래된 줄부터 지운다. */
const MAX_ENTRIES = 1000;
/** 한 줄 최대 글자 수 (HTTP 본문은 client.ts 가 이미 800자로 자르고 가린다). */
const MAX_CHARS = 3000;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "api", label: "API" },
  { key: "term", label: "단말기" },
  { key: "pos", label: "캣포스" },
  { key: "issue", label: "경고·오류" },
];

const CAT_STYLE: Record<Cat, { label: string; color: string }> = {
  api:  { label: "API",    color: "#b39ddb" },
  term: { label: "단말기", color: "#4fc3f7" },
  pos:  { label: "캣포스", color: "#81c784" },
  etc:  { label: "앱",     color: "#90a4ae" },
};

const LEVEL_COLOR: Record<Level, string> = {
  debug: "#b0bec5",
  log:   "#eceff1",
  info:  "#eceff1",
  warn:  "#ffd54f",
  error: "#ff6b6b",
};

const API_TAGS  = ["HTTP", "apiClient", "AuthService", "TokenStorage", "PluginSettings", "ApiConfig"];
const TERM_TAGS = ["serial", "단말기", "SocketGateway", "TerminalCodec", "결제모듈", "van"];
const POS_TAGS  = ["WS", "캣포스"];

/** 줄 끝의 hex 바이트 묶음 (3바이트 이상). 가린 바이트는 "**". */
const HEX_TAIL = /\s((?:[0-9A-F]{2}|\*\*)(?: (?:[0-9A-F]{2}|\*\*)){2,})$/;
const CTRL_SYMBOL: Record<number, string> = {
  0x02: "[STX]", 0x03: "[ETX]", 0x06: "[ACK]", 0x15: "[NAK]", 0x1c: "[FS]", 0x1d: "[GS]", 0x1e: "[RS]", 0x1f: "[US]",
};

function install(): void {
  const entries: Entry[] = [];
  let filter: Filter = "all";
  let query = "";
  let collapsed = false;
  let tall = false;
  let unseen = 0;
  let renderQueued = false;

  let box: HTMLDivElement | null = null;
  let titleLabel: HTMLSpanElement | null = null;
  let toggleBtn: HTMLButtonElement | null = null;
  let sizeBtn: HTMLButtonElement | null = null;
  let controls: HTMLDivElement | null = null;
  let searchInput: HTMLInputElement | null = null;
  let countLabel: HTMLSpanElement | null = null;
  let listWrap: HTMLDivElement | null = null;
  let list: HTMLDivElement | null = null;
  let jumpBtn: HTMLButtonElement | null = null;
  const chips = new Map<Filter, HTMLButtonElement>();

  // ─── 분류 ─────────────────────────────────────────

  function stamp(): string {
    const d = new Date();
    const p = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  }

  function categorize(text: string): Cat {
    const tag = /^\[([^\]]{1,30})\]/.exec(text)?.[1] ?? "";
    if (API_TAGS.includes(tag)) return "api";
    if (POS_TAGS.includes(tag)) return "pos";
    if (tag === "SocketGateway" && /websocket|캣포스|CAT 응답|=> CAT/i.test(text)) return "pos";
    if (TERM_TAGS.includes(tag)) return "term";
    if (tag === "연동") return text.includes("캣포스") ? "pos" : text.includes("결제단말기") ? "term" : "etc";
    return "etc";
  }

  function direction(text: string): Dir {
    if (/<= RX|수신 ←|\[HTTP\] ←/.test(text)) return "rx";
    if (/=> |송신 →|\[HTTP\] →/.test(text)) return "tx";
    return null;
  }

  function stringify(a: unknown): string {
    if (typeof a === "string") return a;
    if (a instanceof Error) return `${a.name}: ${a.message}`;
    try {
      const s = JSON.stringify(a);
      return s === undefined ? String(a) : s;
    } catch {
      return String(a);
    }
  }

  /** hex 를 글자로 — 제어문자는 [이름], 보이지 않는 바이트는 "·", 가린 바이트는 "*". */
  function asciiOf(hex: string): string {
    return hex.split(" ").map((h) => {
      if (h === "**") return "*";
      const b = parseInt(h, 16);
      if (CTRL_SYMBOL[b]) return CTRL_SYMBOL[b];
      return b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·";
    }).join("");
  }

  // ─── 상자 만들기 ───────────────────────────────────

  function makeButton(label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = [
      "padding:4px 10px", "border:1px solid #ffd54f", "border-radius:6px",
      "background:transparent", "color:#ffd54f", "font:inherit", "cursor:pointer", "white-space:nowrap",
    ].join(";");
    b.addEventListener("pointerdown", (e) => e.stopPropagation()); // 버튼 누름은 끌기로 보지 않는다
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function ensureBox(): void {
    if (box || !document.body) return;
    box = document.createElement("div");
    box.style.cssText = [
      "position:fixed", "left:8px", "bottom:8px", "z-index:2147483647",
      "width:min(640px, calc(100vw - 16px))", "box-sizing:border-box",
      "display:flex", "flex-direction:column", "gap:6px",
      "padding:8px", "border-radius:8px",
      "background:rgba(17,20,24,0.94)", "color:#eceff1",
      "box-shadow:0 4px 16px rgba(0,0,0,0.4)",
      "font:12px/1.45 ui-monospace, Menlo, Consolas, monospace",
    ].join(";");
    // 상자 안 조작이 아래 앱 화면(길게 누르기 · 무입력 타이머 등)으로 새지 않게
    for (const ev of ["pointerdown", "pointerup", "click", "touchstart"]) {
      box.addEventListener(ev, (e) => e.stopPropagation());
    }

    // 머리줄 — 제목(끌기 손잡이) + 지우기 + 크게/작게 + 접기/펴기
    const head = document.createElement("div");
    head.style.cssText = [
      "display:flex", "align-items:center", "gap:6px", "color:#ffd54f",
      "touch-action:none", "cursor:move", "user-select:none", "-webkit-user-select:none",
    ].join(";");
    titleLabel = document.createElement("span");
    titleLabel.style.cssText = "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:bold";
    head.appendChild(titleLabel);
    head.appendChild(makeButton("지우기", clearEntries));
    sizeBtn = makeButton("크게", () => {
      tall = !tall;
      scheduleRender(true);
    });
    head.appendChild(sizeBtn);
    toggleBtn = makeButton("접기", () => {
      collapsed = !collapsed;
      scheduleRender(true);
    });
    head.appendChild(toggleBtn);
    enableDrag(head);

    // 필터 + 검색
    controls = document.createElement("div");
    controls.style.cssText = "display:flex;flex-direction:column;gap:6px";
    const chipRow = document.createElement("div");
    chipRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";
    for (const f of FILTERS) {
      const chip = makeButton(f.label, () => {
        filter = f.key;
        scheduleRender(true);
      });
      chips.set(f.key, chip);
      chipRow.appendChild(chip);
    }
    const searchRow = document.createElement("div");
    searchRow.style.cssText = "display:flex;align-items:center;gap:6px";
    searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.placeholder = "검색 (예: RX, TRM 008, settings, 401)";
    searchInput.autocomplete = "off";
    searchInput.spellcheck = false;
    searchInput.style.cssText = [
      "flex:1", "min-width:0", "padding:5px 8px", "border:1px solid #546e7a", "border-radius:6px",
      "background:#263238", "color:#eceff1", "font:inherit", "outline:none",
    ].join(";");
    searchInput.addEventListener("input", () => {
      query = searchInput?.value.trim() ?? "";
      scheduleRender(true);
    });
    countLabel = document.createElement("span");
    countLabel.style.cssText = "color:#90a4ae;white-space:nowrap";
    searchRow.appendChild(searchInput);
    searchRow.appendChild(countLabel);
    controls.appendChild(chipRow);
    controls.appendChild(searchRow);

    // 로그 목록
    listWrap = document.createElement("div");
    listWrap.style.cssText = "position:relative";
    list = document.createElement("div");
    list.style.cssText = [
      "overflow-y:auto", "overscroll-behavior:contain", "-webkit-overflow-scrolling:touch",
      "touch-action:pan-y", "border-top:1px solid #37474f",
    ].join(";");
    list.addEventListener("scroll", () => {
      if (isAtBottom() && unseen) {
        unseen = 0;
        updateJump();
      }
    });
    jumpBtn = makeButton("", () => {
      scrollToBottom();
      unseen = 0;
      updateJump();
    });
    jumpBtn.style.cssText += ";position:absolute;right:8px;bottom:8px;background:#ffd54f;color:#111;display:none";
    listWrap.appendChild(list);
    listWrap.appendChild(jumpBtn);

    box.appendChild(head);
    box.appendChild(controls);
    box.appendChild(listWrap);
    document.body.appendChild(box);
  }

  /** 머리줄을 끌면 상자를 옮긴다. 화면 밖으로는 나가지 않게 막는다. */
  function enableDrag(handle: HTMLElement): void {
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;
    let dragging = false;
    handle.addEventListener("pointerdown", (e) => {
      if (!box) return;
      const r = box.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = r.left;
      startTop = r.top;
      dragging = true;
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.bottom = "auto";
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener("pointermove", (e) => {
      if (!dragging || !box) return;
      const maxLeft = Math.max(0, window.innerWidth - box.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - box.offsetHeight);
      box.style.left = `${Math.min(maxLeft, Math.max(0, startLeft + e.clientX - startX))}px`;
      box.style.top = `${Math.min(maxTop, Math.max(0, startTop + e.clientY - startY))}px`;
      e.preventDefault();
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  // ─── 그리기 ───────────────────────────────────────

  function isAtBottom(): boolean {
    if (!list) return true;
    return list.scrollTop + list.clientHeight >= list.scrollHeight - 24;
  }

  function scrollToBottom(): void {
    if (list) list.scrollTop = list.scrollHeight;
  }

  function updateJump(): void {
    if (!jumpBtn) return;
    jumpBtn.style.display = unseen > 0 && !collapsed ? "block" : "none";
    jumpBtn.textContent = `↓ 새 로그 ${unseen}`;
  }

  /** text 를 query 기준으로 나눠 찾은 부분만 칠해서 붙인다 (innerHTML 을 쓰지 않는다). */
  function appendHighlighted(parent: HTMLElement, text: string): void {
    if (!query) {
      parent.appendChild(document.createTextNode(text));
      return;
    }
    const lower = text.toLowerCase();
    const q = query.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(q, from);
      if (at < 0) break;
      if (at > from) parent.appendChild(document.createTextNode(text.slice(from, at)));
      const mark = document.createElement("mark");
      mark.style.cssText = "background:#ffd54f;color:#111;border-radius:2px";
      mark.textContent = text.slice(at, at + q.length);
      parent.appendChild(mark);
      from = at + q.length;
    }
    if (from < text.length) parent.appendChild(document.createTextNode(text.slice(from)));
  }

  function inFilter(e: Entry, f: Filter): boolean {
    if (f === "all") return true;
    if (f === "issue") return e.level === "warn" || e.level === "error";
    return e.cat === f;
  }

  function matches(e: Entry): boolean {
    if (!inFilter(e, filter)) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    return e.text.toLowerCase().includes(q) || e.hex.toLowerCase().includes(q);
  }

  function badge(text: string, color: string, solid = false): HTMLSpanElement {
    const s = document.createElement("span");
    s.style.cssText = solid
      ? `padding:0 5px;border-radius:4px;background:${color};color:#111;font-weight:bold`
      : `color:${color};font-weight:bold`;
    s.textContent = text;
    return s;
  }

  function renderEntry(e: Entry): HTMLDivElement {
    const cat = CAT_STYLE[e.cat];
    const issue = e.level === "warn" || e.level === "error";
    const row = document.createElement("div");
    row.style.cssText = [
      "padding:5px 4px 5px 8px", "border-bottom:1px solid #263238",
      `border-left:3px solid ${issue ? LEVEL_COLOR[e.level] : cat.color}`,
      "white-space:pre-wrap", "word-break:break-all",
    ].join(";");

    const meta = document.createElement("div");
    meta.style.cssText = "display:flex;gap:6px;align-items:baseline;flex-wrap:wrap";
    const time = document.createElement("span");
    time.style.cssText = "color:#78909c";
    time.textContent = e.time;
    meta.appendChild(time);
    meta.appendChild(badge(cat.label, cat.color));
    if (e.dir === "rx") meta.appendChild(badge("받음", "#4fc3f7", true));
    if (e.dir === "tx") meta.appendChild(badge("보냄", "#81c784", true));
    if (e.level === "warn") meta.appendChild(badge("경고", LEVEL_COLOR.warn, true));
    if (e.level === "error") meta.appendChild(badge("오류", LEVEL_COLOR.error, true));
    row.appendChild(meta);

    const text = document.createElement("div");
    text.style.cssText = `color:${LEVEL_COLOR[e.level]}`;
    appendHighlighted(text, e.text);
    row.appendChild(text);

    if (e.hex) {
      const block = document.createElement("div");
      block.style.cssText = [
        "margin-top:3px", "padding:4px 6px", "border-radius:4px",
        "background:#1c2329", "color:#b0bec5",
      ].join(";");
      const hexLine = document.createElement("div");
      appendHighlighted(hexLine, e.hex);
      const asciiLine = document.createElement("div");
      asciiLine.style.cssText = "margin-top:2px;color:#80cbc4";
      asciiLine.textContent = `글자: ${asciiOf(e.hex)}`;
      block.appendChild(hexLine);
      block.appendChild(asciiLine);
      row.appendChild(block);
    }
    return row;
  }

  function render(forceBottom = false): void {
    renderQueued = false;
    ensureBox();
    if (!box || !list || !listWrap) return;

    if (titleLabel) titleLabel.textContent = `개발 로그 (dev 전용) · ${entries.length}줄`;
    if (toggleBtn) toggleBtn.textContent = collapsed ? "펴기" : "접기";
    if (sizeBtn) {
      sizeBtn.textContent = tall ? "작게" : "크게";
      sizeBtn.style.display = collapsed ? "none" : "";
    }
    if (controls) controls.style.display = collapsed ? "none" : "flex";
    listWrap.style.display = collapsed ? "none" : "block";
    list.style.maxHeight = tall ? "70vh" : "32vh";
    for (const f of FILTERS) {
      const chip = chips.get(f.key);
      if (!chip) continue;
      const on = f.key === filter;
      const n = f.key === "all" ? entries.length : entries.filter((e) => inFilter(e, f.key)).length;
      chip.textContent = `${f.label} ${n}`;
      chip.style.background = on ? "#ffd54f" : "transparent";
      chip.style.color = on ? "#111" : "#ffd54f";
    }
    if (collapsed) {
      updateJump();
      return;
    }

    const stick = forceBottom || isAtBottom();
    const shown = entries.filter(matches);
    const frag = document.createDocumentFragment();
    if (shown.length === 0) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding:8px 4px;color:#78909c";
      empty.textContent = entries.length === 0 ? "(로그 없음)" : "(이 조건에 맞는 로그 없음)";
      frag.appendChild(empty);
    } else {
      for (const e of shown) frag.appendChild(renderEntry(e));
    }
    list.replaceChildren(frag);
    if (countLabel) countLabel.textContent = query || filter !== "all" ? `${shown.length}줄` : "";

    if (stick) {
      scrollToBottom();
      unseen = 0;
    }
    updateJump();
  }

  /** 로그가 몰려 와도 한 프레임에 한 번만 그린다. */
  function scheduleRender(forceBottom = false): void {
    if (forceBottom) {
      render(true);
      return;
    }
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => render());
  }

  function clearEntries(): void {
    entries.length = 0;
    unseen = 0;
    scheduleRender(true);
  }

  // ─── 로그 가로채기 ─────────────────────────────────

  function capture(level: Level, args: unknown[]): void {
    if (args.length === 0) return;
    let line = args.map(stringify).join(" ");
    if (line.length > MAX_CHARS) line = `${line.slice(0, MAX_CHARS)}…`;
    const m = HEX_TAIL.exec(line);
    const text = m ? line.slice(0, m.index) : line;
    const hex = m ? m[1] : "";
    const entry: Entry = { time: stamp(), level, cat: categorize(line), dir: direction(line), text, hex };
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    if (box && !collapsed && matches(entry) && !isAtBottom()) unseen++;
    scheduleRender();
  }

  for (const level of ["log", "info", "debug", "warn", "error"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      try { capture(level, args); } catch { /* 로그 상자 실패는 앱에 영향 주지 않는다 */ }
    };
  }
  if (document.body) render(true);
  else window.addEventListener("DOMContentLoaded", () => render(true), { once: true });
}

if (__LOG_VERBOSE__) install();
