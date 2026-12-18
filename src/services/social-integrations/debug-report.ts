import { signal } from "nsh";
import { invokeCore } from "../foundation";

export interface DebugReportMetadata {
  path?: string;
  sizeBytes?: number;
  uploadUrl?: string;
}

export const debugReportPending = signal(false);
export const lastDebugReport = signal<DebugReportMetadata | null>(null);

/** Generates a redacted debug report zip via `oyasumi-core`. */
export async function createDebugReport(
  uiState: Record<string, unknown>,
  options?: { includeSteamvrLogs?: boolean; includeVrchatLogs?: boolean }
): Promise<DebugReportMetadata> {
  debugReportPending.set(true);
  try {
    const res = await invokeCore<DebugReportMetadata>("debug_report_create", {
      uiState,
      includeSteamvrLogs: options?.includeSteamvrLogs ?? false,
      includeVrchatLogs: options?.includeVrchatLogs ?? false,
    });
    const meta: DebugReportMetadata = res && typeof res === "object" ? res : {};
    lastDebugReport.set(meta);
    return meta;
  } finally {
    debugReportPending.set(false);
  }
}

/** Uploads the prepared debug report bundle and returns the upload response. */
export async function uploadDebugReport(): Promise<unknown> {
  debugReportPending.set(true);
  try {
    return await invokeCore("debug_report_upload");
  } finally {
    debugReportPending.set(false);
  }
}

/** Saves the prepared debug report zip to a user-selected file path. */
export async function saveDebugReport(path: string): Promise<void> {
  await invokeCore("debug_report_save", { path });
}

/** Discards the staged temporary debug report archive. */
export async function discardDebugReport(): Promise<void> {
  await invokeCore("debug_report_discard");
  lastDebugReport.set(null);
}

/** Resets debug report signals between tests. */
export function resetDebugReportForTest(): void {
  debugReportPending.set(false);
  lastDebugReport.set(null);
}
