import { useMemo, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { NOTICE_ICON } from "../Popups";
import { RetryButton } from "./MyThemePanel";

// 대기화면 사진 올리기 — 테마설정 MY 테마 [+ 사진 추가] 를 누르면 오른쪽 영역이 이 화면으로 바뀐다.
// 왼쪽 메뉴는 그대로, [←] 를 누르면 테마설정으로 돌아간다(고르던 값은 그대로).
//
// 디자인: Figma「커넥트_고객화면_디자인」 261221_대기화면 MY 테마 09-8-1 · 09-8-2 · 09-8-3.
// 네이버(PharmPointFrontPlugin-Naver)와 토스(PharmPointFrontPlugin)가 같은 파일을 쓴다.
// 고칠 때는 두 저장소의 src/ui/settings/ 를 함께 고친다.
//
// Figma 의 '남은 시간' 칩(y=328)은 기획 확인 전이라 넣지 않았다. 아래 항목 자리는 Figma 그대로 둔다.
// 자리는 오른쪽 영역(x=166) 기준 Figma 값 그대로 absolute 로 둔다.

/** QR 칸 상태 — none: QR 링크를 아직 받지 않음(빈 칸), ready: QR, full: 사진 6장 가득, failed: QR 을 불러오지 못함. */
export type UploadQrState =
  | { kind: "none" }
  | { kind: "ready"; url: string }
  | { kind: "full" }
  | { kind: "failed" };

export default function MyPhotoUploadView({
  qr,
  onBack,
  onRetry,
}: {
  qr: UploadQrState;
  onBack: () => void;
  onRetry: () => void;
}) {
  const blocked = qr.kind === "full" || qr.kind === "failed";

  return (
    <div className="relative h-full w-full">
      {/* header — x=182 · y=22. ← 32 + 제목 24 SemiBold, 간격 4 */}
      <button
        type="button"
        onClick={onBack}
        className="absolute left-[16px] top-[22px] flex items-center gap-[4px]"
      >
        <img src="/icon_back.svg" alt="" width={32} height={32} className="size-[32px]" />
        <span className="whitespace-nowrap text-[24px] font-semibold leading-[1.35] text-ui-text">
          대기화면 사진 올리기
        </span>
      </button>

      {/* qr_area — x=240 · y=92, 220×220, 모서리 16 */}
      {blocked ? (
        <div className="absolute left-[74px] top-[92px] flex size-[220px] flex-col items-center justify-center gap-[10px] overflow-hidden rounded-[16px] bg-ui-surface">
          {NOTICE_ICON}
          {qr.kind === "full" ? (
            <>
              <p className="whitespace-nowrap text-center text-[18px] font-medium leading-[1.35] text-ui-text">
                사진이 6장 가득 찼어요
              </p>
              <p className="whitespace-nowrap text-center text-[15px] font-normal leading-[1.45] text-ui-text-sub">
                사진을 삭제한 뒤
                <br />
                다시 올려주세요
              </p>
            </>
          ) : (
            <>
              <p className="whitespace-nowrap text-center text-[18px] font-medium leading-[1.35] text-ui-text">
                QR을 불러오지 못했어요
              </p>
              <RetryButton onClick={onRetry} />
            </>
          )}
        </div>
      ) : (
        <div className="absolute left-[74px] top-[92px] flex size-[220px] items-center justify-center overflow-hidden rounded-[16px] border-[1.5px] border-ui-border bg-white">
          {qr.kind === "ready" && <QrCode url={qr.url} />}
        </div>
      )}

      {/* steps — y=384, 폭 320, 간격 16. 가득 · 실패면 35% */}
      <ol className={`absolute left-[24px] top-[384px] flex w-[320px] flex-col gap-[16px] ${blocked ? "opacity-35" : ""}`}>
        <Step n={1}>휴대폰 카메라로 QR을 촬영하세요</Step>
        <Step n={2}>사진을 고르고 [올리기]를 누르세요</Step>
        <Step n={3}>
          완료되면 ← 를 눌러 MY 테마에서
          <br />
          사진을 선택하고 [저장]하세요
        </Step>
      </ol>

      {/* limit_note — y=546, 폭 320, Surface, 안쪽 16 · 14, 모서리 12 */}
      <div
        className={`absolute left-[24px] top-[546px] w-[320px] rounded-[12px] bg-ui-surface px-[16px] py-[14px] text-[15px] font-normal leading-[1.45] text-ui-text-sub ${
          blocked ? "opacity-35" : ""
        }`}
      >
        사진은 최대 6장까지 등록돼요.
        <br />
        한 번에 1장씩 올려요.
      </div>
    </div>
  );
}

/** 단계 — 번호 26 원(Surface Blue, 14 Bold Primary) + 17 본문, 간격 12. */
function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex w-full items-start gap-[12px]">
      <span className="flex size-[26px] shrink-0 items-center justify-center rounded-[13px] bg-ui-surface-blue text-[14px] font-bold leading-normal text-ui-primary">
        {n}
      </span>
      <p className="min-w-0 flex-1 text-[17px] font-normal leading-[1.45] text-ui-text">{children}</p>
    </li>
  );
}

/**
 * QR — 184×184. qrcode-generator(이미 005 결제 QR 에 쓰는 라이브러리)로 단말 안에서 그린다.
 * 주소를 밖으로 보내지 않는다. Byte 모드 · 오류 정정 M · 버전 자동 · 여백 2칸. 색은 Figma QR 그대로(Text #0D152A).
 */
function QrCode({ url }: { url: string }) {
  const svg = useMemo(() => {
    try {
      const qr = qrcode(0, "M");
      qr.addData(url, "Byte");
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      let d = "";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
        }
      }
      return { size: count + margin * 2, d };
    } catch (e) {
      console.error("[MyPhotoUpload] QR 생성 실패:", e);
      return null;
    }
  }, [url]);

  if (!svg) return null;
  return (
    <svg
      viewBox={`0 0 ${svg.size} ${svg.size}`}
      width={184}
      height={184}
      shapeRendering="crispEdges"
      role="img"
      aria-label="사진 올리기 QR 코드"
    >
      <rect width={svg.size} height={svg.size} fill="#ffffff" />
      <path d={svg.d} fill="#0D152A" />
    </svg>
  );
}
