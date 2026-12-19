import { cleanup, computed, effect, Image, signal, Text, View } from "nsh";
import v1LighthouseIdImg from "../../../assets/images/v1-lighthouse-id.png";
import { t } from "../../i18n";
import type { LighthouseDevice } from "../../models";
import {
  appSettings,
  invokeCore,
  lighthouseDevices,
  openvrDevices,
  openvrStatus,
  updateAppSettings,
} from "../../services";
import { pRetry, sleep } from "../../utils/promise-utils";
import { Alert, Button, Dialog, Icon, Input, Spinner } from "../../ui";

export interface LighthouseV1IdWizardModalProps {
  device: LighthouseDevice | null;
  onClose: () => void;
}

type WizardStep = "INTRO" | "MANUAL_INPUT" | "AUTOMATIC_DETECTION" | "VERIFY_ID" | "SUCCESS";

interface AutoStepItem {
  id: string;
  titleKey: string;
  subtitleKey: string;
  done: boolean;
}

const VALID_HEX_ID_RE = /^[0-9A-F]{8}$/;

/** Guided Lighthouse V1 identifier setup modal with auto-detection, manual input, and live BLE verification. */
export function LighthouseV1IdWizardModal(props: LighthouseV1IdWizardModalProps) {
  const step = signal<WizardStep>("INTRO");
  const manualId = signal("");
  const verifyAutomatic = signal(false);
  const verifyPercentage = signal(0);
  const errorKey = signal<string | null>(null);
  const verifying = signal(false);

  let runGeneration = 0;

  const isOpen = computed(() => props.device !== null);
  const isManualValid = computed(() => VALID_HEX_ID_RE.test(manualId().trim().toUpperCase()));

  const autoSteps = computed<AutoStepItem[]>(() => {
    const items: AutoStepItem[] = [];
    const steamVrReady = openvrStatus() === "INITIALIZED";
    items.push({
      id: "steamvr",
      titleKey: "comp.lv1-id-wizard-modal.automaticDetection.steps.startSteamVR",
      subtitleKey: steamVrReady
        ? "comp.lv1-id-wizard-modal.automaticDetection.steps.running"
        : "comp.lv1-id-wizard-modal.automaticDetection.steps.waitingForSteamVR",
      done: steamVrReady,
    });
    if (!steamVrReady) return items;

    const trackedDeviceDetected = openvrDevices().some(
      (d) =>
        (d.class === "HMD" || d.class === "Controller" || d.class === "GenericTracker") &&
        Boolean(d.handleType)
    );
    items.push({
      id: "device",
      titleKey: "comp.lv1-id-wizard-modal.automaticDetection.steps.connectDevice",
      subtitleKey: trackedDeviceDetected
        ? "comp.lv1-id-wizard-modal.automaticDetection.steps.deviceDetected"
        : "comp.lv1-id-wizard-modal.automaticDetection.steps.connectDeviceDesc",
      done: trackedDeviceDetected,
    });
    if (!trackedDeviceDetected) return items;

    items.push({
      id: "basestation",
      titleKey: "comp.lv1-id-wizard-modal.automaticDetection.steps.detectBasestation",
      subtitleKey: "comp.lv1-id-wizard-modal.automaticDetection.steps.detectBasestationDesc",
      done: false,
    });
    return items;
  });

  const resetWizard = () => {
    runGeneration += 1;
    step.set("INTRO");
    manualId.set("");
    verifyAutomatic.set(false);
    verifyPercentage.set(0);
    errorKey.set(null);
    verifying.set(false);
  };

  const closeModal = () => {
    resetWizard();
    props.onClose();
  };

  const saveVerifiedId = (deviceId: string, identifier: string) => {
    const current = appSettings().v1LighthouseIdentifiers ?? {};
    updateAppSettings({
      v1LighthouseIdentifiers: {
        ...current,
        [deviceId]: identifier,
      },
    });
  };

  const verifyId = async (identifier: string, isAuto: boolean) => {
    const device = props.device;
    if (!device || verifying()) return;
    const gen = ++runGeneration;
    verifying.set(true);
    verifyAutomatic.set(isAuto);
    verifyPercentage.set(0);
    errorKey.set(null);
    step.set("VERIFY_ID");

    const parsedId = Number.parseInt(identifier, 16);
    const totalSteps = 7;
    let currentStep = 0;

    const writeTimeout = (timeoutVal: number) =>
      pRetry(
        async () => {
          await invokeCore("lighthouse_set_device_power_state", {
            deviceId: device.id,
            powerState: timeoutVal === 0 ? "on" : "sleep",
            v1Timeout: timeoutVal,
            v1Identifier: timeoutVal === 0 ? null : parsedId,
          });
        },
        2,
        400
      );

    const waitForTimeoutValue = async (expected: number, maxWaitMs = 10_000): Promise<boolean> => {
      const deadline = Date.now() + maxWaitMs;
      while (Date.now() <= deadline) {
        if (gen !== runGeneration) return false;
        if (lighthouseDevices().some((d) => d.id === device.id && d.v1Timeout === expected)) {
          return true;
        }
        await sleep(100);
      }
      return false;
    };

    try {
      for (const probeValue of [42069, 1337, 0]) {
        if (gen !== runGeneration) return;
        currentStep += 1;
        verifyPercentage.set(Math.round((currentStep / totalSteps) * 100));
        await writeTimeout(probeValue);
        if (gen !== runGeneration) return;
        currentStep += 1;
        verifyPercentage.set(Math.round((currentStep / totalSteps) * 100));
        const matched = await waitForTimeoutValue(probeValue);
        if (gen !== runGeneration) return;
        if (!matched) {
          errorKey.set(
            isAuto
              ? "comp.lv1-id-wizard-modal.verifyId.error.detectionFailed"
              : "comp.lv1-id-wizard-modal.verifyId.error.invalidId"
          );
          step.set("MANUAL_INPUT");
          return;
        }
      }

      verifyPercentage.set(100);
      saveVerifiedId(device.id, identifier);
      step.set("SUCCESS");
    } catch {
      if (gen !== runGeneration) return;
      errorKey.set("comp.lv1-id-wizard-modal.verifyId.error.verificationFailed");
      step.set(isAuto ? "AUTOMATIC_DETECTION" : "MANUAL_INPUT");
    } finally {
      if (gen === runGeneration) {
        verifying.set(false);
      }
    }
  };

  // Poll for matching TrackingReference serial while in AUTOMATIC_DETECTION.
  effect(() => {
    const dev = props.device;
    const currentStep = step();
    if (!dev || currentStep !== "AUTOMATIC_DETECTION") return;
    const timer = setInterval(() => {
      if (step() !== "AUTOMATIC_DETECTION" || verifying()) return;
      const name = dev.deviceName?.trim() ?? "";
      if (name.length < 4) return;
      const suffix = name.slice(name.length - 4).toUpperCase();
      if (!/^[0-9A-F]{4}$/.test(suffix)) return;
      const serials = openvrDevices()
        .filter((d) => d.class === "TrackingReference")
        .map((d) => (d.serialNumber ?? "").toUpperCase())
        .filter((s) => s.startsWith("LHB-"))
        .map((s) => s.slice(4))
        .filter((s) => VALID_HEX_ID_RE.test(s));
      const match = serials.find((s) => s.endsWith(suffix));
      if (match) {
        void verifyId(match, true);
      }
    }, 1000);
    cleanup(() => clearInterval(timer));
  });

  const handleManualSubmit = () => {
    if (step() !== "MANUAL_INPUT" || !isManualValid()) return;
    void verifyId(manualId().trim().toUpperCase(), false);
  };

  const showDiagram = computed(
    () =>
      step() === "INTRO" || step() === "MANUAL_INPUT" || step() === "AUTOMATIC_DETECTION"
  );

  return (
    <Dialog
      testID="lighthouse-v1-id-wizard-modal"
      open={isOpen()}
      size="xl"
      title={t("comp.lv1-id-wizard-modal.title")}
      closeOnEscape={false}
      closeOnBackdropPress={false}
      onOpen={resetWizard}
      onOpenChange={(e) => {
        if (!e.open && step() !== "VERIFY_ID") {
          closeModal();
        }
      }}
      footer={
        <>
          <If when={step() === "INTRO"}>
            <Button
              testID="lv1-wizard-cancel-btn"
              variant="secondary"
              label={t("shared.modals.cancel")}
              onPress={closeModal}
            />
            <Button
              testID="lv1-wizard-manual-btn"
              variant="secondary"
              label={t("comp.lv1-id-wizard-modal.inputManually")}
              onPress={() => {
                manualId.set("");
                errorKey.set(null);
                step.set("MANUAL_INPUT");
              }}
            />
            <Button
              testID="lv1-wizard-auto-btn"
              variant="primary"
              label={t("comp.lv1-id-wizard-modal.detectAutomatically")}
              onPress={() => {
                errorKey.set(null);
                step.set("AUTOMATIC_DETECTION");
              }}
            />
          </If>

          <If when={step() === "AUTOMATIC_DETECTION"}>
            <Button
              testID="lv1-wizard-cancel-btn"
              variant="secondary"
              label={t("shared.modals.cancel")}
              onPress={closeModal}
            />
            <Button
              testID="lv1-wizard-manual-btn"
              variant="secondary"
              label={t("comp.lv1-id-wizard-modal.inputManually")}
              onPress={() => {
                manualId.set("");
                errorKey.set(null);
                step.set("MANUAL_INPUT");
              }}
            />
          </If>

          <If when={step() === "MANUAL_INPUT"}>
            <Button
              testID="lv1-wizard-back-btn"
              variant="secondary"
              label={t("shared.modals.back")}
              onPress={() => {
                errorKey.set(null);
                step.set("INTRO");
              }}
            />
            <Button
              testID="lv1-wizard-verify-btn"
              variant="primary"
              disabled={!isManualValid()}
              label={t("comp.lv1-id-wizard-modal.verifyIdAction")}
              onPress={handleManualSubmit}
            />
          </If>

          <If when={step() === "VERIFY_ID"}>
            <Button
              variant="secondary"
              disabled
              label={t("shared.modals.cancel")}
              onPress={closeModal}
            />
          </If>

          <If when={step() === "SUCCESS"}>
            <Button
              testID="lv1-wizard-close-btn"
              variant="primary"
              label={t("shared.modals.close")}
              onPress={closeModal}
            />
          </If>
        </>
      }
    >
      <View class="flex-row items-center gap-6 py-2">
        <View class="min-w-0 flex-1 gap-4">
          <If when={step() === "INTRO"}>
            <Text class="text-(length:--type-base) font-medium text-foreground">
              {t("comp.lv1-id-wizard-modal.intro.message")}
            </Text>
          </If>

          <If when={step() === "MANUAL_INPUT"}>
            <View class="gap-3">
              <Text class="text-(length:--type-base) font-medium text-foreground">
                {t("comp.lv1-id-wizard-modal.manualInput.message")}
              </Text>
              <Input
                testID="lv1-wizard-manual-input"
                maxLength={8}
                placeholder="XXXXXXXX"
                class="font-mono tracking-widest uppercase"
                accessibilityLabel={t("device-manager.config.v1Identifier.title")}
                value={manualId()}
                onChange={(e) => {
                  manualId.set(e.value.toUpperCase().slice(0, 8));
                  errorKey.set(null);
                }}
                onSubmit={handleManualSubmit}
              />
              <If when={errorKey() !== null}>
                <Alert
                  testID="lv1-wizard-error-alert"
                  tone="destructive"
                  description={t(errorKey()!)}
                />
              </If>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("comp.lv1-id-wizard-modal.manualInput.formatDescription")}
              </Text>
            </View>
          </If>

          <If when={step() === "AUTOMATIC_DETECTION"}>
            <View class="gap-3">
              <Text class="text-(length:--type-base) font-medium text-foreground">
                {t("comp.lv1-id-wizard-modal.automaticDetection.detecting")}
              </Text>
              <Text class="text-(length:--type-sm) text-muted-foreground">
                {t("comp.lv1-id-wizard-modal.automaticDetection.instructions")}
              </Text>
              <View class="gap-2 rounded-(--radius) bg-surface-1 p-3">
                <Each of={autoSteps()} key={(item) => item.id}>
                  {(item) => (
                    <View class="flex-row items-start gap-2.5">
                      <View class="mt-0.5 shrink-0">
                        <If when={item().done} else={<Spinner size="sm" />}>
                          <Icon name="check-circle" size={16} tone="success" />
                        </If>
                      </View>
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-(length:--type-sm) font-medium text-foreground">
                          {t(item().titleKey)}
                        </Text>
                        <Text class="text-(length:--type-xs) text-muted-foreground">
                          {t(item().subtitleKey)}
                        </Text>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
              <If when={errorKey() !== null}>
                <Alert tone="destructive" description={t(errorKey()!)} />
              </If>
            </View>
          </If>

          <If when={step() === "VERIFY_ID"}>
            <View testID="lv1-wizard-verifying" class="gap-4 py-4">
              <View class="flex-row items-center gap-2.5">
                <Spinner size="md" />
                <Text class="text-(length:--type-base) font-medium text-foreground">
                  {t("comp.lv1-id-wizard-modal.verifyId.verifying")}
                </Text>
              </View>
              <View class="h-2 w-full overflow-hidden rounded-full bg-surface-3">
                <View
                  class="h-full rounded-full bg-primary"
                  style={{ width: `${verifyPercentage()}%` }}
                />
              </View>
              <If when={verifyAutomatic() && verifyPercentage() < 100}>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("comp.lv1-id-wizard-modal.verifyId.idAutodetected")}
                </Text>
              </If>
            </View>
          </If>

          <If when={step() === "SUCCESS"}>
            <View testID="lv1-wizard-success" class="items-center gap-3 py-6">
              <Icon name="check-circle" size={44} tone="success" />
              <Text class="text-(length:--type-lg) font-semibold text-foreground">
                {t("comp.lv1-id-wizard-modal.success.title")}
              </Text>
              <Text class="text-center text-(length:--type-sm) text-muted-foreground">
                {t("comp.lv1-id-wizard-modal.success.subtitle")}
              </Text>
            </View>
          </If>
        </View>

        <If when={showDiagram()}>
          <View class="w-56 shrink-0 items-center justify-center rounded-(--radius) bg-surface-0 p-3">
            <Image
              src={v1LighthouseIdImg}
              class={`rounded-sm ${step() === "AUTOMATIC_DETECTION" ? "opacity-50" : ""}`}
              style={{ width: 200, height: 200 }}
              accessibilityLabel={t("device-manager.config.v1Identifier.title")}
            />
          </View>
        </If>
      </View>
    </Dialog>
  );
}
