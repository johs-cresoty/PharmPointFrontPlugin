// 테마설정 [MY 테마] 탭 내용 — MY 테마 사용 · MY 사진 목록 · 사진 전환 시간.
//
// 디자인: Figma「커넥트_고객화면_디자인」 261221_대기화면 MY 테마 09-5-3 ~ 09-5-9,
//         components · 테마설정 MY 테마 (my_photo · my_photo_add · interval_stepper).
// 네이버(PharmPointFrontPlugin-Naver)와 토스(PharmPointFrontPlugin)가 같은 파일을 쓴다.
// 고칠 때는 두 저장소의 src/ui/settings/ 를 함께 고친다.
//
// 자리는 Figma 대로 고정이다 — 사진 칸은 2줄(275) 자리를 늘 차지하고, 전환 시간은 그 아래(y=518),
// 가격표시 테마는 y=656. 사진이 몇 장이든 아래 항목이 움직이지 않는다.
// 값은 모두 SettingThemeView 가 갖고, 이 파일은 그리기와 눌림만 맡는다.

/** MY 사진 — 설정 불러오기의 myImages 한 장. */
export type MyImage = { imageId: string; imageUrl: string };

/** MY 사진 최대 장수. */
export const MY_IMAGE_MAX = 6;

/** 사진 전환 시간 — [+]/[−] 한 번에 바뀌는 초, 가장 작은 값. 가장 큰 값은 두지 않는다. */
export const MY_INTERVAL_STEP = 10;
export const MY_INTERVAL_MIN = 10;

/** [+] — 다음 10의 배수 (7→10, 10→20). */
function nextInterval(seconds: number): number {
  return (Math.floor(seconds / MY_INTERVAL_STEP) + 1) * MY_INTERVAL_STEP;
}

/** [−] — 이전 10의 배수, 가장 작은 값 아래로는 가지 않는다 (25→20, 20→10). */
function prevInterval(seconds: number): number {
  return Math.max(MY_INTERVAL_MIN, (Math.ceil(seconds / MY_INTERVAL_STEP) - 1) * MY_INTERVAL_STEP);
}

export default function MyThemePanel({
  images,
  loadFailed,
  useMy,
  selectedIds,
  intervalSeconds,
  onUseMy,
  onTogglePhoto,
  onDeletePhoto,
  onAddPhoto,
  onRetryLoad,
  onIntervalChange,
}: {
  images: MyImage[];
  /** 사진을 불러오지 못함 (09-5-9). */
  loadFailed: boolean;
  /** [MY 테마 사용] 선택됨. */
  useMy: boolean;
  /** 고른 사진 — 고른 순서. */
  selectedIds: string[];
  intervalSeconds: number;
  onUseMy: () => void;
  onTogglePhoto: (imageId: string) => void;
  onDeletePhoto: (imageId: string) => void;
  onAddPhoto: () => void;
  onRetryLoad: () => void;
  onIntervalChange: (seconds: number) => void;
}) {
  // [MY 테마 사용] 은 고른 사진이 있어야 누를 수 있다 (0장 · 불러오기 실패면 비활성).
  const radioEnabled = !loadFailed && selectedIds.length > 0;
  // 전환 시간은 2장 이상 골랐을 때만 (interval_stepper Default · Min).
  const intervalEnabled = !loadFailed && selectedIds.length >= 2;
  const canAdd = !loadFailed && images.length < MY_IMAGE_MAX;

  return (
    <>
      {/* my_header — y=192, 높이 20. 왼쪽 [MY 테마 사용], 오른쪽 MY 사진 n/6 */}
      <div className="mt-[16px] flex h-[20px] w-[320px] items-start justify-between">
        <button
          type="button"
          disabled={!radioEnabled}
          onClick={onUseMy}
          className="flex items-center gap-[5px]"
        >
          <img
            src={!radioEnabled ? "/icon_radio_disabled.svg" : useMy ? "/icon_radio_on.svg" : "/icon_radio_off.svg"}
            alt=""
            width={18}
            height={18}
            className="size-[18px] shrink-0"
          />
          <span
            className={`whitespace-nowrap text-[15px] font-normal leading-[1.35] ${
              radioEnabled ? "text-ui-text-sub" : "text-ui-disabled"
            }`}
          >
            MY 테마 사용
          </span>
        </button>
        {!loadFailed && (
          <p className="mt-px whitespace-nowrap text-[14px] font-normal leading-[1.35] text-ui-text-sub">
            MY 사진 {images.length}/{MY_IMAGE_MAX}
          </p>
        )}
      </div>

      {/* 사진 칸 — y=222, 98×131 한 줄 3칸 · 간격 13, 2줄 자리(275) 고정 */}
      <div className="mt-[10px] h-[275px] w-[320px] shrink-0">
        {loadFailed ? (
          // 09-5-9 load_error — 320×131, Surface, 모서리 12
          <div className="flex h-[131px] w-[320px] flex-col items-center justify-center gap-[10px] overflow-hidden rounded-[12px] bg-ui-surface">
            <p className="whitespace-nowrap text-[16px] font-normal leading-[1.35] text-ui-text-sub">
              사진을 불러오지 못했어요
            </p>
            <RetryButton onClick={onRetryLoad} />
          </div>
        ) : (
          <div className="flex flex-wrap gap-[13px]">
            {images.map((img) => {
              const order = selectedIds.indexOf(img.imageId);
              return (
                <MyPhoto
                  key={img.imageId}
                  image={img}
                  order={order >= 0 ? order + 1 : null}
                  onToggle={() => onTogglePhoto(img.imageId)}
                  onDelete={() => onDeletePhoto(img.imageId)}
                />
              );
            })}
            {canAdd && <MyPhotoAdd onClick={onAddPhoto} />}
            {/* 09-5-8 빈 상태 — [+ 사진 추가] 오른쪽 안내 (칸에서 25 띄움, 위 19.5) */}
            {images.length === 0 && (
              <p className="ml-[12px] mt-[19.5px] w-[185px] text-[15px] font-normal leading-[1.5] text-ui-text-sub">
                아직 올린 사진이 없어요.
                <br />
                [+ 사진 추가]를 눌러
                <br />
                휴대폰으로 매장 사진을
                <br />
                올려주세요.
              </p>
            )}
          </div>
        )}
      </div>

      {/* 사진 전환 시간 — y=518. 아래 가격표시 테마(y=656)까지 자리 138 고정 */}
      <div className="mt-[21px] h-[138px] shrink-0">
        <IntervalStepper enabled={intervalEnabled} value={intervalSeconds} onChange={onIntervalChange} />
      </div>
    </>
  );
}

/**
 * my_photo — 98×131, 모서리 12. 사진은 칸을 채운다(cover).
 * Default: 테두리 1 Border, 오른쪽 위 × (삭제).
 * Selected: 테두리 1.5 Primary + 왼쪽 위 선택 순서 번호.
 * 칸을 누르면 선택 · 해제, × 를 누르면 삭제 확인.
 * (absolute 자리는 테두리 안쪽 기준이라 Figma 값에서 테두리 두께를 뺐다.)
 */
function MyPhoto({
  image,
  order,
  onToggle,
  onDelete,
}: {
  image: MyImage;
  order: number | null;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const selected = order !== null;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onToggle}
      className={`relative h-[131px] w-[98px] shrink-0 overflow-hidden rounded-[12px] bg-ui-icon-gray ${
        selected ? "border-[1.5px] border-ui-primary" : "border border-ui-border"
      }`}
    >
      <img src={image.imageUrl} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />

      {selected && (
        <span className="absolute left-[5px] top-[5px] flex size-[24px] items-center justify-center rounded-[12px] bg-ui-primary text-[14px] font-bold leading-normal text-white">
          {order}
        </span>
      )}

      <button
        type="button"
        aria-label="사진 삭제"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        className={`absolute right-[8px] flex size-[24px] items-center justify-center rounded-[12px] bg-white ${
          selected ? "top-[5px]" : "top-[6px]"
        }`}
      >
        <img src="/icon_close_sm.svg" alt="" width={12} height={12} className="size-[12px]" />
      </button>
    </div>
  );
}

/** my_photo_add — 98×131, 흰 바탕, 1.5 Primary 점선, 모서리 12. 누르면 사진 올리기(QR) 화면. */
function MyPhotoAdd({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[131px] w-[98px] shrink-0 flex-col items-center justify-center gap-[4px] rounded-[12px] border-[1.5px] border-dashed border-ui-primary bg-white"
    >
      <img src="/icon_plus.svg" alt="" width={24} height={24} className="size-[24px]" />
      <span className="whitespace-nowrap text-[14px] font-medium leading-[1.35] text-ui-primary">사진 추가</span>
    </button>
  );
}

/** retry — 16 아이콘 + '다시 시도' (15 Medium Primary), 간격 4. */
export function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-[4px]">
      <img src="/icon_retry.svg" alt="" width={16} height={16} className="size-[16px]" />
      <span className="whitespace-nowrap text-[15px] font-medium leading-[1.35] text-ui-primary">다시 시도</span>
    </button>
  );
}

/**
 * interval_stepper — '사진 전환 시간' + 202×64 스테퍼 [−] 값 초 [+] (테두리 없음).
 * 키보드를 띄우지 않으려고 직접 입력 대신 [−]/[+] 로만 바꾼다.
 * Default: [−] Surface Blue + Primary 기호, 값 Text · 초 Text Sub, [+] Primary + 흰 기호.
 * Min (가장 작은 값 이하): [−] Surface + Disabled 기호, 눌리지 않음.
 * Disabled (고른 사진 2장 미만): 글자 · 값 Disabled, [−] Min 과 같음, [+] Disabled 바탕,
 *   아래 '2장 이상 선택 시 적용'.
 */
function IntervalStepper({
  enabled,
  value,
  onChange,
}: {
  enabled: boolean;
  value: number;
  onChange: (seconds: number) => void;
}) {
  const canMinus = enabled && value > MY_INTERVAL_MIN;
  return (
    <div className="flex flex-col items-start gap-[10px] whitespace-nowrap">
      <p className={`text-[18px] font-normal leading-[1.35] ${enabled ? "text-ui-text" : "text-ui-disabled"}`}>
        사진 전환 시간
      </p>
      <div className="flex flex-col items-start">
        <div className="flex h-[64px] w-[202px] items-center justify-between overflow-hidden rounded-[32px] bg-white">
          <button
            type="button"
            disabled={!canMinus}
            onClick={() => onChange(prevInterval(value))}
            aria-label="사진 전환 시간 줄이기"
            className={`flex size-[48px] shrink-0 items-center justify-center rounded-[24px] ${
              canMinus ? "bg-ui-surface-blue" : "bg-ui-surface"
            }`}
          >
            <img
              src={canMinus ? "/icon_stepper_minus.svg" : "/icon_stepper_minus_disabled.svg"}
              alt=""
              width={24}
              height={24}
              className="size-[24px]"
            />
          </button>
          <p
            className={`flex items-baseline gap-[4px] leading-[1.2] ${enabled ? "" : "text-ui-disabled"}`}
            aria-live="polite"
          >
            <span className={`text-[30px] font-bold ${enabled ? "text-ui-text" : ""}`}>{value}</span>
            <span className={`text-[17px] font-medium ${enabled ? "text-ui-text-sub" : ""}`}>초</span>
          </p>
          <button
            type="button"
            disabled={!enabled}
            onClick={() => onChange(nextInterval(value))}
            aria-label="사진 전환 시간 늘리기"
            className={`flex size-[48px] shrink-0 items-center justify-center rounded-[24px] ${
              enabled ? "bg-ui-primary" : "bg-ui-disabled"
            }`}
          >
            <img src="/icon_stepper_plus.svg" alt="" width={24} height={24} className="size-[24px]" />
          </button>
        </div>
        {!enabled && (
          <p className="text-[14px] font-normal leading-[1.35] text-ui-text-sub">2장 이상 선택 시 적용</p>
        )}
      </div>
    </div>
  );
}
