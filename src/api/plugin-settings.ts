/**
 * plugin-settings API — 관리자 비밀번호 서버 대조 · 환경설정 조회/저장 · MY 테마 (네이버 플러그인과 같은 API).
 *
 *   POST /api/v1/plugin/settings/verify-password
 *   요청 { businessRegistrationNumber, platform: "TOSS", password(숫자 4자리) }
 *   platform 으로 서버가 대조할 비밀번호를 고른다 (네이버 · 토스 비밀번호가 다르다).
 *   응답 { CODE: "0000", DATA: { verified: boolean } } — 불일치도 CODE 0000 + verified:false
 *
 * 비밀번호를 클라이언트로 내려받지 않고 입력값만 보내 일치 여부를 받는다.
 * 요청 로그의 password 는 client.ts 가 가린다.
 */
import { apiClient } from "./client";
import { currentBusinessNumber } from "./config";
import type { ApiEnvelope } from "./types";

const VERIFY_ENDPOINT = "/api/v1/plugin/settings/verify-password";

/** @returns 일치 여부. 응답 CODE 가 "0000" 이 아니면 throw (진입 차단). */
export async function verifyAdminPassword(password: string): Promise<boolean> {
  const { data } = await apiClient.post<ApiEnvelope<{ verified: boolean }>>(VERIFY_ENDPOINT, {
    businessRegistrationNumber: currentBusinessNumber(),
    platform: "TOSS",
    password,
  });
  if (data.CODE !== "0000" || !data.DATA) {
    throw new Error(`verifyAdminPassword failed: ${data.CODE} ${data.MSG}`);
  }
  return data.DATA.verified === true;
}

// ─── 환경설정 조회 · 저장 · MY 테마 ─────────────────────────
//
// 명세: plugin-settings-api-spec.md, PharmPoint 대기화면 MY 테마 API 명세 1 ~ 4.
// 네이버 플러그인과 같은 API · 같은 필드다.

const SETTINGS_ENDPOINT = "/api/v1/plugin/settings";
const UPLOAD_LINK_ENDPOINT = "/api/v1/plugin/idle-image/upload-links";
const MY_IMAGE_ENDPOINT = "/api/v1/plugin/idle-images";

/** MY 사진 최대 장수 (명세). */
const MY_IMAGE_MAX = 6;

/** 서버에 저장하는 설정 (설정 저장 요청 본문, 사업자번호 제외). */
export type PluginSettings = {
  themeIndex: number;
  priceDisplayTheme: "LIGHT" | "DARK";
  isPointLookupEnabled: boolean;
  isMinPointEnabled: boolean;
  minimumPoint: number;
  autoCloseTimeout: number;
  inactiveCloseTimeout: number;
  myThemeImageIds: string[];
  myThemeIntervalSeconds: number;
};

export type MyImageDto = { imageId: string; imageUrl: string };

/** 설정 불러오기 · 저장 응답 — 저장 필드 + 조회 전용 MY 사진 · saved. */
export type PluginSettingsResponse = PluginSettings & {
  /** 이 매장이 올린 사진 전체 (올린 순서, 최대 6장). */
  myImages: MyImageDto[];
  /** 이 매장 설정을 저장한 적 있으면 true. false 면 서버가 기본값을 준 것 — 단말 설정을 1회 올린다. */
  saved: boolean;
};

/** 서버가 실패 코드로 답함 (예: U005 MY 사진 6장 가득, U006 사진 ID 오류). */
export class PluginApiError extends Error {
  readonly code: string;
  constructor(api: string, code: string, msg: string) {
    super(`${api} failed: ${code} ${msg}`);
    this.code = code;
  }
}

/** MY 사진 6장 가득. */
export const CODE_MY_IMAGES_FULL = "U005";

function toIdList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** 주소가 https 인 사진만, 최대 6장 — 서버 값이 화면 <img src> 로 가므로 다른 스킴은 버린다. */
function toMyImages(v: unknown): MyImageDto[] {
  if (!Array.isArray(v)) return [];
  const out: MyImageDto[] = [];
  for (const item of v) {
    const id = (item as { imageId?: unknown })?.imageId;
    const url = (item as { imageUrl?: unknown })?.imageUrl;
    if (typeof id === "string" && id && typeof url === "string" && url.startsWith("https://")) {
      out.push({ imageId: id, imageUrl: url });
    }
  }
  return out.slice(0, MY_IMAGE_MAX);
}

function toInt(v: unknown, fallback: number, min: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min ? n : fallback;
}

/** 응답 DATA 를 단말이 쓰는 모양으로 맞춘다. 빠진 값은 명세 기본값. */
function toSettingsResponse(d: Record<string, unknown>): PluginSettingsResponse {
  return {
    themeIndex: toInt(d.themeIndex, 0, 0),
    priceDisplayTheme: String(d.priceDisplayTheme ?? "").toUpperCase() === "DARK" ? "DARK" : "LIGHT",
    isPointLookupEnabled: d.isPointLookupEnabled === true,
    isMinPointEnabled: d.isMinPointEnabled === true,
    minimumPoint: toInt(d.minimumPoint, 0, 0),
    autoCloseTimeout: toInt(d.autoCloseTimeout, 5, 1),
    inactiveCloseTimeout: toInt(d.inactiveCloseTimeout, 30, 1),
    myImages: toMyImages(d.myImages),
    myThemeImageIds: toIdList(d.myThemeImageIds),
    myThemeIntervalSeconds: toInt(d.myThemeIntervalSeconds, 10, 1),
    saved: d.saved === true,
  };
}

/** GET — 서버에 저장된 환경설정. 저장한 적 없으면 서버가 기본값 + saved:false. 실패 시 throw. */
export async function fetchPluginSettings(): Promise<PluginSettingsResponse> {
  const { data } = await apiClient.get<ApiEnvelope<Record<string, unknown>>>(SETTINGS_ENDPOINT, {
    params: { businessRegistrationNumber: currentBusinessNumber() },
  });
  if (data.CODE !== "0000" || !data.DATA) {
    throw new PluginApiError("fetchPluginSettings", data.CODE, data.MSG ?? "");
  }
  return toSettingsResponse(data.DATA);
}

/** POST — 환경설정 저장(upsert). 서버가 저장한 최종값을 돌려준다. 실패 시 throw. */
export async function savePluginSettings(settings: PluginSettings): Promise<PluginSettingsResponse> {
  const { data } = await apiClient.post<ApiEnvelope<Record<string, unknown>>>(SETTINGS_ENDPOINT, {
    businessRegistrationNumber: currentBusinessNumber(),
    ...settings,
  });
  if (data.CODE !== "0000" || !data.DATA) {
    throw new PluginApiError("savePluginSettings", data.CODE, data.MSG ?? "");
  }
  return toSettingsResponse(data.DATA);
}

/**
 * POST — 휴대폰이 사진 1장을 올릴 1회용 링크 (명세 3). 6장 가득이면 PluginApiError(U005).
 * uploadUrl 에는 업로드 토큰이 들어 있어 로그에 남기지 않는다 (client.ts 가 가린다).
 */
export async function createUploadLink(): Promise<{ uploadUrl: string; expiresAt: string }> {
  const { data } = await apiClient.post<ApiEnvelope<{ uploadUrl?: unknown; expiresAt?: unknown }>>(UPLOAD_LINK_ENDPOINT);
  if (data.CODE !== "0000" || !data.DATA) {
    throw new PluginApiError("createUploadLink", data.CODE, data.MSG ?? "");
  }
  const { uploadUrl, expiresAt } = data.DATA;
  if (typeof uploadUrl !== "string" || !uploadUrl.startsWith("https://")) {
    throw new PluginApiError("createUploadLink", "BAD_URL", "uploadUrl 이 https 주소가 아님");
  }
  return { uploadUrl, expiresAt: typeof expiresAt === "string" ? expiresAt : "" };
}

/**
 * DELETE — MY 사진 1장 삭제 (명세 4). 서버가 고른 사진에서도 빼고,
 * MY 테마인데 0장이 되면 themeIndex 를 0 으로 바꿔 돌려준다.
 */
export async function deleteMyImage(imageId: string): Promise<{ themeIndex: number; myThemeImageIds: string[] }> {
  const { data } = await apiClient.delete<ApiEnvelope<{ themeIndex?: unknown; myThemeImageIds?: unknown }>>(
    `${MY_IMAGE_ENDPOINT}/${encodeURIComponent(imageId)}`,
  );
  if (data.CODE !== "0000" || !data.DATA) {
    throw new PluginApiError("deleteMyImage", data.CODE, data.MSG ?? "");
  }
  return {
    themeIndex: toInt(data.DATA.themeIndex, 0, 0),
    myThemeImageIds: toIdList(data.DATA.myThemeImageIds),
  };
}
