import { computed, openUrl, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  setAppLocale,
  type LocaleCode,
} from "../i18n";
import {
  appSettings,
  closeModal,
  cnComplianceMode,
  isModalOpen,
  setOneTimeFlag,
  updateAppSettings,
} from "../services";
import { Dialog, FlagIcon, Icon, controlMotion, focusRing, pressScale } from "../ui";

const CONTRIBUTE_TRANSLATIONS_URL = "https://github.com/Raphiiko/OyasumiVR/wiki/Adding-Translations";

/** Upstream first-run language selection modal presenting a 4-column flag tile grid + Contribute tile. */
export function FirstRunOnboardingModal() {
  const isOpen = computed(() => isModalOpen("firstRunOnboarding"));
  const currentLang = computed(() => appSettings().userLanguage || "en");

  const handleSelectLanguage = (code: LocaleCode) => {
    setAppLocale(code);
    updateAppSettings({
      userLanguage: code,
      userLanguagePicked: true,
    });
    setOneTimeFlag("OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO");
    closeModal("firstRunOnboarding");
  };

  return (
    <Dialog
      testID="first-run-onboarding-modal"
      open={isOpen()}
      size="lg"
      closeOnEscape={false}
      closeOnBackdropPress={false}
    >
      <View class="gap-4">
        <View class="gap-1">
          <Text role="header" class="text-(length:--type-xl) font-medium text-foreground">
            Welcome to OyasumiVR!
          </Text>
          <Text class="text-(length:--type-sm) text-muted-foreground">
            Please select your preferred language:
          </Text>
        </View>

        <View class="flex-row flex-wrap gap-2.5">
          <Each of={SUPPORTED_LOCALES} key={(code) => code}>
            {(code) => {
              const meta = () => LOCALE_METADATA[code()];
              const isSelected = () => currentLang() === code();
              return (
                <BaseButton
                  testID={`onboarding-lang-${code()}`}
                  selected={isSelected()}
                  accessibilityLabel={`${meta().nativeName} (${meta().englishName})`}
                  onPress={() => handleSelectLanguage(code())}
                  class={`w-[23%] min-w-[140px] grow rounded-(--radius) border p-3 items-center justify-center gap-2 ${
                    isSelected()
                      ? "bg-surface-3 border-primary"
                      : "bg-surface-1 border-surface-3 hover:bg-surface-2 hover:border-surface-4"
                  } active:opacity-85 ${focusRing} ${controlMotion} ${pressScale}`}
                >
                  <FlagIcon code={code()} cnCompliance={cnComplianceMode()} width={32} height={24} />
                  <Text class="text-center text-(length:--type-sm) font-medium text-foreground">
                    {meta().nativeName}
                  </Text>
                </BaseButton>
              );
            }}
          </Each>

          <BaseButton
            testID="onboarding-lang-contribute"
            accessibilityLabel="Contribute"
            onPress={() => {
              void openUrl(CONTRIBUTE_TRANSLATIONS_URL);
            }}
            class={`w-[23%] min-w-[140px] grow rounded-(--radius) border border-dashed border-surface-4 bg-surface-0 p-3 items-center justify-center gap-2 hover:bg-surface-2 active:opacity-85 ${focusRing} ${controlMotion} ${pressScale}`}
          >
            <View class="w-8 h-6 rounded-[2px] bg-surface-2 items-center justify-center">
              <Icon name="add" size={16} mono tone="muted-foreground" />
            </View>
            <Text class="text-center text-(length:--type-sm) text-muted-foreground">Contribute</Text>
          </BaseButton>
        </View>
      </View>
    </Dialog>
  );
}
