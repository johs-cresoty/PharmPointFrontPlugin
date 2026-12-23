/**
 * 테마설정 — 공용 SettingThemeView 에 MY 테마 API 를 잇는다 (네이버 SettingTheme 과 같은 동작).
 *
 * 저장은 서버가 받아야 적용한다 (saveThemeToServer). 실패하면 화면이 '저장하지 못했어요'.
 * MY 사진 (API 명세 1 · 3 · 4):
 *   - 들어올 때 · 사진 올리기에서 [←] 로 돌아올 때 목록을 다시 받는다 (실패하면 '사진을 불러오지 못했어요').
 *   - [+ 사진 추가] → QR 링크 만들기. 6장 가득(U005)이면 가득 화면, 그 밖의 실패는 'QR을 불러오지 못했어요'.
 *   - 삭제 → 서버가 고른 사진 · 테마를 고쳐 돌려준다. 그 값을 단말 저장소에 맞춘다.
 */
import { useEffect, useRef, useState } from "react";
import { CODE_MY_IMAGES_FULL, PluginApiError } from "../api/plugin-settings";
import type { MyImage, PriceDisplayTheme } from "../features/app-config/app-config.service";
import {
  refreshMyImages,
  removeMyImage,
  requestUploadLink,
  saveThemeToServer,
} from "../features/app-config/settings-sync.service";
import SettingThemeView, { type UploadQrState } from "../ui/settings/SettingThemeView";

export type SettingThemeInitial = {
  themeIndex: number;
  priceTheme: PriceDisplayTheme;
  myImages: MyImage[];
  myThemeImageIds: string[];
  myThemeIntervalSeconds: number;
};

export default function SettingTheme({ initial, storeName }: { initial: SettingThemeInitial; storeName: string | null }) {
  const [myImages, setMyImages] = useState<MyImage[]>(initial.myImages);
  const [myImagesFailed, setMyImagesFailed] = useState(false);
  const [uploadQr, setUploadQr] = useState<UploadQrState>({ kind: "none" });
  // 마지막으로 연 QR 요청만 반영한다 (다시 누르거나 닫은 뒤 늦게 온 응답은 버린다).
  const qrRequest = useRef(0);

  const loadMyImages = async () => {
    try {
      setMyImages(await refreshMyImages());
      setMyImagesFailed(false);
    } catch (e) {
      console.warn("[Settings] MY 사진 불러오기 실패:", (e as Error).message);
      setMyImagesFailed(true);
    }
  };

  useEffect(() => {
    void loadMyImages();
  }, []);

  const openUpload = async () => {
    const req = ++qrRequest.current;
    setUploadQr({ kind: "none" });
    try {
      const url = await requestUploadLink();
      if (req === qrRequest.current) setUploadQr({ kind: "ready", url });
    } catch (e) {
      console.warn("[Settings] QR 링크 만들기 실패:", (e as Error).message);
      if (req !== qrRequest.current) return;
      const full = e instanceof PluginApiError && e.code === CODE_MY_IMAGES_FULL;
      setUploadQr({ kind: full ? "full" : "failed" });
    }
  };

  return (
    <SettingThemeView
      initial={{
        themeIndex: initial.themeIndex,
        priceTheme: initial.priceTheme,
        myThemeImageIds: initial.myThemeImageIds,
        myThemeIntervalSeconds: initial.myThemeIntervalSeconds,
      }}
      storeName={storeName}
      onSave={(v) =>
        saveThemeToServer({
          themeIndex: v.themeIndex,
          priceDisplayTheme: v.priceTheme,
          myThemeImageIds: v.myThemeImageIds,
          myThemeIntervalSeconds: v.myThemeIntervalSeconds,
        })
      }
      myImages={myImages}
      myImagesFailed={myImagesFailed}
      onRetryMyImages={() => void loadMyImages()}
      onDeleteMyImage={async (imageId) => {
        setMyImages(await removeMyImage(imageId));
      }}
      uploadQr={uploadQr}
      onOpenUpload={() => void openUpload()}
      onRetryUpload={() => void openUpload()}
      onCloseUpload={() => {
        qrRequest.current += 1; // 닫은 뒤 늦게 온 QR 응답은 버린다
        setUploadQr({ kind: "none" });
        void loadMyImages();
      }}
    />
  );
}
