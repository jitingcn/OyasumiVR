import { openUrl, Text, View } from "nsh";
import {
  CATALOGS,
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  t,
  type LocaleCode,
} from "../../i18n";
import { navigateTo, runtimeInfo, showToast } from "../../services";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Icon,
  Pane,
  SectionHeader,
} from "../../ui";

interface NamedLink {
  readonly name: string;
  readonly url?: string;
}

interface ContributionGroup {
  readonly id: "programming" | "soundFx";
  readonly members: readonly NamedLink[];
}

interface LicenseEntry {
  readonly id: string;
  readonly name: string;
  readonly license: string;
  readonly description: string;
  readonly url: string;
}

const PROJECT_LINKS = {
  source: "https://github.com/Raphiiko/OyasumiVR",
  discord: "https://discord.gg/7MqdPJhYxC",
  authorSite: "https://raphii.co",
  authorGitHub: "https://github.com/Raphiiko",
} as const;

const CONTRIBUTION_GROUPS: readonly ContributionGroup[] = [
  {
    id: "programming",
    members: [
      { name: "neuroblack", url: "https://github.com/neuroblack" },
      { name: "góngo", url: "https://github.com/TheMrGong" },
      { name: "Fanyatsu", url: "https://fanyat.su" },
      { name: "BenjaminZehowlt", url: "https://github.com/BenjaminZehowlt" },
      { name: "sofoxe1", url: "https://github.com/sofoxe1" },
      { name: "coolGi", url: "https://github.com/coolGi69" },
      { name: "ColorlessColor", url: "https://github.com/ColorlessColor" },
      { name: "Map1en", url: "https://github.com/Map1en" },
      { name: "Duin", url: "https://github.com/Duinrahaic" },
      { name: "YusufOzmen01", url: "https://github.com/YusufOzmen01" },
    ],
  },
  {
    id: "soundFx",
    members: [{ name: "spaecd" }],
  },
];

const TRANSLATION_CONTRIBUTORS: Readonly<Record<LocaleCode, readonly NamedLink[]>> = {
  cn: [
    { name: "狐Kon", url: "https://github.com/XoF-eLtTiL" },
    { name: "雾雨花精灵", url: "https://github.com/flower-elf" },
    { name: "いんく", url: "https://twitter.com/sayonara_natsu" },
    { name: "Yingxue", url: "https://github.com/a1175815821" },
    { name: "小槟哥", url: "https://github.com/xiaoBingge114514" },
  ],
  de: [
    { name: "Nicer Dicer", url: "https://github.com/XNicerDicerX" },
    { name: "Aron", url: "https://github.com/imaron85" },
  ],
  en: [{ name: "Raphiiko", url: "https://linktr.ee/raphii" }],
  es: [
    { name: "aacal666", url: "https://twitter.com/aacalde666" },
    { name: "B4sicallyF0x", url: "https://github.com/B4sicallyF0x" },
  ],
  fr: [{ name: "neuroblack", url: "https://github.com/neuroblack" }],
  id: [{ name: "a9ito", url: "https://twitter.com/a9ito" }],
  ja: [
    { name: "なき", url: "https://twitter.com/NoYu_idea" },
    { name: "Milix-M", url: "https://github.com/Milix-M" },
  ],
  ko: [{ name: "Soumt", url: "https://github.com/soumt-r" }],
  nl: [{ name: "Raphiiko", url: "https://linktr.ee/raphii" }],
  ru: [
    { name: "Kanjir0", url: "https://twitter.com/Kanjiro_vrc" },
    { name: "Pacmard", url: "https://github.com/pacmard" },
    { name: "Dimrical" },
  ],
  th: [{ name: "ShikiYuri (Sk._Yri)", url: "https://github.com/ShikiYuriSan" }],
  tw: [{ name: "狐Kon", url: "https://github.com/XoF-eLtTiL" }],
  uk: [
    { name: "senkodev", url: "https://x.com/senkodev" },
    { name: "Fanyatsu", url: "https://fanyat.su/" },
  ],
};

const OPEN_SOURCE_LICENSES: readonly LicenseEntry[] = [
  {
    id: "rust",
    name: "Rust",
    license: "MIT / Apache-2.0",
    description: "Systems programming language powering OyasumiVR core services and native modules.",
    url: "https://www.rust-lang.org",
  },
  {
    id: "nsh",
    name: "Native Shell",
    license: "Apache-2.0",
    description: "Native cross-platform UI engine and reactive runtime (NSH 0.10.1).",
    url: "https://nsh.dev",
  },
  {
    id: "openvr",
    name: "OpenVR",
    license: "BSD-3-Clause",
    description: "VR headset, controller, tracker, and overlay integration API.",
    url: "https://github.com/ValveSoftware/openvr",
  },
  {
    id: "rosc",
    name: "rosc",
    license: "MIT / Apache-2.0",
    description: "Open Sound Control (OSC) protocol encoding and decoding in Rust.",
    url: "https://github.com/klingtnet/rosc",
  },
  {
    id: "russh",
    name: "russh",
    license: "Apache-2.0",
    description: "Asynchronous SSH client library for remote device integrations.",
    url: "https://github.com/Eugeny/russh",
  },
  {
    id: "reqwest",
    name: "reqwest",
    license: "MIT / Apache-2.0",
    description: "Asynchronous HTTP client used for API and update communication.",
    url: "https://github.com/seanmonstar/reqwest",
  },
  {
    id: "tiny-skia",
    name: "tiny-skia",
    license: "BSD-3-Clause",
    description: "2D vector graphics rasterizer used for in-headset VR overlay rendering.",
    url: "https://github.com/linebender/tiny-skia",
  },
  {
    id: "resvg",
    name: "resvg",
    license: "MPL-2.0",
    description: "SVG rendering library for crisp vector icons and overlay artwork.",
    url: "https://github.com/linebender/resvg",
  },
];

const ENGLISH_KEY_COUNT = Object.keys(CATALOGS.en).length;

function handleOpenExternal(url: string, label: string): void {
  void openUrl(url)
    .then((result) => {
      if (!result.opened) {
        showToast(t("toasts.clipboard.failed"), {
          description: `${label} (${url})`,
          tone: "warning",
        });
      }
    })
    .catch(() => {
      showToast(t("toasts.clipboard.failed"), {
        description: `${label} (${url})`,
        tone: "warning",
      });
    });
}

/** Standalone About view showing version metadata, contributors, all 13 locales, and open-source licenses. */
export function AboutPage() {
  const info = runtimeInfo();

  return (
    <Pane scrollable testID="about-page" contentClass="max-w-5xl w-full self-center gap-6">
      <SectionHeader
        testID="about-header"
        icon="moon"
        title={t("comp.dashboard-navbar.about")}
        description={t("shared.logo.tagline")}
        badge={<Badge testID="about-nsh-badge" label="NSH 0.10.1" tone="primary" icon="sparkles" />}
        actions={
          <Button
            testID="about-back-btn"
            variant="outline"
            size="sm"
            icon="arrow-left"
            label={t("comp.dashboard-navbar.overview")}
            onPress={() => navigateTo("overview")}
          />
        }
      />

      <Card testID="about-hero-card" variant="elevated">
        <CardContent>
          <View class="flex-row flex-wrap items-start justify-between gap-4">
            <View class="min-w-0 flex-1 gap-2">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text role="header" class="text-(length:--type-xl) font-semibold text-foreground">
                  OyasumiVR
                </Text>
                <Badge
                  testID="about-version-badge"
                  label={`v${info.version}`}
                  tone="secondary"
                />
                <Badge
                  testID="about-flavour-badge"
                  label={info.flavour}
                  tone="info"
                />
                <Badge
                  testID="about-os-badge"
                  label={info.os}
                  tone="default"
                />
              </View>
              <Text class="text-(length:--type-sm) text-muted-foreground">
                {`${t("about.author.role")}: Raphii · MIT License`}
              </Text>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="about-link-source"
                variant="primary"
                size="sm"
                icon="code"
                trailingIcon="external-link"
                label={t("about.sourceLink")}
                onPress={() => handleOpenExternal(PROJECT_LINKS.source, t("about.sourceLink"))}
              />
              <Button
                testID="about-link-discord"
                variant="secondary"
                size="sm"
                icon="users"
                trailingIcon="external-link"
                label={t("about.discordInvite")}
                onPress={() => handleOpenExternal(PROJECT_LINKS.discord, t("about.discordInvite"))}
              />
              <Button
                testID="about-link-author-site"
                variant="outline"
                size="sm"
                icon="globe"
                trailingIcon="external-link"
                label="raphii.co"
                onPress={() => handleOpenExternal(PROJECT_LINKS.authorSite, "raphii.co")}
              />
              <Button
                testID="about-link-author-github"
                variant="ghost"
                size="sm"
                icon="external-link"
                label="@Raphiiko"
                onPress={() => handleOpenExternal(PROJECT_LINKS.authorGitHub, "@Raphiiko")}
              />
            </View>
          </View>

          <Divider />

          <View class="gap-3">
            <View class="flex-row items-center gap-2">
              <Icon name="heart" size={16} tone="primary" />
              <Text role="header" class="text-(length:--type-sm) font-semibold text-foreground">
                {t("about.contributions")}
              </Text>
            </View>

            <Each of={CONTRIBUTION_GROUPS} key={(group) => group.id}>
              {(group) => (
                <View class="flex-row flex-wrap items-center gap-2">
                  <Badge
                    label={t(`about.contributionType.${group().id}`)}
                    tone="default"
                    size="sm"
                  />
                  <Each of={group().members} key={(member) => member.name}>
                    {(member) => (
                      <If
                        when={member().url !== undefined}
                        else={
                          <Text class="px-1.5 text-(length:--type-xs) text-muted-foreground">
                            {member().name}
                          </Text>
                        }
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          label={member().name}
                          onPress={() => handleOpenExternal(member().url!, member().name)}
                        />
                      </If>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </CardContent>
      </Card>

      <Card testID="about-locales-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Icon name="globe" size={16} tone="primary" />
                <CardTitle>{t("about.translations")}</CardTitle>
                <Badge
                  testID="about-locale-count-badge"
                  label={`${SUPPORTED_LOCALES.length} ${t("about.translations")}`}
                  tone="secondary"
                  size="sm"
                />
              </View>
              <CardDescription>
                {t("settings.translationAndData.translation.contribute.description")}
              </CardDescription>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="about-open-loader-btn"
                variant="outline"
                size="sm"
                icon="upload"
                label={t("settings.translationAndData.translation.loadFile.title")}
                onPress={() => navigateTo("translationLoader")}
              />
              <Button
                testID="about-open-editor-btn"
                variant="secondary"
                size="sm"
                icon="edit"
                label={t("settings.translationAndData.translation.editor.title")}
                onPress={() => navigateTo("translationEditor")}
              />
            </View>
          </View>
        </CardHeader>
        <CardContent>
          <View testID="about-locales-list" class="gap-2">
            <Each of={SUPPORTED_LOCALES} key={(code) => code}>
              {(code) => {
                const meta = () => LOCALE_METADATA[code()];
                const contributors = () => TRANSLATION_CONTRIBUTORS[code()];
                const keyCount = () => Object.keys(CATALOGS[code()]).length;
                const percent = () =>
                  ENGLISH_KEY_COUNT > 0
                    ? Math.round((keyCount() / ENGLISH_KEY_COUNT) * 100)
                    : 100;

                return (
                  <View
                    testID={`about-locale-row-${code()}`}
                    class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2"
                  >
                    <View class="flex-row items-center gap-2.5 min-w-48">
                      <Badge label={code().toUpperCase()} tone="default" size="sm" />
                      <View class="gap-0.5">
                        <Text class="text-(length:--type-sm) font-medium text-foreground">
                          {meta().nativeName}
                        </Text>
                        <Text class="text-(length:--type-xs) text-muted-foreground">
                          {`${meta().englishName} · ${percent()}%`}
                        </Text>
                      </View>
                    </View>
                    <View class="flex-row flex-wrap items-center justify-end gap-1.5">
                      <Each of={contributors()} key={(person) => `${code()}-${person.name}`}>
                        {(person) => (
                          <If
                            when={person().url !== undefined}
                            else={
                              <Badge label={person().name} tone="secondary" size="sm" />
                            }
                          >
                            <Button
                              variant="ghost"
                              size="sm"
                              label={person().name}
                              onPress={() => handleOpenExternal(person().url!, person().name)}
                            />
                          </If>
                        )}
                      </Each>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </CardContent>
      </Card>

      <Card testID="about-licenses-card">
        <CardHeader>
          <View class="flex-row items-center gap-2">
            <Icon name="shield" size={16} tone="primary" />
            <CardTitle>Open-Source Licenses & Acknowledgements</CardTitle>
          </View>
          <CardDescription>
            Core native libraries and audio credits powering OyasumiVR.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <View testID="about-licenses-list" class="gap-2">
            <Each of={OPEN_SOURCE_LICENSES} key={(entry) => entry.id}>
              {(entry) => (
                <View
                  testID={`about-license-${entry().id}`}
                  class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2.5"
                >
                  <View class="min-w-0 flex-1 gap-0.5">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-(length:--type-sm) font-semibold text-foreground">
                        {entry().name}
                      </Text>
                      <Badge label={entry().license} tone="secondary" size="sm" />
                    </View>
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      {entry().description}
                    </Text>
                  </View>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="external-link"
                    label={t("shared.modals.open")}
                    accessibilityLabel={`${t("shared.modals.open")} ${entry().name}`}
                    onPress={() => handleOpenExternal(entry().url, entry().name)}
                  />
                </View>
              )}
            </Each>
          </View>

          <Divider />

          <View class="flex-row items-start gap-2.5">
            <View class="mt-0.5 shrink-0">
              <Icon name="file-text" size={15} tone="muted-foreground" />
            </View>
            <Text class="min-w-0 flex-1 text-(length:--type-xs) text-muted-foreground">
              Audio acknowledgements: microphone mute cues by spaecd (MIT), Material notification sounds by Google (CC BY 4.0), and notification chimes by Arni Koskela (CC BY 3.0 / PDM 1.0).
            </Text>
          </View>
        </CardContent>
      </Card>
    </Pane>
  );
}
