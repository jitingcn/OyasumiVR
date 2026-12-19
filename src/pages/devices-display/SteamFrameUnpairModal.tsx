import { Clipboard, computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  STEAM_FRAME_UNINSTALL_COMMAND,
  type SteamFrameUnpairFailure,
} from "../../models";
import {
  countSteamFrameOtherPcs,
  getSteamFramePairingForDevice,
  removeSteamFrameAccess,
  removeSteamFramePairing,
  showToast,
  steamFrameAccessOf,
} from "../../services";
import { Accordion, AccordionItem, Button, Dialog, IconButton, Spinner } from "../../ui";

export interface SteamFrameUnpairModalProps {
  open: boolean;
  deviceId: string | null;
  removedOnHeadset?: boolean;
  onClose: () => void;
}

type UnpairPage = "checking" | "choose" | "working" | "failed" | "forget";

interface UnpairFailureInfo {
  body: "unreachable" | "rejected" | "hostKeyChanged" | "other";
  retryable: boolean;
}

const UNPAIR_FAILURES: Record<SteamFrameUnpairFailure, UnpairFailureInfo> = {
  unreachable: { body: "unreachable", retryable: true },
  rejected: { body: "rejected", retryable: false },
  hostKeyChanged: { body: "hostKeyChanged", retryable: false },
  failed: { body: "other", retryable: true },
};

function parseUnpairFailure(raw: unknown): SteamFrameUnpairFailure {
  if (
    raw === "unreachable" ||
    raw === "rejected" ||
    raw === "hostKeyChanged" ||
    raw === "failed"
  ) {
    return raw;
  }
  return "failed";
}

/** Guided Steam Frame unpair dialog checking other paired PCs before uninstalling or forgetting. */
export function SteamFrameUnpairModal(props: SteamFrameUnpairModalProps) {
  const page = signal<UnpairPage>("checking");
  const otherPcs = signal(0);
  const uninstalling = signal(false);
  const failure = signal<UnpairFailureInfo>(UNPAIR_FAILURES.failed);

  let lastChoice: boolean | undefined;

  const removesHelper = computed(() => uninstalling() || otherPcs() === 0);

  const fail = (kind: SteamFrameUnpairFailure) => {
    failure.set(UNPAIR_FAILURES[kind]);
    page.set("failed");
  };

  const checkOtherPcs = async () => {
    const id = props.deviceId;
    const pairing = id ? getSteamFramePairingForDevice(id) : undefined;
    if (!pairing) {
      props.onClose();
      return;
    }
    lastChoice = undefined;
    page.set("checking");
    try {
      const outcome = await countSteamFrameOtherPcs(steamFrameAccessOf(pairing), pairing.id);
      if (outcome && typeof outcome === "object" && outcome.status === "ok") {
        otherPcs.set(outcome.count);
        page.set("choose");
      } else {
        fail(parseUnpairFailure(outcome?.status));
      }
    } catch {
      fail("failed");
    }
  };

  const runUnpair = async (uninstall: boolean) => {
    const id = props.deviceId;
    const pairing = id ? getSteamFramePairingForDevice(id) : undefined;
    if (!pairing) {
      props.onClose();
      return;
    }
    lastChoice = uninstall;
    uninstalling.set(uninstall);
    page.set("working");
    try {
      const outcome = await removeSteamFrameAccess({
        access: steamFrameAccessOf(pairing),
        pcId: pairing.id,
        publicKey: pairing.publicKey,
        mode: uninstall ? "uninstall" : "unused",
      });
      const status =
        outcome && typeof outcome === "object" && "status" in outcome
          ? String((outcome as { status: unknown }).status)
          : "done";
      if (status !== "done") {
        fail(parseUnpairFailure(status));
        return;
      }
      await removeSteamFramePairing(pairing.deviceId);
      props.onClose();
    } catch {
      fail("failed");
    }
  };

  const runForget = async () => {
    const id = props.deviceId;
    const pairing = id ? getSteamFramePairingForDevice(id) : undefined;
    if (pairing) {
      await removeSteamFramePairing(pairing.deviceId).catch(() => {});
    }
    props.onClose();
  };

  const handleOpen = () => {
    otherPcs.set(0);
    uninstalling.set(false);
    lastChoice = undefined;
    if (props.removedOnHeadset) {
      page.set("forget");
    } else {
      void checkOtherPcs();
    }
  };

  const tryAgain = () => {
    if (lastChoice === undefined) {
      void checkOtherPcs();
    } else {
      void runUnpair(lastChoice);
    }
  };

  const copyCommand = async () => {
    try {
      await Clipboard.writeText(STEAM_FRAME_UNINSTALL_COMMAND);
      showToast(t("toasts.clipboard.copied"), { tone: "success" });
    } catch {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
    }
  };

  const title = computed(() => {
    switch (page()) {
      case "checking":
      case "choose":
        return t("steamFrame.unpair.choose.title");
      case "working":
        return t("steamFrame.unpair.working.title");
      case "failed":
        return t("steamFrame.unpair.failed.title");
      case "forget":
        return t("steamFrame.unpair.forget.title");
    }
  });

  return (
    <Dialog
      testID="steam-frame-unpair-modal"
      open={props.open}
      size="lg"
      title={title()}
      closeOnEscape={false}
      closeOnBackdropPress={false}
      onOpen={handleOpen}
      onOpenChange={(e) => {
        if (!e.open && page() !== "working") {
          props.onClose();
        }
      }}
      footer={
        <>
          <If when={page() === "checking"}>
            <Button
              variant="secondary"
              label={t("steamFrame.actions.cancel")}
              onPress={props.onClose}
            />
          </If>

          <If when={page() === "choose"}>
            <Button
              testID="sf-unpair-cancel-btn"
              variant="secondary"
              label={t("steamFrame.actions.cancel")}
              onPress={props.onClose}
            />
            <If when={otherPcs() > 0}>
              <Button
                testID="sf-unpair-all-btn"
                variant="secondary"
                label={t("steamFrame.actions.unpairAll")}
                onPress={() => {
                  void runUnpair(true);
                }}
              />
            </If>
            <Button
              testID="sf-unpair-confirm-btn"
              variant="destructive"
              label={t("steamFrame.actions.unpair")}
              onPress={() => {
                void runUnpair(false);
              }}
            />
          </If>

          <If when={page() === "failed"}>
            <Button
              variant="secondary"
              label={t("steamFrame.actions.cancel")}
              onPress={props.onClose}
            />
            <If
              when={failure().retryable}
              else={
                <Button
                  testID="sf-unpair-goto-forget-btn"
                  variant="primary"
                  label={t("steamFrame.actions.forget")}
                  onPress={() => page.set("forget")}
                />
              }
            >
              <Button
                testID="sf-unpair-goto-forget-btn"
                variant="secondary"
                label={t("steamFrame.actions.forget")}
                onPress={() => page.set("forget")}
              />
              <Button
                testID="sf-unpair-retry-btn"
                variant="primary"
                label={t("steamFrame.actions.tryAgain")}
                onPress={tryAgain}
              />
            </If>
          </If>

          <If when={page() === "forget"}>
            <Button
              variant="secondary"
              label={t("steamFrame.actions.cancel")}
              onPress={props.onClose}
            />
            <Button
              testID="sf-unpair-forget-confirm-btn"
              variant="destructive"
              label={t("steamFrame.actions.forget")}
              onPress={() => {
                void runForget();
              }}
            />
          </If>
        </>
      }
    >
      <If when={page() === "checking"}>
        <Spinner size="sm" label={t("steamFrame.unpair.checking")} />
      </If>

      <If when={page() === "choose"}>
        <Text class="text-(length:--type-sm) text-foreground">
          {otherPcs() === 0
            ? t("steamFrame.unpair.choose.onlyPc")
            : otherPcs() === 1
              ? t("steamFrame.unpair.choose.otherPcsOne")
              : t("steamFrame.unpair.choose.otherPcsMany", { count: otherPcs() })}
        </Text>
      </If>

      <If when={page() === "working"}>
        <Spinner
          size="sm"
          label={t(
            removesHelper()
              ? "steamFrame.unpair.working.removeHelper"
              : "steamFrame.unpair.working.removePc"
          )}
        />
      </If>

      <If when={page() === "failed"}>
        <Text class="text-(length:--type-sm) text-foreground">
          {t(`steamFrame.unpair.failed.${failure().body}`)}
        </Text>
      </If>

      <If when={page() === "forget"}>
        <View class="gap-3">
          <Text class="text-(length:--type-sm) text-foreground">
            {t(
              props.removedOnHeadset
                ? "steamFrame.unpair.forget.removed"
                : "steamFrame.unpair.forget.body"
            )}
          </Text>
          <Accordion>
            <AccordionItem value="last-resort" label={t("steamFrame.unpair.forget.noPcLeft")}>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("steamFrame.unpair.forget.command")}
              </Text>
              <View class="flex-row items-center justify-between gap-2 rounded-(--radius) bg-surface-0 px-3 py-2 border border-surface-3">
                <Text class="min-w-0 flex-1 font-mono text-(length:--type-xs) text-foreground">
                  {STEAM_FRAME_UNINSTALL_COMMAND}
                </Text>
                <IconButton
                  testID="sf-unpair-copy-cmd-btn"
                  icon="copy"
                  size="sm"
                  variant="ghost"
                  accessibilityLabel={t("steamFrame.actions.copyCommand")}
                  onPress={() => {
                    void copyCommand();
                  }}
                />
              </View>
            </AccordionItem>
          </Accordion>
        </View>
      </If>
    </Dialog>
  );
}
