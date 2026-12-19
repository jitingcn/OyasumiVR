import { computed, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { LOCALE_METADATA, SUPPORTED_LOCALES, t, type LocaleCode } from "../i18n";
import { FrameLimitConfigOptions, type FrameLimitConfigOption } from "../models";
import { Badge } from "./Badge";
import { Slider } from "./Controls";
import { Input, NumberInput } from "./Fields";
import { FlagIcon } from "./FlagIcon";
import { Icon } from "./Icon";
import { Dialog, Menu, MenuItem, Popover, Tooltip } from "./Overlays";
import { controlMotion, focusRing, pressScale } from "./styles";

// ============================================================================
// DurationInput (H : M : S)
// ============================================================================

export interface DurationInputProps {
  /** Duration in milliseconds. */
  valueMs: number;
  onChange: (valueMs: number) => void;
  minMs?: number;
  maxMs?: number;
  showHours?: boolean;
  showMinutes?: boolean;
  showSeconds?: boolean;
  disabled?: boolean;
  testID?: string;
  class?: string;
}

function splitDurationMs(ms: number): { hours: number; minutes: number; seconds: number } {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { hours, minutes, seconds };
}

/** Upstream-style H : M : S duration editor emitting milliseconds. */
export function DurationInput(props: DurationInputProps) {
  const showHours = () => props.showHours !== false;
  const showMinutes = () => props.showMinutes !== false;
  const showSeconds = () => props.showSeconds !== false;

  const parts = computed(() => splitDurationMs(props.valueMs));

  const clampAndEmit = (hours: number, minutes: number, seconds: number) => {
    const h = Math.max(0, Math.floor(Number.isFinite(hours) ? hours : 0));
    const m = Math.max(0, Math.min(59, Math.floor(Number.isFinite(minutes) ? minutes : 0)));
    const s = Math.max(0, Math.min(59, Math.floor(Number.isFinite(seconds) ? seconds : 0)));
    let nextMs = (h * 3600 + m * 60 + s) * 1000;
    if (props.minMs !== undefined) nextMs = Math.max(props.minMs, nextMs);
    if (props.maxMs !== undefined) nextMs = Math.min(props.maxMs, nextMs);
    props.onChange(nextMs);
  };

  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1.5 ${props.disabled ? "opacity-50" : ""} ${props.class ?? ""}`}
    >
      <If when={showHours()}>
        <View class="flex-row items-center gap-1">
          <NumberInput
            testID={props.testID ? `${props.testID}-hours` : undefined}
            size="sm"
            class="w-[74px]"
            min={0}
            max={99}
            step={1}
            disabled={props.disabled}
            accessibilityLabel="Hours"
            value={parts().hours}
            onChange={(event) => {
              if (event.value === null) return;
              clampAndEmit(event.value, parts().minutes, parts().seconds);
            }}
          />
          <Text class="text-(length:--type-xs) text-muted-foreground">h</Text>
        </View>
      </If>
      <If when={showMinutes()}>
        <View class="flex-row items-center gap-1">
          <NumberInput
            testID={props.testID ? `${props.testID}-minutes` : undefined}
            size="sm"
            class="w-[74px]"
            min={0}
            max={59}
            step={1}
            disabled={props.disabled}
            accessibilityLabel={t("shared.time.minutes")}
            value={parts().minutes}
            onChange={(event) => {
              if (event.value === null) return;
              clampAndEmit(parts().hours, event.value, parts().seconds);
            }}
          />
          <Text class="text-(length:--type-xs) text-muted-foreground">m</Text>
        </View>
      </If>
      <If when={showSeconds()}>
        <View class="flex-row items-center gap-1">
          <NumberInput
            testID={props.testID ? `${props.testID}-seconds` : undefined}
            size="sm"
            class="w-[74px]"
            min={0}
            max={59}
            step={1}
            disabled={props.disabled}
            accessibilityLabel={t("shared.time.seconds")}
            value={parts().seconds}
            onChange={(event) => {
              if (event.value === null) return;
              clampAndEmit(parts().hours, parts().minutes, event.value);
            }}
          />
          <Text class="text-(length:--type-xs) text-muted-foreground">s</Text>
        </View>
      </If>
    </View>
  );
}

// ============================================================================
// ColorPicker (Compact Swatch Trigger + Popover)
// ============================================================================

const COLOR_PICKER_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly rgb: readonly [number, number, number];
}> = [
  { id: "off", label: "Off", rgb: [0, 0, 0] },
  { id: "white", label: "White", rgb: [255, 255, 255] },
  { id: "rose", label: "Oyasumi Pink", rgb: [255, 83, 112] },
  { id: "red", label: "Red", rgb: [255, 48, 48] },
  { id: "amber", label: "Amber", rgb: [255, 160, 32] },
  { id: "green", label: "Green", rgb: [64, 210, 96] },
  { id: "cyan", label: "Cyan", rgb: [32, 200, 232] },
  { id: "blue", label: "Blue", rgb: [64, 130, 255] },
  { id: "violet", label: "Violet", rgb: [168, 85, 247] },
];

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHexString(rgb: readonly [number, number, number]): string {
  const hex = (n: number) => clampByte(n).toString(16).padStart(2, "0").toUpperCase();
  return `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}`;
}

function parseHexToRgb(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

export interface ColorPickerProps {
  value: readonly [number, number, number];
  onChange: (value: [number, number, number]) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** Compact color swatch button opening a popover with presets, hex input, and RGB sliders. */
export function ColorPicker(props: ColorPickerProps) {
  const open = signal(false);
  const hexDraft = signal<string | null>(null);
  const hexValue = computed(() => hexDraft() ?? rgbToHexString(props.value));
  const swatchBg = computed(
    () => `rgb(${clampByte(props.value[0])}, ${clampByte(props.value[1])}, ${clampByte(props.value[2])})` // data-color
  );

  const commitChannel = (channel: 0 | 1 | 2, val: number) => {
    const next: [number, number, number] = [
      clampByte(props.value[0]),
      clampByte(props.value[1]),
      clampByte(props.value[2]),
    ];
    next[channel] = clampByte(val);
    hexDraft.set(null);
    props.onChange(next);
  };

  return (
    <Popover
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open);
        if (!event.open) hexDraft.set(null);
      }}
      placement="bottom"
      align="end"
      offset={6}
      popupClass="w-72 gap-3 p-3"
      trigger={
        <BaseButton
          testID={props.testID}
          disabled={props.disabled}
          accessibilityLabel={props.accessibilityLabel ?? hexValue()}
          class={`h-7 px-2 rounded-(--radius) border border-surface-3 bg-surface-0 flex-row items-center gap-2 hover:bg-surface-2 active:opacity-80 disabled:opacity-50 ${focusRing} ${controlMotion} ${props.class ?? ""}`}
        >
          <View
            class="size-4 rounded-sm border border-surface-4"
            style={{ backgroundColor: swatchBg() }} // data-color
          />
          <Text class="font-mono text-(length:--type-xs) tabular-nums text-foreground">
            {hexValue()}
          </Text>
        </BaseButton>
      }
    >
      <View testID={props.testID ? `${props.testID}-popover` : undefined} class="gap-3">
        <View class="flex-row items-center gap-2">
          <View
            class="size-8 shrink-0 rounded-(--radius) border border-surface-3"
            style={{ backgroundColor: swatchBg() }} // data-color
          />
          <Input
            size="sm"
            class="flex-1 font-mono"
            value={hexValue()}
            accessibilityLabel="Hex color"
            onChange={(event) => {
              hexDraft.set(event.value);
              const parsed = parseHexToRgb(event.value);
              if (parsed) {
                props.onChange(parsed);
              }
            }}
          />
        </View>

        <View class="flex-row flex-wrap gap-1.5">
          <Each of={COLOR_PICKER_PRESETS} key={(preset) => preset.id}>
            {(preset) => (
              <BaseButton
                accessibilityLabel={preset().label}
                tooltip={<Tooltip placement="top" label={preset().label} />}
                onPress={() => {
                  hexDraft.set(null);
                  props.onChange([preset().rgb[0], preset().rgb[1], preset().rgb[2]]);
                }}
                class={`size-6 rounded-sm border border-surface-3 hover:scale-110 active:opacity-80 ${focusRing} ${controlMotion}`}
                style={{
                  backgroundColor: `rgb(${preset().rgb[0]}, ${preset().rgb[1]}, ${preset().rgb[2]})`, // data-color
                }}
              />
            )}
          </Each>
        </View>

        <View class="gap-2">
          {(
            [
              { idx: 0 as const, label: "R" },
              { idx: 1 as const, label: "G" },
              { idx: 2 as const, label: "B" },
            ] as const
          ).map((ch) => (
            <View class="flex-row items-center gap-2">
              <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                {ch.label}
              </Text>
              <Slider
                class="flex-1"
                min={0}
                max={255}
                step={1}
                value={clampByte(props.value[ch.idx])}
                accessibilityLabel={ch.label}
                onChange={(event) => {
                  const v = Array.isArray(event.value) ? event.value[0] : event.value;
                  commitChannel(ch.idx, v);
                }}
              />
              <Text class="w-8 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                {String(clampByte(props.value[ch.idx]))}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </Popover>
  );
}

// ============================================================================
// FrameLimiterSelector (Upstream 5+2 Segmented Grid)
// ============================================================================

const FRAME_LIMIT_PRIMARY_OPTIONS = FrameLimitConfigOptions.slice(0, 5); // [5, 4, 3, 2, 1] -> 17%, 20%, 25%, 33%, 50%
const FRAME_LIMIT_STACKED_OPTIONS = FrameLimitConfigOptions.slice(5, 7); // [0, 'AUTO'] -> No limit, Auto

function frameLimitOptionLabel(option: FrameLimitConfigOption): string {
  switch (option) {
    case "DISABLED":
      return t("frame-limiter.selector.disabled");
    case "AUTO":
      return t("frame-limiter.selector.auto");
    case 0:
      return t("frame-limiter.selector.noLimit");
    default:
      return `${Math.round((1 / (option + 1)) * 100)}%`;
  }
}

function frameLimitOptionFps(
  option: FrameLimitConfigOption,
  displayFrequency: number | undefined
): string {
  if (!displayFrequency || typeof option !== "number" || option === 0) return "";
  const fps = Math.round((1 / (option + 1)) * displayFrequency);
  return `~${fps}fps`;
}

export interface FrameLimiterSelectorProps {
  /** Live active value reported by SteamVR (used on the direct-control row). */
  activeValue?: FrameLimitConfigOption;
  /** Configured automation value (used on the sleep trigger rows). */
  configuredValue?: FrameLimitConfigOption;
  /** Connected HMD refresh rate in Hz (renders `~XXfps` second line when known). */
  displayFrequency?: number;
  disabled?: boolean;
  /** Optional centered overlay message when disabled (e.g. SteamVR offline). */
  disabledOverlayMessage?: string;
  onSelect: (value: FrameLimitConfigOption) => void;
  testID?: string;
  class?: string;
}

/** Upstream OyasumiVR 5+2 visual frame-limiter button selector (`17%..50%` + stacked `Unlimited`/`Auto`). */
export function FrameLimiterSelector(props: FrameLimiterSelectorProps) {
  const isHighlighted = (option: FrameLimitConfigOption) =>
    props.activeValue === option || props.configuredValue === option;

  return (
    <View
      testID={props.testID}
      class={`relative rounded-(--radius) bg-surface-0 border border-surface-3 overflow-hidden ${props.class ?? ""}`}
    >
      <View class={`flex-row items-stretch ${props.disabled ? "opacity-15" : ""}`}>
        <Each of={FRAME_LIMIT_PRIMARY_OPTIONS} key={(opt) => String(opt)}>
          {(opt) => {
            const selected = () => isHighlighted(opt());
            const fps = () => frameLimitOptionFps(opt(), props.displayFrequency);
            return (
              <BaseButton
                testID={props.testID ? `${props.testID}-opt-${String(opt())}` : undefined}
                disabled={props.disabled}
                selected={selected()}
                accessibilityLabel={frameLimitOptionLabel(opt())}
                onPress={() => props.onSelect(opt())}
                class={`min-w-[46px] min-h-[44px] px-2 py-1 border-r border-surface-3 items-center justify-center gap-0.5 ${
                  selected()
                    ? "bg-primary hover:opacity-95"
                    : "bg-surface-0 hover:bg-surface-2"
                } active:opacity-80 ${focusRing} ${controlMotion}`}
              >
                <Text
                  class={`font-mono text-(length:--type-xs) font-medium tabular-nums ${
                    selected() ? "text-primary-foreground" : "text-foreground"
                  }`}
                >
                  {frameLimitOptionLabel(opt())}
                </Text>
                <If when={fps().length > 0}>
                  <Text
                    class={`font-mono text-[10px] tabular-nums ${
                      selected() ? "text-primary-foreground/80" : "text-muted-foreground"
                    }`}
                  >
                    {fps()}
                  </Text>
                </If>
              </BaseButton>
            );
          }}
        </Each>

        <View class="flex-col items-stretch min-w-[74px]">
          <Each of={FRAME_LIMIT_STACKED_OPTIONS} key={(opt) => String(opt)}>
            {(opt) => {
              const selected = () => isHighlighted(opt());
              const isFirst = () => opt() === 0;
              return (
                <BaseButton
                  testID={props.testID ? `${props.testID}-opt-${String(opt())}` : undefined}
                  disabled={props.disabled}
                  selected={selected()}
                  accessibilityLabel={frameLimitOptionLabel(opt())}
                  tooltip={
                    opt() === "AUTO" ? (
                      <Tooltip placement="left" label={t("frame-limiter.selector.autoDescription")} />
                    ) : undefined
                  }
                  onPress={() => props.onSelect(opt())}
                  class={`flex-1 min-h-[22px] px-2.5 py-0.5 items-center justify-center ${
                    isFirst() ? "border-b border-surface-3" : ""
                  } ${
                    selected()
                      ? "bg-primary hover:opacity-95"
                      : "bg-surface-0 hover:bg-surface-2"
                  } active:opacity-80 ${focusRing} ${controlMotion}`}
                >
                  <Text
                    class={`text-(length:--type-xs) font-medium ${
                      selected() ? "text-primary-foreground" : "text-foreground"
                    }`}
                  >
                    {frameLimitOptionLabel(opt())}
                  </Text>
                </BaseButton>
              );
            }}
          </Each>
        </View>
      </View>

      <If when={Boolean(props.disabled && props.disabledOverlayMessage)}>
        <View class="absolute inset-0 items-center justify-center bg-surface-0/88 px-2.5">
          <Text class="text-center text-(length:--type-xs) leading-snug font-medium text-foreground">
            {props.disabledOverlayMessage ?? ""}
          </Text>
        </View>
      </If>
    </View>
  );
}

// ============================================================================
// ControllerBindingControl (Upstream <app-controller-binding>)
// ============================================================================

export type ControllerBindingError =
  | "STEAMVR_INACTIVE"
  | "DASHBOARD_OPEN"
  | "MISSING_CONTROLLER"
  | "NO_CONTROLLERS"
  | "LOOKUP_FAILED"
  | "UNKNOWN";

export interface ControllerBindingInfo {
  localizedControllerType?: string;
  localizedHand?: string;
  localizedInputSource?: string;
  slotName?: string;
}

export interface ControllerBindingControlProps {
  binding?: ControllerBindingInfo | null;
  error?: ControllerBindingError | null;
  hasLeftHand?: boolean;
  hasRightHand?: boolean;
  disabled?: boolean;
  onOpenDesktop: () => void;
  onOpenVr: () => void;
  testID?: string;
  class?: string;
}

function bindingErrorMessage(error: ControllerBindingError): string {
  switch (error) {
    case "STEAMVR_INACTIVE":
      return t("comp.controller-binding.errors.STEAMVR_INACTIVE.message");
    case "DASHBOARD_OPEN":
      return t("comp.controller-binding.errors.DASHBOARD_OPEN.message");
    case "LOOKUP_FAILED":
      return t("comp.controller-binding.errors.LOOKUP_FAILED.message");
    case "UNKNOWN":
    default:
      return t("comp.controller-binding.errors.UNKNOWN.message");
  }
}

function bindingSlotLabel(slotName: string | undefined): string {
  switch (slotName) {
    case "click":
      return t("comp.controller-binding.slot.click");
    case "double":
      return t("comp.controller-binding.slot.double");
    case "held":
      return t("comp.controller-binding.slot.held");
    case "long":
      return t("comp.controller-binding.slot.long");
    case "touch":
      return t("comp.controller-binding.slot.touch");
    default:
      return slotName ?? "";
  }
}

/** Upstream `<app-controller-binding>` displaying active OpenVR binding and Desktop/SteamVR config menu. */
export function ControllerBindingControl(props: ControllerBindingControlProps) {
  const showMissingControllers = () =>
    props.error === "MISSING_CONTROLLER" || props.error === "NO_CONTROLLERS";

  const tooltipLabel = computed(() => {
    switch (props.error) {
      case "STEAMVR_INACTIVE":
        return t("comp.controller-binding.errors.STEAMVR_INACTIVE.tooltip");
      case "DASHBOARD_OPEN":
        return t("comp.controller-binding.errors.DASHBOARD_OPEN.tooltip");
      case "MISSING_CONTROLLER":
      case "NO_CONTROLLERS":
        return t("comp.controller-binding.errors.MISSING_CONTROLLER.tooltip");
      default:
        return t("comp.controller-binding.dropdown.description");
    }
  });

  return (
    <Menu
      testID={props.testID}
      placement="bottom"
      align="end"
      offset={6}
      trigger={
        <BaseButton
          testID={props.testID ? `${props.testID}-trigger` : undefined}
          disabled={props.disabled}
          accessibilityLabel={t("comp.controller-binding.dropdown.description")}
          tooltip={<Tooltip placement="left" label={tooltipLabel()} />}
          class={`min-w-[168px] rounded-(--radius) border border-surface-3 bg-surface-0 px-3 py-2 flex-row items-center gap-2.5 hover:bg-surface-2 active:opacity-85 disabled:opacity-50 ${focusRing} ${controlMotion} ${pressScale} ${props.class ?? ""}`}
        >
          <Icon name="controller" size={18} />
          <View class="min-w-0 flex-1">
            <If when={showMissingControllers()}>
              <View class="flex-row items-center gap-2">
                <View class={`flex-row items-center gap-1 ${props.hasLeftHand ? "opacity-100" : "opacity-40"}`}>
                  <Text class="text-(length:--type-xs) font-medium text-foreground">L</Text>
                  <Icon name="controller" size={14} mono tone={props.hasLeftHand ? "success" : "muted-foreground"} />
                </View>
                <View class={`flex-row items-center gap-1 ${props.hasRightHand ? "opacity-100" : "opacity-40"}`}>
                  <Icon name="controller" size={14} mono tone={props.hasRightHand ? "success" : "muted-foreground"} />
                  <Text class="text-(length:--type-xs) font-medium text-foreground">R</Text>
                </View>
              </View>
            </If>
            <If when={!showMissingControllers() && props.error !== null && props.error !== undefined}>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {bindingErrorMessage(props.error!)}
              </Text>
            </If>
            <If when={!props.error && props.binding !== null && props.binding !== undefined}>
              <View class="gap-0.5">
                <If when={Boolean(props.binding?.localizedControllerType)}>
                  <Text class="truncate text-[10px] text-muted-foreground">
                    {props.binding?.localizedControllerType ?? ""}
                  </Text>
                </If>
                <Text class="truncate text-(length:--type-xs) font-medium text-foreground">
                  {`${props.binding?.localizedHand ?? ""} ${props.binding?.localizedInputSource ?? ""}`.trim()}
                </Text>
                <If when={Boolean(props.binding?.slotName)}>
                  <Text class="truncate text-[10px] text-primary">
                    {bindingSlotLabel(props.binding?.slotName)}
                  </Text>
                </If>
              </View>
            </If>
            <If when={!props.error && !props.binding}>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("comp.controller-binding.errors.UNKNOWN.message")}
              </Text>
            </If>
          </View>
          <Icon name="chevron-down" size={13} mono tone="muted-foreground" />
        </BaseButton>
      }
    >
      <View class="px-2.5 py-1">
        <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
          {t("comp.controller-binding.dropdown.description")}
        </Text>
      </View>
      <MenuItem
        testID={props.testID ? `${props.testID}-desktop` : undefined}
        icon="monitor"
        label={t("comp.controller-binding.dropdown.desktop")}
        onSelect={props.onOpenDesktop}
      />
      <MenuItem
        testID={props.testID ? `${props.testID}-vr` : undefined}
        icon="headset"
        label={t("comp.controller-binding.dropdown.vr")}
        onSelect={props.onOpenVr}
      />
    </Menu>
  );
}

// ============================================================================
// LanguagePickerModal (Upstream searchable language picker with flags)
// ============================================================================

export interface LanguagePickerModalProps {
  open: boolean;
  currentLocale: string;
  cnCompliance?: boolean;
  onSelect: (locale: LocaleCode) => void;
  onOpenChange: (event: { open: boolean }) => void;
  testID?: string;
}

/** Upstream searchable language selection dialog displaying country flags, native names, and localized names. */
export function LanguagePickerModal(props: LanguagePickerModalProps) {
  const query = signal("");

  const filteredLocales = computed<readonly LocaleCode[]>(() => {
    const q = query().trim().toLowerCase();
    if (!q) return SUPPORTED_LOCALES;
    return SUPPORTED_LOCALES.filter((code) => {
      const meta = LOCALE_METADATA[code];
      return (
        code.toLowerCase().includes(q) ||
        meta.nativeName.toLowerCase().includes(q) ||
        meta.englishName.toLowerCase().includes(q) ||
        meta.bcp47.toLowerCase().includes(q)
      );
    });
  });

  const handleSelect = (code: LocaleCode) => {
    query.set("");
    props.onSelect(code);
    props.onOpenChange({ open: false });
  };

  return (
    <Dialog
      testID={props.testID ?? "language-picker-modal"}
      open={props.open}
      size="md"
      title={t("comp.language-picker-modal.title")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpenChange={(event) => {
        if (!event.open) query.set("");
        props.onOpenChange(event);
      }}
    >
      <View class="gap-3">
        <Input
          testID="language-picker-search"
          leadingIcon="search"
          value={query()}
          placeholder={t("comp.language-picker-modal.search")}
          accessibilityLabel={t("comp.language-picker-modal.search")}
          onChange={(event) => query.set(event.value)}
          onSubmit={() => {
            const first = filteredLocales()[0];
            if (first) handleSelect(first);
          }}
        />

        <If
          when={filteredLocales().length > 0}
          else={
            <View class="py-8 items-center justify-center">
              <Text class="text-(length:--type-sm) text-muted-foreground">
                {t("comp.language-picker-modal.noResults")}
              </Text>
            </View>
          }
        >
          <Scroll class="max-h-80" contentClass="gap-1 pr-1">
            <Each of={filteredLocales()} key={(code) => code}>
              {(code) => {
                const meta = () => LOCALE_METADATA[code()];
                const isCurrent = () => props.currentLocale === code();
                const showEnglish = () => meta().nativeName !== meta().englishName;
                return (
                  <BaseButton
                    testID={`language-picker-option-${code()}`}
                    selected={isCurrent()}
                    accessibilityLabel={`${meta().nativeName} (${meta().englishName})`}
                    onPress={() => handleSelect(code())}
                    class={`w-full rounded-(--radius) px-3 py-2.5 flex-row items-center gap-3 ${
                      isCurrent()
                        ? "bg-surface-3 border border-primary/50"
                        : "bg-surface-1 hover:bg-surface-2 border border-transparent"
                    } active:opacity-85 ${focusRing} ${controlMotion}`}
                  >
                    <FlagIcon code={code()} cnCompliance={props.cnCompliance} width={22} height={16} />
                    <View class="min-w-0 flex-1 flex-row items-baseline gap-2">
                      <Text class="text-(length:--type-sm) font-medium text-foreground">
                        {meta().nativeName}
                      </Text>
                      <If when={showEnglish()}>
                        <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                          {meta().englishName}
                        </Text>
                      </If>
                    </View>
                    <If when={isCurrent()}>
                      <Badge
                        size="sm"
                        tone="primary"
                        label={t("comp.language-picker-modal.current")}
                      />
                    </If>
                  </BaseButton>
                );
              }}
            </Each>
          </Scroll>
        </If>
      </View>
    </Dialog>
  );
}
