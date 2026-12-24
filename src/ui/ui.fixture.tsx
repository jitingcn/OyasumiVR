import { mount, signal, Text, View } from "nsh";
import {
  Accordion,
  AccordionItem,
  Alert,
  AlertDialog,
  Badge,
  BrightnessSlider,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  CodeEditor,
  ColorTempSlider,
  DataTable,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  LineChart,
  Menu,
  MenuItem,
  MenuSeparator,
  NumberInput,
  Pane,
  Popover,
  RadioGroup,
  SectionHeader,
  SegmentedControl,
  Select,
  SettingRow,
  Slider,
  Spinner,
  StatusDot,
  Switch,
  Tabs,
  Textarea,
  TimeInput,
  ToastHost,
  Tooltip,
  pushToast,
  type DataTableColumn,
  type SelectItem,
} from "./index";

const SELECT_ITEMS: SelectItem[] = [
  { value: "simple", title: "Simple Mode" },
  { value: "advanced", title: "Advanced Mode" },
  { value: "hardware", title: "Hardware Only" },
];

const TABLE_COLUMNS: DataTableColumn[] = [
  { key: "device", title: "Device", width: 160 },
  { key: "battery", title: "Battery", width: 80 },
];

const TABLE_ROWS = [
  { device: "Index HMD", battery: "100%" },
  { device: "Left Controller", battery: "82%" },
];

const CHART_DATA = [
  { t: 0, bpm: 64 },
  { t: 1, bpm: 62 },
  { t: 2, bpm: 58 },
  { t: 3, bpm: 60 },
];

function UiHarness() {
  const pressCount = signal(0);
  const iconPressCount = signal(0);
  const sleepEnabled = signal(false);
  const autoAccept = signal(false);
  const radioChoice = signal<"whitelist" | "blacklist">("whitelist");
  const sliderVal = signal(40);
  const brightness = signal(75);
  const cct = signal(3400);
  const nameText = signal("");
  const noteText = signal("");
  const numVal = signal<number | null>(15);
  const timeVal = signal("23:30");
  const modeVal = signal<string | null>("simple");
  const activeTab = signal<"general" | "display" | "data">("general");
  const segment = signal<"auto" | "manual">("auto");
  const accordionOpen = signal<string[]>([]);
  const dialogOpen = signal(false);
  const alertOpen = signal(false);
  const alertConfirmed = signal(false);
  const popoverOpen = signal(false);
  const menuChoice = signal("none");
  const oscCode = signal("sleep 1000ms\nosc /avatar/parameters/Sleeping true");

  return (
    <Pane scrollable testID="ui-harness">
      <SectionHeader
        title="OyasumiVR UI Gallery"
        description="Interactive verification surface for NSH 0.11.0 controls"
        icon="moon"
        badge={<Badge label="NSH 0.11.0" tone="primary" icon="sparkles" />}
        actions={
          <View class="flex-row items-center gap-2">
            <StatusDot status="online" accessibilityLabel="VRChat Online" testID="status-dot" />
            <Icon name="bed" size={20} tone="primary" testID="hero-icon" accessibilityLabel="Sleep icon" />
            <IconButton
              testID="icon-action-btn"
              icon="bell"
              accessibilityLabel="Trigger bell"
              tooltip={<Tooltip label="Trigger bell" />}
              onPress={() => iconPressCount.update((n) => n + 1)}
            />
          </View>
        }
      />

      <Tabs
        testID="main-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          { value: "general", label: "General Tab", icon: "sliders" },
          { value: "display", label: "Display Tab", icon: "sun" },
          { value: "data", label: "Data Tab", icon: "activity" },
        ]}
      />

      <Text testID="active-tab-text" class="text-(length:--type-sm) text-muted-foreground">
        {`Tab: ${activeTab()}`}
      </Text>

      <If when={activeTab() === "general"}>
        <Card>
          <CardHeader>
            <CardTitle>Actions & Selection</CardTitle>
            <CardDescription>Buttons, switches, checkboxes, radios, selects, and overlays</CardDescription>
          </CardHeader>
          <CardContent>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="counter-btn"
                variant="primary"
                icon="zap"
                label={`Pressed ${pressCount()}`}
                onPress={() => pressCount.update((n) => n + 1)}
              />
              <Button testID="disabled-btn" variant="secondary" label="Disabled Action" disabled />
              <Button testID="open-dialog-btn" variant="outline" label="Open Dialog" onPress={() => dialogOpen.set(true)} />
              <Button testID="open-alert-btn" variant="destructive" label="Open Alert" onPress={() => alertOpen.set(true)} />
              <Button
                testID="push-toast-btn"
                variant="info"
                label="Show Toast"
                onPress={() => pushToast({ title: "Sleep Mode Active", description: "Automations running", tone: "success" })}
              />
              <Text testID="icon-btn-count" class="text-(length:--type-xs) text-muted-foreground">
                {`Bell: ${iconPressCount()}`}
              </Text>
              <Text testID="alert-state" class="text-(length:--type-xs) text-muted-foreground">
                {`AlertConfirmed: ${alertConfirmed() ? "yes" : "no"}`}
              </Text>
            </View>

            <Divider />

            <SettingRow title="Sleep Mode" description="Enable automatic sleep automations" icon="moon">
              <Switch
                testID="sleep-switch"
                label={sleepEnabled() ? "Sleep On" : "Sleep Off"}
                checked={sleepEnabled()}
                onChange={(e) => sleepEnabled.set(e.checked)}
              />
            </SettingRow>

            <Checkbox
              testID="accept-checkbox"
              label={autoAccept() ? "Auto Accept Enabled" : "Auto Accept Disabled"}
              checked={autoAccept()}
              onChange={(e) => autoAccept.set(e.checked)}
            />

            <RadioGroup
              testID="list-radio"
              axis="horizontal"
              value={radioChoice()}
              onChange={(e) => radioChoice.set(e.value)}
              options={[
                { value: "whitelist", label: "Whitelist Mode" },
                { value: "blacklist", label: "Blacklist Mode" },
              ]}
            />
            <Text testID="radio-value" class="text-(length:--type-xs) text-muted-foreground">
              {`Radio: ${radioChoice()}`}
            </Text>

            <Field label="Brightness Mode" description="Pick simple or advanced control">
              <Select
                testID="mode-select"
                accessibilityLabel="Brightness Mode"
                items={SELECT_ITEMS}
                value={modeVal()}
                onChange={(e) => modeVal.set(e.value)}
                placeholder="Choose mode"
              />
            </Field>
            <Text testID="select-value" class="text-(length:--type-xs) text-muted-foreground">
              {`Mode: ${modeVal() ?? "none"}`}
            </Text>

            <SegmentedControl
              testID="control-mode"
              value={segment()}
              onChange={(e) => segment.set(e.value)}
              options={[
                { value: "auto", label: "Auto Segment" },
                { value: "manual", label: "Manual Segment" },
              ]}
            />
            <Text testID="segment-value" class="text-(length:--type-xs) text-muted-foreground">
              {`Segment: ${segment()}`}
            </Text>

            <View class="flex-row items-center gap-3">
              <Popover
                open={popoverOpen()}
                onOpenChange={(e) => popoverOpen.set(e.open)}
                trigger={<Button testID="popover-trigger" variant="outline" label="Toggle Popover" />}
              >
                <Text testID="popover-body" class="text-(length:--type-sm) text-popover-foreground">
                  Popover Details Visible
                </Text>
              </Popover>

              <Menu
                trigger={<Button testID="menu-trigger" variant="outline" label="Open Menu" trailingIcon="chevron-down" />}
              >
                <MenuItem label="Preset One" icon="sparkles" onSelect={() => menuChoice.set("preset-1")} />
                <MenuSeparator />
                <MenuItem label="Delete Preset" icon="trash" destructive onSelect={() => menuChoice.set("delete")} />
              </Menu>
              <Text testID="menu-value" class="text-(length:--type-xs) text-muted-foreground">
                {`Menu: ${menuChoice()}`}
              </Text>
            </View>

            <Accordion value={accordionOpen()} onChange={(e) => accordionOpen.set(e.value)}>
              <AccordionItem value="advanced" label="Advanced Options" icon="settings">
                <Text testID="accordion-body" class="text-(length:--type-sm) text-foreground">
                  Accordion Panel Content
                </Text>
              </AccordionItem>
            </Accordion>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "display"}>
        <Card>
          <CardHeader>
            <CardTitle>Sliders & Inputs</CardTitle>
            <CardDescription>Slider, BrightnessSlider, ColorTempSlider, Input, Textarea, NumberInput, TimeInput</CardDescription>
          </CardHeader>
          <CardContent>
            <Slider
              testID="basic-slider"
              accessibilityLabel="Volume Slider"
              value={sliderVal()}
              min={0}
              max={100}
              step={10}
              onChange={(e) => sliderVal.set(Array.isArray(e.value) ? e.value[0] : e.value)}
            />
            <Text testID="slider-value" class="font-mono text-(length:--type-sm) text-foreground">
              {`Slider: ${sliderVal()}`}
            </Text>

            <BrightnessSlider
              testID="brightness-slider"
              label="Headset Brightness"
              value={brightness()}
              transitioning
              transitionTarget={20}
              onChange={(v) => brightness.set(v)}
            />

            <ColorTempSlider
              testID="cct-slider"
              label="Colour Temperature"
              value={cct()}
              onChange={(v) => cct.set(v)}
            />

            <Field label="Preset Name">
              <Input
                testID="name-input"
                placeholder="Enter preset name"
                value={nameText()}
                onChange={(e) => nameText.set(e.value)}
              />
            </Field>
            <Text testID="input-value" class="text-(length:--type-xs) text-muted-foreground">
              {`Name: ${nameText()}`}
            </Text>

            <Field label="Notes">
              <Textarea
                testID="notes-textarea"
                rows={3}
                placeholder="Write notes"
                value={noteText()}
                onChange={(e) => noteText.set(e.value)}
              />
            </Field>

            <View class="flex-row items-center gap-4">
              <NumberInput
                testID="delay-number"
                accessibilityLabel="Delay Seconds"
                value={numVal()}
                min={0}
                max={120}
                step={5}
                onChange={(e) => numVal.set(e.value)}
                class="w-36"
              />
              <TimeInput
                testID="bedtime-input"
                accessibilityLabel="Bedtime"
                value={timeVal()}
                onChange={(e) => timeVal.set(e.value)}
              />
            </View>

            <Alert tone="warning" title="Hardware Control" description="Requires supported HMD" />
            <Spinner label="Syncing devices" />
            <EmptyState icon="glasses" title="No Trackers" description="Connect a tracker to begin" />
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "data"}>
        <Card>
          <CardHeader>
            <CardTitle>Data Views</CardTitle>
            <CardDescription>DataTable, CodeEditor, and LineChart</CardDescription>
          </CardHeader>
          <CardContent>
            <DataTable
              testID="devices-table"
              columns={TABLE_COLUMNS}
              data={TABLE_ROWS}
              stripe
              class="h-36"
            />
            <CodeEditor
              testID="osc-editor"
              value={oscCode()}
              language="plain"
              onChange={(e) => oscCode.set(e.value)}
              class="h-32"
            />
            <LineChart
              testID="hr-chart"
              data={CHART_DATA}
              x="t"
              y="bpm"
              area
              tone="primary"
              accessibilityLabel="Heart rate history"
            />
          </CardContent>
        </Card>
      </If>

      <Dialog
        testID="sample-dialog"
        open={dialogOpen()}
        title="Configure Sleep Automation"
        description="Adjust thresholds for automatic sleep mode."
        showCloseButton
        closeLabel="Close Dialog"
        onOpenChange={(e) => dialogOpen.set(e.open)}
        footer={
          <Button testID="dialog-done-btn" variant="primary" label="Done" onPress={() => dialogOpen.set(false)} />
        }
      >
        <Text testID="dialog-body" class="text-(length:--type-sm) text-foreground">
          Dialog Body Visible
        </Text>
      </Dialog>

      <AlertDialog
        testID="sample-alert"
        open={alertOpen()}
        title="Delete Automation?"
        description="This action cannot be undone."
        destructive
        confirmLabel="Confirm Delete"
        cancelLabel="Keep It"
        onConfirm={() => alertConfirmed.set(true)}
        onOpenChange={(e) => alertOpen.set(e.open)}
      />

      <ToastHost testID="toast-host" />
    </Pane>
  );
}

mount(UiHarness);
