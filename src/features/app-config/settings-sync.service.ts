/**
 * SettingsSyncService — 환경설정 서버 동기화 (plugin-settings API ↔ 단말 저장소 sdk.storage).
 *
 * 토스도 네이버처럼 설정을 서버에 둔다 (MY 테마 API 명세). 단말 저장소는 서버 값을 담아 두는 곳이다.
 *   - pullSettingsFromServer(): 앱 시작 시 서버 설정을 받아 단말 저장소에 반영.
 *       saved:false(서버에 이 매장 설정이 없음)면 단말에 있던 기존 설정을 1회 올린다 (전환).
 *       실패하면 단말 값을 그대로 쓴다.
 *   - pushSettingsToServer(): 포인트 · 화면대기 저장 뒤 — 단말에 먼저 저장했으니 서버 실패는 무시.
 *   - saveThemeToServer(): 테마 저장 — 서버가 받아야 단말에 반영 (실패하면 throw → '저장하지 못했어요').
 *       MY 사진은 서버에만 있어 서버가 받아야 대기화면에 쓸 수 있다.
 *   - refreshMyImages(): 테마설정 진입 · 사진 올리기에서 [←] 로 돌아올 때 MY 사진 목록을 다시 받는다.
 *   - removeMyImage(): MY 사진 삭제 → 서버가 바꾼 테마 · 고른 사진을 단말에 맞춘다.
 *   - requestUploadLink(): 휴대폰 업로드 QR 링크.
 * 밖으로 던지는 오류에는 원인만 담는다 (toSafeError).
 */
import axios from "axios";
import {
  createUploadLink,
  deleteMyImage,
  fetchPluginSettings,
  savePluginSettings,
  PluginApiError,
  type PluginSettings,
  type PluginSettingsResponse,
} from "../../api/plugin-settings";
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
  setIdleThemeIndex,
  setInactivityTimeoutSeconds,
  setLookupEnabled,
  setMinPointConfig,
  setMyImages,
  setMyThemeImageIds,
  setMyThemeIntervalSeconds,
  setPriceDisplayTheme,
  setResultTimeoutSeconds,
  type MyImage,
} from "./app-config.service";

/** 단말 저장소의 지금 설정 — 서버 저장 본문 모양. */
async function readLocalSettings(): Promise<PluginSettings> {
  const [themeIndex, priceDisplayTheme, lookup, minEnabled, minPoint, autoClose, inactive, ids, interval] = await Promise.all([
    getIdleThemeIndex(),
    getPriceDisplayTheme(),
    isLookupEnabled(),
    isMinPointEnabled(),
    getMinPoint(),
    getResultTimeoutSeconds(),
    getInactivityTimeoutSeconds(),
    getMyThemeImageIds(),
    getMyThemeIntervalSeconds(),
  ]);
  return {
    themeIndex,
    priceDisplayTheme,
    isPointLookupEnabled: lookup,
    isMinPointEnabled: minEnabled,
    minimumPoint: minPoint,
    autoCloseTimeout: autoClose,
    inactiveCloseTimeout: inactive,
    myThemeImageIds: ids,
    myThemeIntervalSeconds: interval,
  };
}

/** 서버 값을 단말 저장소에 반영. */
async function applyServerSettings(s: PluginSettingsResponse): Promise<void> {
  await Promise.all([
    setIdleThemeIndex(s.themeIndex),
    setPriceDisplayTheme(s.priceDisplayTheme),
    setLookupEnabled(s.isPointLookupEnabled),
    setMinPointConfig(s.isMinPointEnabled, s.minimumPoint),
    setResultTimeoutSeconds(s.autoCloseTimeout),
    setInactivityTimeoutSeconds(s.inactiveCloseTimeout),
    setMyImages(s.myImages),
    setMyThemeImageIds(s.myThemeImageIds),
    setMyThemeIntervalSeconds(s.myThemeIntervalSeconds),
  ]);
}

/**
 * 밖으로 내보낼 오류 — 원인만 남긴다.
 * AxiosError 를 그대로 넘기면 화면 쪽 console.error 가 요청 헤더(Bearer 토큰) · 본문까지 펼쳐 남긴다.
 * PluginApiError 는 서버 CODE · MSG 만 담고 있어 그대로 둔다 (QR 가득 U005 를 화면이 구분해야 한다).
 */
function toSafeError(e: unknown): Error {
  if (e instanceof PluginApiError) return e;
  if (axios.isAxiosError(e)) {
    const status = e.response?.status ?? e.code ?? "네트워크";
    return new Error(`${status} ${e.config?.url ?? ""} ${e.message}`.replace(/\s+/g, " ").trim());
  }
  return new Error(e instanceof Error ? e.message : String(e));
}

function reason(e: unknown): string {
  return toSafeError(e).message;
}

/** 실패하면 toSafeError 로 바꿔 throw. */
async function safely<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw toSafeError(e);
  }
}

/**
 * 앱 시작 시 1회 — 서버 설정을 받아 단말 저장소에 반영.
 * 서버에 이 매장 설정이 없으면(saved:false) 단말에 있던 설정을 올리고, 서버가 돌려준 값을 반영한다.
 * 실패하면 단말 값을 그대로 둔다 (throw 하지 않음).
 */
export async function pullSettingsFromServer(): Promise<void> {
  try {
    const server = await fetchPluginSettings();
    if (server.saved) {
      await applyServerSettings(server);
      return;
    }
    console.info("[settings-sync] 서버에 저장된 설정 없음 — 단말 설정을 올린다 (1회)");
    await applyServerSettings(await savePluginSettings(await readLocalSettings()));
  } catch (e) {
    console.warn("[settings-sync] 서버 설정 불러오기 실패 — 단말 값 유지:", reason(e));
  }
}

/** 포인트 · 화면대기 저장 뒤 — 단말 값을 서버에 저장. 실패는 무시 (다음 저장 때 다시 올라간다). */
export async function pushSettingsToServer(): Promise<void> {
  try {
    await savePluginSettings(await readLocalSettings());
  } catch (e) {
    console.warn("[settings-sync] 서버 설정 저장 실패:", reason(e));
  }
}

/** 테마 저장 — 서버가 받아야 단말에 반영. 실패하면 단말을 바꾸지 않고 throw. */
export async function saveThemeToServer(change: Pick<
  PluginSettings,
  "themeIndex" | "priceDisplayTheme" | "myThemeImageIds" | "myThemeIntervalSeconds"
>): Promise<void> {
  const saved = await safely(async () => savePluginSettings({ ...(await readLocalSettings()), ...change }));
  await applyServerSettings(saved);
}

/** MY 사진 목록을 다시 받는다. 실패하면 throw ('사진을 불러오지 못했어요'). */
export async function refreshMyImages(): Promise<MyImage[]> {
  const server = await safely(fetchPluginSettings);
  await applyServerSettings(server);
  return server.myImages;
}

/** MY 사진 삭제 — 서버가 바꾼 테마 · 고른 사진을 단말에 맞추고, 남은 사진 목록을 돌려준다. 실패하면 throw. */
export async function removeMyImage(imageId: string): Promise<MyImage[]> {
  const r = await safely(() => deleteMyImage(imageId));
  const rest = (await getMyImages()).filter((img) => img.imageId !== imageId);
  await Promise.all([setMyImages(rest), setMyThemeImageIds(r.myThemeImageIds), setIdleThemeIndex(r.themeIndex)]);
  return rest;
}

/** 휴대폰 업로드 QR 링크. 6장 가득이면 PluginApiError(U005). */
export async function requestUploadLink(): Promise<string> {
  return (await safely(createUploadLink)).uploadUrl;
}
