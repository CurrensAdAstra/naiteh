import { useEffect, useState } from "react";

import { openDocument } from "../../lib/openDocument";
import { formatAppError } from "../../lib/types";
import { useEditorStore } from "../../state/editorStore";
import { useUIStore } from "../../state/uiStore";
import { todayLocal } from "../calendar/dateUtils";

/** Use the normal editor/autosave/conflict workflow for the daily scratchpad. */
export function useHomeScratchpad(enabled: boolean) {
  const [date, setDate] = useState(todayLocal);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const openKey = useEditorStore((s) => s.open?.key ?? null);
  const ready = openKey === `journal:${date}`;

  useEffect(() => {
    if (!enabled) return;
    // A workspace can stay open overnight. Re-check on focus as well, in
    // case the computer slept through the midnight timer.
    let timer: ReturnType<typeof setTimeout>;
    function checkDate() {
      setDate(todayLocal());
      clearTimeout(timer);
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(checkDate, midnight.getTime() - Date.now() + 100);
    }
    checkDate();
    window.addEventListener("focus", checkDate);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", checkDate);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const isRelevant = () =>
      !cancelled && useUIStore.getState().viewMode === "home" && date === todayLocal();
    setError(null);
    if (ready) {
      // Returning Home must keep any unsaved scratchpad text in memory.
      useUIStore.getState().setEditorMode("edit");
    } else {
      void openDocument(
        { kind: "journal", date },
        { edit: true, isRelevant },
      ).then(
        (opened) => {
          // A capture may supersede this read and then fail itself. Keep
          // the scratchpad recoverable instead of leaving a loading state.
          if (!opened && isRelevant()) setError("Opening was interrupted by another document request.");
        },
        (e: unknown) => {
          if (isRelevant()) setError(formatAppError(e));
        },
      );
    }
    return () => { cancelled = true; };
  }, [enabled, date, ready, attempt]);

  return { ready, error, retry: () => setAttempt((n) => n + 1) };
}
