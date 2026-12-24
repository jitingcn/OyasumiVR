import { writeFile } from "fs/promises";
import { Canvas, cleanup, computed, Scroll, signal, Text, token, View } from "nsh";
import { FileDialog } from "nsh/desktop";
import type { SleepingPose } from "../models";
import {
  automationConfigs, dismissAllToasts, dismissToast, getSleepDetectorThresholdValues,
  invokeCore, lastSleepDetectorResult, onCoreEvent, setSteamAchievement, showToast,
  sleepDetectorState, steamActive, type SleepDetectorStateReportHandlingResult, type SleepDetectorThreshold,
} from "../services";
import { Button, Dialog, Select, Slider, Tabs, Toast } from "../ui";

const windows = [1440, 1080, 720, 360, 120, 60, 30, 10, 5, 1].map((minutes) => ({
  title: minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`, value: String(minutes),
}));

interface Decision {
  result: SleepDetectorStateReportHandlingResult;
  firstSeen: number;
  lastSeen: number;
  amountSeen: number;
}

// A recording continues while the dialog is closed, until Stop is pressed.
const timeData: { time: number; value: number }[] = [];
const reportHandlingData: Decision[] = [];
const revision = signal(0);
const recording = signal(false);
let thresholdValues: SleepDetectorThreshold[] = [];
let timer: number | undefined;

function collectFrame() {
  const report = sleepDetectorState();
  if (!report || report.lastLog <= (timeData.at(-1)?.time ?? 0)) return;
  const time = report.lastLog;
  timeData.push({ time, value: report.distanceInLast15Minutes });
  const result = lastSleepDetectorResult();
  const last = reportHandlingData.at(-1);
  if (result && last?.result === result) {
    last.lastSeen = time;
    last.amountSeen++;
  } else if (result) {
    reportHandlingData.push({ firstSeen: time, lastSeen: time, result, amountSeen: 1 });
  }
  const before = time - 86400000;
  if (timeData[0].time < before) timeData.splice(0, timeData.findIndex((v) => v.time >= before));
  while (reportHandlingData.length && reportHandlingData[0].lastSeen < before) reportHandlingData.shift();
  revision.update((n) => n + 1);
}

function toggleRecording() {
  if (recording()) {
    clearInterval(timer);
  } else {
    thresholdValues = getSleepDetectorThresholdValues();
    collectFrame();
    timer = setInterval(collectFrame, 200);
  }
  recording.set(!recording());
}

async function exportData() {
  try {
    const path = await FileDialog.saveFile({ fileName: "sleep-data.json", filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return;
    const config = automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR;
    await writeFile(path, JSON.stringify({ timeData, thresholdValues, reportHandlingData, config }));
    showToast("Sleep data saved", { description: path, tone: "success" });
  } catch (error) {
    showToast("Could not save sleep data", { description: String(error), tone: "destructive" });
  }
}

function SleepDebugger() {
  const minutes = signal("720");
  const recent = computed(() => {
    revision();
    return reportHandlingData.slice(-5).reverse();
  });
  return (
    <View class="gap-3">
      <View class="flex-row items-center gap-2">
        <Button testID="debug-record" variant="primary" label={recording() ? "Stop recording" : "Start recording"} onPress={toggleRecording} />
        <Button label="Export JSON" onPress={exportData} />
        <View class="flex-1" />
        <Select class="w-28" accessibilityLabel="Time range" value={minutes()} items={windows} onChange={(e) => minutes.set(e.value ?? "720")} />
      </View>
      <Text class="text-muted-foreground">Headset movement over 15 minutes (m) · {lastSleepDetectorResult() ?? "Waiting for SteamVR"}</Text>
      <Canvas class="h-44 w-full bg-surface-1" draw={(ctx, size) => {
        revision();
        const duration = Number(minutes()) * 60000;
        const end = timeData.at(-1)?.time ?? Date.now();
        const start = end - duration;
        const thresholds = recording() || thresholdValues.length ? thresholdValues : getSleepDetectorThresholdValues();
        let high = Math.max(1, ...thresholds.map((t) => t.threshold));
        let first = timeData.length;
        while (first > 0 && timeData[first - 1].time >= start) high = Math.max(high, timeData[--first].value);
        const y = (value: number) => size.height - 4 - value / high * (size.height - 8);
        for (const t of thresholds) {
          ctx.fillStyle = token(t.active ? "primary" : "border");
          ctx.fillRect(0, y(t.threshold), size.width, t.active ? 2 : 1);
        }
        ctx.beginPath();
        ctx.strokeStyle = token("foreground");
        for (let i = first; i < timeData.length; i++) {
          const frame = timeData[i];
          const x = (frame.time - start) / duration * size.width;
          if (i === first) ctx.moveTo(x, y(frame.value));
          else ctx.lineTo(x, y(frame.value));
        }
        ctx.stroke();
      }} />
      <View class="flex-row justify-between">
        <Each of={recording() || thresholdValues.length ? thresholdValues : getSleepDetectorThresholdValues()}>
          {(item) => <Text class={item().active ? "text-primary" : "text-muted-foreground"}>{item().sensitivity} {item().threshold.toFixed(2)}</Text>}
        </Each>
      </View>
      <Each of={recent()}>
        {(entry) => <Text class="text-foreground">{new Date(entry().lastSeen).toISOString().slice(11, 19)} UTC · {entry().result} ({entry().amountSeen})</Text>}
      </Each>
    </View>
  );
}

type Vec3 = [number, number, number];
interface Sender { center: Vec3; halfSize: Vec3; axes: Vec3[] }
interface Snapshot {
  rawPose: SleepingPose;
  stablePose: SleepingPose;
  geometry: {
    mainAxisSender: Sender;
    crossAxisSender: Sender;
    receivers: { pose: SleepingPose; center: Vec3; radius: number; colliding: boolean }[];
  };
}

function previewQuaternion(degrees: Vec3) {
  const [x, y, z] = degrees.map((v) => v * Math.PI / 360);
  const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  return [sx*cy*cz + cx*sy*sz, cx*sy*cz - sx*cy*sz, cx*cy*sz - sx*sy*cz, cx*cy*cz + sx*sy*sz];
}

function PoseDebugger() {
  const snapshot = signal<Snapshot | null>(null);
  const angles = signal<Vec3>([0, 0, 0]);
  const orbit = signal(35);
  const live = signal(true);
  const error = signal("");
  let request = 0;
  const stop = onCoreEvent<Snapshot>("sleeping-pose-debug-event", (value) => {
    if (!live()) return;
    request++;
    snapshot.set(value);
  });
  const setLive = (enabled: boolean) => invokeCore("sleeping_pose_set_debug", { enabled });
  async function preview() {
    const id = ++request;
    try {
      const value = await invokeCore<Snapshot>("sleeping_pose_debug_preview", { quaternion: previewQuaternion(angles()) });
      if (id === request) snapshot.set(value);
    } catch (e) {
      if (id === request) error.set(String(e));
    }
  }
  function changeSource(enabled: boolean) {
    live.set(enabled);
    void setLive(enabled).catch((e) => error.set(String(e)));
    if (!enabled) void preview();
  }
  void setLive(true).catch((e) => error.set(String(e)));
  void preview();
  cleanup(() => {
    request++;
    stop();
    void setLive(false).catch((e) => showToast(String(e), { tone: "destructive" }));
  });
  return (
    <View class="gap-3">
      <View class="flex-row items-center gap-3">
        <Button testID="debug-source" label={live() ? "Manual preview" : "Use live headset"} onPress={() => changeSource(!live())} />
        <Text class="text-foreground">Raw {snapshot()?.rawPose ?? "UNKNOWN"} · Stable {snapshot()?.stablePose ?? "UNKNOWN"}</Text>
      </View>
      <If when={error()}><Text class="text-destructive">{error()}</Text></If>
      <View class="flex-row gap-4 items-center">
        <Canvas class="flex-1 h-64 bg-surface-1" draw={(ctx, size) => {
          const geometry = snapshot()?.geometry;
          if (!geometry) return;
          const angle = orbit() * Math.PI / 180;
          const s = Math.sin(angle), c = Math.cos(angle);
          const scale = Math.min(size.width, size.height) / 34;
          const project = ([x, y, z]: number[]): [number, number] => [
            size.width / 2 + scale * (x*c - z*s), size.height / 2 - scale * (0.92*y - 0.39*(x*s + z*c)),
          ];
          for (const receiver of geometry.receivers) {
            ctx.beginPath();
            ctx.strokeStyle = token(receiver.colliding ? "success" : "muted-foreground");
            ctx.lineWidth = receiver.colliding ? 3 : 1;
            ctx.arc(...project(receiver.center), receiver.radius * scale, 0, 2*Math.PI);
            ctx.stroke();
          }
          for (const box of [geometry.mainAxisSender, geometry.crossAxisSender]) {
            const corners = Array.from({ length: 8 }, (_, mask) => project(box.center.map((v, j) =>
              box.axes.reduce((p, axis, i) => p + axis[j] * box.halfSize[i] * (mask & (1 << i) ? 1 : -1), v))));
            ctx.beginPath();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = token(box === geometry.mainAxisSender ? "primary" : "foreground");
            for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) {
              if (i & bit) continue;
              ctx.moveTo(...corners[i]);
              ctx.lineTo(...corners[i | bit]);
            }
            ctx.stroke();
          }
        }} />
        <View class="w-52 gap-2">
          <Each of={["Pitch", "Yaw", "Roll", "Camera"]}>
            {(name, index) => (
              <View class="gap-1">
                <Text class="text-foreground">{name()} {index() === 3 ? orbit() : angles()[index()]}°</Text>
                <Slider min={-180} max={180} step={1} accessibilityLabel={name()}
                  value={index() === 3 ? orbit() : angles()[index()]} onChange={(event) => {
                    const value = Array.isArray(event.value) ? event.value[0] : event.value;
                    if (index() === 3) return orbit.set(value);
                    const next: Vec3 = [...angles()];
                    next[index()] = value;
                    angles.set(next);
                    if (live()) changeSource(false);
                    else void preview();
                  }} />
              </View>
            )}
          </Each>
        </View>
      </View>
      <Text class="text-muted-foreground">Contact · {snapshot()?.geometry.receivers.filter((r) => r.colliding).map((r) => r.pose).join(", ") || "None"}</Text>
    </View>
  );
}

function ToastDebugger() {
  const countdown = signal(0);
  let timer: number | undefined;
  function cancel() {
    clearInterval(timer);
    countdown.set(0);
  }
  cleanup(() => clearInterval(timer));
  return (
    <View class="gap-4">
      <View class="flex-row flex-wrap gap-2">
        <Each of={["info", "success", "warning", "destructive"] as const}>
          {(tone) => <Button label={tone()} onPress={() => showToast("OyasumiVR", { description: tone(), tone: tone() })} />}
        </Each>
        <Button label="Title only" onPress={() => showToast("Sleep Mode")} />
        <Button label="Long title" onPress={() => showToast("The headset was disconnected before OyasumiVR could change its brightness.")} />
        <Button label="Pending" onPress={() => showToast("Waiting for SteamVR…", { id: "debug-pending", timeout: null })} />
        <Button label="Resolve" onPress={() => { dismissToast("debug-pending"); showToast("Connected", { tone: "success" }); }} />
        <Button label="Stack" onPress={() => { for (let i = 1; i <= 4; i++) showToast(`Notification ${i}`); }} />
        <Button label="Dismiss all" onPress={() => { cancel(); dismissAllToasts(); }} />
      </View>
      <Button label="Test countdown" disabled={countdown() > 0} onPress={() => {
        countdown.set(10);
        timer = setInterval(() => {
          if (countdown() > 1) countdown.update((n) => n - 1);
          else { cancel(); showToast("Countdown finished"); }
        }, 1000);
      }} />
      <If when={countdown() > 0}>
        <Toast tone="warning" title={`Countdown · ${countdown()} s`}>
          <Button label="Cancel" size="sm" onPress={cancel} />
        </Toast>
      </If>
    </View>
  );
}

export function DeveloperDebugModal(props: { onClose: () => void }) {
  const tab = signal("sleep");
  return (
    <Dialog testID="developer-debug" open title="Developer tools" showCloseButton size="xl" class="h-[520px] max-h-[92%]"
      onOpenChange={(e) => { if (!e.open) props.onClose(); }}>
      <Tabs value={tab()} onChange={(e) => tab.set(e.value)} options={[
        { value: "sleep", label: "Sleep detection" }, { value: "pose", label: "Sleeping pose" },
        { value: "toast", label: "Toasts" }, { value: "steam", label: "Steam" },
      ]} />
      <Scroll class="flex-1 min-h-0" contentClass="gap-3">
        <If when={tab() === "sleep"}><SleepDebugger /></If>
        <If when={tab() === "pose"}><PoseDebugger /></If>
        <If when={tab() === "toast"}><ToastDebugger /></If>
        <If when={tab() === "steam"}>
          <Text class="text-muted-foreground">{steamActive() ? "Steamworks connected" : "Steamworks inactive"}</Text>
          <Button disabled={!steamActive()} label="Test unknown achievement" onPress={async () => {
            try {
              await setSteamAchievement("NON_EXISTING_ACHIEVEMENT", true);
              showToast("Steam accepted the unknown achievement", { tone: "warning" });
            } catch (e) {
              showToast("Steam rejected the achievement", { description: String(e) });
            }
          }} />
        </If>
      </Scroll>
    </Dialog>
  );
}
