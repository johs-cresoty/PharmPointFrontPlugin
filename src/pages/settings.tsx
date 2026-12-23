/**
 * Settings 뷰 — 환경설정 화면.
 *
 * 들어오는 길은 두 가지고 화면이 다르다.
 *   - 고객 화면: 대기화면 매장명 2초 길게 누르기 → 관리자 비밀번호(서버 대조) → #/settings.
 *     아래 Figma 환경설정. [나가기] 는 대기화면으로. 비밀번호를 거치지 않고 주소로 들어오면
 *     대기화면으로 돌려보낸다.
 *   - 토스 관리자 '플러그인 설정'(settings.html): 단말 · 연동 관리 화면(plugin-settings-page) —
 *     Toss SN · 시리얼 통신 속도 · 진단 보내기.
 *
 * 화면은 네이버와 같은 SettingsShell · Setting*View (Figma 09-3 · 09-5 · 09-6 · 09-7, src/ui/settings).
 *   - 포인트설정 : 포인트 조회 기능 사용 여부 · 최소 포인트 사용 여부 · 최소 사용 포인트
 *   - 테마설정   : 대기화면 배경 테마(A~E, 미리보기) · 가격표시 테마(라이트/다크)
 *   - 화면대기   : 완료 화면 자동 꺼짐 · 입력 화면 미동작 자동 꺼짐
 * 값은 서버(plugin-settings API)에 두고 단말 저장소(sdk.storage)에 담아 둔다 (settings-sync.service).
 *   - 포인트설정 · 화면대기: 단말에 저장한 뒤 서버에 올린다 (서버 실패는 무시 — 다음 저장 때 다시 올라간다).
 *   - 테마설정: 서버가 받아야 적용한다 (settings-theme.tsx).
 * 고객 화면은 대기화면으로 돌아올 때 단말 저장소를 다시 읽는다.
 *
 * 매장명은 이제 대기화면에 늘 보인다(길게 눌러 관리자로 들어가는 자리).
 */
import {
  getIdleThemeIndex,
  getInactivityTimeoutSeconds,
  getMinPoint,
  getMyImages,
  getMyThemeImageIds,
  getMyThemeIntervalSeconds,
  getPriceDisplayTheme,
  getResultTimeoutSeconds,
  isLookupEnabled,
  isMinPointEnabled,
  setInactivityTimeoutSeconds,
  setLookupEnabled,
  setMinPointConfig,
  setResultTimeoutSeconds,
} from "../features/app-config/app-config.service";
import { pushSettingsToServer } from "../features/app-config/settings-sync.service";
import { navigate, onCleanup } from "../router";
import { isAdminUnlocked, isSettingsPageEntry } from "../features/admin/admin-session";
import { renderPluginSettingsPage } from "./plugin-settings-page";
import SettingsShell from "../ui/settings/SettingsShell";
import SettingPointView from "../ui/settings/SettingPointView";
import SettingScreenTimeoutView from "../ui/settings/SettingScreenTimeoutView";
import SettingTheme from "./settings-theme";
import { hideScreen, showScreen } from "../ui/stage";

async function loadStoreName(): Promise<string | null> {
  try {
    const m = await sdk.app.getMerchant();
    return m?.name || null;
  } catch {
    return null;
  }
}

export async function renderSettings(): Promise<void> {
  if (isSettingsPageEntry()) {
    await renderPluginSettingsPage();
    return;
  }
  if (!isAdminUnlocked()) {
    navigate("/");
    return;
  }
  onCleanup(() => { hideScreen(); });

  const [lookupEnabled, enabled, minPoint, autoClose, inactive, themeIndex, priceTheme, storeName, myImages, myThemeImageIds, myThemeIntervalSeconds] = await Promise.all([
    isLookupEnabled(),
    isMinPointEnabled(),
    getMinPoint(),
    getResultTimeoutSeconds(),
    getInactivityTimeoutSeconds(),
    getIdleThemeIndex(),
    getPriceDisplayTheme(),
    loadStoreName(),
    getMyImages(),
    getMyThemeImageIds(),
    getMyThemeIntervalSeconds(),
  ]);

  showScreen(
    <SettingsShell
      point={
        <SettingPointView
          initial={{ lookupEnabled, enabled, minPoint }}
          onSave={async (v) => {
            await setLookupEnabled(v.lookupEnabled);
            await setMinPointConfig(v.enabled, v.minPoint);
            void pushSettingsToServer();
          }}
        />
      }
      theme={
        <SettingTheme
          initial={{ themeIndex, priceTheme, myImages, myThemeImageIds, myThemeIntervalSeconds }}
          storeName={storeName}
        />
      }
      timeout={
        <SettingScreenTimeoutView
          initial={{ autoClose, inactive }}
          onSave={async (v) => {
            await setResultTimeoutSeconds(v.autoClose);
            await setInactivityTimeoutSeconds(v.inactive);
            void pushSettingsToServer();
          }}
        />
      }
      onExit={() => navigate("/")}
    />,
  );
}
