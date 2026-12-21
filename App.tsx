import { cleanup, mount, Notifications, signal, Text, View } from "nsh";
import { Application, Window, type WindowRef } from "nsh/desktop";
import { t } from "./src/i18n";
import { RouteView } from "./src/pages";
import {
  activeRoute,
  appSettings,
  beginStoreHydration,
  bootstrapApp,
  hideMainWindow,
  mainWindowOpen,
  navigateTo,
  onCoreEvent,
  openModal,
  requestQuit,
  requestRestart,
  servicesReady,
  showMainWindow,
} from "./src/services";
import { surfaceUi as SurfaceUi, vrUi } from "./src/services/surface-ui";
import { DesktopShell } from "./src/shell";
import { Button, Spinner, ToastHost } from "./src/ui";

function App() {
  Application.setQuitMode("explicit");

  const dashboardVisible = signal(false);
  cleanup(onCoreEvent<boolean>("overlay:mainDashboard", (visible) => dashboardVisible.set(visible)));

  cleanup(
    Application.on("reopen", () => {
      showMainWindow();
    })
  );
  cleanup(
    Application.on("secondInstance", () => {
      showMainWindow();
    })
  );
  cleanup(
    Application.on("quitRequest", () => {
      requestQuit();
    })
  );

  cleanup(Notifications.on("press", showMainWindow));
  Application.setQuitRequestOptions({ system: true });

  const startupFailed = signal(false);
  beginStoreHydration();
  void bootstrapApp().then(() => {
    if (!appSettings().userLanguagePicked) {
      showMainWindow();
      openModal("firstRunOnboarding");
    }
  }).catch((error) => {
    console.error("[OyasumiVR] Startup failed:", error);
    startupFailed.set(true);
    showMainWindow();
  });

  return (
    <>
      <MainWindow startupFailed={startupFailed()} />
      <If when={servicesReady() && dashboardVisible()}>
        <Window
          id="steamvr"
          title="OyasumiVR SteamVR"
          kind="normal"
          frame="none"
          defaultSize={{ width: 1120, height: 756 }}
          taskbar={false}
          activate={false}
          focusable={false}
          resizable={false}
          movable={false}
          minimizable={false}
          maximizable={false}
          closable={false}
          closeOnPress={false}
          closeOnEscape={false}
          closeOnBlur={false}
        >
          <SurfaceUi.Provider value={vrUi}>
            <DesktopShell route={vrUi.route()} onNavigate={vrUi.navigate}>
              <RouteView route={vrUi.route()} onNavigate={vrUi.navigate} />
            </DesktopShell>
          </SurfaceUi.Provider>
        </Window>
      </If>
    </>
  );
}

function MainWindow(props: { startupFailed: boolean }) {
  let mainWindowRef: WindowRef | null = null;

  const handleCloseAction = () => {
    if (servicesReady() && appSettings().exitInSystemTray) {
      hideMainWindow();
    } else {
      requestQuit();
    }
  };

  const handleMinimize = () => {
    mainWindowRef?.minimize();
  };

  const handleToggleMaximize = () => {
    if (!mainWindowRef) return;
    if (mainWindowRef.state()?.mode === "maximized") {
      mainWindowRef.setMode("normal");
    } else {
      mainWindowRef.setMode("maximized");
    }
  };

  return (
    <Window
      id="main"
      title="OyasumiVR"
      titleBar={{ style: "hidden", controls: "app" }}
      open={mainWindowOpen()}
      closeOnPress={false}
      defaultSize={{ width: 980, height: 662 }}
      minSize={{ width: 980, height: 662 }}
      restoreBounds
      ref={(node) => {
        mainWindowRef = node;
      }}
      onClosePress={handleCloseAction}
    >
      <If when={servicesReady()}>
        <DesktopShell
          route={activeRoute()}
          onNavigate={navigateTo}
          onMinimize={handleMinimize}
          onToggleMaximize={handleToggleMaximize}
          onClose={handleCloseAction}
        >
          <RouteView route={activeRoute()} onNavigate={navigateTo} />
        </DesktopShell>
      </If>
      <If when={!servicesReady()}>
        <View class="flex-1 items-center justify-center gap-4 bg-background p-8">
          <Text class="text-(length:--type-lg) font-semibold text-foreground">OyasumiVR</Text>
          <If when={props.startupFailed} else={<Spinner />}>
            <Text class="text-(length:--type-sm) text-foreground">{t("toasts.startupFailed")}</Text>
            <View class="flex-row gap-2">
              <Button testID="startup-quit" variant="outline" label={t("systemTray.quit")} onPress={requestQuit} />
              <Button
                testID="startup-restart"
                variant="primary"
                label={t("settings.translationAndData.persistentData.relaunchModal.relaunch")}
                onPress={() => void requestRestart().catch(() => {})}
              />
            </View>
          </If>
          <ToastHost />
        </View>
      </If>
    </Window>
  );
}

mount(App);
