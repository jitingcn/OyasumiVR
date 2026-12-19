import { computed, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { ShutdownSequenceStageOrder, type ShutdownSequenceStage } from "../models";
import {
  cancelShutdownSequence,
  closeModal,
  isModalOpen,
  shutdownSequenceCountdown,
  shutdownSequenceRunning,
  shutdownSequenceStage,
  shutdownSequenceStages,
} from "../services";
import { Alert, Badge, Button, Card, Dialog, Icon, Spinner, StatusDot } from "../ui";

function stageLabel(stage: ShutdownSequenceStage): string {
  switch (stage) {
    case "TURNING_OFF_DEVICES":
      return t("shutdown-automations.overlay.stage.TURNING_OFF_DEVICES");
    case "QUITTING_STEAMVR":
      return t("shutdown-automations.overlay.stage.QUITTING_STEAMVR");
    case "POWERING_DOWN":
      return t("shutdown-automations.overlay.stage.POWERING_DOWN");
    default:
      return t("shutdown-automations.overlay.title");
  }
}

/** Global modal displaying live shutdown sequence stage progress, countdown, and cancellation. */
export function ShutdownSequenceModal() {
  const cancelling = signal(false);
  const isOpen = computed(() => isModalOpen("shutdownSequence") || shutdownSequenceRunning());
  const currentStageIndex = computed(() =>
    ShutdownSequenceStageOrder.indexOf(shutdownSequenceStage())
  );

  const handleCancel = async () => {
    if (cancelling()) return;
    cancelling.set(true);
    try {
      await cancelShutdownSequence("MANUAL");
      closeModal("shutdownSequence");
    } finally {
      cancelling.set(false);
    }
  };

  return (
    <Dialog
      testID="shutdown-sequence-modal"
      open={isOpen()}
      size="md"
      role="alertdialog"
      title={t("shutdown-automations.overlay.title")}
      closeOnEscape={false}
      closeOnBackdropPress={false}
      footer={
        <Button
          testID="shutdown-cancel-btn"
          variant="destructive"
          icon="x-circle"
          loading={cancelling()}
          disabled={cancelling()}
          label={t("shutdown-automations.overlay.cancel")}
          onPress={() => void handleCancel()}
        />
      }
    >
      <View class="gap-3">
        <If when={shutdownSequenceCountdown() !== null}>
          <Alert
            testID="shutdown-countdown-alert"
            tone="warning"
            icon="clock"
            title={stageLabel(shutdownSequenceStage())}
            description={`${shutdownSequenceCountdown()} ${t("shared.time.seconds")}`}
          />
        </If>

        <Card variant="inset" padding="sm" class="gap-2">
          <If
            when={shutdownSequenceStages().length > 0}
            else={
              <Text class="text-(length:--type-sm) text-muted-foreground">
                {t("shutdown-automations.noOptionsSelected")}
              </Text>
            }
          >
            <Each of={shutdownSequenceStages()} key={(stage) => stage}>
              {(stage) => {
                const state = () => {
                  const stageIdx = ShutdownSequenceStageOrder.indexOf(stage());
                  const activeIdx = currentStageIndex();
                  if (activeIdx > stageIdx) return "done" as const;
                  if (activeIdx === stageIdx && shutdownSequenceRunning()) return "active" as const;
                  return "pending" as const;
                };
                return (
                  <View
                    testID={`shutdown-stage-${stage()}`}
                    class="flex-row items-center justify-between gap-3 rounded-(--radius) px-2 py-1.5"
                  >
                    <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                      <If when={state() === "done"}>
                        <Icon name="check-circle" size={16} tone="success" />
                      </If>
                      <If when={state() === "active"}>
                        <Spinner size="sm" tone="primary" />
                      </If>
                      <If when={state() === "pending"}>
                        <StatusDot status="muted" size="sm" />
                      </If>
                      <Text
                        class={`text-(length:--type-sm) ${
                          state() === "active"
                            ? "font-semibold text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        {stageLabel(stage())}
                      </Text>
                    </View>
                    <If when={state() === "active"}>
                      <Badge size="sm" tone="primary" label={t("comp.main-status-bar.active")} />
                    </If>
                    <If when={state() === "done"}>
                      <Badge size="sm" tone="success" label={t("shared.modals.ok")} />
                    </If>
                  </View>
                );
              }}
            </Each>
          </If>
        </Card>
      </View>
    </Dialog>
  );
}
