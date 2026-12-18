import { Text, View } from "nsh";

export interface TooltipOverlayProps {
  text?: string;
}

export function TooltipOverlay(props: TooltipOverlayProps) {
  const visible = () => Boolean(props.text && props.text.trim().length > 0);

  return (
    <View testID="overlay-tooltip" class="flex-1 items-center justify-start">
      <View class="h-[256px] w-[512px] items-center justify-end px-[32px] pb-[8px]">
        <If when={visible()}>
          <View
            testID="overlay-tooltip-card"
            role="status"
            class="rounded-[8px] border border-overlay-card-border bg-overlay-card/80 px-[20px] py-[14px]"
          >
            <Text class="text-center text-[24px] leading-[32px] font-medium text-foreground">
              {props.text}
            </Text>
          </View>
        </If>
      </View>
    </View>
  );
}
