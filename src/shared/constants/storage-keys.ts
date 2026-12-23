/**
 * StorageKeys — 로컬 저장소 키 모음.
 *
 * PharmPoint Android ConfigKey (DataStore Preferences key) 대응.
 * 명명 규칙: settings_<feature>_<name> (snake_case)
 */
export const StorageKeys = {
  BAUD_RATE:              "settings_baud_rate",
  MIN_POINT:              "settings_min_point",
  IS_MIN_POINT_ENABLED:   "settings_is_min_point_enabled",
  /** 대기화면 [포인트 조회] 버튼 노출 여부 "true" | "false" */
  IS_LOOKUP_ENABLED:      "settings_is_lookup_enabled",
  RESULT_TIMEOUT_SECONDS: "settings_result_timeout_seconds",
  INACTIVITY_TIMEOUT_SECONDS: "settings_inactivity_timeout_seconds",
  /** 대기화면 배경 테마 (0~4 = 테마 A~E, src/ui/main-themes, 5 = MY 테마) */
  IDLE_THEME_INDEX:       "settings_idle_theme_index",
  /** 가격표시 테마 "LIGHT" | "DARK" */
  PRICE_DISPLAY_THEME:    "settings_price_display_theme",
  /**
   * MY 테마 — 서버(설정 불러오기)가 정한 값을 대기화면용으로 담아 둔다 (JSON).
   * 사진은 서버에만 있다. 여기는 마지막으로 받은 목록 [{imageId, imageUrl}].
   */
  MY_IMAGES:              "settings_my_images",
  /** MY 테마로 고른 사진 ID (고른 순서, JSON 배열) */
  MY_THEME_IMAGE_IDS:     "settings_my_theme_image_ids",
  /** MY 테마 사진 전환 시간(초) */
  MY_THEME_INTERVAL_SECONDS: "settings_my_theme_interval_seconds",
} as const;

export const StorageDefaults = {
  MIN_POINT:              1000,
  IS_MIN_POINT_ENABLED:   true,
  /** 설정한 적 없으면 미사용 — 대기화면에 [포인트 조회] 버튼을 보이지 않는다. */
  IS_LOOKUP_ENABLED:      false,
  RESULT_TIMEOUT_SECONDS: 5,
  INACTIVITY_TIMEOUT_SECONDS: 30,
  IDLE_THEME_INDEX:       0,
  PRICE_DISPLAY_THEME:    "LIGHT",
  MY_THEME_INTERVAL_SECONDS: 10,
} as const;
