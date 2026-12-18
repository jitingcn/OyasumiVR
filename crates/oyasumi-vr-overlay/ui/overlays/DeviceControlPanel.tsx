import { Text, View } from "nsh";
import type {
  OverlayDeviceSummary,
  OverlayStateSnapshot,
} from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { formatBatteryPercent, type OverlayUiAction } from "../types";
import { OverlayBadge, OverlayButton, OverlayIcon } from "./OverlayControls";

export interface DeviceControlPanelProps {
  state: OverlayStateSnapshot;
  onAction: (action: OverlayUiAction) => void;
}

interface DeviceRowProps {
  device: OverlayDeviceSummary;
  deviceClass: "controller" | "tracker";
  onAction: (action: OverlayUiAction) => void;
}

function deviceDisplayName(device: OverlayDeviceSummary): string {
  const model = device.modelNumber.trim();
  if (model.length > 0) return model;
  const manufacturer = device.manufacturerName.trim();
  if (manufacturer.length > 0) return manufacturer;
  const serial = device.serialNumber.trim();
  if (serial.length > 0) return serial;
  return `#${device.index}`;
}

function DeviceRow(props: DeviceRowProps) {
  const pct = () => formatBatteryPercent(props.device.battery);
  const batteryTone = () => {
    if (props.device.isCharging) return "success" as const;
    if (pct() <= 20) return "destructive" as const;
    if (pct() <= 40) return "warning" as const;
    return "default" as const;
  };

  return (
    <View
      testID={`overlay-device-row-${props.device.index}`}
      class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
    >
      <View class="min-w-0 flex-1 flex-row items-center gap-2">
        <OverlayIcon
          name={props.deviceClass === "controller" ? "gamepad" : "radio"}
          size={15}
          tone="primary"
        />
        <Text
          style={{ numberOfLines: 1 }}
          class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-foreground"
        >
          {deviceDisplayName(props.device)}
        </Text>
      </View>

      <View class="shrink-0 flex-row items-center gap-1.5">
        <If when={props.device.providesBatteryStatus || props.device.isCharging}>
          <OverlayBadge
            testID={`overlay-device-battery-${props.device.index}`}
            size="sm"
            tone={batteryTone()}
            icon={props.device.isCharging ? "battery-charging" : "battery"}
            label={`${pct()}%`}
          />
        </If>
        <If when={props.device.isCharging}>
          <OverlayBadge
            testID={`overlay-device-charging-${props.device.index}`}
            size="sm"
            tone="success"
            icon="zap"
          />
        </If>
        <OverlayButton
          testID={`overlay-device-power-off-${props.device.index}`}
          variant="secondary"
          size="sm"
          icon="power"
          loading={props.device.isTurningOff}
          disabled={!props.device.canPowerOff || props.device.isTurningOff}
          label={
            props.device.isTurningOff
              ? t("device-manager.status.turningOff")
              : t("device-manager.actions.powerOff")
          }
          onPress={() =>
            props.onAction({
              type: "powerOffDevice",
              index: props.device.index,
              deviceClass: props.deviceClass,
            })
          }
        />
      </View>
    </View>
  );
}

export function DeviceControlPanel(props: DeviceControlPanelProps) {
  const controllers = () => props.state.deviceInfo.controllers;
  const trackers = () => props.state.deviceInfo.trackers;

  const canPowerOffControllers = () =>
    controllers().some((d) => d.canPowerOff && !d.isTurningOff);
  const canPowerOffTrackers = () =>
    trackers().some((d) => d.canPowerOff && !d.isTurningOff);

  const singleLine = (value: string) => value.replace(/\s*\n\s*/g, " ");

  return (
    <View testID="overlay-devices-panel" class="flex-1 gap-2">
      <View class="flex-row gap-2">
        <OverlayButton
          testID="overlay-power-off-all-controllers"
          variant="secondary"
          size="sm"
          icon="gamepad"
          disabled={!canPowerOffControllers()}
          label={singleLine(t("overlay.dashboard.deviceControl.turnOff.AllControllers"))}
          onPress={() =>
            props.onAction({ type: "powerOffAllDevices", target: "controllers" })
          }
          class="flex-1"
        />
        <OverlayButton
          testID="overlay-power-off-all-trackers"
          variant="secondary"
          size="sm"
          icon="radio"
          disabled={!canPowerOffTrackers()}
          label={singleLine(t("overlay.dashboard.deviceControl.turnOff.AllTrackers"))}
          onPress={() =>
            props.onAction({ type: "powerOffAllDevices", target: "trackers" })
          }
          class="flex-1"
        />
      </View>

      <View testID="overlay-controllers-section" class="gap-1.5">
        <View class="flex-row items-center justify-between">
          <Text class="text-(length:--type-xs) font-semibold text-muted-foreground">
            {t("comp.device-list.category.Controller")}
          </Text>
          <OverlayBadge size="sm" tone="secondary" label={String(controllers().length)} />
        </View>
        <If
          when={controllers().length > 0}
          else={
            <View class="rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("comp.device-list.noDevices")}
              </Text>
            </View>
          }
        >
          <View class="gap-1.5">
            <Each of={controllers().slice(0, 3)} key={(device) => device.index}>
              {(device) => (
                <DeviceRow
                  device={device()}
                  deviceClass="controller"
                  onAction={props.onAction}
                />
              )}
            </Each>
          </View>
        </If>
      </View>

      <View testID="overlay-trackers-section" class="gap-1.5">
        <View class="flex-row items-center justify-between">
          <Text class="text-(length:--type-xs) font-semibold text-muted-foreground">
            {t("comp.device-list.category.GenericTracker")}
          </Text>
          <OverlayBadge size="sm" tone="secondary" label={String(trackers().length)} />
        </View>
        <If
          when={trackers().length > 0}
          else={
            <View class="rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("comp.device-list.noDevices")}
              </Text>
            </View>
          }
        >
          <View class="gap-1.5">
            <Each of={trackers().slice(0, 4)} key={(device) => device.index}>
              {(device) => (
                <DeviceRow
                  device={device()}
                  deviceClass="tracker"
                  onAction={props.onAction}
                />
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
