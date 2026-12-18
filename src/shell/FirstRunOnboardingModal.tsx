import { computed, signal, View } from "nsh";
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  setAppLocale,
  t,
  type LocaleCode,
} from "../i18n";
import type { AppSettings } from "../models";
import {
  appSettings,
  closeModal,
  isModalOpen,
  setOneTimeFlag,
  telemetrySettings,
  updateAppSettings,
  updateTelemetrySettings,
} from "../services";
import {
  Button,
  Dialog,
  Divider,
  Field,
  RadioGroup,
  Select,
  SettingRow,
  Switch,
  type SelectItem,
} from "../ui";

const LANGUAGE_ITEMS: SelectItem[] = SUPPORTED_LOCALES.map((code: LocaleCode) => ({
  value: code,
  title: `${LOCALE_METADATA[code].nativeName} (${LOCALE_METADATA[code].englishName})`,
}));

/** First-run onboarding modal for language, sleep startup behavior, and telemetry choice. */
export function FirstRunOnboardingModal() {
  const draftLanguage = signal<string | null>(null);
  const draftStartupBehaviour = signal<AppSettings["sleepModeStartupBehaviour"] | null>(null);
  const draftTelemetryEnabled = signal<boolean | null>(null);

  const selectedLanguage = computed(() => draftLanguage() ?? (appSettings().userLanguage || "en"));
  const startupBehaviour = computed<AppSettings["sleepModeStartupBehaviour"]>(
    () => draftStartupBehaviour() ?? appSettings().sleepModeStartupBehaviour
  );
  const telemetryEnabled = computed<boolean>(
    () => draftTelemetryEnabled() ?? telemetrySettings().enabled
  );

  const isOpen = computed(() => isModalOpen("firstRunOnboarding"));

  const handleLanguageChange = (value: string | null) => {
    if (!value) return;
    draftLanguage.set(value);
    setAppLocale(value);
  };

  const handleComplete = () => {
    updateAppSettings({
      userLanguage: selectedLanguage(),
      userLanguagePicked: true,
      sleepModeStartupBehaviour: startupBehaviour(),
    });
    void updateTelemetrySettings({ enabled: telemetryEnabled() });
    setOneTimeFlag("OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO");
    draftLanguage.set(null);
    draftStartupBehaviour.set(null);
    draftTelemetryEnabled.set(null);
    closeModal("firstRunOnboarding");
  };

  return (
    <Dialog
      testID="first-run-onboarding-modal"
      open={isOpen()}
      size="md"
      title={t("comp.language-picker-modal.title")}
      description={t("shared.logo.tagline")}
      closeOnEscape={false}
      closeOnBackdropPress={false}
      footer={
        <Button
          testID="onboarding-complete-btn"
          variant="primary"
          icon="check"
          label={t("shared.modals.confirm")}
          onPress={handleComplete}
        />
      }
    >
      <View class="gap-4">
        <Field
          label={t("settings.general.language.title")}
          description={t("settings.general.language.description")}
        >
          <Select
            testID="onboarding-language-select"
            accessibilityLabel={t("settings.general.language.title")}
            items={LANGUAGE_ITEMS}
            value={selectedLanguage()}
            onChange={(event) => handleLanguageChange(event.value)}
          />
        </Field>

        <Divider />

        <Field
          label={t("settings.general.sleepMode.startupBehaviour.title")}
          description={t("settings.general.sleepMode.startupBehaviour.description")}
        >
          <RadioGroup<AppSettings["sleepModeStartupBehaviour"]>
            testID="onboarding-startup-behaviour"
            value={startupBehaviour()}
            onChange={(event) => draftStartupBehaviour.set(event.value)}
            options={[
              {
                value: "PERSIST",
                label: t("settings.general.sleepMode.startupBehaviour.option.persist.title"),
                description: t(
                  "settings.general.sleepMode.startupBehaviour.option.persist.description"
                ),
              },
              {
                value: "ACTIVE",
                label: t("settings.general.sleepMode.startupBehaviour.option.enabled.title"),
                description: t(
                  "settings.general.sleepMode.startupBehaviour.option.enabled.description"
                ),
              },
              {
                value: "INACTIVE",
                label: t("settings.general.sleepMode.startupBehaviour.option.disabled.title"),
                description: t(
                  "settings.general.sleepMode.startupBehaviour.option.disabled.description"
                ),
              },
            ]}
          />
        </Field>

        <Divider />

        <SettingRow
          compact
          icon="shield"
          title={t("settings.general.telemetry.title")}
          description={t("settings.general.telemetry.description")}
        >
          <Switch
            testID="onboarding-telemetry-switch"
            accessibilityLabel={t("settings.general.telemetry.label")}
            checked={telemetryEnabled()}
            onChange={(event) => draftTelemetryEnabled.set(event.checked)}
          />
        </SettingRow>
      </View>
    </Dialog>
  );
}
