import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";

// 대기화면 — 배경 테마 + 매장명 + [포인트 조회].
//
// 디자인: Figma「커넥트_고객화면_디자인」 01-1 ~ 01-5 (테마 A ~ E).
// 네이버(PharmPointFrontPlugin-Naver)와 토스(PharmPointFrontPlugin)가 같은 파일을 쓴다.
// 고칠 때는 두 저장소의 src/ui/IdleView.tsx 를 함께 고친다.
//
// 버튼은 아래 여백 80, 매장명은 버튼 바로 위(테마A 기준 y=560, 80px).
// 매장명은 한 줄로 두고, 길면 화면 폭(좌우 24)에 들어올 때까지 글자를 줄인다.
// 매장명이 작아져도 버튼과의 간격은 그대로라 아래쪽에 붙어 있다.

/** 매장명 최대 크기 — Figma 80px. */
const STORE_NAME_MAX_PX = 80;
const STORE_NAME_MIN_PX = 12;

export type IdleViewProps = {
  /** 배경 이미지 경로. images 를 주면 쓰지 않는다. */
  image: string;
  /**
   * MY 테마 사진 (Figma 261221 01-6). 고른 순서대로 intervalSeconds 마다 다음 사진으로 바로 바뀌고,
   * 마지막 다음은 1번. 1장이면 고정. 비우면 image 를 쓴다.
   * 불러오지 못한 사진은 순서에서 빼고, 모두 못 불러오면 image(기본 테마)로 보인다.
   * 실패 기록은 화면이 새로 그려지거나(다시 진입) 사진 목록이 바뀌면 지우고 다시 불러온다.
   */
  images?: string[];
  /** MY 테마 사진 전환 시간(초). 기본 10. */
  intervalSeconds?: number;
  /** 아래쪽 어둡게 — MY 테마 사진 위 매장명 · 버튼이 읽히도록 (Figma 01-6 bottom_dim). MY 사진을 보일 때만 적용. */
  bottomDim?: boolean;
  /** 배경을 화면 비율로 자를 때 남길 위치 (CSS object-position). */
  objectPosition?: string;
  /** 매장명. 비우면 표시하지 않는다. */
  storeName?: string | null;
  /** 매장명 아래 ~ 버튼 위 간격. Figma 테마A·B·C·E 25.4, 테마D 15.4. */
  storeNameGap?: number;
  onLookup: () => void;
  /**
   * [포인트 조회] 버튼을 보일지. 기본 true.
   * false 면 버튼을 그리지 않고, 매장명 아랫선을 버튼 아랫선(아래 여백 80)에 맞춘다.
   */
  showLookup?: boolean;
  /** 매장명에 붙일 이벤트 (네이버: 2초 롱프레스 → 관리자). */
  storeNameProps?: HTMLAttributes<HTMLParagraphElement>;
  /** 화면 위에 덮는 것 (관리자 비밀번호 팝업 · 미리보기 닫기 등). */
  children?: ReactNode;
};

export default function IdleView(p: IdleViewProps) {
  const nameRef = useRef<HTMLParagraphElement>(null);
  const showLookup = p.showLookup ?? true;

  // 한 줄에 들어올 때까지 1px 씩 줄인다. 그리기 전에 맞춰 깜빡이지 않는다.
  useLayoutEffect(() => {
    const el = nameRef.current;
    if (!el) return;
    let size = STORE_NAME_MAX_PX;
    el.style.fontSize = `${size}px`;
    while (size > STORE_NAME_MIN_PX && el.scrollWidth > el.clientWidth) {
      size -= 1;
      el.style.fontSize = `${size}px`;
    }
  }, [p.storeName]);

  const all = p.images ?? [];
  const failed = useFailedImages(all);
  const live = all.filter((src) => !failed.has(src));
  const slides = live.length > 0 ? live : null;
  const current = useSlideIndex(live.length, p.intervalSeconds ?? 10);

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-white font-display">
      {slides ? (
        // 사진을 모두 겹쳐 두고 지금 사진만 보인다 — 바뀔 때 새로 받느라 비는 순간이 없다.
        slides.map((src, i) => (
          <img
            key={src}
            src={src}
            alt=""
            draggable={false}
            onError={() => failed.add(src)}
            className="absolute inset-0 size-full object-cover"
            style={{ visibility: i === current ? "visible" : "hidden" }}
          />
        ))
      ) : (
        <img
          src={p.image}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          style={{ objectPosition: p.objectPosition ?? "center" }}
        />
      )}

      {/* 아래쪽 어둡게 — Figma 01-6: y=494 부터 높이 360, 투명 → 검정 45% */}
      {p.bottomDim && slides && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[360px] bg-gradient-to-b from-black/0 to-black/45" />
      )}

      <div className="absolute inset-x-0 bottom-[80px] flex flex-col items-center">
        {p.storeName && (
          <p
            ref={nameRef}
            {...p.storeNameProps}
            onContextMenu={(e) => e.preventDefault()}
            className="w-full overflow-hidden whitespace-nowrap px-[24px] text-center font-normal leading-[1.2] text-white"
            style={{ fontSize: STORE_NAME_MAX_PX, marginBottom: showLookup ? (p.storeNameGap ?? 25.4) : 0 }}
          >
            {p.storeName}
          </p>
        )}

        {/* 포인트 조회 — 흰 바탕, 좌우 80 · 위아래 22, 모서리 24, 그림자 */}
        {showLookup && (
          <button
            type="button"
            onClick={p.onLookup}
            className="flex items-center justify-center rounded-[24px] bg-white px-[80px] py-[22px] drop-shadow-[0px_8px_7.5px_rgba(13,21,42,0.18)] active:bg-ui-surface"
          >
            <span className="whitespace-nowrap text-center text-[36px] font-medium leading-[1.35] text-ui-text">
              포인트 조회
            </span>
          </button>
        )}
      </div>

      {p.children}
    </div>
  );
}

/**
 * MY 사진 중 불러오지 못한 것. add(src) 로 기록한다.
 * 사진 목록이 바뀌면 기록을 지운다 (새 목록은 처음부터 다시 불러온다).
 * 로그에는 장 수만 남긴다 (사진 주소는 남기지 않는다).
 */
function useFailedImages(images: readonly string[]): { has: (src: string) => boolean; add: (src: string) => void } {
  const listKey = images.join("\n");
  const [state, setState] = useState<{ key: string; srcs: ReadonlySet<string> }>({ key: listKey, srcs: new Set() });
  const srcs = state.key === listKey ? state.srcs : EMPTY_SET;

  useEffect(() => {
    if (srcs.size === 0) return;
    const fallback = srcs.size >= images.length ? " — 기본 테마로 보임" : "";
    console.warn(`[Idle] MY 사진 ${images.length}장 중 ${srcs.size}장 불러오기 실패${fallback}`);
  }, [srcs, images.length]);

  return {
    has: (src) => srcs.has(src),
    add: (src) =>
      setState((prev) => {
        const base = prev.key === listKey ? prev.srcs : EMPTY_SET;
        if (base.has(src)) return prev;
        return { key: listKey, srcs: new Set(base).add(src) };
      }),
  };
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/** 사진 n장을 seconds 마다 다음으로 넘긴다 (마지막 다음은 0). 1장 이하면 늘 0. */
function useSlideIndex(count: number, seconds: number): number {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (count < 2) return;
    const ms = Math.max(1, Math.floor(seconds)) * 1000;
    const id = setInterval(() => setIndex((i) => (i + 1) % count), ms);
    return () => clearInterval(id);
  }, [count, seconds]);
  return count > 0 ? Math.min(index, count - 1) : 0;
}
