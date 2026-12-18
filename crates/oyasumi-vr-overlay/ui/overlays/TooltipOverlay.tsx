import { Text, View } from "nsh";

export interface TooltipOverlayProps {
  text?: string;
}

export function TooltipOverlay(props: TooltipOverlayProps) {
  const visible = () => Boolean(props.text && props.text.trim().length > 0);

  return (
    <View
      testID="overlay-tooltip"
      class="flex-1 items-center justify-center p-4"
    >
      <If when={visible()}>
        <View
          testID="overlay-tooltip-card"
          role="status"
          class="rounded-(--radius) border border-border bg-overlay-card px-4 py-2.5"
        >
          <Text class="text-center text-(length:--type-sm) font-medium text-foreground">
            {props.text}
          </Text>
        </View>
      </If>
    </View>
  );
}
