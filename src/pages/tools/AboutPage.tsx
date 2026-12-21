import {
  Clipboard,
  computed,
  Image,
  openUrl,
  resource,
  Scroll,
  Text,
  token,
  View,
} from "nsh";
import { Button as BaseButton } from "nsh/base";
import raphiikoAvatar from "../../../assets/images/raphiiko.png";
import translationContributorsData from "../../../docs/translation_contributors.json";
import { t } from "../../i18n";
import { cnComplianceMode, invokeCore, runtimeInfo, showToast } from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Accordion,
  AccordionItem,
  Badge,
  Button,
  controlMotion,
  Divider,
  FlagIcon,
  focusRing,
  Icon,
  type IconName,
} from "../../ui";

interface NamedLink {
  readonly name: string;
  readonly url?: string;
}

interface ContributionGroup {
  readonly id: "programming" | "soundFx";
  readonly members: readonly NamedLink[];
}

interface RawTranslationContributor {
  readonly name: string;
  readonly url?: string;
  readonly langCode: string;
  readonly flagCode?: string;
  readonly langNameNative: string;
  readonly langNameEnglish: string;
}

interface TranslationLanguageGroup {
  readonly langCode: string;
  readonly flagCode?: string;
  readonly langNameNative: string;
  readonly contributors: readonly NamedLink[];
}

interface SupporterTier {
  readonly name: string;
  readonly supporters: readonly string[];
}

interface LicenseEntry {
  readonly id: string;
  readonly name: string;
  readonly license: string;
  readonly description: string;
  readonly url: string;
}

interface NativeHttpResponseShape {
  readonly status: number;
  readonly body: string;
}

const SUPPORTERS_API_URL = "https://api.raphii.co/oyasumivr/supporters";
const SUPPORTERS_CACHE_TTL_MS = 60 * 60 * 1000;

const PROJECT_LINKS = {
  source: "https://github.com/Raphiiko/OyasumiVR",
  discord: "https://discord.gg/7MqdPJhYxC",
  authorSite: "https://raphii.co",
  authorTwitter: "https://twitter.com/Raphiiko",
  authorDiscordHandle: "@raphiiko",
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
    description: "Native cross-platform UI engine and reactive runtime.",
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

const SOCIAL_BRAND_SVGS = {
  web: {
    viewBox: "0 0 512 512",
    d: "M351.9 280l-190.9 0c2.9 64.5 17.2 123.9 37.5 167.4 11.4 24.5 23.7 41.8 35.1 52.4 11.2 10.5 18.9 12.2 22.9 12.2s11.7-1.7 22.9-12.2c11.4-10.6 23.7-28 35.1-52.4 20.3-43.5 34.6-102.9 37.5-167.4zM160.9 232l190.9 0C349 167.5 334.7 108.1 314.4 64.6 303 40.2 290.7 22.8 279.3 12.2 268.1 1.7 260.4 0 256.4 0s-11.7 1.7-22.9 12.2c-11.4 10.6-23.7 28-35.1 52.4-20.3 43.5-34.6 102.9-37.5 167.4zm-48 0C116.4 146.4 138.5 66.9 170.8 14.7 78.7 47.3 10.9 131.2 1.5 232l111.4 0zM1.5 280c9.4 100.8 77.2 184.7 169.3 217.3-32.3-52.2-54.4-131.7-57.9-217.3L1.5 280zm398.4 0c-3.5 85.6-25.6 165.1-57.9 217.3 92.1-32.7 159.9-116.5 169.3-217.3l-111.4 0zm111.4-48C501.9 131.2 434.1 47.3 342 14.7 374.3 66.9 396.4 146.4 399.9 232l111.4 0z",
  },
  twitter: {
    viewBox: "0 0 512 512",
    d: "M459.4 151.7c.3 4.5 .3 9.1 .3 13.6 0 138.7-105.6 298.6-298.6 298.6-59.5 0-114.7-17.2-161.1-47.1 8.4 1 16.6 1.3 25.3 1.3 49.1 0 94.2-16.6 130.3-44.8-46.1-1-84.8-31.2-98.1-72.8 6.5 1 13 1.6 19.8 1.6 9.4 0 18.8-1.3 27.6-3.6-48.1-9.7-84.1-52-84.1-103l0-1.3c14 7.8 30.2 12.7 47.4 13.3-28.3-18.8-46.8-51-46.8-87.4 0-19.5 5.2-37.4 14.3-53 51.7 63.7 129.3 105.3 216.4 109.8-1.6-7.8-2.6-15.9-2.6-24 0-57.8 46.8-104.9 104.9-104.9 30.2 0 57.5 12.7 76.7 33.1 23.7-4.5 46.5-13.3 66.6-25.3-7.8 24.4-24.4 44.8-46.1 57.8 21.1-2.3 41.6-8.1 60.4-16.2-14.3 20.8-32.2 39.3-52.6 54.3z",
  },
  discord: {
    viewBox: "0 0 576 512",
    d: "M492.5 69.8c-.2-.3-.4-.6-.8-.7-38.1-17.5-78.4-30-119.7-37.1-.4-.1-.8 0-1.1 .1s-.6 .4-.8 .8c-5.5 9.9-10.5 20.2-14.9 30.6-44.6-6.8-89.9-6.8-134.4 0-4.5-10.5-9.5-20.7-15.1-30.6-.2-.3-.5-.6-.8-.8s-.7-.2-1.1-.2c-41.3 7.1-81.6 19.6-119.7 37.1-.3 .1-.6 .4-.8 .7-76.2 113.8-97.1 224.9-86.9 334.5 0 .3 .1 .5 .2 .8s.3 .4 .5 .6c44.4 32.9 94 58 146.8 74.2 .4 .1 .8 .1 1.1 0s.7-.4 .9-.7c11.3-15.4 21.4-31.8 30-48.8 .1-.2 .2-.5 .2-.8s0-.5-.1-.8-.2-.5-.4-.6-.4-.3-.7-.4c-15.8-6.1-31.2-13.4-45.9-21.9-.3-.2-.5-.4-.7-.6s-.3-.6-.3-.9 0-.6 .2-.9 .3-.5 .6-.7c3.1-2.3 6.2-4.7 9.1-7.1 .3-.2 .6-.4 .9-.4s.7 0 1 .1c96.2 43.9 200.4 43.9 295.5 0 .3-.1 .7-.2 1-.2s.7 .2 .9 .4c2.9 2.4 6 4.9 9.1 7.2 .2 .2 .4 .4 .6 .7s.2 .6 .2 .9-.1 .6-.3 .9-.4 .5-.6 .6c-14.7 8.6-30 15.9-45.9 21.8-.2 .1-.5 .2-.7 .4s-.3 .4-.4 .7-.1 .5-.1 .8 .1 .5 .2 .8c8.8 17 18.8 33.3 30 48.8 .2 .3 .6 .6 .9 .7s.8 .1 1.1 0c52.9-16.2 102.6-41.3 147.1-74.2 .2-.2 .4-.4 .5-.6s.2-.5 .2-.8c12.3-126.8-20.5-236.9-86.9-334.5zm-302 267.7c-29 0-52.8-26.6-52.8-59.2s23.4-59.2 52.8-59.2c29.7 0 53.3 26.8 52.8 59.2 0 32.7-23.4 59.2-52.8 59.2zm195.4 0c-29 0-52.8-26.6-52.8-59.2s23.4-59.2 52.8-59.2c29.7 0 53.3 26.8 52.8 59.2 0 32.7-23.2 59.2-52.8 59.2z",
  },
  github: {
    viewBox: "0 0 512 512",
    d: "M216.5 362.5c-66-8-112.5-55.5-112.5-117 0-25 9-52 24-70-6.5-16.5-5.5-51.5 2-66 20-2.5 47 8 63 22.5 19-6 39-9 63.5-9s44.5 3 62.5 8.5c15.5-14 43-24.5 63-22 7 13.5 8 48.5 1.5 65.5 16 19 24.5 44.5 24.5 70.5 0 61.5-46.5 108-113.5 116.5 17 11 28.5 35 28.5 62.5l0 52C323 491.5 335.5 500 350.5 494 441 459.5 512 369 512 257 512 115.5 397 0 255.5 0S0 115.5 0 257c0 111 70.5 203 165.5 237.5 13.5 5 26.5-4 26.5-17.5l0-40c-7 3-16 5-24 5-33 0-52.5-18-66.5-51.5-5.5-13.5-11.5-21.5-23-23-6-.5-8-3-8-6 0-6 10-10.5 20-10.5 14.5 0 27 9 40 27.5 10 14.5 20.5 21 33 21s20.5-4.5 32-16c8.5-8.5 15-16 21-21z",
  },
} as const;

type SocialBrandKind = keyof typeof SOCIAL_BRAND_SVGS;

const socialSvgCache = new Map<string, string>();

function socialBrandUri(kind: SocialBrandKind, size: number): string {
  const rawFill = token("text-4").trim();
  const fill = rawFill.length === 9 && rawFill.startsWith("#") ? rawFill.slice(0, 7) : rawFill;
  const cacheKey = `${kind}|${size}|${fill}`;
  const cached = socialSvgCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const spec = SOCIAL_BRAND_SVGS[kind];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${spec.viewBox}" fill="${fill}"><path d="${spec.d}"/></svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  socialSvgCache.set(cacheKey, uri);
  return uri;
}

function groupTranslationLanguages(
  entries: readonly RawTranslationContributor[],
): readonly TranslationLanguageGroup[] {
  const grouped: Array<{
    langCode: string;
    flagCode?: string;
    langNameNative: string;
    contributors: NamedLink[];
  }> = [];

  for (const entry of entries) {
    let group = grouped.find(
      (item) => item.langCode === entry.langCode && item.flagCode === entry.flagCode,
    );
    if (!group) {
      group = {
        langCode: entry.langCode,
        flagCode: entry.flagCode,
        langNameNative: entry.langNameNative,
        contributors: [],
      };
      grouped.push(group);
    }
    group.contributors.push({ name: entry.name, url: entry.url });
  }

  return grouped;
}

const TRANSLATION_LANGUAGES: readonly TranslationLanguageGroup[] = groupTranslationLanguages(
  translationContributorsData as readonly RawTranslationContributor[],
);

function shuffleStrings(items: readonly string[]): string[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

let cachedSupporters: { fetchedAt: number; tiers: readonly SupporterTier[] } | null = null;

async function fetchSupporters(info: { signal: AbortSignal }): Promise<readonly SupporterTier[]> {
  const now = Date.now();
  if (cachedSupporters && now - cachedSupporters.fetchedAt < SUPPORTERS_CACHE_TTL_MS) {
    return cachedSupporters.tiers.map((tier) => ({
      name: tier.name,
      supporters: shuffleStrings(tier.supporters),
    }));
  }

  try {
    const response = await invokeCore<NativeHttpResponseShape | null>("http_request", {
      url: SUPPORTERS_API_URL,
      method: "GET",
      headers: [["Accept", "application/json"]],
      body: null,
    });
    if (info.signal.aborted) return [];
    if (!response || response.status < 200 || response.status >= 300 || !response.body) {
      return [];
    }
    const parsed = JSON.parse(response.body) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const tiers: SupporterTier[] = [];
    for (const [tierName, rawMembers] of Object.entries(parsed)) {
      if (!Array.isArray(rawMembers)) continue;
      const members = rawMembers.filter(
        (member): member is string => typeof member === "string" && member.trim().length > 0,
      );
      if (members.length > 0) {
        tiers.push({ name: tierName, supporters: shuffleStrings(members) });
      }
    }
    if (tiers.length > 0) {
      cachedSupporters = { fetchedAt: now, tiers };
    }
    return tiers;
  } catch {
    return [];
  }
}

function supporterTierIcon(rank: number): IconName {
  if (rank === 0) return "z-3";
  if (rank === 1) return "z-2";
  return "z-1";
}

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

async function handleCopyDiscordHandle(): Promise<void> {
  try {
    const result = await Clipboard.writeText(PROJECT_LINKS.authorDiscordHandle);
    if (result === "failed") {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
      return;
    }
    showToast(t("toasts.clipboard.copied"), {
      description: PROJECT_LINKS.authorDiscordHandle,
      tone: "success",
      timeout: 3000,
    });
  } catch {
    showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
  }
}

function SocialBrandIcon(props: { kind: SocialBrandKind; size?: number }) {
  const size = () => props.size ?? 15;
  return (
    <Image
      src={socialBrandUri(props.kind, size())}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      accessibilityElementsHidden
    />
  );
}

/** Transparent 2-column credits canvas floating over DesktopShell's atmospheric About backdrop. */
export function AboutPage() {
  const ui = surfaceUi();
  const info = runtimeInfo();
  const fullVersionString = `v${info.version}-${info.flavour.toUpperCase()}${info.buildId ? ` (${info.buildId})` : ""}`;
  const supporters = resource<readonly SupporterTier[]>(fetchSupporters, { initialValue: [] });
  const hasSupporters = computed(() => supporters().length > 0);

  return (
    <View
      testID="about-page"
      class="flex-1 min-h-0 w-full max-w-[1040px] mx-auto px-4 flex-col bg-transparent"
    >
      {/* Hero Logo Row */}
      <View
        testID="about-logo-row"
        class="shrink-0 items-center pt-3 pb-4 border-b border-surface-4/70"
      >
        <View class="items-center gap-0.5">
          <View class="flex-row items-baseline">
            <Text role="header" class="text-[54px] leading-none font-light text-foreground">
              Oyasumi
            </Text>
            <Text class="text-[54px] leading-none font-semibold text-foreground">VR</Text>
          </View>
          <Text class="text-[15px] font-light text-text-4 tracking-wide">
            {t("shared.logo.tagline")}
          </Text>
        </View>
      </View>

      {/* 2-Column Body: Fixed Identity Column + Scrollable Credits Rail */}
      <View class="flex-1 min-h-0 flex-row gap-8">
        {/* Left Fixed Identity Column */}
        <View
          testID="about-identity-col"
          class="w-60 shrink-0 items-center py-5 flex-col"
        >
          <View class="flex-[2]" />

          {/* Author Avatar */}
          <View class="size-36 rounded-full overflow-hidden border-[3px] border-surface-5/60 bg-surface-1 shadow-md shrink-0 mb-3.5">
            <Image
              testID="about-author-avatar"
              src={raphiikoAvatar}
              class="w-full h-full object-cover"
              accessibilityLabel="Raphii"
            />
          </View>

          {/* Author Role & Name */}
          <View class="items-center mb-4">
            <Text class="text-(length:--type-sm) font-light text-text-3">
              {t("about.author.role")}
            </Text>
            <Text class="text-[24px] leading-tight font-normal text-foreground">Raphii</Text>
          </View>

          {/* Author Social Links */}
          <View class="items-start gap-1.5">
            <BaseButton
              testID="about-link-author-site"
              accessibilityLabel="raphii.co"
              onPress={() => handleOpenExternal(PROJECT_LINKS.authorSite, "raphii.co")}
              class={`flex-row items-center gap-2.5 rounded-sm px-1.5 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <SocialBrandIcon kind="web" size={14} />
              <Text class="text-(length:--type-sm) text-primary">raphii.co</Text>
            </BaseButton>

            <BaseButton
              testID="about-link-author-twitter"
              accessibilityLabel="@Raphiiko Twitter"
              onPress={() => handleOpenExternal(PROJECT_LINKS.authorTwitter, "@Raphiiko")}
              class={`flex-row items-center gap-2.5 rounded-sm px-1.5 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <SocialBrandIcon kind="twitter" size={14} />
              <Text class="text-(length:--type-sm) text-primary">@Raphiiko</Text>
            </BaseButton>

            <BaseButton
              testID="about-link-author-discord"
              accessibilityLabel={PROJECT_LINKS.authorDiscordHandle}
              onPress={() => void handleCopyDiscordHandle()}
              class={`flex-row items-center gap-2.5 rounded-sm px-1.5 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <SocialBrandIcon kind="discord" size={14} />
              <Text class="text-(length:--type-sm) text-text-2">
                {PROJECT_LINKS.authorDiscordHandle}
              </Text>
            </BaseButton>

            <BaseButton
              testID="about-link-author-github"
              accessibilityLabel="@Raphiiko GitHub"
              onPress={() => handleOpenExternal(PROJECT_LINKS.authorGitHub, "@Raphiiko")}
              class={`flex-row items-center gap-2.5 rounded-sm px-1.5 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <SocialBrandIcon kind="github" size={14} />
              <Text class="text-(length:--type-sm) text-primary">@Raphiiko</Text>
            </BaseButton>
          </View>

          {/* Project Links */}
          <View class="items-center gap-1 mt-5">
            <BaseButton
              testID="about-link-source"
              accessibilityLabel={t("about.sourceLink")}
              onPress={() => handleOpenExternal(PROJECT_LINKS.source, t("about.sourceLink"))}
              class={`rounded-sm px-2 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <Text class="text-(length:--type-sm) text-primary">{t("about.sourceLink")}</Text>
            </BaseButton>
            <BaseButton
              testID="about-link-discord"
              accessibilityLabel={t("about.discordInvite")}
              onPress={() => handleOpenExternal(PROJECT_LINKS.discord, t("about.discordInvite"))}
              class={`rounded-sm px-2 py-0.5 hover:bg-surface-2/60 active:opacity-75 ${focusRing} ${controlMotion}`}
            >
              <Text class="text-(length:--type-sm) text-primary">{t("about.discordInvite")}</Text>
            </BaseButton>
          </View>

          <View class="flex-[3]" />

          {/* Build Version String */}
          <View testID="about-build-info" class="items-center gap-0.5 pt-3">
            <View class="flex-row items-baseline">
              <Text class="text-(length:--type-xs) font-light text-text-4">Oyasumi</Text>
              <Text class="text-(length:--type-xs) font-semibold text-text-4">VR</Text>
            </View>
            <Text
              testID="about-version-text"
              class="text-(length:--type-xs) font-mono tabular-nums text-text-4"
            >
              {fullVersionString}
            </Text>
          </View>
        </View>

        {/* Right Scrollable Credits Rail */}
        <Scroll
          testID="about-credits-rail"
          fadingEdgeLength={{ start: 12, end: 18 }}
          class="flex-1 min-w-0 min-h-0"
          contentClass="py-4 pr-3 pb-8 gap-5"
        >
          {/* Supporters (shown when live tiers are returned) */}
          <If when={hasSupporters()}>
            <View testID="about-supporters-section" class="gap-1.5">
              <Text role="header" class="text-[20px] font-light text-text-2 pb-1">
                {t("about.supporters")}
              </Text>
              <View class="border-t border-surface-4/45">
                <Each of={supporters()} key={(tier) => tier.name}>
                  {(tier, rank) => {
                    const tierIconOpacity = () =>
                      rank() === 0 ? "opacity-100" : rank() === 1 ? "opacity-85" : "opacity-65";
                    const memberTextClass = () =>
                      rank() === 0
                        ? "text-[14px] font-semibold text-foreground"
                        : rank() === 1
                          ? "text-[14px] font-medium text-text-2"
                          : "text-[14px] font-normal text-text-3";
                    return (
                      <View
                        testID={`about-supporter-tier-${rank()}`}
                        class="flex-row items-center gap-3.5 py-2.5 border-b border-surface-4/45"
                      >
                        <View class={`w-9 shrink-0 items-center justify-center ${tierIconOpacity()}`}>
                          <Icon name={supporterTierIcon(rank())} size={30} />
                        </View>
                        <View class="w-32 shrink-0 self-stretch justify-center border-r border-surface-4/45 pr-3">
                          <Text class="text-(length:--type-sm) text-text-2">{tier().name}</Text>
                        </View>
                        <View class="min-w-0 flex-1 flex-row flex-wrap gap-x-3.5 gap-y-1">
                          <Each of={tier().supporters} key={(name) => `${tier().name}-${name}`}>
                            {(name) => <Text class={memberTextClass()}>{name()}</Text>}
                          </Each>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          </If>

          {/* Contributors */}
          <View testID="about-contributions-section" class="gap-1.5">
            <Text role="header" class="text-[20px] font-light text-text-2 pb-1">
              {t("about.contributions")}
            </Text>
            <View class="gap-1">
              <Each of={CONTRIBUTION_GROUPS} key={(group) => group.id}>
                {(group) => (
                  <View
                    testID={`about-contribution-row-${group().id}`}
                    class="flex-row items-start gap-3 py-0.5"
                  >
                    <View class="shrink-0 flex-row items-center gap-3 pt-0.5 min-w-20">
                      <Text class="shrink-0 text-(length:--type-sm) text-text-2">
                        {t(`about.contributionType.${group().id}`)}
                      </Text>
                      <View class="w-6 h-px bg-text-4/25" />
                    </View>
                    <View class="min-w-0 flex-1 flex-row flex-wrap items-center justify-end gap-x-3 gap-y-1">
                      <Each of={group().members} key={(member) => member.name}>
                        {(member) => (
                          <If
                            when={member().url !== undefined}
                            else={
                              <Text class="text-(length:--type-sm) text-text-3">{member().name}</Text>
                            }
                          >
                            <BaseButton
                              accessibilityLabel={member().name}
                              onPress={() => handleOpenExternal(member().url!, member().name)}
                              class={`rounded-sm px-0.5 hover:opacity-80 active:opacity-65 ${focusRing} ${controlMotion}`}
                            >
                              <Text class="text-(length:--type-sm) text-primary">
                                {member().name}
                              </Text>
                            </BaseButton>
                          </If>
                        )}
                      </Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </View>

          {/* Translators (read from docs/translation_contributors.json) */}
          <View testID="about-translations-section" class="gap-1.5">
            <Text role="header" class="text-[20px] font-light text-text-2 pb-1">
              {t("about.translations")}
            </Text>
            <View testID="about-locales-list" class="gap-1">
              <Each
                of={TRANSLATION_LANGUAGES}
                key={(lang) => `${lang.langCode}-${lang.flagCode ?? ""}`}
              >
                {(lang) => (
                  <View
                    testID={`about-locale-row-${lang().langCode}`}
                    class="flex-row items-start gap-3 py-0.5"
                  >
                    <View class="shrink-0 flex-row items-center gap-2 pt-0.5">
                      <FlagIcon
                        code={lang().flagCode ?? lang().langCode}
                        cnCompliance={cnComplianceMode()}
                        width={20}
                        height={15}
                      />
                      <Text class="text-(length:--type-sm) text-text-2">
                        {lang().langNameNative}
                      </Text>
                    </View>
                    <View class="flex-1 min-w-6 h-px bg-text-4/25 mt-2.5" />
                    <View class="shrink max-w-[65%] flex-row flex-wrap items-center justify-end gap-x-3 gap-y-1">
                      <Each
                        of={lang().contributors}
                        key={(person) => `${lang().langCode}-${person.name}`}
                      >
                        {(person) => (
                          <If
                            when={person().url !== undefined}
                            else={
                              <Text class="text-(length:--type-sm) text-text-3">{person().name}</Text>
                            }
                          >
                            <BaseButton
                              accessibilityLabel={person().name}
                              onPress={() => handleOpenExternal(person().url!, person().name)}
                              class={`rounded-sm px-0.5 hover:opacity-80 active:opacity-65 ${focusRing} ${controlMotion}`}
                            >
                              <Text class="text-(length:--type-sm) text-primary">
                                {person().name}
                              </Text>
                            </BaseButton>
                          </If>
                        )}
                      </Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </View>

          {/* Subtle Translation Tools & Collapsible Open-Source Licenses */}
          <View class="gap-3 pt-2 border-t border-surface-4/45">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-(length:--type-xs) text-text-3">
                {t("settings.translationAndData.translation.contribute.description")}
              </Text>
              <View class="flex-row items-center gap-2">
                <Button
                  testID="about-open-loader-btn"
                  variant="ghost"
                  size="sm"
                  icon="upload"
                  label={t("settings.translationAndData.translation.loadFile.title")}
                  onPress={() => ui.navigate("translationLoader")}
                />
                <Button
                  testID="about-open-editor-btn"
                  variant="ghost"
                  size="sm"
                  icon="edit"
                  label={t("settings.translationAndData.translation.editor.title")}
                  onPress={() => ui.navigate("translationEditor")}
                />
              </View>
            </View>

            <Accordion testID="about-licenses-accordion">
              <AccordionItem
                value="licenses"
                icon="shield"
                label="Open-Source Licenses & Acknowledgements"
                description="Core native libraries and audio credits powering OyasumiVR."
                class="bg-surface-1/75"
              >
                <View testID="about-licenses-list" class="gap-2">
                  <Each of={OPEN_SOURCE_LICENSES} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        testID={`about-license-${entry().id}`}
                        class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) bg-surface-0/70 px-3 py-2"
                      >
                        <View class="min-w-0 flex-1 gap-0.5">
                          <View class="flex-row flex-wrap items-center gap-2">
                            <Text class="text-(length:--type-sm) font-medium text-foreground">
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

                  <Divider />

                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    Audio acknowledgements: microphone mute cues by spaecd (MIT), Material notification sounds by Google (CC BY 4.0), and notification chimes by Arni Koskela (CC BY 3.0 / PDM 1.0).
                  </Text>
                </View>
              </AccordionItem>
            </Accordion>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
