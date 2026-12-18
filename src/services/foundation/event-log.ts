import { computed, signal } from "nsh";
import {
  EVENT_LOG_DEFAULT,
  type EventLog,
  type EventLogDraft,
  type EventLogEntry,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import { appSettings } from "./app-settings";
import { getStoreKey, setStoreKey } from "./store";

const MAX_EVENT_LOG_ENTRIES = 1000;

/** Full persisted `EventLog` signal (`event-log.dat`). */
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

/** Loads persisted event log entries from `event-log.dat`. */
export function initEventLog(): EventLog {
  const loaded = getStoreKey<EventLog>("event_log", "EVENT_LOG", EVENT_LOG_DEFAULT);
  const normalized: EventLog = {
    version: 6,
    logs: Array.isArray(loaded.logs) ? loaded.logs.slice(0, MAX_EVENT_LOG_ENTRIES) : [],
  };
  eventLog.set(normalized);
  return normalized;
}

/** Prepends a timestamped event log entry, enforces the ring buffer limit, and persists. */
export function logEvent(draft: EventLogDraft): EventLogEntry {
  const entry = {
    ...draft,
    id: generateEventId(),
    time: Date.now(),
  } as EventLogEntry;
  const next: EventLog = {
    version: 6,
    logs: [entry, ...eventLog().logs].slice(0, MAX_EVENT_LOG_ENTRIES),
  };
  eventLog.set(next);
  setStoreKey("event_log", "EVENT_LOG", next);
  return entry;
}

/** Clears all entries from the event log and persists immediately. */
export function clearEventLog(): void {
  const empty: EventLog = { version: 6, logs: [] };
  eventLog.set(empty);
  setStoreKey("event_log", "EVENT_LOG", empty, { immediate: true });
}

/** Resets in-memory event log state between tests. */
export function resetEventLogForTest(): void {
  eventLog.set(deepClone(EVENT_LOG_DEFAULT));
}
