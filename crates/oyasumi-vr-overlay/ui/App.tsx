import { mount, Text, View } from "nsh";

function OverlayApp() {
  return (
    <View class="flex-1 bg-background items-center justify-center p-4">
      <Text class="text-foreground text-lg font-semibold">OyasumiVR Overlay</Text>
    </View>
  );
}

mount(OverlayApp);
