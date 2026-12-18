import { Image, Text, View } from "nsh";
import { t } from "../../../../src/i18n";

export function SplashOverlay() {
  return (
    <View
      testID="overlay-splash"
      class="flex-1 items-center justify-center p-6"
    >
      <View class="items-center gap-3 rounded-(--radius) border border-primary/40 bg-overlay-card px-8 py-7">
        <Image src="asset:/overlay/logo_icon.png" class="size-16" />
        <Text class="text-(length:--type-2xl) font-semibold text-foreground">
          OyasumiVR
        </Text>
        <Text class="text-center text-(length:--type-sm) text-muted-foreground">
          {t("shared.logo.tagline")}
        </Text>
      </View>
    </View>
  );
}
