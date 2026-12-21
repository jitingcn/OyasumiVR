export interface GPUDevice {
  name: string;
  id: string;
  type: 'NVIDIA';
  supportsPowerLimiting: boolean;
  minPowerLimit?: number;
  maxPowerLimit?: number;
  defaultPowerLimit?: number;
  powerLimit?: number;
  supportsClockLocking: boolean;
  minGraphicsClockMhz?: number;
  maxGraphicsClockMhz?: number;
  currentGraphicsClockMhz?: number;
}

export interface GPUPowerLimit {
  limit: number;
  default: boolean;
}

export interface GPUClockLimit {
  maxClockMhz: number;
  resetToDefault: boolean;
}
