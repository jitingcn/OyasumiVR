import { computed, Image, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import illustrationOk from "../../assets/images/illustration_ok.png";
import { t } from "../i18n";
import {
  hiddenMessageIds,
  hideMessage,
  messages,
  removeMessage,
  resolveTranslatableString,
  unhideAllMessages,
  unhideMessage,
  visibleMessages,
  type MessageCenterAction,
  type MessageCenterSeverity,
} from "../services";
import { surfaceUi } from "../services/surface-ui";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Icon,
  controlMotion,
  focusRing,
  type IconName,
  type IconTone,
} from "../ui";

function severityToIcon(severity: MessageCenterSeverity | undefined): {
  name: IconName;
  tone: IconTone;
} {
  switch (severity) {
    case "error":
      return { name: "exclamation-circle", tone: "destructive" };
    case "warning":
      return { name: "warning", tone: "warning" };
    case "info":
    default:
      return { name: "info", tone: "info" };
  }
}

/** Global Message Center modal listing active and hidden runtime alerts with async busy states. */
export function MessageCenterDrawer() {
  const ui = surfaceUi();
  const { isModalOpen, closeModal } = ui.modals;
  const showHidden = signal(false);
  const busyActions = signal<Readonly<Record<string, boolean>>>({});

  const isOpen = computed(() => isModalOpen("messageCenter"));
  const displayedMessages = computed(() => (showHidden() ? messages() : visibleMessages()));
  const hiddenCount = computed(() => hiddenMessageIds().length);

  const isItemHidden = (id: string) => hiddenMessageIds().includes(id);

  const runAction = async (itemId: string, actionIndex: number, fn: MessageCenterAction["action"]) => {
    const key = `${itemId}:${actionIndex}`;
    if (busyActions()[key]) return;
    busyActions.update((prev) => ({ ...prev, [key]: true }));
    try {
      await fn(ui);
    } finally {
      busyActions.update((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const isItemBusy = (itemId: string) =>
    Object.keys(busyActions()).some((key) => key.startsWith(`${itemId}:`));

  return (
    <Dialog
      testID="message-center-drawer"
      open={isOpen()}
      size="lg"
      title={t("message-center.title")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpenChange={(event) => {
        if (!event.open) {
          showHidden.set(false);
          closeModal("messageCenter");
        }
      }}
      footer={
        <View class="w-full flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <BaseButton
              testID="message-show-hidden-btn"
              selected={showHidden()}
              accessibilityLabel={t("message-center.actions.showHidden")}
              onPress={() => showHidden.update((v) => !v)}
              class={`h-7 px-2.5 rounded-(--radius) border flex-row items-center gap-1.5 ${
                showHidden()
                  ? "bg-surface-3 border-primary/50 text-foreground"
                  : "bg-surface-0 border-surface-3 hover:bg-surface-2 text-muted-foreground"
              } active:opacity-80 ${focusRing} ${controlMotion}`}
            >
              <Icon
                name="check"
                size={13}
                mono
                tone={showHidden() ? "primary" : "muted-foreground"}
                class={showHidden() ? "opacity-100" : "opacity-30"}
              />
              <Text class="text-(length:--type-xs) font-medium text-foreground">
                {t("message-center.actions.showHidden")}
              </Text>
              <If when={hiddenCount() > 0}>
                <Badge size="sm" tone="default" label={String(hiddenCount())} />
              </If>
            </BaseButton>
            <If when={hiddenCount() > 0}>
              <Button
                testID="message-unhide-all-btn"
                variant="outline"
                size="sm"
                icon="eye"
                label={`${t("message-center.actions.unhide")} (${hiddenCount()})`}
                onPress={() => unhideAllMessages()}
              />
            </If>
          </View>
          <Button
            testID="message-center-close-btn"
            variant="secondary"
            size="sm"
            label={t("shared.modals.close")}
            onPress={() => {
              showHidden.set(false);
              closeModal("messageCenter");
            }}
          />
        </View>
      }
    >
      <If
        when={displayedMessages().length > 0}
        else={
          <View
            testID="message-center-empty"
            class="items-center justify-center gap-3 rounded-(--radius) bg-surface-1 px-6 py-10"
          >
            <Image src={illustrationOk} class="size-24 shrink-0 opacity-90" />
            <View class="items-center gap-1">
              <Text class="text-center text-(length:--type-lg) font-medium text-foreground">
                No messages
              </Text>
              <Text class="text-center text-(length:--type-sm) text-muted-foreground">
                Everything is ok!
              </Text>
            </View>
          </View>
        }
      >
        <Scroll class="max-h-96" contentClass="gap-3 pr-1">
          <Each of={displayedMessages()} key={(item) => item.id}>
            {(item) => {
              const hidden = () => isItemHidden(item().id);
              const busy = () => isItemBusy(item().id);
              return (
                <Card
                  testID={`message-item-${item().id}`}
                  variant="elevated"
                  padding="sm"
                  class={`gap-2.5 ${hidden() ? "opacity-75" : ""}`}
                >
                  <View class="flex-row items-start justify-between gap-2">
                    <View class="min-w-0 flex-1 flex-row items-center gap-2">
                      <Icon
                        name={severityToIcon(item().type).name}
                        size={18}
                        mono
                        tone={severityToIcon(item().type).tone}
                      />
                      <Text class="min-w-0 flex-1 text-(length:--type-sm) font-semibold text-foreground">
                        {resolveTranslatableString(item().title)}
                      </Text>
                    </View>
                  </View>

                  <Text class="text-(length:--type-sm) text-muted-foreground">
                    {resolveTranslatableString(item().message)}
                  </Text>

                  <View class="flex-row flex-wrap items-center justify-end gap-2 pt-1">
                    <If when={(item().actions?.length ?? 0) > 0}>
                      <Each of={item().actions ?? []} key={(_action, idx) => `${item().id}-act-${idx}`}>
                        {(actionItem, idx) => {
                          const actionKey = () => `${item().id}:${idx()}`;
                          const isThisBusy = () => Boolean(busyActions()[actionKey()]);
                          return (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={isThisBusy()}
                              disabled={busy() && !isThisBusy()}
                              label={resolveTranslatableString(actionItem().label)}
                              onPress={() => {
                                void runAction(item().id, idx(), actionItem().action);
                              }}
                            />
                          );
                        }}
                      </Each>
                    </If>

                    <If when={Boolean(item().hideable) && !hidden()}>
                      <Button
                        testID={`message-hide-${item().id}`}
                        variant="ghost"
                        size="sm"
                        icon="eye-off"
                        disabled={busy()}
                        label={t("message-center.actions.hide")}
                        onPress={() => hideMessage(item().id)}
                      />
                    </If>

                    <If when={hidden()}>
                      <Button
                        testID={`message-unhide-${item().id}`}
                        variant="ghost"
                        size="sm"
                        icon="eye"
                        disabled={busy()}
                        label={t("message-center.actions.unhide")}
                        onPress={() => unhideMessage(item().id)}
                      />
                    </If>

                    <If when={Boolean(item().closeable)}>
                      <Button
                        testID={`message-close-${item().id}`}
                        variant="ghost"
                        size="sm"
                        icon="x"
                        disabled={busy()}
                        label={t("shared.modals.close")}
                        onPress={() => removeMessage(item().id)}
                      />
                    </If>
                  </View>
                </Card>
              );
            }}
          </Each>
        </Scroll>
      </If>
    </Dialog>
  );
}
