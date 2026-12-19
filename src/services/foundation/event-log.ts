import { computed, signal } from "nsh";
import {
  EVENT_LOG_DEFAULT,
  type EventLog,
  type EventLogDraft,
  type EventLogEntry,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import { appSettings } from "./app-settings";
import { clearStoreData, getStoreKey, persistEventLog } from "./store";

const MAX_LOG_AGE_MS = 48 * 60 * 60 * 1000;
export const eventLog = signal<EventLog>(deepClone(EVENT_LOG_DEFAULT));

/** Event log entries filtered by `appSettings().eventLogTypesHidden`, newest first. */
export const visibleEventLogEntries = computed<EventLogEntry[]>(() => {
  const hidden = new Set(appSettings().eventLogTypesHidden);
  return eventLog().logs.filter((entry) => !hidden.has(entry.type));
});

let idCounter = 0;

function generateEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  idCounter += 1;
  return `evt-${Date.now()}-${idCounter}`;
}

export function initEventLog(): EventLog {
  const loaded = getStoreKey<EventLog>("event_log", "EVENT_LOG", EVENT_LOG_DEFAULT);
  const cutoff = Date.now() - MAX_LOG_AGE_MS;
  const logs = loaded.logs.filter((entry) => entry?.time >= cutoff);
  if (logs.length !== loaded.logs.length) {
    loaded.logs = logs;
    persistEventLog(loaded);
  }
  eventLog.set(loaded);
  return loaded;
}

export function logEvent(draft: EventLogDraft): EventLogEntry {
  const entry = {
    ...draft,
    id: generateEventId(),
    time: Date.now(),
  } as EventLogEntry;
  const cutoff = entry.time - MAX_LOG_AGE_MS;
  const next: EventLog = { version: EVENT_LOG_DEFAULT.version, logs: [entry] };
  for (const previous of eventLog().logs) {
    if (previous.time >= cutoff) next.logs.push(previous);
  }
  persistEventLog(next);
  eventLog.set(next);
  return entry;
}

export async function clearEventLog(): Promise<void> {
  const empty = deepClone(EVENT_LOG_DEFAULT);
  eventLog.set(empty);
  try {
    await clearStoreData("event_log");
  } catch (error) {
    if (eventLog() === empty) initEventLog();
    throw error;
  }
}

/** Resets in-memory event log state between tests. */
export function resetEventLogForTest(): void {
  eventLog.set(deepClone(EVENT_LOG_DEFAULT));
}
