import type { AudioDeviceDto, AudioDeviceType } from './core-bindings';

export type { AudioDeviceDto, AudioDeviceType };

export interface AudioDevice extends AudioDeviceDto {
  parsedName?: AudioDeviceParsedName;
  persistentId?: string;
}

export interface AudioDeviceParsedName {
  display: string;
  driver: string;
}
