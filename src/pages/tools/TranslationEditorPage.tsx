import { batch, Clipboard, computed, signal, Text, View, type InputRef } from "nsh";
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  addDebugTranslations,
  clearDebugTranslations,
  formatIcu,
  getRawCatalog,
  isSupportedLocale,
  t,
  type LocaleCode,
} from "../../i18n";
import { showToast } from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Alert,
  AlertDialog,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  DataTable,
  Dialog,
  Divider,
  Field,
  Icon,
  Input,
  Pane,
  Select,
  Textarea,
  type DataTableCell,
  type DataTableColumn,
  type DataTableProps,
  type DataTableSelection,
  type SelectItem,
} from "../../ui";
import {
  buildSampleIcuParams,
  hasPluralExpression,
  serializeNestedTranslations,
  validateIcuMessage,
} from "./translation-helpers";

interface EditorRow {
  readonly key: string;
  readonly base: string;
  readonly target: string;
  readonly status: "Edited" | "Translated" | "Missing";
}

type DraftMap = Readonly<Record<string, Readonly<Record<string, string>>>>;

const LOCALE_SELECT_ITEMS: SelectItem[] = SUPPORTED_LOCALES.map((code) => ({
  value: code,
  title: `${LOCALE_METADATA[code].nativeName} — ${LOCALE_METADATA[code].englishName} (${code})`,
}));

const PLURAL_SAMPLES: readonly number[] = [0, 1, 2, 5];

const TABLE_COLUMNS: DataTableColumn[] = [
  {
    key: "key",
    title: "Translation Key",
    width: 260,
    minWidth: 160,
    cellClass: "font-mono text-(length:--type-xs)",
  },
  {
    key: "base",
    title: "English (en)",
    width: 260,
    minWidth: 160,
    grow: 1,
  },
  {
    key: "target",
    title: "Target Translation",
    width: 260,
    minWidth: 160,
    grow: 1,
  },
  {
    key: "status",
    title: "Status",
    width: 112,
    minWidth: 96,
  },
];

/** Base English vs target locale comparison editor with live ICU preview and nested JSON export. */
export function TranslationEditorPage() {
  const ui = surfaceUi();
  const englishCatalog = getRawCatalog("en");
  const englishKeys: readonly string[] = Object.keys(englishCatalog).sort((a, b) =>
    a.localeCompare(b),
  );
  const totalEnglishKeys = englishKeys.length;

  const targetLocale = signal<string>("ja");
  const customLocaleInput = signal("");
  const pendingNavigation = signal<(() => void) | null>(null);
  const searchQuery = signal("");
  const missingOnly = signal(false);
  const draftsByLocale = signal<DraftMap>({});
  const selectedKey = signal<string | null>(englishKeys[0] ?? null);
  const pluralSampleCount = signal(2);
  const exportDialogOpen = signal(false);
  const copiedExport = signal(false);
  const livePreviewActive = signal(false);

  let editorTextareaRef: InputRef | null = null;

  const targetLocaleLabel = computed(() => {
    const code = targetLocale();
    if (isSupportedLocale(code)) {
      return `${LOCALE_METADATA[code].nativeName} (${code})`;
    }
    return `Custom (${code})`;
  });

  const targetLocaleEnglishName = computed(() => {
    const code = targetLocale();
    return isSupportedLocale(code) ? LOCALE_METADATA[code].englishName : code.toUpperCase();
  });

  const currentDrafts = computed<Readonly<Record<string, string>>>(
    () => draftsByLocale()[targetLocale()] ?? {},
  );

  const effectiveTargetCatalog = computed<Record<string, string>>(() => {
    const locale = targetLocale();
    const baseTarget = isSupportedLocale(locale) ? getRawCatalog(locale) : {};
    const drafts = currentDrafts();
    const merged: Record<string, string> = {};
    for (const key of englishKeys) {
      if (Object.prototype.hasOwnProperty.call(drafts, key)) {
        merged[key] = drafts[key];
      } else if (Object.prototype.hasOwnProperty.call(baseTarget, key)) {
        merged[key] = baseTarget[key];
      } else {
        merged[key] = "";
      }
    }
    return merged;
  });

  const translatedCount = computed(() => {
    const merged = effectiveTargetCatalog();
    let count = 0;
    for (const key of englishKeys) {
      if (merged[key].trim().length > 0) {
        count += 1;
      }
    }
    return count;
  });

  const editedCount = computed(() => Object.keys(currentDrafts()).length);

  const progressPercent = computed(() =>
    totalEnglishKeys > 0 ? Math.round((translatedCount() / totalEnglishKeys) * 100) : 100,
  );

  const filteredRows = computed<EditorRow[]>(() => {
    const query = searchQuery().trim().toLowerCase();
    const onlyMissing = missingOnly();
    const merged = effectiveTargetCatalog();
    const drafts = currentDrafts();

    const rows: EditorRow[] = [];
    for (const key of englishKeys) {
      const base = englishCatalog[key] ?? "";
      const target = merged[key] ?? "";
      const isMissing = target.trim().length === 0;
      if (onlyMissing && !isMissing) continue;

      if (query.length > 0) {
        const matches =
          key.toLowerCase().includes(query) ||
          base.toLowerCase().includes(query) ||
          target.toLowerCase().includes(query);
        if (!matches) continue;
      }

      const isEdited = Object.prototype.hasOwnProperty.call(drafts, key);
      rows.push({
        key,
        base,
        target,
        status: isMissing ? "Missing" : isEdited ? "Edited" : "Translated",
      });
    }
    // Upstream order: untranslated keys first, then edited, then translated.
    const priority = (status: EditorRow["status"]) =>
      status === "Missing" ? 0 : status === "Edited" ? 1 : 2;
    rows.sort((a, b) => priority(a.status) - priority(b.status) || a.key.localeCompare(b.key));
    return rows;
  });

  const selectedRowIndex = computed(() => {
    const key = selectedKey();
    if (!key) return -1;
    return filteredRows().findIndex((row) => row.key === key);
  });

  const tableSelection = computed<DataTableSelection | null>(() => {
    const idx = selectedRowIndex();
    return idx >= 0 ? { row: idx } : null;
  });

  const activeBaseValue = computed(() => {
    const key = selectedKey();
    return key ? (englishCatalog[key] ?? "") : "";
  });

  const activeTargetValue = computed(() => {
    const key = selectedKey();
    if (!key) return "";
    return effectiveTargetCatalog()[key] ?? "";
  });

  const activeIsEdited = computed(() => {
    const key = selectedKey();
    if (!key) return false;
    return Object.prototype.hasOwnProperty.call(currentDrafts(), key);
  });

  const activeIcuError = computed(() => {
    const value = activeTargetValue();
    if (!value) return null;
    return validateIcuMessage(value);
  });

  const activeHasPlural = computed(
    () => hasPluralExpression(activeBaseValue()) || hasPluralExpression(activeTargetValue()),
  );

  const liveFormattedPreview = computed(() => {
    const value = activeTargetValue();
    if (!value) return "";
    const sampleParams = buildSampleIcuParams(
      value.includes("{") ? value : activeBaseValue(),
      pluralSampleCount(),
    );
    return formatIcu(
      value,
      sampleParams,
      isSupportedLocale(targetLocale()) ? (targetLocale() as LocaleCode) : "en",
    );
  });

  const exportedJson = computed(() => {
    if (!exportDialogOpen()) return "";
    return serializeNestedTranslations(effectiveTargetCatalog());
  });

  const handleSelectRow = (rowIndex: number, focusEditor: boolean) => {
    const row = filteredRows()[rowIndex];
    if (!row) return;
    selectedKey.set(row.key);
    if (focusEditor) {
      editorTextareaRef?.focus();
    }
  };

  const handleUpdateDraft = (nextValue: string) => {
    const key = selectedKey();
    if (!key) return;
    const locale = targetLocale();
    const original = isSupportedLocale(locale) ? (getRawCatalog(locale)[key] ?? "") : "";
    draftsByLocale.update((prev) => {
      const existing = { ...(prev[locale] ?? {}) };
      if (nextValue === original) {
        delete existing[key];
      } else {
        existing[key] = nextValue;
      }
      return { ...prev, [locale]: existing };
    });
  };

  const handleRevertSelectedKey = () => {
    const key = selectedKey();
    if (!key) return;
    const locale = targetLocale();
    draftsByLocale.update((prev) => {
      const existing = prev[locale];
      if (!existing || !Object.prototype.hasOwnProperty.call(existing, key)) {
        return prev;
      }
      const nextLocaleDrafts = { ...existing };
      delete nextLocaleDrafts[key];
      return { ...prev, [locale]: nextLocaleDrafts };
    });
  };

  const handleApplyLivePreview = () => {
    const merged = effectiveTargetCatalog();
    const nonEmpty: Record<string, string> = {};
    for (const [key, value] of Object.entries(merged)) {
      if (value.trim().length > 0 && validateIcuMessage(value) === null) {
        nonEmpty[key] = value;
      }
    }
    addDebugTranslations(nonEmpty);
    livePreviewActive.set(true);
    showToast("Live preview applied", {
      description: `${Object.keys(nonEmpty).length} · ${targetLocaleLabel()}`,
      tone: "success",
    });
  };

  const handleClearLivePreview = () => {
    clearDebugTranslations();
    livePreviewActive.set(false);
    showToast("Live preview cleared", {
      tone: "info",
    });
  };

  const guardUnsavedAction = (action: () => void) => {
    if (editedCount() > 0) {
      pendingNavigation.set(() => action);
      return;
    }
    action();
  };

  const handleStartCustomLocale = () => {
    const code = customLocaleInput().trim().toLowerCase();
    if (!/^[a-z]{2}$/.test(code)) return;
    targetLocale.set(code);
    customLocaleInput.set("");
  };

  const handleOpenExport = () => {
    batch(() => {
      copiedExport.set(false);
      exportDialogOpen.set(true);
    });
  };

  const handleCopyExport = async () => {
    const json = exportedJson();
    if (!json) return;
    try {
      await Clipboard.writeText(json);
      copiedExport.set(true);
      showToast(t("toasts.clipboard.copied"), {
        description: `${targetLocale()}.json`,
        tone: "success",
      });
    } catch {
      showToast(t("toasts.clipboard.failed"), {
        tone: "warning",
      });
    }
  };

  const renderTableHeaderCell: NonNullable<DataTableProps<EditorRow>["renderHeaderCell"]> = (
    cell,
  ) => (
    <View class="h-full justify-center px-3">
      <Text
        style={{ numberOfLines: 1 }}
        class="truncate text-(length:--type-xs) font-semibold text-muted-foreground"
      >
        {cell.key === "target" ? targetLocaleLabel() : cell.title}
      </Text>
    </View>
  );

  const renderTableCell = (cell: DataTableCell) => {
    if (cell.key === "status") {
      const tone =
        cell.text === "Edited"
          ? "warning"
          : cell.text === "Missing"
            ? "destructive"
            : "success";
      return (
        <View class="h-full justify-center px-2">
          <Badge label={cell.text} tone={tone} size="sm" />
        </View>
      );
    }

    if (cell.key === "key") {
      return (
        <View class="h-full justify-center px-3">
          <Text
            style={{ numberOfLines: 1 }}
            class="truncate font-mono text-(length:--type-xs) text-foreground"
          >
            {cell.text}
          </Text>
        </View>
      );
    }

    return (
      <View class="h-full justify-center px-3">
        <Text
          style={{ numberOfLines: 1 }}
          class={`truncate text-(length:--type-sm) ${cell.text.length > 0 ? "text-foreground" : "text-muted-foreground"}`}
        >
          {cell.text.length > 0 ? cell.text : "Untranslated"}
        </Text>
      </View>
    );
  };

  return (
    <Pane
      scrollable
      fullWidth
      testID="translation-editor-page"
      title={t("settings.translationAndData.translation.editor.title")}
      headerEnd={
        <View class="flex-row flex-wrap items-center gap-2">
          <Badge
            testID="editor-progress-badge"
            label={`${translatedCount()} / ${totalEnglishKeys} (${progressPercent()}%)`}
            tone={progressPercent() === 100 ? "success" : "primary"}
            icon="globe"
          />
          <Button
            testID="editor-export-btn"
            variant="primary"
            size="sm"
            icon="download"
            label={t("shared.modals.save")}
            onPress={handleOpenExport}
          />
          <Button
            testID="editor-open-loader-btn"
            variant="secondary"
            size="sm"
            icon="upload"
            label={t("settings.translationAndData.translation.loadFile.title")}
            onPress={() => guardUnsavedAction(() => ui.navigate("translationLoader"))}
          />
          <Button
            testID="editor-back-btn"
            variant="outline"
            size="sm"
            icon="arrow-left"
            label={t("shared.modals.back")}
            onPress={() => guardUnsavedAction(() => ui.navigate("overview"))}
          />
        </View>
      }
      contentClass="max-w-6xl w-full self-center gap-5"
    >
      <Card testID="editor-filter-card" padding="sm">
        <CardContent>
          <View class="flex-row flex-wrap items-end gap-3">
            <Field label={t("settings.general.language.title")} class="w-64">
              <Select
                testID="editor-locale-select"
                accessibilityLabel={t("settings.general.language.title")}
                items={LOCALE_SELECT_ITEMS}
                value={isSupportedLocale(targetLocale()) ? targetLocale() : null}
                placeholder={targetLocaleLabel()}
                onChange={(event) => {
                  if (event.value && isSupportedLocale(event.value)) {
                    targetLocale.set(event.value);
                  }
                }}
              />
            </Field>

            <Field label="New ISO 639-1" class="w-36">
              <View class="flex-row items-center gap-1.5">
                <Input
                  testID="editor-custom-locale-input"
                  accessibilityLabel="New 2-letter ISO 639-1 language code"
                  maxLength={2}
                  placeholder="pl"
                  value={customLocaleInput()}
                  onChange={(event) => customLocaleInput.set(event.value)}
                  onSubmit={handleStartCustomLocale}
                  class="flex-1 font-mono"
                />
                <Button
                  testID="editor-custom-locale-btn"
                  variant="outline"
                  size="sm"
                  icon="add"
                  disabled={!/^[a-zA-Z]{2}$/.test(customLocaleInput().trim())}
                  accessibilityLabel="Add language code"
                  onPress={handleStartCustomLocale}
                />
              </View>
            </Field>

            <Field label={t("settings.translationAndData.translation.title")} class="min-w-48 flex-1">
              <Input
                testID="editor-search-input"
                accessibilityLabel="Search translation keys or text"
                leadingIcon="search"
                placeholder="Search keys or text..."
                value={searchQuery()}
                onChange={(event) => searchQuery.set(event.value)}
              />
            </Field>

            <View class="pb-1">
              <Checkbox
                testID="editor-missing-only-checkbox"
                label="Untranslated only"
                checked={missingOnly()}
                onChange={(event) => missingOnly.set(event.checked)}
              />
            </View>
          </View>

          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text
              testID="editor-match-count"
              class="text-(length:--type-xs) text-muted-foreground tabular-nums"
            >
              {`${filteredRows().length} / ${totalEnglishKeys} · ${editedCount()}`}
            </Text>
            <View class="flex-row flex-wrap items-center gap-2">
              <If when={livePreviewActive()}>
                <Badge
                  label={t("comp.main-status-bar.active")}
                  tone="success"
                  size="sm"
                  icon="sparkles"
                />
              </If>
              <Button
                testID="editor-clear-live-btn"
                variant="ghost"
                size="sm"
                icon="rotate-ccw"
                label="Clear Preview"
                onPress={handleClearLivePreview}
              />
              <Button
                testID="editor-apply-live-btn"
                variant="secondary"
                size="sm"
                icon="sparkles"
                label="Apply Preview"
                onPress={handleApplyLivePreview}
              />
            </View>
          </View>
        </CardContent>
      </Card>

      <DataTable
        testID="editor-translations-table"
        accessibilityLabel="Translation entries"
        columns={TABLE_COLUMNS}
        data={filteredRows()}
        selection={tableSelection()}
        rowSelectable
        columnSelectable={false}
        stripe
        rowHeight={34}
        renderHeaderCell={renderTableHeaderCell}
        renderCell={renderTableCell}
        onSelectionChange={(event) => {
          const rowIdx = event.selection?.row;
          if (rowIdx !== null && rowIdx !== undefined) {
            handleSelectRow(rowIdx, false);
          }
        }}
        onRowPress={(event) => handleSelectRow(event.row, true)}
        onRowActivate={(event) => handleSelectRow(event.row, true)}
        emptyIcon="list"
        emptyTitle="No matching translation keys"
        emptyDescription="Clear the search filter or turn off Missing / Untranslated Only to view all entries."
        class="h-72"
      />

      <Card testID="editor-inspector-card" variant="elevated">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <View class="flex-row flex-wrap items-center gap-2">
                <Icon name="file-text" size={16} tone="primary" />
                <CardTitle>ICU Message Editor</CardTitle>
                <If when={selectedKey() !== null}>
                  <Badge
                    testID="editor-selected-key"
                    label={selectedKey()!}
                    tone="secondary"
                    size="sm"
                    textClass="font-mono"
                  />
                </If>
                <If when={activeIsEdited()}>
                  <Badge testID="editor-edited-badge" label="Edited" tone="warning" size="sm" />
                </If>
              </View>
              <CardDescription>
                Compare the English base string against the selected locale and verify live ICU formatting.
              </CardDescription>
            </View>
            <Button
              testID="editor-revert-key-btn"
              variant="outline"
              size="sm"
              icon="rotate-ccw"
              label={t("shared.common.resetToDefault")}
              disabled={!activeIsEdited()}
              onPress={handleRevertSelectedKey}
            />
          </View>
        </CardHeader>

        <CardContent>
          <If
            when={selectedKey() !== null}
            else={
              <Text class="text-(length:--type-sm) text-muted-foreground">
                Select a translation row from the table above to inspect and edit its message.
              </Text>
            }
          >
            <View class="gap-1.5">
              <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
                English Base (en)
              </Text>
              <View selectable class="rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                <Text
                  testID="editor-base-text"
                  class="text-(length:--type-sm) text-foreground"
                >
                  {activeBaseValue()}
                </Text>
              </View>
            </View>

            <Field
              label={`${targetLocaleLabel()} Translation`}
              error={activeIcuError() ?? undefined}
              description="Supports ICU placeholders, plural rules, and select expressions."
            >
              <Textarea
                ref={(node) => {
                  editorTextareaRef = node;
                }}
                testID="editor-value-textarea"
                accessibilityLabel="Target translation message"
                rows={3}
                invalid={activeIcuError() !== null}
                placeholder="Enter translated ICU message…"
                value={activeTargetValue()}
                onChange={(event) => handleUpdateDraft(event.value)}
                class="h-24 max-h-36"
              />
            </Field>

            <Divider />

            <View class="gap-2">
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
                  Live Formatted Preview
                </Text>
                <If when={activeHasPlural()}>
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      Plural count:
                    </Text>
                    <Each of={PLURAL_SAMPLES} key={(sample) => String(sample)}>
                      {(sample) => (
                        <Button
                          testID={`editor-plural-sample-${sample()}`}
                          variant={pluralSampleCount() === sample() ? "primary" : "outline"}
                          size="sm"
                          label={String(sample())}
                          onPress={() => pluralSampleCount.set(sample())}
                        />
                      )}
                    </Each>
                  </View>
                </If>
              </View>

              <If when={activeIcuError() !== null}>
                <Alert
                  testID="editor-icu-error-alert"
                  tone="destructive"
                  title="Invalid ICU syntax"
                  description={activeIcuError()!}
                />
              </If>

              <View class="rounded-(--radius) border border-border bg-surface-0 px-3 py-2.5">
                <Text
                  testID="editor-icu-preview"
                  class="text-(length:--type-sm) text-foreground"
                >
                  {liveFormattedPreview().length > 0
                    ? liveFormattedPreview()
                    : "Preview appears here as you type a translation."}
                </Text>
              </View>
            </View>
          </If>
        </CardContent>
      </Card>

      <Dialog
        testID="editor-export-dialog"
        open={exportDialogOpen()}
        size="xl"
        showCloseButton
        closeLabel={t("shared.modals.close")}
        title={`Export ${targetLocale()}.json`}
        description={`Formatted nested JSON with ${translatedCount()} translated entries for ${targetLocaleEnglishName()}.`}
        onOpenChange={(event) => exportDialogOpen.set(event.open)}
        footer={
          <>
            <Button
              testID="export-close-btn"
              variant="secondary"
              size="sm"
              label={t("shared.modals.close")}
              onPress={() => exportDialogOpen.set(false)}
            />
            <Button
              testID="export-copy-btn"
              variant="primary"
              size="sm"
              icon={copiedExport() ? "check" : "copy"}
              label={
                copiedExport()
                  ? t("settings.troubleshooting.debugReport.done.copied")
                  : t("settings.troubleshooting.support.version.copy")
              }
              onPress={() => void handleCopyExport()}
            />
          </>
        }
      >
        <Textarea
          testID="export-json-textarea"
          accessibilityLabel="Exported translation JSON"
          rows={12}
          readonly
          selectTextOnFocus
          value={exportedJson()}
          class="h-72 max-h-80 font-mono text-(length:--type-xs)"
        />
      </Dialog>
      <AlertDialog
        open={pendingNavigation() !== null}
        title="Unsaved translation edits"
        description="You have unsaved edits in this locale. Leave without exporting?"
        cancelLabel={t("shared.modals.cancel")}
        confirmLabel={t("shared.modals.confirm")}
        destructive
        onCancel={() => pendingNavigation.set(null)}
        onConfirm={() => {
          const action = pendingNavigation();
          pendingNavigation.set(null);
          action?.();
        }}
      />
    </Pane>
  );
}
