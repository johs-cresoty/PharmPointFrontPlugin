import { useState, type CSSProperties } from "react";
import { MAIN_THEMES, themeAt } from "../main-themes";
import IdleView from "../IdleView";
import { DeletePhotoConfirmPopup, TryAgainLaterPopup } from "../Popups";
import SettingLayout from "./SettingLayout";
import MyThemePanel, { type MyImage } from "./MyThemePanel";
import MyPhotoUploadView, { type UploadQrState } from "./MyPhotoUploadView";
import { useSaveFlow } from "./use-save-flow";

export type { MyImage } from "./MyThemePanel";
export type { UploadQrState } from "./MyPhotoUploadView";

/** 가격표시 테마 — 서버 · 저장소 값과 같은 대문자. LIGHT = Figma 02-1, DARK = 02-2. */
export type PriceDisplayTheme = "LIGHT" | "DARK";

/** themeIndex 0~4 = 테마A~E, 5 = MY 테마. */
export const MY_THEME_INDEX = 5;

/** MY 테마 사진 전환 시간 기본값(초). */
export const MY_THEME_INTERVAL_DEFAULT = 10;

export type ThemeSetting = {
  themeIndex: number;
  priceTheme: PriceDisplayTheme;
  /** MY 테마로 고른 사진 — 고른 순서. 기본 테마를 골라도 지우지 않고 남긴다. */
  myThemeImageIds: string[];
  /** MY 테마 사진 전환 시간(초). */
  myThemeIntervalSeconds: number;
};

/**
 * 테마 카드 썸네일 배치 — Figma 09-5 카드(98 × 130.67) 안의 이미지 위치 그대로.
 *
 * Figma 는 카드마다 테마 이미지를 100.125 × 167.709 로 깔고 조금씩 다른 위치로 잘라 보여준다.
 * 모든 카드 맨 아래에 테마A 이미지가 한 장 더 깔려 있다(Figma 구성 그대로 둔다).
 * crop 은 이미지 틀 안에서 원본을 다시 자르는 경우(테마D)다.
 */
const THUMB_BOX: CSSProperties = { position: "absolute", width: 100.125, height: 167.709 };
const THUMB_BASE: CSSProperties = { ...THUMB_BOX, left: "calc(50% + 0.06px)", top: "calc(50% - 0.48px)", transform: "translate(-50%, -50%)" };
const THUMBS: Array<{ box: CSSProperties | null; crop?: CSSProperties }> = [
  { box: null }, // 테마A — 바탕 이미지가 곧 테마A
  { box: { ...THUMB_BOX, left: "calc(50% - 0.13px)", top: "calc(50% + 0.47px)", transform: "translate(-50%, -50%)" } },
  { box: { ...THUMB_BOX, left: "calc(50% + 0.38px)", top: "calc(50% - 9.48px)", transform: "translate(-50%, -50%)" } },
  {
    box: { ...THUMB_BOX, left: "calc(50% - 0.13px)", bottom: -1.04, transform: "translateX(-50%)" },
    crop: { position: "absolute", height: "100%", width: "104.74%", left: "-2.37%", top: "9.54%", maxWidth: "none" },
  },
  { box: { ...THUMB_BOX, left: "calc(50% + 0.38px)", top: -1, transform: "translateX(-50%)" } },
];

type Tab = "BASIC" | "MY";

// PharmPoint Android SettingTheme 대응 — 대기화면 배경 테마 선택 + 미리보기 · 가격표시 테마.
//
// 디자인: Figma 09-5 (node 38:429) · 미리보기 09-6 (node 59:510),
//         261221_대기화면 MY 테마 09-5-1 ~ 09-5-12 · 09-6-2 · 09-8-1 ~ 09-8-3.
// 네이버 · 토스 공용 (src/ui/settings/). 값을 어디에 저장할지는 onSave 를 넘기는 쪽이 정한다.
//
// [기본 테마] / [MY 테마] 탭. 처음에는 지금 적용 중인 테마의 탭이 열리고, 적용 중인 테마가 있는 탭에 점.
// 고를 수 있는 테마는 하나 — 기본 테마 카드 하나 또는 [MY 테마 사용].
//   - MY 사진을 누르면 선택 · 해제되고 [MY 테마 사용] 이 저절로 선택된다.
//   - 기본 테마 카드를 누르면 [MY 테마 사용] 은 풀리지만 고른 사진 · 순서 · 전환 시간은 남는다.
// [저장] 은 바꾼 것이 있고 값이 올바를 때만 눌리며, 아니면 회색이다.
//
// MY 사진 목록 · 삭제 · QR 링크는 넘기는 쪽이 API 로 채운다. 넘기지 않으면 사진 0장 · 빈 QR 칸이다.
export default function SettingThemeView({
  initial,
  storeName,
  onSave,
  myImages = [],
  myImagesFailed = false,
  onRetryMyImages,
  onDeleteMyImage,
  uploadQr = { kind: "none" },
  onOpenUpload,
  onRetryUpload,
  onCloseUpload,
}: {
  initial: ThemeSetting;
  /** 미리보기에 보일 매장명. 비우면 매장명 없이 보인다. */
  storeName: string | null;
  onSave: (v: ThemeSetting) => void | Promise<void>;
  /** 이 매장이 올린 MY 사진 — 올린 순서, 최대 6장. */
  myImages?: MyImage[];
  /** MY 사진을 불러오지 못함. */
  myImagesFailed?: boolean;
  onRetryMyImages?: () => void;
  /** MY 사진 삭제. 실패하면 throw. 성공하면 넘기는 쪽이 myImages 에서 뺀다. */
  onDeleteMyImage?: (imageId: string) => Promise<void>;
  /** 사진 올리기 화면의 QR 칸 상태. */
  uploadQr?: UploadQrState;
  /** [+ 사진 추가] — 사진 올리기 화면으로 갈 때 (QR 링크 만들기). */
  onOpenUpload?: () => void;
  onRetryUpload?: () => void;
  /** 사진 올리기 화면에서 [←] 로 돌아올 때 — 휴대폰으로 올린 사진을 목록에 받는다. */
  onCloseUpload?: () => void;
}) {
  const flow = useSaveFlow(initial, onSave);
  const [tab, setTab] = useState<Tab>(initial.themeIndex === MY_THEME_INDEX ? "MY" : "BASIC");
  const [selected, setSelected] = useState(initial.themeIndex);
  const [selectedIds, setSelectedIds] = useState<string[]>(initial.myThemeImageIds);
  const [interval, setInterval_] = useState(initial.myThemeIntervalSeconds);
  const [priceTheme, setPriceTheme] = useState<PriceDisplayTheme>(initial.priceTheme);
  const [showPreview, setShowPreview] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);

  // 지금 목록에 있는 사진만 고른 것으로 친다 (다른 곳에서 지워진 사진은 뺀다). 불러오지 못했으면 그대로 둔다.
  const keepLive = (ids: string[]) =>
    myImagesFailed ? ids : ids.filter((id) => myImages.some((img) => img.imageId === id));
  const liveIds = keepLive(selectedIds);
  const savedIds = keepLive(flow.saved.myThemeImageIds);

  const useMy = selected === MY_THEME_INDEX;
  const valid = (!useMy || liveIds.length > 0) && interval >= 1;
  const changed =
    selected !== flow.saved.themeIndex ||
    priceTheme !== flow.saved.priceTheme ||
    interval !== flow.saved.myThemeIntervalSeconds ||
    liveIds.join(",") !== savedIds.join(",");
  const canSave = valid && changed;

  // 점 — 지금 대기화면에 적용 중인(저장된) 테마가 있는 탭
  const appliedTab: Tab = flow.saved.themeIndex === MY_THEME_INDEX ? "MY" : "BASIC";

  const togglePhoto = (imageId: string) => {
    const next = selectedIds.includes(imageId)
      ? selectedIds.filter((id) => id !== imageId)
      : [...selectedIds, imageId];
    setSelectedIds(next);
    if (keepLive(next).length > 0) setSelected(MY_THEME_INDEX);
  };

  const deletePhoto = async (imageId: string) => {
    setDeleteTarget(null);
    try {
      if (!onDeleteMyImage) throw new Error("사진 삭제를 넘기지 않음");
      await onDeleteMyImage(imageId);
    } catch (e) {
      console.error("[Settings] MY 사진 삭제 실패:", e);
      setDeleteFailed(true);
      return;
    }
    // 서버도 고른 사진에서 뺀다. MY 테마인데 0장이 되면 서버는 테마A(0)로 바꾼다 — 화면도 맞춘다.
    const next = selectedIds.filter((id) => id !== imageId);
    setSelectedIds(next);
    if (useMy && next.length === 0) setSelected(0);
    flow.setSaved((s) => {
      const ids = s.myThemeImageIds.filter((id) => id !== imageId);
      return {
        ...s,
        myThemeImageIds: ids,
        themeIndex: s.themeIndex === MY_THEME_INDEX && ids.length === 0 ? 0 : s.themeIndex,
      };
    });
  };

  if (showUpload) {
    return (
      <MyPhotoUploadView
        qr={uploadQr}
        onBack={() => {
          setShowUpload(false);
          onCloseUpload?.();
        }}
        onRetry={() => onRetryUpload?.()}
      />
    );
  }

  const previewMy = useMy && liveIds.length > 0;
  const previewBg = themeAt(selected);
  const firstMyUrl = previewMy ? myImages.find((img) => img.imageId === liveIds[0])?.imageUrl : undefined;

  return (
    <SettingLayout
      title="테마 설정"
      canSave={canSave}
      grayWhenDisabled
      onSave={() =>
        void flow.save({
          themeIndex: selected,
          priceTheme,
          myThemeImageIds: liveIds,
          myThemeIntervalSeconds: interval,
        })
      }
      savedToast={flow.savedToast}
    >
      {/* 대기화면 배경 테마 + 미리보기 — y=96 */}
      <div className="mt-[39.6px] flex items-center gap-[8px]">
        <p className="whitespace-nowrap text-[18px] font-normal leading-[1.35] tracking-[-0.18px] text-ui-text">
          대기화면 배경 테마
        </p>
        <button
          type="button"
          onClick={() => setShowPreview(true)}
          className="whitespace-nowrap text-[14px] font-medium leading-[1.35] text-ui-primary"
        >
          미리보기
        </button>
      </div>

      {/* theme_tab — y=130, 320×46 */}
      <ThemeTabs tab={tab} appliedTab={appliedTab} onChange={setTab} />

      {tab === "BASIC" ? (
        <>
          {/* 테마 카드 — y=192, 98×130.67 카드 한 줄 3개. 높이는 직접 준다(토스 화면에서 aspect-ratio 가 눌림) */}
          <div className="mt-[16px] flex w-[320px] flex-wrap gap-[13px]">
            {MAIN_THEMES.map((t, i) => {
              const thumb = THUMBS[i] ?? { box: null };
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelected(i)}
                  className="flex w-[98px] flex-col items-center gap-[8px]"
                >
                  <div className="relative h-[130.67px] w-full shrink-0 overflow-hidden rounded-[12px] border border-ui-border bg-white">
                    <img src={MAIN_THEMES[0].image} alt="" draggable={false} className="max-w-none object-cover" style={THUMB_BASE} />
                    {thumb.box && (
                      <div style={{ ...thumb.box, overflow: thumb.crop ? "hidden" : undefined }}>
                        <img
                          src={t.image}
                          alt={t.title}
                          draggable={false}
                          className={thumb.crop ? "" : "absolute inset-0 size-full max-w-none object-cover"}
                          style={thumb.crop}
                        />
                      </div>
                    )}
                  </div>
                  <RadioLabel active={i === selected} label={t.title} />
                </button>
              );
            })}
          </div>
          {/* 가격표시 테마 — y=558.33 */}
          <div className="mt-[35.5px]" />
        </>
      ) : (
        // MY 테마 — 가격표시 테마는 y=656 (MyThemePanel 이 자리를 고정한다)
        <MyThemePanel
          images={myImages}
          loadFailed={myImagesFailed}
          useMy={useMy}
          selectedIds={liveIds}
          intervalSeconds={interval}
          onUseMy={() => setSelected(MY_THEME_INDEX)}
          onTogglePhoto={togglePhoto}
          onDeletePhoto={setDeleteTarget}
          onAddPhoto={() => {
            setShowUpload(true);
            onOpenUpload?.();
          }}
          onRetryLoad={() => onRetryMyImages?.()}
          onIntervalChange={setInterval_}
        />
      )}

      {/* 가격표시 테마 — 라이트모드 Figma 02-1 · 다크모드 02-2 */}
      <p className="whitespace-nowrap text-[18px] font-normal leading-[1.35] tracking-[-0.18px] text-ui-text">
        가격표시 테마
      </p>
      <div className="mt-[9.7px] flex gap-[22px]">
        <button type="button" onClick={() => setPriceTheme("LIGHT")} className="w-[98px]">
          <RadioLabel active={priceTheme === "LIGHT"} label="라이트모드" align="start" />
        </button>
        <button type="button" onClick={() => setPriceTheme("DARK")} className="w-[98px]">
          <RadioLabel active={priceTheme === "DARK"} label="다크모드" align="start" />
        </button>
      </div>

      {/* 미리보기 — Figma 09-6 · MY 테마는 09-6-2 (고른 1번 사진). 실제 대기화면(IdleView)에 닫기만 얹는다 */}
      {showPreview && (
        <div className="fixed inset-0 z-50">
          <IdleView
            image={previewBg.image}
            images={firstMyUrl ? [firstMyUrl] : undefined}
            objectPosition={firstMyUrl ? "center" : previewBg.objectPosition}
            bottomDim={!!firstMyUrl}
            storeName={storeName}
            storeNameGap={firstMyUrl ? 25.4 : previewBg.storeNameGap}
            onLookup={() => {}}
          >
            <button
              type="button"
              aria-label="미리보기 닫기"
              onClick={() => setShowPreview(false)}
              className="absolute right-[24px] top-[24px] size-[45px]"
            >
              <img src="/icon_close_preview.svg" alt="" width={45} height={45} className="size-[45px]" />
            </button>
          </IdleView>
        </div>
      )}

      {/* 09-5-10 · 09-5-11 · 09-5-12 */}
      {deleteTarget && (
        <DeletePhotoConfirmPopup
          onDelete={() => void deletePhoto(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
      {deleteFailed && <TryAgainLaterPopup title="사진을 삭제하지 못했어요" onConfirm={() => setDeleteFailed(false)} />}
      {flow.failed && <TryAgainLaterPopup title="저장하지 못했어요" onConfirm={flow.clearFailed} />}
    </SettingLayout>
  );
}

/**
 * theme_tab — Surface 바탕 320×46, 안쪽 4, 모서리 12 (포인트설정 세그먼트 토글과 같은 모양).
 * 고른 탭은 Primary 바탕 흰 글자, 아닌 탭은 Text Sub. 적용 중인 테마가 있는 탭 글자 옆에 6 점.
 */
function ThemeTabs({ tab, appliedTab, onChange }: { tab: Tab; appliedTab: Tab; onChange: (t: Tab) => void }) {
  const items: Array<{ key: Tab; label: string }> = [
    { key: "BASIC", label: "기본 테마" },
    { key: "MY", label: "MY 테마" },
  ];
  return (
    <div className="mt-[9.7px] flex h-[46px] w-[320px] shrink-0 gap-[4px] rounded-[12px] bg-ui-surface p-[4px]">
      {items.map((it) => {
        const active = tab === it.key;
        return (
          <button
            key={it.key}
            type="button"
            onClick={() => onChange(it.key)}
            className={`flex h-full min-w-0 flex-1 items-center justify-center gap-[6px] overflow-hidden rounded-[10px] ${
              active ? "bg-ui-primary" : ""
            }`}
          >
            <span
              className={`whitespace-nowrap text-[18px] font-normal leading-[1.35] ${
                active ? "text-white" : "text-ui-text-sub"
              }`}
            >
              {it.label}
            </span>
            {appliedTab === it.key && (
              <img
                src={active ? "/icon_applied_dot_white.svg" : "/icon_applied_dot.svg"}
                alt=""
                width={6}
                height={6}
                className="size-[6px] shrink-0"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

// 라디오 + 이름 — Figma: 18px 라디오, 글자는 선택 여부와 관계없이 Text Sub.
function RadioLabel({
  active,
  label,
  align = "center",
}: {
  active: boolean;
  label: string;
  align?: "center" | "start";
}) {
  return (
    <span className={`flex w-full items-center gap-[5px] ${align === "center" ? "justify-center" : ""}`}>
      <img
        src={active ? "/icon_radio_on.svg" : "/icon_radio_off.svg"}
        alt=""
        width={18}
        height={18}
        className="size-[18px] shrink-0"
      />
      <span className="whitespace-nowrap text-[15px] font-normal leading-[1.35] text-ui-text-sub">
        {label}
      </span>
    </span>
  );
}
