import { mount, Text, View } from "nsh";
import { Application, Window } from "nsh/desktop";
import { OyasumiNative } from "oyasumi-native";

function App() {
  Application.setQuitMode("explicit");
  const info = OyasumiNative.runtimeInfo();
  return (
    <Window
      id="main"
      title="OyasumiVR"
      defaultSize={{ width: 1200, height: 800 }}
      minSize={{ width: 960, height: 640 }}
    >
      <View class="flex-1 bg-background items-center justify-center gap-2 p-6">
        <Text class="text-foreground text-xl font-semibold">OyasumiVR</Text>
        <Text class="text-muted-foreground text-sm">{`v${info.version} (${info.flavour})`}</Text>
      </View>
    </Window>
  );
}

mount(App);
