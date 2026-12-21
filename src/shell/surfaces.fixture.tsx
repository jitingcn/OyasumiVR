import { mount, signal, View } from "nsh";
import { RouteView } from "../pages";
import { activeRoute, navigateTo, setTestCommandHandler } from "../services";
import { surfaceUi as SurfaceUi, vrUi } from "../services/surface-ui";
import { Button } from "../ui";
import { DesktopShell } from "./DesktopShell";

setTestCommandHandler(() => null);

mount(() => {
  const visible = signal(true);
  return (
    <View class="flex-1">
      <Button testID="toggle-dashboard" label="Toggle dashboard" onPress={() => visible.set(!visible())} />
      <View class="flex-1 flex-row">
        <View testID="desktop" class="flex-1">
          <DesktopShell route={activeRoute()} onNavigate={navigateTo}>
            <RouteView route={activeRoute()} onNavigate={navigateTo} />
          </DesktopShell>
        </View>
        <If when={visible()}>
          <View testID="dashboard" class="flex-1">
            <SurfaceUi.Provider value={vrUi}>
              <DesktopShell route={vrUi.route()} onNavigate={vrUi.navigate}>
                <RouteView route={vrUi.route()} onNavigate={vrUi.navigate} />
              </DesktopShell>
            </SurfaceUi.Provider>
          </View>
        </If>
      </View>
    </View>
  );
});
