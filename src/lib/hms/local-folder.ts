/**
 * A copy of the hospital data kept in a folder on this computer.
 *
 * This device only: the folder choice is stored on this device and is never
 * synced. The copy is one file, `kegh-hms-data.keg`, replaced on each save. It is
 * the same format as Settings > Export .keg, so it can be imported with the
 * existing Import & merge button.
 *
 * Uses the browser's folder access (File System Access API), so it works in
 * Chrome and Edge on a computer. Other browsers can still export by hand.
 */
import { packState } from "./pack";
import { getPassphrase } from "./sync";
import { clearFolderHandle, loadFolderHandle, saveFolderHandle } from "./db";
import type { HmsState, Settings } from "./types";

export const LOCAL_FILE_NAME = "kegh-hms-data.keg";

export type FolderPermission = "granted" | "prompt" | "denied";

interface WritableFile {
  createWritable(): Promise<{
    write(data: BufferSource): Promise<void>;
    close(): Promise<void>;
  }>;
}

/** The parts of a browser folder handle this app uses. */
export interface FolderHandle {
  readonly name: string;
  queryPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<WritableFile>;
}

type PickerWindow = {
  showDirectoryPicker?: (opts?: { mode?: "readwrite" }) => Promise<FolderHandle>;
};

/** True when the browser can keep a copy in a folder (Chrome and Edge on a computer). */
export function folderBackupSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as PickerWindow).showDirectoryPicker === "function"
  );
}

/** Ask the user to choose a folder. Must run directly from a click. Null when cancelled. */
export async function pickFolder(): Promise<FolderHandle | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) throw new Error("This browser cannot save to a folder. Use Chrome or Edge.");
  try {
    return await picker.call(window, { mode: "readwrite" });
  } catch (err) {
    if ((err as Error).name === "AbortError") return null;
    throw err;
  }
}

/**
 * Whether the folder can be written now. `ask` shows the browser's prompt, which
 * only works from a click (the browser forgets the permission on restart).
 */
export async function folderPermission(
  handle: FolderHandle,
  ask: boolean,
): Promise<FolderPermission> {
  const opts = { mode: "readwrite" as const };
  let state: PermissionState = (await handle.queryPermission?.(opts)) ?? "granted";
  if (state === "prompt" && ask && handle.requestPermission) {
    state = await handle.requestPermission(opts);
  }
  return state === "granted" ? "granted" : state === "denied" ? "denied" : "prompt";
}

/** Why a copy cannot be written right now, or null when it can. Plain language. */
export function folderSaveProblem(o: {
  encryptionEnabled: boolean;
  passphrase: string;
  permission: FolderPermission;
}): string | null {
  if (o.permission !== "granted") {
    return "Allow access to the folder again: press Allow access in Settings.";
  }
  if (o.encryptionEnabled && !o.passphrase) {
    return "Enter the backup passphrase in Settings to save an encrypted copy.";
  }
  return null;
}

/** Write the copy: one file, replaced. Encrypted only when `passphrase` is given. */
export async function writeFolderCopy(
  handle: FolderHandle,
  state: HmsState,
  passphrase?: string,
): Promise<void> {
  const bytes = await packState(state, passphrase || undefined);
  const file = await handle.getFileHandle(LOCAL_FILE_NAME, { create: true });
  const writable = await file.createWritable();
  await writable.write(bytes as BufferSource);
  await writable.close();
}

/* Writes run one at a time, so an automatic save and a manual save never overlap. */
let chain: Promise<unknown> = Promise.resolve();
function queueFolderWrite<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

/**
 * Save the copy to the chosen folder and report the outcome through `report`.
 * Resolves true when the copy was written.
 */
export function saveFolderCopy(
  state: HmsState,
  settings: Pick<Settings, "encryptionEnabled">,
  ask: boolean,
  report: (patch: Partial<Settings>) => void,
): Promise<boolean> {
  return queueFolderWrite(async () => {
    const handle = await loadFolderHandle<FolderHandle>();
    if (!handle) {
      report({ localFolderError: "No folder chosen. Choose one in Settings." });
      return false;
    }
    try {
      const permission = await folderPermission(handle, ask);
      const passphrase = getPassphrase();
      const problem = folderSaveProblem({
        encryptionEnabled: settings.encryptionEnabled,
        passphrase,
        permission,
      });
      if (problem) {
        report({ localFolderError: problem });
        return false;
      }
      await writeFolderCopy(handle, state, settings.encryptionEnabled ? passphrase : undefined);
      report({
        localFolderSavedAt: Date.now(),
        localFolderError: "",
        localFolderName: handle.name,
      });
      return true;
    } catch (err) {
      report({ localFolderError: `Could not save to the folder: ${(err as Error).message}` });
      return false;
    }
  });
}

/** Remember the chosen folder on this device. */
export async function rememberFolder(handle: FolderHandle): Promise<void> {
  await saveFolderHandle(handle);
}

/** Forget the folder on this device. The files already in it are left alone. */
export async function forgetFolder(): Promise<void> {
  await clearFolderHandle();
}
