import { mount, Text, View } from "nsh";
import { t } from "../../i18n";
import { activeRoute, navigateTo } from "../../services";
import { Button, ToastHost } from "../../ui";
import { AboutPage, TranslationEditorPage, TranslationLoaderPage } from "./index";

navigateTo("about");

function ToolsFixture() {
  return (
    <View testID="tools-fixture" class="flex-1 bg-background">
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-1 px-4 py-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="nav-about"
            variant={activeRoute().id === "about" ? "primary" : "outline"}
            size="sm"
            label="About View"
            onPress={() => navigateTo("about")}
          />
          <Button
            testID="nav-loader"
            variant={activeRoute().id === "translationLoader" ? "primary" : "outline"}
            size="sm"
            label="Loader View"
            onPress={() => navigateTo("translationLoader")}
          />
          <Button
            testID="nav-editor"
            variant={activeRoute().id === "translationEditor" ? "primary" : "outline"}
            size="sm"
            label="Editor View"
            onPress={() => navigateTo("translationEditor")}
          />
        </View>
        <View class="flex-row items-center gap-3">
          <Text testID="fixture-active-route" class="font-mono text-(length:--type-xs) text-muted-foreground">
            {`Route: ${activeRoute().id}`}
          </Text>
          <Text testID="fixture-live-i18n" class="text-(length:--type-xs) text-foreground">
            {`LiveRole: ${t("about.author.role")}`}
          </Text>
        </View>
      </View>

      <If when={activeRoute().id === "about"}>
        <AboutPage />
      </If>
      <If when={activeRoute().id === "translationLoader"}>
        <TranslationLoaderPage />
      </If>
      <If when={activeRoute().id === "translationEditor"}>
        <TranslationEditorPage />
      </If>
      <If when={activeRoute().id === "overview"}>
        <View testID="fixture-overview" class="flex-1 items-center justify-center p-6">
          <Text class="text-(length:--type-lg) font-semibold text-foreground">Dashboard Overview</Text>
        </View>
      </If>

      <ToastHost testID="tools-toast-host" />
    </View>
  );
}

mount(ToolsFixture);
