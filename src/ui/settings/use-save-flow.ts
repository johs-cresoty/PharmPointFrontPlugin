import { useRef, useState } from "react";

/**
 * 저장 흐름 — 저장 중 중복 클릭을 막고, 성공하면 "저장되었습니다" 를 잠깐 보인다.
 * 저장한 값을 기준값으로 삼아, 다시 바꾸기 전까지 [저장] 이 눌리지 않게 한다.
 *
 * 저장이 실패하면 failed 가 true 가 된다 (테마설정은 '저장하지 못했어요' 팝업을 띄운다).
 * setSaved — 저장 말고 다른 일로 서버 값이 바뀌었을 때 기준값을 맞춘다 (예: MY 사진 삭제).
 */
export function useSaveFlow<T>(initial: T, save: (v: T) => void | Promise<void>) {
  const [saved, setSaved] = useState(initial);
  const [savedToast, setSavedToast] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = async (v: T) => {
    if (saving.current) return;
    saving.current = true;
    try {
      await save(v);
      setSaved(v);
      setSavedToast(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSavedToast(false), 1500);
    } catch (e) {
      console.error("[Settings] 저장 실패:", e);
      setFailed(true);
    } finally {
      saving.current = false;
    }
  };

  return { saved, setSaved, savedToast, failed, clearFailed: () => setFailed(false), save: run };
}
