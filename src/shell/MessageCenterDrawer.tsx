import { Scroll, Text, View } from "nsh";
import { t } from "../i18n";
import {
  closeModal,
  hiddenMessageIds,
  hideMessage,
  isModalOpen,
  removeMessage,
  resolveTranslatableString,
  unhideAllMessages,
  visibleMessages,
  type MessageCenterSeverity,
} from "../services";
import { Badge, Button, Card, Dialog, EmptyState, type BadgeTone } from "../ui";

function severityToBadgeTone(severity: MessageCenterSeverity | undefined): BadgeTone {
  switch (severity) {
    case "error":
      return "destructive";
    case "warning":
      return "warning";
    case "info":
    default:
      return "info";
  }
}

function severityLabel(severity: MessageCenterSeverity | undefined): string {
  switch (severity) {
    case "error":
      return "Error";
    case "warning":
      return "Warning";
    case "info":
    default:
      return "Info";
  }
}

/** Global Message Center modal listing active runtime and health-monitor alerts. */
export function MessageCenterDrawer() {
  const isOpen = () => isModalOpen("messageCenter");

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
          closeModal("messageCenter");
        }
      }}
      footer={
        <View class="w-full flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <If when={hiddenMessageIds().length > 0}>
              <Button
                testID="message-unhide-all-btn"
                variant="outline"
                size="sm"
                icon="eye"
                label={`${t("message-center.actions.unhide")} (${hiddenMessageIds().length})`}
                onPress={() => unhideAllMessages()}
              />
            </If>
          </View>
          <Button
            testID="message-center-close-btn"
            variant="secondary"
            size="sm"
            label={t("shared.modals.close")}
            onPress={() => closeModal("messageCenter")}
          />
        </View>
      }
    >
      <If
        when={visibleMessages().length > 0}
        else={
          <EmptyState
            testID="message-center-empty"
            icon="bell-off"
            title={t("message-center.title")}
            description={t("shared.common.none")}
          />
        }
      >
        <Scroll class="max-h-96" contentClass="gap-3 pr-1">
          <Each of={visibleMessages()} key={(item) => item.id}>
            {(item) => (
              <Card
                testID={`message-item-${item().id}`}
                variant="elevated"
                padding="sm"
                class="gap-2.5"
              >
                <View class="flex-row items-start justify-between gap-2">
                  <View class="min-w-0 flex-1 flex-row items-center gap-2">
                    <Badge
                      size="sm"
                      tone={severityToBadgeTone(item().type)}
                      label={severityLabel(item().type)}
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
                      {(actionItem) => (
                        <Button
                          variant="secondary"
                          size="sm"
                          label={resolveTranslatableString(actionItem().label)}
                          onPress={() => {
                            void actionItem().action();
                          }}
                        />
                      )}
                    </Each>
                  </If>

                  <If when={Boolean(item().hideable)}>
                    <Button
                      testID={`message-hide-${item().id}`}
                      variant="ghost"
                      size="sm"
                      icon="eye-off"
                      label={t("message-center.actions.hide")}
                      onPress={() => hideMessage(item().id)}
                    />
                  </If>

                  <If when={Boolean(item().closeable)}>
                    <Button
                      testID={`message-close-${item().id}`}
                      variant="ghost"
                      size="sm"
                      icon="x"
                      label={t("shared.modals.close")}
                      onPress={() => removeMessage(item().id)}
                    />
                  </If>
                </View>
              </Card>
            )}
          </Each>
        </Scroll>
      </If>
    </Dialog>
  );
}
