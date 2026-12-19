import { cleanup, mount } from "nsh";
import { Application, Window, type WindowRef } from "nsh/desktop";
import { RouteView } from "./src/pages";
import {
  activeRoute,
  appSettings,
  bootstrapApp,
  hideMainWindow,
  mainWindowOpen,
  navigateTo,
  openModal,
  requestQuit,
  showMainWindow,
} from "./src/services";
import { DesktopShell } from "./src/shell";

function App() {
  Application.setQuitMode("explicit");

  let mainWindowRef: WindowRef | null = null;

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

  void bootstrapApp().then(() => {
    if (!appSettings().userLanguagePicked) {
      openModal("firstRunOnboarding");
    }
  });

  const handleCloseAction = () => {
    if (appSettings().exitInSystemTray) {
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
      <DesktopShell
        route={activeRoute()}
        onNavigate={navigateTo}
        onMinimize={handleMinimize}
        onToggleMaximize={handleToggleMaximize}
        onClose={handleCloseAction}
      >
        <RouteView route={activeRoute()} onNavigate={navigateTo} />
      </DesktopShell>
    </Window>
  );
}

mount(App);
