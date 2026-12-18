import type {
  LighthouseDeviceModel_Serialize,
  LighthouseDeviceType,
  LighthousePowerState,
} from './core-bindings';

export interface LighthouseDevice extends LighthouseDeviceModel_Serialize {
  transitioningToPowerState?: LighthousePowerState;
}

export type { LighthouseDeviceType };

export type LighthouseDevicePowerState = LighthousePowerState;
