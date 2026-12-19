import { cleanup, Clipboard, computed, effect, Image, openUrl, signal, Text, View, type ImageAsset } from "nsh";
import approvalPendingSvg from "../../../assets/images/steam-frame-pairing/approval-pending.svg";
import devicesSvg from "../../../assets/images/steam-frame-pairing/devices.svg";
import notFoundSvg from "../../../assets/images/steam-frame-pairing/not-found.svg";
import pairedSvg from "../../../assets/images/steam-frame-pairing/paired.svg";
import requestStoppedSvg from "../../../assets/images/steam-frame-pairing/request-stopped.svg";
import searchingSvg from "../../../assets/images/steam-frame-pairing/searching.svg";
import settingsSvg from "../../../assets/images/steam-frame-pairing/settings.svg";
import setupInterruptedSvg from "../../../assets/images/steam-frame-pairing/setup-interrupted.svg";
import setupRunningSvg from "../../../assets/images/steam-frame-pairing/setup-running.svg";
import { t } from "../../i18n";
import {
  STEAM_FRAME_UNINSTALL_COMMAND,
  type Candidate,
  type DMKnownDevice,
  type ProbeOutcome,
  type RegisterOutcome,
  type SteamFramePage,
  type SteamFramePairing,
  type SteamFrameSetupStage,
} from "../../models";
import {
  addSteamFramePairing,
  checkSteamFrameSshAccess,
  createSteamFramePairingKeys,
  discoverSteamFrameHeadsets,
  getSteamFramePairingForDevice,
  getSteamFrameSshUser,
  onSteamFrameSetupStage,
  removeSteamFrameAccess,
  removeSteamFramePairing,
  requestSteamFrameApproval,
  setUpSteamFrameHelper,
  showToast,
  steamFrameAccessOf,
  steamFrameIdentityOf,
  syncSteamFrameConnections,
  updateSteamFramePairing,
} from "../../services";
import { isValidHostname, isValidIPv4, isValidIPv6 } from "../../utils/regex-utils";
import { Alert, Button, Dialog, Field, Icon, Input, Spinner } from "../../ui";
import { stripHtmlTags } from "./shared";

export interface SteamFramePairingModalProps {
  device: DMKnownDevice | null;
  onClose: () => void;
}

const STEP_LABELS = [
  "before",
  "developer",
  "pairhost",
  "find",
  "approve",
  "install",
  "finished",
] as const;

const SETUP_STAGES: readonly SteamFrameSetupStage[] = ["verify", "install", "connection"];

const STEP_OF_PAGE: Record<SteamFramePage, number> = {
  intro: 0,
  devmode: 1,
  pairhost: 2,
  search: 3,
  found: 3,
  notfound: 3,
  manual: 3,
  notready: 3,
  wrongDevice: 3,
  request: 4,
  awaiting: 4,
  declined: 4,
  timeout: 4,
  uncertain: 4,
  setup: 5,
  setupFailed: 5,
  needsUpdate: 5,
  cancelling: 5,
  cleanupFailed: 5,
  success: 6,
};

const PAGE_ILLUSTRATIONS: Partial<Record<SteamFramePage, ImageAsset>> = {
  devmode: settingsSvg,
  pairhost: settingsSvg,
  search: searchingSvg,
  found: devicesSvg,
  request: devicesSvg,
  notfound: notFoundSvg,
  awaiting: approvalPendingSvg,
  declined: requestStoppedSvg,
  timeout: requestStoppedSvg,
  setup: setupRunningSvg,
  setupFailed: setupInterruptedSvg,
  success: pairedSvg,
};

const BACK_PAGE: Partial<Record<SteamFramePage, SteamFramePage>> = {
  devmode: "intro",
  pairhost: "devmode",
  found: "pairhost",
  notfound: "pairhost",
  manual: "pairhost",
};

const UNINSTALL_GUIDE_URL =
  "https://raphii.co/oyasumivr/hidden/troubleshooting/steam-frame-uninstall/";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Guided multi-step Steam Frame pairing wizard wired to `onSteamFrameSetupStage` and native SSH/helper commands. */
export function SteamFramePairingModal(props: SteamFramePairingModalProps) {
  const page = signal<SteamFramePage>("intro");
  const busy = signal(false);
  const candidates = signal<Candidate[]>([]);
  const selectedIndex = signal(0);
  const manualAddress = signal<string | undefined>(undefined);
  const addressInput = signal("");
  const stage = signal<SteamFrameSetupStage>("verify");
  const errorKey = signal<string | undefined>(undefined);

  let cancelRequested = false;
  let searchSeq = 0;
  let activeSetupAttemptId: string | undefined;

  const isOpen = computed(() => props.device !== null);
  const currentPairing = computed<SteamFramePairing | undefined>(() => {
    const d = props.device;
    return d ? getSteamFramePairingForDevice(d.id) : undefined;
  });

  const stepIndex = computed(() =>
    page() === "setupFailed" && !currentPairing()?.hostKeyPin
      ? STEP_OF_PAGE.awaiting
      : STEP_OF_PAGE[page()]
  );

  const illustration = computed(() => PAGE_ILLUSTRATIONS[page()]);
  const backTarget = computed(() => (busy() ? undefined : BACK_PAGE[page()]));
  const stageIndex = computed(() => SETUP_STAGES.indexOf(stage()));
  const canCancelPairing = computed(
    () => !["success", "cancelling", "cleanupFailed", "setupFailed"].includes(page())
  );
  const validAddress = computed(() => {
    const raw = addressInput().trim();
    return isValidIPv4(raw) || isValidIPv6(raw) || isValidHostname(raw);
  });

  const resetState = () => {
    cancelRequested = false;
    searchSeq += 1;
    activeSetupAttemptId = undefined;
    page.set("intro");
    busy.set(false);
    candidates.set([]);
    selectedIndex.set(0);
    manualAddress.set(undefined);
    addressInput.set("");
    stage.set("verify");
    errorKey.set(undefined);
  };

  // Subscribe to native helper setup stage progress events while open.
  effect(() => {
    if (!isOpen()) return;
    const unsub = onSteamFrameSetupStage((event) => {
      if (event.attemptId !== activeSetupAttemptId) return;
      stage.set(event.stage);
    });
    cleanup(() => unsub());
  });

  const go = (target: SteamFramePage) => {
    searchSeq += 1;
    page.set(target);
    errorKey.set(undefined);
    busy.set(false);
  };

  const closeWizard = () => {
    if (!busy()) {
      resetState();
    }
    props.onClose();
  };

  const probeAccess = (pairing: SteamFramePairing): Promise<ProbeOutcome> =>
    checkSteamFrameSshAccess(steamFrameAccessOf(pairing));

  const probeUntilReady = async (pairing: SteamFramePairing): Promise<ProbeOutcome> => {
    let probe = await probeAccess(pairing);
    for (
      let attempt = 1;
      attempt < 6 && probe.status !== "ok" && probe.status !== "hostKeyChanged";
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      probe = await probeAccess(pairing);
    }
    return probe;
  };

  const cleanupRemote = async (
    pairing: SteamFramePairing,
    mode: "unused" | "uninstall"
  ): Promise<{ status: string }> => {
    const outcome = await removeSteamFrameAccess({
      access: steamFrameAccessOf(pairing),
      pcId: pairing.id,
      publicKey: pairing.publicKey,
      mode,
    });
    if (outcome && typeof outcome === "object" && "status" in outcome) {
      return { status: String((outcome as { status: unknown }).status) };
    }
    return { status: "done" };
  };

  const removeAttempt = async (initialPairing: SteamFramePairing): Promise<boolean> => {
    let pairing = initialPairing;
    if (!pairing.hostKeyPin && pairing.mayBeApproved) {
      const probe = await probeUntilReady(pairing);
      if (probe.status === "ok") {
        const updated = await updateSteamFramePairing(pairing.deviceId, {
          hostKeyPin: probe.hostKeyPin,
        });
        if (updated) pairing = updated;
      } else if (probe.status !== "rejected") {
        return false;
      }
    }

    if (pairing.hostKeyPin) {
      const outcome = await cleanupRemote(pairing, "unused");
      if (outcome.status !== "done" && outcome.status !== "rejected") {
        return false;
      }
    }

    try {
      await removeSteamFramePairing(pairing.deviceId);
    } catch {
      // Headset is already clean; ignore local removal failure.
    }
    return true;
  };

  const finishCancel = async () => {
    cancelRequested = false;
    const pairing = currentPairing();
    if (!pairing || pairing.complete) {
      resetState();
      props.onClose();
      return;
    }

    page.set("cancelling");
    errorKey.set(undefined);
    busy.set(true);
    let removed = false;
    try {
      removed = await removeAttempt(pairing);
    } catch {
      removed = false;
    }
    if (removed) {
      resetState();
      props.onClose();
    } else {
      page.set("cleanupFailed");
      busy.set(false);
    }
  };

  const stopForCancel = (): boolean => {
    if (!cancelRequested) return false;
    void finishCancel();
    return true;
  };

  const handleCancel = async () => {
    if (busy()) {
      cancelRequested = true;
      page.set("cancelling");
      errorKey.set(undefined);
      return;
    }
    await finishCancel();
  };

  const leaveCleanup = async () => {
    const pairing = currentPairing();
    if (pairing && !pairing.complete) {
      await removeSteamFramePairing(pairing.deviceId).catch(() => {});
    }
    resetState();
    props.onClose();
  };

  const discover = async () => {
    const seq = ++searchSeq;
    page.set("search");
    manualAddress.set(undefined);
    errorKey.set(undefined);
    busy.set(true);
    try {
      const list = await discoverSteamFrameHeadsets();
      if (stopForCancel() || seq !== searchSeq) return;
      candidates.set(list);
      selectedIndex.set(0);
      busy.set(false);
      page.set(list.length > 0 ? "found" : "notfound");
    } catch {
      if (stopForCancel() || seq !== searchSeq) return;
      busy.set(false);
      page.set("notfound");
    }
  };

  const connectManual = async () => {
    if (!validAddress()) return;
    const addr = addressInput().trim();
    const seq = ++searchSeq;
    page.set("search");
    manualAddress.set(addr);
    errorKey.set(undefined);
    busy.set(true);
    try {
      const user = await getSteamFrameSshUser(addr);
      if (stopForCancel() || seq !== searchSeq) return;
      candidates.set(user ? [{ name: addr, address: addr }] : []);
      selectedIndex.set(0);
      busy.set(false);
      page.set(user ? "found" : "notfound");
    } catch {
      if (stopForCancel() || seq !== searchSeq) return;
      busy.set(false);
      page.set("notfound");
    }
  };

  const runSetup = async () => {
    const dev = props.device;
    const pairing = currentPairing();
    if (!dev || !pairing) return;
    const identity = steamFrameIdentityOf(dev);
    if (!identity) return;

    if (!pairing.hostKeyPin) {
      await register();
      return;
    }

    activeSetupAttemptId = makeId("setup");
    page.set("setup");
    stage.set("verify");
    errorKey.set(undefined);
    busy.set(true);
    try {
      const result = await setUpSteamFrameHelper({
        attemptId: activeSetupAttemptId,
        access: steamFrameAccessOf(pairing),
        pcId: pairing.id,
        token: pairing.token,
        publicKey: pairing.publicKey,
        identity,
      });
      if (cancelRequested) {
        await finishCancel();
        return;
      }

      switch (result.status) {
        case "complete":
          await updateSteamFramePairing(pairing.deviceId, {
            complete: true,
            certPin: result.certPin,
            port: result.port,
            helperVersion: result.helperVersion,
          });
          await syncSteamFrameConnections().catch(() => {});
          cancelRequested = false;
          busy.set(false);
          page.set("success");
          return;
        case "wrongDevice": {
          page.set("wrongDevice");
          const outcome = await cleanupRemote(pairing, "unused").catch(() => ({
            status: "failed",
          }));
          await removeSteamFramePairing(pairing.deviceId).catch(() => {});
          cancelRequested = false;
          busy.set(false);
          errorKey.set(
            outcome.status === "done" || outcome.status === "rejected"
              ? undefined
              : "wrongDeviceAccessLeft"
          );
          return;
        }
        case "needsAppUpdate":
          busy.set(false);
          page.set("needsUpdate");
          return;
        case "identityMissing":
          busy.set(false);
          errorKey.set("identityMissing");
          page.set("setupFailed");
          return;
        case "unreachable":
          busy.set(false);
          errorKey.set("offline");
          page.set("setupFailed");
          return;
        default:
          busy.set(false);
          errorKey.set("setupFailed");
          page.set("setupFailed");
      }
    } catch {
      if (stopForCancel()) return;
      busy.set(false);
      errorKey.set("setupFailed");
      page.set("setupFailed");
    }
  };

  const approved = async (hostKeyPin: string) => {
    const pairing = currentPairing();
    if (!pairing) return;
    await updateSteamFramePairing(pairing.deviceId, { hostKeyPin });
    await runSetup();
  };

  const confirmAccess = async () => {
    page.set("request");
    busy.set(true);
    const pairing = currentPairing();
    if (!pairing) return;
    const probe = await probeUntilReady(pairing);
    if (probe.status === "ok") {
      if (cancelRequested) {
        await updateSteamFramePairing(pairing.deviceId, { hostKeyPin: probe.hostKeyPin });
        await finishCancel();
        return;
      }
      await approved(probe.hostKeyPin);
      return;
    }
    if (stopForCancel()) return;
    if (probe.status === "hostKeyChanged") {
      busy.set(false);
      errorKey.set("setupFailed");
      page.set("setupFailed");
      return;
    }
    busy.set(false);
    page.set("uncertain");
  };

  const register = async () => {
    const pairing = currentPairing();
    if (!pairing) return;

    page.set("request");
    errorKey.set(undefined);
    busy.set(true);
    try {
      const probe = await probeAccess(pairing);
      if (stopForCancel()) return;
      if (probe.status === "ok") {
        await approved(probe.hostKeyPin);
        return;
      }
      if (probe.status === "hostKeyChanged") {
        busy.set(false);
        errorKey.set("setupFailed");
        page.set("setupFailed");
        return;
      }

      page.set("awaiting");
      const prevMayBeApproved = Boolean(pairing.mayBeApproved);
      try {
        await updateSteamFramePairing(pairing.deviceId, { mayBeApproved: true });
      } catch {
        if (stopForCancel()) return;
        busy.set(false);
        errorKey.set("persistence");
        page.set("found");
        return;
      }
      if (stopForCancel()) return;

      const outcome: RegisterOutcome = await requestSteamFrameApproval(
        pairing.address,
        pairing.publicKey
      );
      if (outcome === "registered" || outcome === "lost" || outcome === "failed") {
        if (cancelRequested) {
          await finishCancel();
          return;
        }
        await confirmAccess();
        return;
      }

      await updateSteamFramePairing(pairing.deviceId, { mayBeApproved: prevMayBeApproved });
      if (stopForCancel()) return;
      const pages: Partial<Record<RegisterOutcome, SteamFramePage>> = {
        declined: "declined",
        timeout: "timeout",
        notReady: "notready",
        unreachable: "notfound",
      };
      busy.set(false);
      page.set(pages[outcome] ?? "uncertain");
    } catch {
      if (stopForCancel()) return;
      busy.set(false);
      errorKey.set("persistence");
    }
  };

  const pairSelected = async () => {
    const dev = props.device;
    const candidate = candidates()[selectedIndex()];
    if (!dev || !candidate) return;
    const identity = steamFrameIdentityOf(dev);
    if (!identity) return;

    page.set("request");
    errorKey.set(undefined);
    busy.set(true);
    try {
      const user = await getSteamFrameSshUser(candidate.address);
      if (stopForCancel()) return;
      if (!user) {
        busy.set(false);
        page.set("notfound");
        return;
      }

      const existing = getSteamFramePairingForDevice(dev.id);
      if (existing && !existing.complete) {
        await updateSteamFramePairing(dev.id, { address: candidate.address, user });
      } else {
        let keys;
        try {
          keys = await createSteamFramePairingKeys();
        } catch {
          if (stopForCancel()) return;
          busy.set(false);
          errorKey.set("keys");
          page.set("found");
          return;
        }
        const newPairing: SteamFramePairing = {
          id: existing?.id ?? makeId("pc"),
          deviceId: dev.id,
          identity,
          address: candidate.address,
          user,
          privateKey: keys.privateKey,
          publicKey: keys.publicKey,
          token: keys.token,
          complete: false,
        };
        await addSteamFramePairing(newPairing);
        await syncSteamFrameConnections().catch(() => {});
      }

      if (stopForCancel()) return;
      await register();
    } catch {
      if (stopForCancel()) return;
      busy.set(false);
      errorKey.set("persistence");
      page.set("found");
    }
  };

  const copyUninstallCommand = async () => {
    try {
      await Clipboard.writeText(STEAM_FRAME_UNINSTALL_COMMAND);
      showToast(t("toasts.clipboard.copied"), { tone: "success" });
    } catch {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
    }
  };

  const pageTitle = computed(() => {
    const p = page();
    if (p === "search") {
      const addr = manualAddress();
      return addr
        ? t("steamFrame.pages.search.manualTitle", { address: addr })
        : t("steamFrame.pages.search.title");
    }
    if (p === "found") {
      return candidates().length > 1
        ? t("steamFrame.pages.found.multipleTitle")
        : t("steamFrame.pages.found.title");
    }
    return t(`steamFrame.pages.${p}.title`);
  });

  const waitingText = computed(() => {
    const p = page();
    if (
      p === "awaiting" ||
      p === "cancelling" ||
      p === "request" ||
      p === "search" ||
      p === "setup" ||
      p === "wrongDevice"
    ) {
      return t(`steamFrame.waiting.${p}`);
    }
    return "";
  });

  return (
    <Dialog
      testID="steam-frame-pairing-modal"
      open={isOpen()}
      size="xl"
      closeOnEscape={false}
      closeOnBackdropPress={false}
      onOpen={resetState}
      onOpenChange={(e) => {
        if (!e.open && !busy()) {
          closeWizard();
        }
      }}
    >
      <View class="gap-5">
        {/* Step Breadcrumb Trail */}
        <View class="flex-row items-center justify-between gap-2 border-b border-surface-3 pb-3">
          <View class="w-24 flex-row items-center">
            <If when={backTarget() !== undefined}>
              <Button
                testID="sf-pairing-back-btn"
                variant="ghost"
                size="sm"
                icon="chevron-left"
                label={t("steamFrame.actions.back")}
                onPress={() => go(backTarget()!)}
              />
            </If>
          </View>

          <View class="flex-row items-center gap-3">
            <If when={stepIndex() > 0}>
              <View class="flex-row items-center gap-1 opacity-60">
                <Icon name="check" size={12} mono tone="muted-foreground" />
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t(`steamFrame.steps.${STEP_LABELS[stepIndex() - 1]}`)}
                </Text>
              </View>
            </If>
            <View class="flex-row items-center gap-1.5">
              <View class="size-2 rounded-full bg-primary" />
              <Text class="text-(length:--type-xs) font-semibold text-foreground">
                {t(`steamFrame.steps.${STEP_LABELS[stepIndex()]}`)}
              </Text>
            </View>
            <If when={stepIndex() < STEP_LABELS.length - 1}>
              <View class="flex-row items-center gap-1 opacity-60">
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t(`steamFrame.steps.${STEP_LABELS[stepIndex() + 1]}`)}
                </Text>
                <Icon name="chevron-right" size={12} mono tone="muted-foreground" />
              </View>
            </If>
          </View>

          <View class="w-32 flex-row items-center justify-end">
            <If when={canCancelPairing()}>
              <Button
                testID="sf-pairing-cancel-btn"
                variant="ghost"
                size="sm"
                label={t("steamFrame.actions.cancelPairing")}
                onPress={() => {
                  void handleCancel();
                }}
              />
            </If>
          </View>
        </View>

        {/* Main Content + Illustration */}
        <View class="flex-row items-start gap-6 py-1">
          <View class="min-w-0 flex-1 gap-3">
            <Text role="header" class="text-(length:--type-xl) font-medium text-foreground">
              {pageTitle()}
            </Text>

            <If when={page() === "intro"}>
              <View class="gap-2.5">
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("steamFrame.pages.intro.install")}
                </Text>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {stripHtmlTags(t("steamFrame.pages.intro.uninstall"))}
                </Text>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("steamFrame.pages.intro.nearby")}
                </Text>
                <View class="flex-row">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="external-link"
                    label="raphii.co/oyasumivr"
                    onPress={() => {
                      void openUrl(UNINSTALL_GUIDE_URL).catch(() => {});
                    }}
                  />
                </View>
              </View>
            </If>

            <If when={page() === "devmode"}>
              <View class="gap-2">
                <Text class="text-(length:--type-sm) text-foreground">
                  {`1. ${stripHtmlTags(t("steamFrame.pages.devmode.open"))}`}
                </Text>
                <Text class="text-(length:--type-sm) text-foreground">
                  {`2. ${stripHtmlTags(t("steamFrame.pages.devmode.enable"))}`}
                </Text>
              </View>
            </If>

            <If when={page() === "pairhost"}>
              <View class="gap-2">
                <Text class="text-(length:--type-sm) text-foreground">
                  {`1. ${stripHtmlTags(t("steamFrame.pages.pairhost.open"))}`}
                </Text>
                <Text class="text-(length:--type-sm) text-foreground">
                  {`2. ${stripHtmlTags(t("steamFrame.pages.pairhost.select"))}`}
                </Text>
                <Text class="text-(length:--type-sm) text-foreground">
                  {`3. ${t("steamFrame.pages.pairhost.return")}`}
                </Text>
              </View>
            </If>

            <If when={page() === "found"}>
              <View class="gap-3">
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {stripHtmlTags(
                    candidates().length > 1
                      ? t("steamFrame.pages.found.multiple")
                      : t("steamFrame.pages.found.body")
                  )}
                </Text>
                <View class="gap-2" testID="sf-pairing-candidates">
                  <Each of={candidates()} key={(cand) => cand.address}>
                    {(cand, idx) => {
                      const isSel = () => selectedIndex() === idx();
                      return (
                        <Button
                          testID={`sf-pairing-candidate-${idx()}`}
                          variant={isSel() ? "outline" : "secondary"}
                          fullWidth
                          onPress={() => selectedIndex.set(idx())}
                          class="justify-start px-3 py-2.5"
                        >
                          <If when={candidates().length > 1}>
                            <Icon
                              name={isSel() ? "radio-on" : "radio-off"}
                              size={16}
                              tone={isSel() ? "primary" : "muted-foreground"}
                            />
                          </If>
                          <Icon name="headset" size={18} tone="primary" />
                          <View class="min-w-0 flex-1 gap-0.5">
                            <Text class="text-(length:--type-sm) font-medium text-foreground">
                              {cand().name || t("steamFrame.headset")}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                              {cand().address}
                            </Text>
                          </View>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>

            <If when={page() === "manual"}>
              <View class="gap-3">
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {stripHtmlTags(t("steamFrame.pages.manual.body"))}
                </Text>
                <Field
                  label={t("steamFrame.pages.manual.label")}
                  description={t("steamFrame.pages.manual.hint")}
                >
                  <Input
                    testID="sf-pairing-manual-input"
                    maxLength={253}
                    placeholder="192.168.1.42"
                    accessibilityLabel={t("steamFrame.pages.manual.label")}
                    value={addressInput()}
                    onChange={(e) => addressInput.set(e.value)}
                    onSubmit={() => {
                      void connectManual();
                    }}
                  />
                </Field>
              </View>
            </If>

            <If when={page() === "awaiting"}>
              <View class="gap-2">
                <Text class="text-(length:--type-sm) text-foreground">
                  {stripHtmlTags(t("steamFrame.pages.awaiting.body"))}
                </Text>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("steamFrame.pages.awaiting.return")}
                </Text>
              </View>
            </If>

            <If when={page() === "declined"}>
              <View class="gap-2">
                <Text class="text-(length:--type-sm) text-foreground">
                  {t("steamFrame.pages.declined.body")}
                </Text>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("steamFrame.pages.declined.nothing")}
                </Text>
              </View>
            </If>

            <If when={page() === "cancelling"}>
              <View class="gap-2">
                <Text class="text-(length:--type-sm) text-foreground">
                  {t("steamFrame.pages.cancelling.body")}
                </Text>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("steamFrame.pages.cancelling.access")}
                </Text>
              </View>
            </If>

            <If when={page() === "success"}>
              <Text testID="sf-pairing-success-text" class="text-(length:--type-sm) text-muted-foreground">
                {t("steamFrame.pages.success.body")}
              </Text>
            </If>

            <If
              when={[
                "search",
                "notfound",
                "notready",
                "request",
                "timeout",
                "uncertain",
                "wrongDevice",
                "setup",
                "setupFailed",
                "needsUpdate",
                "cleanupFailed",
              ].includes(page())}
            >
              <Text class="text-(length:--type-sm) text-muted-foreground">
                {stripHtmlTags(t(`steamFrame.pages.${page()}.body`))}
              </Text>
            </If>

            <If when={page() === "setup" || page() === "setupFailed"}>
              <View class="gap-2 rounded-(--radius) bg-surface-1 p-3" testID="sf-pairing-setup-stages">
                <Each of={SETUP_STAGES} key={(s) => s}>
                  {(s, idx) => (
                    <View
                      class={`flex-row items-center gap-2.5 ${idx() > stageIndex() ? "opacity-45" : ""}`}
                    >
                      <If when={idx() < stageIndex()}>
                        <Icon name="check-circle" size={16} tone="success" />
                      </If>
                      <If when={idx() === stageIndex()}>
                        <If
                          when={page() === "setupFailed"}
                          else={<Spinner size="sm" />}
                        >
                          <Icon name="exclamation-circle" size={16} tone="destructive" />
                        </If>
                      </If>
                      <If when={idx() > stageIndex()}>
                        <View class="size-2 mx-1 rounded-full bg-muted-foreground" />
                      </If>
                      <Text class="text-(length:--type-sm) text-foreground">
                        {t(`steamFrame.stages.${s()}`)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            <If when={page() === "cleanupFailed"}>
              <View class="gap-2">
                <View class="rounded-(--radius) bg-surface-0 px-3 py-2 border border-surface-3">
                  <Text class="font-mono text-(length:--type-xs) text-foreground">
                    {STEAM_FRAME_UNINSTALL_COMMAND}
                  </Text>
                </View>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("steamFrame.pages.cleanupFailed.note")}
                </Text>
              </View>
            </If>

            <If when={errorKey() !== undefined}>
              <Alert
                testID="sf-pairing-error"
                tone="destructive"
                description={t(`steamFrame.errors.${errorKey()!}`)}
              />
            </If>
          </View>

          <If when={illustration() !== undefined}>
            <View class="w-48 shrink-0 items-center justify-center rounded-(--radius) bg-surface-0 p-3">
              <Image
                src={illustration()!}
                style={{ width: 180, height: 120 }}
                accessibilityLabel={pageTitle()}
              />
            </View>
          </If>
        </View>

        {/* Bottom Actions Bar */}
        <View class="flex-row flex-wrap items-center justify-between gap-3 border-t border-surface-3 pt-3">
          <View class="flex-row items-center gap-2">
            <If when={busy()}>
              <Spinner size="sm" label={waitingText()} />
            </If>
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <If when={busy() && page() !== "cancelling"}>
              <Button
                variant="secondary"
                label={t("steamFrame.actions.closeForNow")}
                onPress={closeWizard}
              />
            </If>

            <If when={page() === "intro"}>
              <Button
                testID="sf-pairing-continue-btn"
                variant="primary"
                label={t("steamFrame.actions.continue")}
                onPress={() => go("devmode")}
              />
            </If>

            <If when={page() === "devmode"}>
              <Button
                testID="sf-pairing-continue-btn"
                variant="primary"
                label={t("steamFrame.actions.continue")}
                onPress={() => go("pairhost")}
              />
            </If>

            <If when={page() === "pairhost"}>
              <Button
                testID="sf-pairing-discover-btn"
                variant="primary"
                label={t("steamFrame.actions.continue")}
                onPress={() => {
                  void discover();
                }}
              />
            </If>

            <If when={page() === "search" && !manualAddress()}>
              <Button
                variant="secondary"
                label={t("steamFrame.actions.enterAddress")}
                onPress={() => go("manual")}
              />
            </If>

            <If when={page() === "found"}>
              <Button
                variant="secondary"
                label={t("steamFrame.actions.enterAddress")}
                onPress={() => go("manual")}
              />
              <Button
                variant="secondary"
                label={t("steamFrame.actions.searchAgain")}
                onPress={() => {
                  void discover();
                }}
              />
              <Button
                testID="sf-pairing-confirm-pair-btn"
                variant="primary"
                label={t(
                  candidates().length > 1
                    ? "steamFrame.actions.pairThis"
                    : "steamFrame.actions.yesPair"
                )}
                onPress={() => {
                  void pairSelected();
                }}
              />
            </If>

            <If when={page() === "notfound"}>
              <Button
                variant="secondary"
                label={t("steamFrame.actions.enterAddress")}
                onPress={() => go("manual")}
              />
              <Button
                variant="primary"
                label={t("steamFrame.actions.searchAgain")}
                onPress={() => {
                  void discover();
                }}
              />
            </If>

            <If when={page() === "manual"}>
              <Button
                testID="sf-pairing-manual-connect-btn"
                variant="primary"
                disabled={!validAddress()}
                label={t("steamFrame.actions.connect")}
                onPress={() => {
                  void connectManual();
                }}
              />
            </If>

            <If when={page() === "notready"}>
              <Button
                variant="primary"
                label={t("steamFrame.actions.tryAgain")}
                onPress={() => {
                  void register();
                }}
              />
            </If>

            <If when={page() === "declined" || page() === "timeout" || page() === "uncertain"}>
              <Button
                variant="primary"
                label={t("steamFrame.actions.sendAgain")}
                onPress={() => {
                  void register();
                }}
              />
            </If>

            <If when={page() === "wrongDevice"}>
              <Button
                variant="primary"
                disabled={busy()}
                label={t("steamFrame.actions.findHeadset")}
                onPress={() => {
                  void discover();
                }}
              />
            </If>

            <If when={page() === "setupFailed"}>
              <Button
                variant="secondary"
                label={t("steamFrame.actions.closeForNow")}
                onPress={closeWizard}
              />
              <Button
                variant="secondary"
                label={t("steamFrame.actions.cancelPairing")}
                onPress={() => {
                  void handleCancel();
                }}
              />
              <Button
                testID="sf-pairing-retry-btn"
                variant="primary"
                label={t("steamFrame.actions.retry")}
                onPress={() => {
                  void runSetup();
                }}
              />
            </If>

            <If when={page() === "needsUpdate"}>
              <Button
                variant="primary"
                label={t("steamFrame.actions.close")}
                onPress={closeWizard}
              />
            </If>

            <If when={page() === "cleanupFailed"}>
              <Button
                variant="secondary"
                icon="copy"
                label={t("steamFrame.actions.copyCommand")}
                onPress={() => {
                  void copyUninstallCommand();
                }}
              />
              <Button
                variant="primary"
                label={t("steamFrame.actions.done")}
                onPress={() => {
                  void leaveCleanup();
                }}
              />
            </If>

            <If when={page() === "success"}>
              <Button
                testID="sf-pairing-done-btn"
                variant="primary"
                label={t("steamFrame.actions.done")}
                onPress={closeWizard}
              />
            </If>
          </View>
        </View>
      </View>
    </Dialog>
  );
}
