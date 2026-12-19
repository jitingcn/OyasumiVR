import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type BigscreenBeyondFanControlAutomationsConfig,
  type BigscreenBeyondRgbControlAutomationsConfig,
} from "../../models";
import {
  appSettings,
  automationConfigs,
  BSB_MIN_SAFE_FAN_SPEED,
  updateAutomationConfig,
} from "../../services";
import {
  ColorPicker,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  Slider,
  Switch,
  Tabs,
} from "../../ui";
import { sliderNumber } from "./shared";

export interface HmdAutomationsPageProps {
  onOpenDevice?: (deviceId: string) => void;
}

type BsbTriggerKey = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const BSB_TRIGGERS: readonly {
  key: BsbTriggerKey;
  fanSpeedKey: "onSleepEnableFanSpeed" | "onSleepDisableFanSpeed" | "onSleepPreparationFanSpeed";
  rgbKey: "onSleepEnableRgb" | "onSleepDisableRgb" | "onSleepPreparationRgb";
  fanTitleKey: string;
  fanDescKey: string;
  rgbTitleKey: string;
  rgbDescKey: string;
}[] = [
  {
    key: "onSleepEnable",
    fanSpeedKey: "onSleepEnableFanSpeed",
    rgbKey: "onSleepEnableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.description",
  },
  {
    key: "onSleepDisable",
    fanSpeedKey: "onSleepDisableFanSpeed",
    rgbKey: "onSleepDisableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.description",
  },
  {
    key: "onSleepPreparation",
    fanSpeedKey: "onSleepPreparationFanSpeed",
    rgbKey: "onSleepPreparationRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.description",
  },
];

function rgbEquals(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** HMD-specific automations page matching upstream Bigscreen Beyond Fan Speed and RGB LED rows. */
export function HmdAutomationsPage(_props: HmdAutomationsPageProps) {
  const fanConfig = computed<BigscreenBeyondFanControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL
  );
  const rgbConfig = computed<BigscreenBeyondRgbControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL
  );
  const minFanSpeed = computed(() =>
    appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : BSB_MIN_SAFE_FAN_SPEED
  );

  const fanDefaults = AUTOMATION_CONFIGS_DEFAULT.BIGSCREEN_BEYOND_FAN_CONTROL;
  const rgbDefaults = AUTOMATION_CONFIGS_DEFAULT.BIGSCREEN_BEYOND_RGB_CONTROL;

  return (
    <Pane
      title={t("hmd-automations.title")}
      tabs={
        <Tabs
          testID="hmd-automations-tabs"
          value="BIGSCREEN_BEYOND"
          onChange={() => {}}
          options={[
            {
              value: "BIGSCREEN_BEYOND",
              label: t("hmd-automations.tabs.bigscreenBeyond"),
            },
          ]}
        />
      }
      scrollable
      testID="hmd-automations-page"
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("hmd-automations.bigscreenBeyond.description")}
      </Text>

      {/* Bigscreen Beyond Fan Speed */}
      <SettingCategory title={t("hmd-automations.bigscreenBeyond.fanControl.title")}>
        <SettingList testID="hmd-automations-bsb-fan-card">
          <Each of={BSB_TRIGGERS} key={(tr) => tr.key}>
            {(tr) => {
              const triggerEnabled = () => Boolean(fanConfig()[tr().key]);
              const speed = () => fanConfig()[tr().fanSpeedKey];
              const isModified = () =>
                triggerEnabled() !== Boolean(fanDefaults[tr().key]) ||
                speed() !== fanDefaults[tr().fanSpeedKey];

              return (
                <SettingRow
                  testID={`hmd-bsb-fan-row-${tr().key}`}
                  title={t(tr().fanTitleKey)}
                  description={t(tr().fanDescKey)}
                  onResetDefault={
                    isModified()
                      ? () =>
                          updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                            enabled: true,
                            [tr().key]: fanDefaults[tr().key],
                            [tr().fanSpeedKey]: fanDefaults[tr().fanSpeedKey],
                          })
                      : undefined
                  }
                >
                  <View class="flex-row items-center gap-3">
                    <View class="flex-row items-center gap-2">
                      <Slider
                        testID={`hmd-bsb-fan-slider-${tr().key}`}
                        class="w-40"
                        accessibilityLabel={`${t(tr().fanTitleKey)} ${t("hmd-automations.bigscreenBeyond.fanControl.title")}`}
                        value={Math.max(minFanSpeed(), speed())}
                        min={minFanSpeed()}
                        max={100}
                        step={1}
                        disabled={!triggerEnabled()}
                        onChange={(e) =>
                          updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                            enabled: true,
                            [tr().fanSpeedKey]: Math.round(sliderNumber(e.value)),
                          })
                        }
                      />
                      <Text
                        class={`w-10 text-right font-mono text-(length:--type-xs) tabular-nums ${
                          triggerEnabled() ? "text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        {`${Math.round(speed())}%`}
                      </Text>
                    </View>
                    <Switch
                      testID={`hmd-bsb-fan-switch-${tr().key}`}
                      checked={triggerEnabled()}
                      accessibilityLabel={t(tr().fanTitleKey)}
                      onChange={(e) =>
                        updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                          enabled: true,
                          [tr().key]: e.checked,
                        })
                      }
                    />
                  </View>
                </SettingRow>
              );
            }}
          </Each>
        </SettingList>
      </SettingCategory>

      {/* Bigscreen Beyond RGB LED */}
      <SettingCategory title={t("hmd-automations.bigscreenBeyond.rgb.title")}>
        <SettingList testID="hmd-automations-bsb-rgb-card">
          <Each of={BSB_TRIGGERS} key={(tr) => tr.key}>
            {(tr) => {
              const triggerEnabled = () => Boolean(rgbConfig()[tr().key]);
              const ledRgb = () => rgbConfig()[tr().rgbKey];
              const defRgb = () => rgbDefaults[tr().rgbKey];
              const isModified = () =>
                triggerEnabled() !== Boolean(rgbDefaults[tr().key]) ||
                !rgbEquals(ledRgb(), defRgb());

              return (
                <SettingRow
                  testID={`hmd-bsb-rgb-row-${tr().key}`}
                  title={t(tr().rgbTitleKey)}
                  description={t(tr().rgbDescKey)}
                  onResetDefault={
                    isModified()
                      ? () => {
                          const [r, g, b] = defRgb();
                          updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                            enabled: true,
                            [tr().key]: rgbDefaults[tr().key],
                            [tr().rgbKey]: [r, g, b],
                          });
                        }
                      : undefined
                  }
                >
                  <View class="flex-row items-center gap-3">
                    <ColorPicker
                      testID={`hmd-bsb-rgb-picker-${tr().key}`}
                      value={ledRgb()}
                      disabled={!triggerEnabled()}
                      accessibilityLabel={`${t(tr().rgbTitleKey)} ${t("hmd-automations.bigscreenBeyond.rgb.title")}`}
                      onChange={(nextRgb) =>
                        updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                          enabled: true,
                          [tr().rgbKey]: nextRgb,
                        })
                      }
                    />
                    <Switch
                      testID={`hmd-bsb-rgb-switch-${tr().key}`}
                      checked={triggerEnabled()}
                      accessibilityLabel={t(tr().rgbTitleKey)}
                      onChange={(e) =>
                        updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                          enabled: true,
                          [tr().key]: e.checked,
                        })
                      }
                    />
                  </View>
                </SettingRow>
              );
            }}
          </Each>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
