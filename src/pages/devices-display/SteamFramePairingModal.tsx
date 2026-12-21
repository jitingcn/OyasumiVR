import { batch, Clipboard, computed, Image, openUrl, signal, Text, View, type ImageAsset } from "nsh";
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
import { STEAM_FRAME_UNINSTALL_COMMAND, type DMKnownDevice, type SteamFramePage, type SteamFrameSetupStage } from "../../models";
import { surfaceUi } from "../../services/surface-ui";
import { showToast } from "../../services";
import { steamFrameEnrollment as enrollment } from "../../services/hardware-system/steam-frame-enrollment";
import { isValidHostname, isValidIPv4, isValidIPv6 } from "../../utils/regex-utils";
import { Alert, Button, Dialog, Field, Icon, Input, Spinner } from "../../ui";
import { stripHtmlTags } from "./shared";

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

const pairingInVr = signal(false);

export function openSteamFramePairing(vr: boolean, device: DMKnownDevice) {
  batch(() => {
    enrollment.open(device);
    if (enrollment.visible() && enrollment.flow()?.deviceId === device.id) pairingInVr.set(vr);
  });
}

export function SteamFramePairingModal() {
  const ui = surfaceUi();
  const { flow, go, discover, close: closeWizard, cancel: handleCancel, leaveCleanup } = enrollment;
  const page = computed(() => flow()?.page ?? "intro");
  const busy = computed(() => flow()?.busy ?? false);
  const candidates = computed(() => flow()?.candidates ?? []);
  const manualAddress = computed(() => flow()?.manualAddress ?? "");
  const errorKey = computed(() => flow()?.error);
  const stepIndex = computed(() =>
    page() === "setupFailed" && !enrollment.currentPairing()?.hostKeyPin
      ? STEP_OF_PAGE.awaiting
      : STEP_OF_PAGE[page()]
  );

  const illustration = computed(() => PAGE_ILLUSTRATIONS[page()]);
  const backTarget = computed(() => (busy() ? undefined : BACK_PAGE[page()]));
  const stageIndex = computed(() => SETUP_STAGES.indexOf(flow()?.stage ?? "verify"));
  const canCancelPairing = computed(
    () => !["success", "cancelling", "cleanupFailed", "setupFailed"].includes(page())
  );
  const validAddress = computed(() => {
    const raw = manualAddress().trim();
    return isValidIPv4(raw) || isValidIPv6(raw) || isValidHostname(raw);
  });

  const connectManual = () => {
    if (validAddress()) return discover(manualAddress().trim());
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
      open={pairingInVr() === ui.vr && enrollment.visible()}
      size="xl"
      closeOnEscape={false}
      closeOnBackdropPress={false}
      onOpenChange={(e) => {
        if (!e.open && pairingInVr() === ui.vr && !busy()) {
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
                      const isSel = () => flow()?.selected === idx();
                      return (
                        <Button
                          testID={`sf-pairing-candidate-${idx()}`}
                          variant={isSel() ? "outline" : "secondary"}
                          fullWidth
                          onPress={() => enrollment.select(idx())}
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
                    value={manualAddress()}
                    onChange={(e) => enrollment.setAddress(e.value)}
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
                testID="sf-pairing-close-for-now-btn"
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
                  void enrollment.pair("pair");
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
                  void enrollment.pair("register");
                }}
              />
            </If>

            <If when={page() === "declined" || page() === "timeout" || page() === "uncertain"}>
              <Button
                variant="primary"
                label={t("steamFrame.actions.sendAgain")}
                onPress={() => {
                  void enrollment.pair("register");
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
                  void enrollment.pair("retry");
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
