/**
 * Typed JSON envelope for Rust `oyasumi-core` events delivered to TSX through `oyasumi-native`.
 */
export interface CoreEventEnvelope<T = unknown> {
  name: string;
  payload: T;
}

export type OpenVRStatus = "INACTIVE" | "INITIALIZING" | "INITIALIZED";

export type SleepingPose = "UNKNOWN" | "BACK" | "FRONT" | "LEFT" | "RIGHT" | "UPRIGHT";

export type BuildFlavour = "Dev" | "Standalone" | "Steam";
