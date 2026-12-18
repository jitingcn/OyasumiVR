import { batch, computed, Picker, signal, Text, View } from "nsh";
import {
  addDebugTranslations,
  clearDebugTranslations,
  t,
} from "../../i18n";
import { navigateTo, showToast } from "../../services";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Field,
  Icon,
  Pane,
  SectionHeader,
  Textarea,
} from "../../ui";
import { validateTranslationCatalog } from "./translation-helpers";

const SAMPLE_PLACEHOLDER = '{\n  "about": {\n    "author": { "role": "Lead Developer" }\n  },\n  "shared.logo.tagline": "VR Sleeping Utilities"\n}';
const DEFAULT_PREVIEW_KEYS: readonly string[] = [
  "dashboard-navbar.overview",
  "shared.logo.tagline",
  "about.author.role",
  "about.contributions",
];
const MAX_VISIBLE_ERRORS = 6;
const MAX_PREVIEW_ENTRIES = 8;

/** Community translator utility for validating and live-previewing custom JSON locale catalogs. */
export function TranslationLoaderPage() {
  const rawJson = signal("");
  const loadedFileName = signal<string | null>(null);
  const appliedKeys = signal<readonly string[]>([]);
  const loadError = signal<string | null>(null);

  const validation = computed(() => validateTranslationCatalog(rawJson()));
  const visibleIssues = computed(() => validation().issues.slice(0, MAX_VISIBLE_ERRORS));
  const hiddenIssueCount = computed(() =>
    Math.max(0, validation().issues.length - MAX_VISIBLE_ERRORS),
  );
  const previewKeys = computed<readonly string[]>(() => {
    const active = appliedKeys();
    return active.length > 0 ? active.slice(0, MAX_PREVIEW_ENTRIES) : DEFAULT_PREVIEW_KEYS;
  });

  const handlePickJsonFile = async () => {
    loadError.set(null);
    try {
      const picked = await Picker.pickFiles({
        multiple: false,
        filters: [{ name: "JSON Translation Catalog", extensions: ["json"] }],
      });
      if (picked.length === 0) return;
      const selected = picked[0];
      if (selected.status === "tooLarge" || !selected.file) {
        loadError.set(`Selected file "${selected.name}" is too large to read.`);
        return;
      }
      const contents = await selected.file.text();
      batch(() => {
        rawJson.set(contents);
        loadedFileName.set(selected.name);
        loadError.set(null);
      });
    } catch (error) {
      loadError.set(
        error instanceof Error ? error.message : "Could not read selected translation file.",
      );
    }
  };

  const handleFormatJson = () => {
    const result = validation();
    if (result.status !== "valid") return;
    try {
      const formatted = JSON.stringify(JSON.parse(rawJson()), null, 2);
      rawJson.set(formatted);
    } catch {
      // Validation already tracks malformed JSON.
    }
  };

  const handleApplyLivePreview = () => {
    const result = validation();
    if (result.status !== "valid") return;
    const keys = Object.keys(result.entries);
    addDebugTranslations(result.entries);
    appliedKeys.set(keys);
    showToast(t("comp.osc-script-code-editor.test"), {
      description: `${keys.length}`,
      tone: "success",
    });
  };

  const handleClearOverrides = () => {
    clearDebugTranslations();
    appliedKeys.set([]);
    showToast(t("comp.event-log.clearLog"), {
      tone: "info",
    });
  };

  const handleClearInput = () => {
    batch(() => {
      rawJson.set("");
      loadedFileName.set(null);
      loadError.set(null);
    });
  };

  return (
    <Pane scrollable testID="translation-loader-page" contentClass="max-w-5xl w-full self-center gap-6">
      <SectionHeader
        testID="translation-loader-header"
        icon="upload"
        title={t("settings.translationAndData.translation.loadFile.title")}
        description={t("settings.translationAndData.translation.loadFile.description")}
        badge={
          <Badge
            testID="translation-loader-active-badge"
            label={
              appliedKeys().length > 0
                ? `${t("comp.main-status-bar.active")}: ${appliedKeys().length}`
                : t("shared.common.none")
            }
            tone={appliedKeys().length > 0 ? "success" : "secondary"}
            icon={appliedKeys().length > 0 ? "check-circle" : "eye"}
          />
        }
        actions={
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="loader-open-editor-btn"
              variant="secondary"
              size="sm"
              icon="edit"
              label={t("settings.translationAndData.translation.editor.title")}
              onPress={() => navigateTo("translationEditor")}
            />
            <Button
              testID="loader-back-btn"
              variant="outline"
              size="sm"
              icon="arrow-left"
              label={t("shared.modals.back")}
              onPress={() => navigateTo("overview")}
            />
          </View>
        }
      />

      <Card testID="translation-loader-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <CardTitle>{t("settings.translationAndData.translation.loadFile.title")}</CardTitle>
              <CardDescription>
                {t("settings.translationAndData.translation.loadFile.description")}
              </CardDescription>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <Badge
                testID="translation-loader-key-count"
                label={`${validation().keyCount}`}
                tone={
                  validation().status === "valid"
                    ? "success"
                    : validation().status === "invalid"
                      ? "destructive"
                      : "default"
                }
              />
              <If when={loadedFileName() !== null}>
                <Badge
                  testID="translation-loader-filename"
                  label={loadedFileName()!}
                  tone="info"
                  icon="file-text"
                />
              </If>
            </View>
          </View>
        </CardHeader>

        <CardContent>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="loader-pick-file-btn"
              variant="secondary"
              size="sm"
              icon="file-text"
              label={t("settings.translationAndData.translation.loadFile.action")}
              onPress={() => void handlePickJsonFile()}
            />
            <Button
              testID="loader-format-btn"
              variant="outline"
              size="sm"
              icon="code"
              label={t("comp.osc-script-code-editor.format")}
              disabled={validation().status !== "valid"}
              onPress={handleFormatJson}
            />
            <Button
              testID="loader-clear-input-btn"
              variant="ghost"
              size="sm"
              icon="trash"
              label={t("comp.event-log.clearLog")}
              disabled={rawJson().length === 0}
              onPress={handleClearInput}
            />
          </View>

          <If when={loadError() !== null}>
            <Alert
              testID="translation-loader-file-error"
              tone="destructive"
              title="File could not be loaded"
              description={loadError()!}
            />
          </If>

          <Field
            label="Translation JSON"
            description="Supports nested objects and flat dot-notation keys; validates ICU MessageFormat syntax before applying."
          >
            <Textarea
              testID="translation-loader-input"
              accessibilityLabel="Translation JSON catalog"
              rows={10}
              invalid={validation().status === "invalid"}
              placeholder={SAMPLE_PLACEHOLDER}
              value={rawJson()}
              onChange={(event) => {
                rawJson.set(event.value);
                if (loadError() !== null) {
                  loadError.set(null);
                }
              }}
              class="h-56 max-h-64 font-mono text-(length:--type-xs)"
            />
          </Field>

          <If when={validation().status === "invalid"}>
            <Alert
              testID="translation-loader-errors"
              tone="destructive"
              title={`Validation failed (${validation().issues.length} ${validation().issues.length === 1 ? "issue" : "issues"})`}
            >
              <View class="gap-1 pt-1">
                <Each of={visibleIssues()} key={(issue) => issue.id}>
                  {(issue) => (
                    <Text class="font-mono text-(length:--type-xs) text-foreground">
                      {`${issue().key}: ${issue().message}`}
                    </Text>
                  )}
                </Each>
                <If when={hiddenIssueCount() > 0}>
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {`+${hiddenIssueCount()} more validation issues`}
                  </Text>
                </If>
              </View>
            </Alert>
          </If>

          <If when={validation().status === "valid"}>
            <Alert
              testID="translation-loader-valid"
              tone="success"
              title="Catalog valid"
              description={`Validated ${validation().keyCount} translation ${validation().keyCount === 1 ? "entry" : "entries"} with valid ICU syntax.`}
            />
          </If>

          <Divider />

          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <Text class="text-(length:--type-xs) text-muted-foreground">
              Debug overrides apply immediately across all screens without overwriting bundled locale files.
            </Text>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="clear-debug-translations-btn"
                variant="outline"
                size="sm"
                icon="rotate-ccw"
                label={t("comp.event-log.clearLog")}
                onPress={handleClearOverrides}
              />
              <Button
                testID="apply-debug-translations-btn"
                variant="primary"
                size="sm"
                icon="sparkles"
                label={t("comp.osc-script-code-editor.test")}
                disabled={validation().status !== "valid"}
                onPress={handleApplyLivePreview}
              />
            </View>
          </View>
        </CardContent>
      </Card>

      <Card testID="translation-loader-preview-card">
        <CardHeader>
          <View class="flex-row items-center gap-2">
            <Icon name="eye" size={16} tone="primary" />
            <CardTitle>Live Translation Output</CardTitle>
          </View>
          <CardDescription>
            Resolved reactively through the active i18n dictionary.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <View testID="translation-loader-preview-list" class="gap-2">
            <Each of={previewKeys()} key={(key) => key}>
              {(key) => (
                <View class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                  <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                    {key()}
                  </Text>
                  <Text
                    testID={`loader-preview-value-${key()}`}
                    class="text-(length:--type-sm) font-medium text-foreground"
                  >
                    {t(key())}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </CardContent>
      </Card>
    </Pane>
  );
}
