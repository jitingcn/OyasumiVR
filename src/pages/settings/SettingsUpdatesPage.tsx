import { computed, Image, openUrl, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import appIcon150 from "../../../assets/images/icon_150x150.png";
import steamIcon from "../../../assets/images/steam_icon.png";
import { t } from "../../i18n";
import {
  availableUpdate,
  checkForAppUpdate,
  downloadAndInstallAppUpdate,
  isUpdaterSupportedFlavour,
  runtimeInfo,
  updateError,
  updateProgress,
  updateStatus,
} from "../../services";
import {
  Badge,
  Button,
  Card,
  Icon,
  Pane,
  Spinner,
  StatusDot,
  type IconName,
} from "../../ui";
import {
  getBundledChangelogReleases,
  type ChangelogItem,
  type ChangelogSectionKind,
} from "./changelog";
import { formatBytes, stripHtml, type SettingsPageProps } from "./shared";

type VersionCardState =
  | "steam"
  | "dev"
  | "unchecked"
  | "checking"
  | "upToDate"
  | "available"
  | "installing"
  | "error";

const SECTION_ICONS: Record<ChangelogSectionKind, IconName> = {
  added: "sparkle",
  changed: "refresh",
  fixed: "check",
  removed: "delete",
  other: "info",
};

function sectionTitle(kind: ChangelogSectionKind): string {
  switch (kind) {
    case "added":
      return t("settings.updates.sections.added");
    case "changed":
      return t("settings.updates.sections.changed");
    case "fixed":
      return t("settings.updates.sections.fixed");
    case "removed":
      return t("settings.updates.sections.removed");
    case "other":
    default:
      return t("settings.updates.sections.other");
  }
}

interface ChangelogItemsProps {
  items: readonly ChangelogItem[];
  nested?: boolean;
}

function ChangelogItems(props: ChangelogItemsProps) {
  return (
    <View class={props.nested ? "gap-1 pl-4 pt-1" : "gap-1.5 pl-1"}>
      <Each of={props.items} key={(_item, idx) => idx}>
        {(item) => (
          <View class="gap-0.5">
            <View class="flex-row items-start gap-2">
              <View
                class={`mt-2 shrink-0 rounded-full ${
                  props.nested ? "size-1 bg-muted-foreground/70" : "size-1.5 bg-muted-foreground"
                }`}
              />
              <Text class="min-w-0 flex-1 text-(length:--type-sm) text-foreground/90">
                {item().text}
              </Text>
            </View>
            <If when={item().children.length > 0}>
              <ChangelogItems items={item().children} nested />
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

export function SettingsUpdatesPage(_props: SettingsPageProps) {
  const info = runtimeInfo();
  const normalizedFlavour = info.flavour.toUpperCase();
  const updaterSupported = isUpdaterSupportedFlavour();
  const releases = getBundledChangelogReleases();
  const openReleases = signal<ReadonlySet<string>>(
    new Set(releases.length > 0 ? [releases[0].version] : [])
  );

  const channelLabel = computed(() => {
    if (normalizedFlavour === "STEAM") return t("settings.updates.channel.STEAM");
    if (normalizedFlavour === "STANDALONE") return t("settings.updates.channel.STANDALONE");
    return t("settings.updates.channel.DEV");
  });

  const cardState = computed<VersionCardState>(() => {
    if (normalizedFlavour === "STEAM") return "steam";
    if (normalizedFlavour === "DEV" || !updaterSupported) return "dev";
    const status = updateStatus();
    if (status === "downloading" || status === "installing") return "installing";
    if (status === "checking") return "checking";
    if (status === "error") return "error";
    if (status === "available" || status === "ready" || availableUpdate() !== null) {
      return "available";
    }
    if (status === "upToDate") return "upToDate";
    return "unchecked";
  });

  const isHighlighted = computed(
    () => cardState() === "available" || cardState() === "installing"
  );

  const progressPercent = computed(() => {
    const progress = updateProgress();
    if (!progress || !progress.total || progress.total <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((progress.received / progress.total) * 100)));
  });

  const statusText = computed(() => {
    const state = cardState();
    const update = availableUpdate();
    switch (state) {
      case "steam":
        return t("settings.updates.status.STEAM");
      case "dev":
        return t("settings.updates.status.DEV");
      case "checking":
        return t("settings.updates.status.checking");
      case "upToDate":
        return t("settings.updates.status.upToDate");
      case "available":
        return update
          ? stripHtml(t("settings.updates.status.available", { version: update.version }))
          : t("settings.updates.status.notChecked");
      case "installing":
        return update
          ? stripHtml(t("settings.updates.status.installing", { version: update.version }))
          : t("settings.updates.status.checking");
      case "error":
        return updateError() ?? t("toasts.update.checkFailed.title");
      case "unchecked":
      default:
        return t("settings.updates.status.notChecked");
    }
  });

  const toggleRelease = (version: string) => {
    openReleases.update((prev) => {
      const next = new Set(prev);
      if (next.has(version)) {
        next.delete(version);
      } else {
        next.add(version);
      }
      return next;
    });
  };

  return (
    <Pane title={t("settings.updates.title")} scrollable testID="settings-updates-page">
      {/* Version & Update Card */}
      <Card
        testID="updates-status-card"
        class={isHighlighted() ? "border border-primary/50" : "border border-transparent"}
      >
        <View class="flex-row items-center justify-between gap-4">
          <View class="min-w-0 flex-1 flex-row items-center gap-3.5">
            <View class="relative shrink-0">
              <Image
                src={appIcon150}
                style={{ width: 48, height: 48 }}
                class="rounded-(--radius)"
                accessibilityLabel="OyasumiVR"
              />
              <If when={cardState() === "steam"}>
                <View class="absolute -bottom-1 -right-1 rounded-full bg-surface-2 p-0.5">
                  <Image
                    src={steamIcon}
                    style={{ width: 18, height: 18 }}
                    class="rounded-full"
                    accessibilityLabel={t("settings.updates.channel.STEAM")}
                  />
                </View>
              </If>
            </View>

            <View class="min-w-0 flex-1 gap-1.5">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-(length:--type-base) font-semibold text-foreground">
                  OyasumiVR
                </Text>
                <Text
                  testID="updates-version-badge"
                  class="font-mono text-(length:--type-sm) text-muted-foreground"
                >
                  {`v${info.version}`}
                </Text>
                <Badge
                  testID="updates-flavour-badge"
                  size="sm"
                  tone="secondary"
                  label={channelLabel()}
                />
              </View>

              <View class="flex-row items-center gap-2">
                <If when={cardState() === "steam" || cardState() === "unchecked"}>
                  <StatusDot status="muted" size="sm" />
                </If>
                <If when={cardState() === "dev"}>
                  <Icon name="info" size={14} mono tone="muted-foreground" />
                </If>
                <If when={cardState() === "checking" || cardState() === "installing"}>
                  <Spinner size="sm" />
                </If>
                <If when={cardState() === "upToDate"}>
                  <Icon name="check-circle" size={14} mono tone="success" />
                </If>
                <If when={cardState() === "available"}>
                  <Icon name="sparkle" size={14} mono tone="primary" />
                </If>
                <If when={cardState() === "error"}>
                  <Icon name="alert-circle" size={14} mono tone="destructive" />
                </If>
                <Text
                  testID="updates-status-message"
                  class={`min-w-0 flex-1 text-(length:--type-sm) ${
                    cardState() === "error"
                      ? "text-destructive"
                      : cardState() === "available"
                        ? "text-foreground"
                        : "text-muted-foreground"
                  }`}
                >
                  {statusText()}
                </Text>
              </View>
            </View>
          </View>

          <If when={cardState() === "available" && availableUpdate() !== null}>
            <If
              when={availableUpdate()?.canInstall !== false}
              else={
                <Button
                  testID="updates-open-url-btn"
                  variant="primary"
                  size="sm"
                  icon="external-link"
                  label={t("settings.updates.install", {
                    version: availableUpdate()?.version ?? "",
                  })}
                  onPress={() => {
                    const url = availableUpdate()?.url;
                    if (url) void openUrl(url).catch(() => undefined);
                  }}
                />
              }
            >
              <Button
                testID="updates-install-btn"
                variant="primary"
                size="sm"
                icon="download"
                label={t("settings.updates.install", {
                  version: availableUpdate()?.version ?? "",
                })}
                onPress={() => {
                  void downloadAndInstallAppUpdate();
                }}
              />
            </If>
          </If>

          <If
            when={
              cardState() === "unchecked" ||
              cardState() === "checking" ||
              cardState() === "upToDate" ||
              cardState() === "error"
            }
          >
            <Button
              testID="updates-check-btn"
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={cardState() === "checking"}
              disabled={cardState() === "checking"}
              label={
                cardState() === "upToDate"
                  ? t("settings.updates.checkAgain")
                  : t("settings.updates.checkForUpdates")
              }
              onPress={() => {
                void checkForAppUpdate({ reportFailure: true });
              }}
            />
          </If>
        </View>

        <If when={updateStatus() === "downloading" && updateProgress() !== null}>
          <View testID="updates-progress-box" class="gap-1.5 pt-2">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {updateProgress()?.total
                  ? `${formatBytes(updateProgress()?.received)} / ${formatBytes(updateProgress()?.total)}`
                  : formatBytes(updateProgress()?.received)}
              </Text>
              <If when={Boolean(updateProgress()?.total)}>
                <Text class="font-mono text-(length:--type-xs) tabular-nums text-foreground">
                  {`${progressPercent()}%`}
                </Text>
              </If>
            </View>
            <View class="h-1.5 w-full flex-row overflow-hidden rounded-full bg-surface-3">
              <View class="h-full bg-primary" style={{ flex: progressPercent() }} />
              <View style={{ flex: Math.max(0, 100 - progressPercent()) }} />
            </View>
          </View>
        </If>
      </Card>

      {/* Changelog Timeline */}
      <View class="gap-3" testID="updates-changelog-timeline">
        <Text role="header" class="text-(length:--type-lg) font-normal text-foreground">
          {t("settings.updates.changelog")}
        </Text>

        <View class="gap-2">
          <Each of={releases} key={(release) => release.version}>
            {(release) => {
              const isOpen = () => openReleases().has(release().version);
              const displayVersion = () =>
                release().unreleased
                  ? t("settings.updates.upcoming")
                  : `v${release().version}`;

              return (
                <View
                  testID={`changelog-release-${release().version}`}
                  class="flex-row items-stretch gap-3"
                >
                  <View class="w-4 items-center pt-3.5">
                    <View
                      class={`size-2.5 shrink-0 rounded-full ${
                        release().latest
                          ? "bg-primary"
                          : release().unreleased
                            ? "bg-info"
                            : "bg-surface-4"
                      }`}
                    />
                    <View class="mt-1.5 w-px flex-1 bg-surface-3" />
                  </View>

                  <View class="min-w-0 flex-1 rounded-(--radius) bg-surface-1 overflow-hidden">
                    <BaseButton
                      testID={`changelog-toggle-${release().version}`}
                      accessibilityLabel={displayVersion()}
                      onPress={() => toggleRelease(release().version)}
                      class="w-full flex-row items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface-2 active:opacity-85"
                    >
                      <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                        <Text class="font-mono text-(length:--type-sm) font-semibold text-foreground">
                          {displayVersion()}
                        </Text>
                        <If when={release().unreleased}>
                          <Badge
                            size="sm"
                            tone="info"
                            label={t("settings.updates.inDevelopment")}
                          />
                        </If>
                        <View class="rounded-sm bg-surface-3 px-1.5 py-0.5">
                          <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                            {String(release().entryCount)}
                          </Text>
                        </View>
                      </View>
                      <Icon
                        name={isOpen() ? "chevron-down" : "chevron-right"}
                        size={14}
                        mono
                        tone="muted-foreground"
                      />
                    </BaseButton>

                    <If when={isOpen()}>
                      <View
                        testID={`changelog-body-${release().version}`}
                        class="gap-3.5 border-t border-surface-3/60 px-4 py-3"
                      >
                        <Each of={release().sections} key={(section) => section.kind}>
                          {(section) => (
                            <View class="gap-1.5">
                              <View class="flex-row items-center gap-1.5">
                                <Icon
                                  name={SECTION_ICONS[section().kind]}
                                  size={13}
                                  mono
                                  tone={
                                    section().kind === "added"
                                      ? "primary"
                                      : section().kind === "fixed"
                                        ? "success"
                                        : section().kind === "removed"
                                          ? "destructive"
                                          : "muted-foreground"
                                  }
                                />
                                <Text class="text-(length:--type-xs) font-semibold uppercase text-muted-foreground">
                                  {sectionTitle(section().kind)}
                                </Text>
                              </View>
                              <ChangelogItems items={section().items} />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </Pane>
  );
}
