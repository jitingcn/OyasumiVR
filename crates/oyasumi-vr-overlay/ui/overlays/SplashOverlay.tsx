import { Image, Text, View } from "nsh";
import { t } from "../../../../src/i18n";

export function SplashOverlay() {
  return (
    <View testID="overlay-splash" class="flex-1 items-center justify-center">
      <View class="size-[220px] overflow-hidden rounded-[44px]">
        <Image src="asset:/overlay/logo_icon.png" class="size-[220px]" />
      </View>
      <View testID="overlay-splash-wordmark" class="mt-[32px] flex-row items-baseline">
        <Text class="text-[72px] font-light text-foreground">Oyasumi</Text>
        <Text class="text-[72px] font-semibold text-foreground">VR</Text>
      </View>
      <Text class="mt-[8px] text-center text-[26px] text-foreground/80">
        {t("shared.logo.tagline")}
      </Text>
    </View>
  );
}
