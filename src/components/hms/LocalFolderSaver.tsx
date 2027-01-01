import { useEffect, useRef } from "react";
import { useHms } from "@/lib/hms/store";
import { saveFolderCopy } from "@/lib/hms/local-folder";

/** Wait this long after the last change, so a burst of edits writes once. */
const DEBOUNCE_MS = 3000;

/**
 * Keeps the copy in the chosen folder up to date. Renders nothing. Does nothing
 * until a folder is on and the data has loaded.
 */
export function LocalFolderSaver() {
  const { settings, updateSettings, state, ready } = useHms();
  const on = settings.localFolderOn;
  const encrypted = settings.encryptionEnabled;
  const latest = useRef({ state, encrypted });
  latest.current = { state, encrypted };

  useEffect(() => {
    if (!ready || !on) return;
    const id = setTimeout(() => {
      const { state: current, encrypted: enc } = latest.current;
      void saveFolderCopy(current, { encryptionEnabled: enc }, false, updateSettings);
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [ready, on, state, encrypted, updateSettings]);

  return null;
}
