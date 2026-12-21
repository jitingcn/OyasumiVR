import { cleanup, computed, effect, linkedSignal, signal, Text, View } from "nsh";
import { Combobox, type EditorDiagnostic } from "nsh/base";
import { surfaceUi } from "../../services/surface-ui";
import { t } from "../../i18n";
import {
  OSC_SCRIPT_VERSION,
  type OscParameter,
  type OscParameterType,
  type OscScript,
  type OscScriptAction,
} from "../../models";
import { hasOneTimeFlag, setOneTimeFlag, testOscScript, vrchatProcessActive } from "../../services";
import { currentAvatarContext } from "../../services/social-integrations/avatar-context";
import {
  Alert,
  Badge,
  Button,
  CodeEditor,
  Dialog,
  Icon,
  IconButton,
  Input,
  NumberInput,
  SegmentedControl,
  Select,
  Tooltip,
  fieldSize,
  fieldSurface,
  focusRing,
  popupEnter,
  popupExit,
  popupMotion,
  popupSurface,
  type SelectItem,
} from "../../ui";
import {
  formatOscScriptCode,
  MAX_PARAMETERS_PER_COMMAND,
  parseOscScriptFromCode,
  serializeOscScriptToCode,
  validateOscScript,
} from "../../utils/osc-script-utils";
import { resolveTString } from "./shared";

export interface OscScriptDiagnostic {
  line: number;
  column: number;
  endColumn: number;
  message: string;
}

export interface OscScriptEditorProps {
  script?: OscScript;
  onChange: (script: OscScript | undefined) => void;
  testIDPrefix: string;
  readOnly?: boolean;
  minRows?: number;
  maxRows?: number;
}

type EditorMode = "SIMPLE" | "CODE";

interface EditorParamEntry {
  id: number;
  type: OscParameterType;
  value: string;
}

type EditorActionEntry =
  | {
      id: number;
      type: "COMMAND";
      address: string;
      parameters: EditorParamEntry[];
    }
  | {
      id: number;
      type: "SLEEP";
      duration: number;
    };

interface EditorDraft {
  code: string;
  actions: EditorActionEntry[];
}

const PARAM_TYPE_ITEMS: SelectItem[] = [
  { value: "Boolean", title: "Boolean (b)" },
  { value: "Int", title: "Int (i)" },
  { value: "Float", title: "Float (f)" },
  { value: "String", title: "String (s)" },
];

const BOOL_VALUE_ITEMS: SelectItem[] = [
  { value: "true", title: "true" },
  { value: "false", title: "false" },
];

const DEFAULT_PARAM_VALUES: Record<OscParameterType, string> = {
  Boolean: "true",
  Int: "1",
  Float: "1.0",
  String: "hello",
};

const AUTOCOMPLETE_INFO = "OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO";
const desktopHelpOwner = signal<string | null>(null);
const dashboardHelpOwner = signal<string | null>(null);

const avatarAddresses = computed(() =>
  (currentAvatarContext()?.parameters ?? [])
    .map((param) => ({ title: param.address, value: param.address }))
    .sort((a, b) => a.title.localeCompare(b.title))
);

function OscAddressInput(props: {
  testID: string;
  accessibilityLabel: string;
  disabled?: boolean;
  value: string;
  onChange: (address: string, type?: OscParameterType) => void;
}) {
  return (
    <If
      when={avatarAddresses().length > 0 && !props.disabled}
      else={
        <Input
          testID={props.testID}
          size="sm"
          disabled={props.disabled}
          accessibilityLabel={props.accessibilityLabel}
          placeholder="/avatar/parameters/Example"
          value={props.value}
          onChange={(e) => props.onChange(e.value)}
        />
      }
    >
      <Combobox
        inputTestID={props.testID}
        accessibilityLabel={props.accessibilityLabel}
        placeholder="/avatar/parameters/Example"
        items={avatarAddresses()}
        query={props.value}
        onQueryChange={(e) => props.onChange(e.query)}
        onChange={(e) => {
          const address = e.value[0];
          const param = currentAvatarContext()?.parameters.find((p) => p.address === address);
          if (param) props.onChange(address, param.type === "Bool" ? "Boolean" : param.type);
        }}
        inputClass={`${fieldSurface} ${fieldSize.sm} ${focusRing} min-w-0 flex-1 placeholder:text-muted-foreground caret-ring`}
        popupClass={`${popupSurface} ${popupMotion} max-h-72 p-1`}
        popupStartingClass={popupEnter}
        popupEndingClass={popupExit}
        listClass="gap-0.5"
        itemClass="rounded-sm px-2.5 py-1.5 text-(length:--type-sm) text-popover-foreground focus:bg-accent focus:text-accent-foreground active:opacity-80"
      />
    </If>
  );
}

let nextEntryId = 1;
function allocId(): number {
  return nextEntryId++;
}

function scriptToEntries(script: OscScript | undefined): EditorActionEntry[] {
  if (!script) return [];
  return script.commands.map((cmd): EditorActionEntry => {
    if (cmd.type === "SLEEP") {
      return { id: allocId(), type: "SLEEP", duration: cmd.duration };
    }
    return {
      id: allocId(),
      type: "COMMAND",
      address: cmd.address,
      parameters: cmd.parameters.map((param) => ({
        id: allocId(),
        type: param.type,
        value: param.value,
      })),
    };
  });
}

function entriesToScript(entries: readonly EditorActionEntry[]): OscScript {
  const commands: OscScriptAction[] = entries.map((entry) => {
    if (entry.type === "SLEEP") {
      return { type: "SLEEP", duration: entry.duration };
    }
    const parameters: OscParameter[] = entry.parameters.map((p) => ({
      type: p.type,
      value: p.value,
    }));
    return {
      type: "COMMAND",
      address: entry.address,
      parameters,
    };
  });
  return {
    version: OSC_SCRIPT_VERSION,
    commands,
  };
}

function computeOscDiagnostics(text: string): {
  script: OscScript;
  diagnostics: OscScriptDiagnostic[];
} {
  const parsed = parseOscScriptFromCode(text);
  const actionErrors = validateOscScript(parsed.script);

  const lines = text.split("\n");
  const nonEmptyLineIndices: number[] = [];
  lines.forEach((raw, idx) => {
    if (raw.trim().length > 0) {
      nonEmptyLineIndices.push(idx);
    }
  });

  const diagnostics: OscScriptDiagnostic[] = [];
  const seen = new Set<string>();

  for (const err of parsed.errors) {
    const message = resolveTString(err.message);
    const column = err.column ?? 1;
    const rawLine = lines[err.line] ?? "";
    const endColumn = err.endColumn ?? Math.max(column + 1, rawLine.length + 1);
    const key = `${err.line}:${message}`;
    if (!seen.has(key)) {
      seen.add(key);
      diagnostics.push({ line: err.line, column, endColumn, message });
    }
  }

  for (const err of actionErrors) {
    const lineIndex = nonEmptyLineIndices[err.actionIndex] ?? 0;
    const rawLine = lines[lineIndex] ?? "";
    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    const column = leadingSpaces + 1;
    const endColumn = Math.max(column + 1, rawLine.trimEnd().length + 1);
    const message = resolveTString(err.message);
    const key = `${lineIndex}:${message}`;
    if (!seen.has(key)) {
      seen.add(key);
      diagnostics.push({ line: lineIndex, column, endColumn, message });
    }
  }

  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
  return { script: parsed.script, diagnostics };
}

function computeSimpleDiagnostics(entries: readonly EditorActionEntry[]): {
  script: OscScript;
  diagnostics: OscScriptDiagnostic[];
} {
  const script = entriesToScript(entries);
  const actionErrors = validateOscScript(script);
  const diagnostics: OscScriptDiagnostic[] = [];
  const seen = new Set<string>();

  for (const err of actionErrors) {
    const message = resolveTString(err.message);
    const key = `${err.actionIndex}:${message}`;
    if (!seen.has(key)) {
      seen.add(key);
      diagnostics.push({
        line: err.actionIndex,
        column: 1,
        endColumn: 2,
        message,
      });
    }
  }

  diagnostics.sort((a, b) => a.line - b.line);
  return { script, diagnostics };
}

/**
 * Reusable OSC Script Editor with a `Simple | Script` mode toggle supporting visual
 * command viewing, editing, and removal alongside raw script code with live diagnostics.
 */
export function OscScriptEditor(props: OscScriptEditorProps) {
  const autocompleteDialogOwner = surfaceUi().vr ? dashboardHelpOwner : desktopHelpOwner;
  const editorMode = signal<EditorMode>("SIMPLE");
  const owner = props.testIDPrefix;
  const eligibleForHelp = computed(() =>
    !props.readOnly && editorMode() === "SIMPLE" && !currentAvatarContext() &&
    !vrchatProcessActive() && !hasOneTimeFlag(AUTOCOMPLETE_INFO)
  );
  effect(() => {
    if (!eligibleForHelp()) return;
    const timer = setTimeout(() => {
      if (!autocompleteDialogOwner()) autocompleteDialogOwner.set(owner);
    }, 1000);
    cleanup(() => {
      clearTimeout(timer);
      if (autocompleteDialogOwner() === owner) autocompleteDialogOwner.set(null);
    });
  });
  const serializedProp = computed(() =>
    props.script ? serializeOscScriptToCode(props.script) : ""
  );

  let lastCommittedCanonical = serializedProp();
  let draftSnapshot: EditorDraft = {
    code: lastCommittedCanonical,
    actions: scriptToEntries(props.script),
  };

  const draft = linkedSignal<EditorDraft>(() => {
    const incoming = serializedProp();
    if (incoming === lastCommittedCanonical) {
      return draftSnapshot;
    }
    lastCommittedCanonical = incoming;
    draftSnapshot = {
      code: incoming,
      actions: scriptToEntries(props.script),
    };
    return draftSnapshot;
  });

  const quickParamType = signal<OscParameterType>("Boolean");
  const quickParamValue = signal<string>("true");
  const quickAddress = signal<string>("/avatar/parameters/");
  const quickSleepMs = signal<number | null>(500);
  const testing = signal<boolean>(false);

  const validation = computed(() =>
    editorMode() === "SIMPLE"
      ? computeSimpleDiagnostics(draft().actions)
      : computeOscDiagnostics(draft().code)
  );
  const diagnostics = computed(() => validation().diagnostics);
  const commandCount = computed(() => validation().script.commands.length);
  const hasErrors = computed(() => diagnostics().length > 0);
  const canTest = computed(() => !hasErrors() && commandCount() > 0 && !testing());

  const indexedActions = computed(() =>
    draft().actions.map((entry, index) => ({ entry, index }))
  );

  const editorDiagnostics = computed<EditorDiagnostic[]>(() =>
    diagnostics().map((d) => ({
      range: {
        start: { line: d.line, column: Math.max(0, d.column - 1) },
        end: { line: d.line, column: Math.max(0, d.endColumn - 1) },
      },
      severity: "error",
      message: d.message,
      source: "osc-script",
    }))
  );

  const commitActions = (nextActions: EditorActionEntry[]) => {
    const nextScript = entriesToScript(nextActions);
    const nextCode = serializeOscScriptToCode(nextScript);
    draftSnapshot = { code: nextCode, actions: nextActions };
    draft.set(draftSnapshot);

    const errs = validateOscScript(nextScript);
    if (errs.length === 0) {
      if (nextScript.commands.length === 0) {
        lastCommittedCanonical = "";
        props.onChange(undefined);
      } else {
        lastCommittedCanonical = nextCode;
        props.onChange(nextScript);
      }
    }
  };

  const handleCodeChange = (nextCode: string) => {
    const nextValidation = computeOscDiagnostics(nextCode);
    const nextActions =
      nextValidation.diagnostics.length === 0
        ? scriptToEntries(nextValidation.script)
        : draftSnapshot.actions;

    draftSnapshot = { code: nextCode, actions: nextActions };
    draft.set(draftSnapshot);

    if (nextValidation.diagnostics.length === 0) {
      if (nextValidation.script.commands.length === 0) {
        lastCommittedCanonical = "";
        props.onChange(undefined);
      } else {
        lastCommittedCanonical = serializeOscScriptToCode(nextValidation.script);
        props.onChange(nextValidation.script);
      }
    }
  };

  const handleModeChange = (nextMode: EditorMode) => {
    if (nextMode === editorMode()) return;
    if (nextMode === "SIMPLE") {
      if (hasErrors()) return;
      const parsed = computeOscDiagnostics(draft().code);
      if (parsed.diagnostics.length > 0) return;
      const entries = scriptToEntries(parsed.script);
      draftSnapshot = { code: draft().code, actions: entries };
      draft.set(draftSnapshot);
    } else {
      const nextCode = serializeOscScriptToCode(entriesToScript(draft().actions));
      draftSnapshot = { code: nextCode, actions: draft().actions };
      draft.set(draftSnapshot);
    }
    editorMode.set(nextMode);
  };

  const handleFormat = () => {
    const formatted = formatOscScriptCode(draft().code);
    if (formatted.errors.length > 0) return;
    const entries = scriptToEntries(formatted.script);
    draftSnapshot = { code: formatted.code, actions: entries };
    lastCommittedCanonical = formatted.code;
    draft.set(draftSnapshot);
    props.onChange(formatted.script.commands.length > 0 ? formatted.script : undefined);
  };

  const handleClear = () => {
    draftSnapshot = { code: "", actions: [] };
    lastCommittedCanonical = "";
    draft.set(draftSnapshot);
    props.onChange(undefined);
  };

  const handleTest = async () => {
    if (!canTest()) return;
    testing.set(true);
    try {
      await testOscScript(validation().script);
    } finally {
      testing.set(false);
    }
  };

  const handleAddCommand = () => {
    const address = quickAddress().trim();
    if (!address) return;
    const type = quickParamType();
    const rawVal = quickParamValue().trim();
    const nextEntry: EditorActionEntry = {
      id: allocId(),
      type: "COMMAND",
      address,
      parameters: [{ id: allocId(), type, value: rawVal }],
    };
    commitActions([...draft().actions, nextEntry]);
  };

  const handleAddSleep = () => {
    const ms = Math.max(1, Math.min(5000, Math.round(quickSleepMs() ?? 500)));
    const nextEntry: EditorActionEntry = {
      id: allocId(),
      type: "SLEEP",
      duration: ms,
    };
    commitActions([...draft().actions, nextEntry]);
  };

  const handleRemoveAction = (id: number) => {
    commitActions(draft().actions.filter((entry) => entry.id !== id));
  };

  const handleUpdateCommandAddress = (id: number, address: string, type?: OscParameterType) => {
    commitActions(
      draft().actions.map((entry) => {
        if (entry.id !== id || entry.type !== "COMMAND") return entry;
        const first = entry.parameters[0];
        if (!type || !first || first.type === type) return { ...entry, address };
        const parameters = entry.parameters.slice();
        parameters[0] = { ...first, type, value: DEFAULT_PARAM_VALUES[type] };
        return { ...entry, address, parameters };
      })
    );
  };

  const handleUpdateParamType = (actionId: number, paramId: number, nextType: OscParameterType) => {
    commitActions(
      draft().actions.map((entry) => {
        if (entry.id !== actionId || entry.type !== "COMMAND") return entry;
        return {
          ...entry,
          parameters: entry.parameters.map((param) =>
            param.id === paramId
              ? { ...param, type: nextType, value: DEFAULT_PARAM_VALUES[nextType] }
              : param
          ),
        };
      })
    );
  };

  const handleUpdateParamValue = (actionId: number, paramId: number, value: string) => {
    commitActions(
      draft().actions.map((entry) => {
        if (entry.id !== actionId || entry.type !== "COMMAND") return entry;
        return {
          ...entry,
          parameters: entry.parameters.map((param) =>
            param.id === paramId ? { ...param, value } : param
          ),
        };
      })
    );
  };

  const handleAddParameter = (actionId: number) => {
    commitActions(
      draft().actions.map((entry) => {
        if (
          entry.id !== actionId ||
          entry.type !== "COMMAND" ||
          entry.parameters.length >= MAX_PARAMETERS_PER_COMMAND
        ) {
          return entry;
        }
        return {
          ...entry,
          parameters: [
            ...entry.parameters,
            { id: allocId(), type: "Boolean", value: "true" },
          ],
        };
      })
    );
  };

  const handleRemoveParameter = (actionId: number, paramId: number) => {
    commitActions(
      draft().actions.map((entry) => {
        if (entry.id !== actionId || entry.type !== "COMMAND" || entry.parameters.length <= 1) {
          return entry;
        }
        return {
          ...entry,
          parameters: entry.parameters.filter((param) => param.id !== paramId),
        };
      })
    );
  };

  const handleUpdateSleepDuration = (id: number, duration: number) => {
    const clamped = Math.max(1, Math.min(5000, Math.round(duration)));
    commitActions(
      draft().actions.map((entry) =>
        entry.id === id && entry.type === "SLEEP" ? { ...entry, duration: clamped } : entry
      )
    );
  };

  return (
    <View testID={`${props.testIDPrefix}-root`} class="gap-3">
      <If when={eligibleForHelp() && autocompleteDialogOwner() === owner}>
        <Dialog
          open
          testID="osc-autocomplete-help"
          title={t(`misc.oneTimeFlagDialogs.${AUTOCOMPLETE_INFO}.title`)}
          description={t(`misc.oneTimeFlagDialogs.${AUTOCOMPLETE_INFO}.message`)}
          closeOnEscape={false}
          closeOnBackdropPress={false}
          footer={
            <Button
              testID="osc-autocomplete-acknowledge"
              label={t("misc.oneTimeFlagDialogs.acknowledge")}
              onPress={() => setOneTimeFlag(AUTOCOMPLETE_INFO)}
            />
          }
        />
      </If>
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <SegmentedControl<EditorMode>
            testID={`${props.testIDPrefix}-mode-toggle`}
            size="sm"
            value={editorMode()}
            onChange={(e) => handleModeChange(e.value)}
            options={[
              {
                value: "SIMPLE",
                label: t("comp.osc-script-modal.simple"),
                icon: "list",
                disabled: editorMode() === "CODE" && hasErrors(),
              },
              {
                value: "CODE",
                label: t("comp.osc-script-modal.script"),
                icon: "code",
              },
            ]}
          />

          <If
            when={hasErrors()}
            else={
              <If
                when={commandCount() > 0}
                else={
                  <Badge
                    testID={`${props.testIDPrefix}-status-badge`}
                    tone="default"
                    icon="code"
                    label={t("comp.osc-script-simple-editor.action.none")}
                  />
                }
              >
                <Badge
                  testID={`${props.testIDPrefix}-status-badge`}
                  tone="success"
                  icon="check-circle"
                  label={t("comp.osc-script-simple-editor.commandCounter", {
                    count: commandCount(),
                  })}
                />
              </If>
            }
          >
            <Badge
              testID={`${props.testIDPrefix}-status-badge`}
              tone="destructive"
              icon="alert-circle"
              label={t("comp.osc-script-simple-editor.errorCounter", {
                count: diagnostics().length,
              })}
            />
          </If>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <If when={!props.readOnly && editorMode() === "SIMPLE" && !currentAvatarContext()}>
            <View tooltip={<Tooltip label={t("comp.osc-script-simple-editor.vrchatAutofillInfo")} />}>
              <Icon name="info" size={16} tone="muted-foreground" />
            </View>
          </If>
          <If when={!props.readOnly}>
            <If when={editorMode() === "CODE"}>
              <Button
                testID={`${props.testIDPrefix}-format-btn`}
                variant="outline"
                size="sm"
                icon="code"
                label={t("comp.osc-script-code-editor.format")}
                disabled={hasErrors() || commandCount() === 0}
                onPress={handleFormat}
              />
            </If>
            <Button
              testID={`${props.testIDPrefix}-clear-btn`}
              variant="ghost"
              size="sm"
              icon="trash"
              label="Clear"
              disabled={draft().code.length === 0 && draft().actions.length === 0}
              onPress={handleClear}
            />
          </If>
          <Button
            testID={`${props.testIDPrefix}-test-btn`}
            variant="primary"
            size="sm"
            icon="play"
            label={t("comp.osc-script-code-editor.test")}
            loading={testing()}
            disabled={!canTest()}
            onPress={() => void handleTest()}
          />
        </View>
      </View>

      <If when={editorMode() === "SIMPLE"}>
        <View testID={`${props.testIDPrefix}-simple-panel`} class="gap-2.5">
          <If
            when={indexedActions().length > 0}
            else={
              <View
                testID={`${props.testIDPrefix}-empty-actions`}
                class="rounded-(--radius) border border-surface-3 bg-surface-0 px-3 py-4 items-center"
              >
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("comp.osc-script-simple-editor.action.none")}
                </Text>
              </View>
            }
          >
            <View testID={`${props.testIDPrefix}-simple-list`} class="gap-2">
              <Each of={indexedActions()} key={(row) => String(row.entry.id)}>
                {(row) => {
                  const entry = () => row().entry;
                  const idx = () => row().index;
                  const indexedParams = computed(() => {
                    const current = entry();
                    if (current.type !== "COMMAND") return [];
                    return current.parameters.map((param, paramIndex) => ({
                      param,
                      paramIndex,
                    }));
                  });

                  return (
                    <View
                      testID={`${props.testIDPrefix}-cmd-${idx()}`}
                      class="gap-2 rounded-(--radius) border border-surface-3 bg-surface-0 p-2.5"
                    >
                      <View class="flex-row items-center justify-between gap-2">
                        <View class="flex-row items-center gap-2">
                          <Badge
                            size="sm"
                            tone={entry().type === "COMMAND" ? "primary" : "secondary"}
                            label={
                              entry().type === "COMMAND"
                                ? t("comp.osc-script-simple-editor.action.osc")
                                : t("comp.osc-script-simple-editor.action.sleep")
                            }
                          />
                          <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                            {`#${idx() + 1}`}
                          </Text>
                        </View>
                        <If when={!props.readOnly}>
                          <IconButton
                            testID={`${props.testIDPrefix}-remove-cmd-${idx()}`}
                            icon="trash"
                            size="sm"
                            variant="ghost"
                            accessibilityLabel={`Remove action ${idx() + 1}`}
                            onPress={() => handleRemoveAction(entry().id)}
                          />
                        </If>
                      </View>

                      <If when={entry().type === "COMMAND"}>
                        <View class="gap-2">
                          <OscAddressInput
                            testID={`${props.testIDPrefix}-cmd-${idx()}-address`}
                            disabled={props.readOnly}
                            accessibilityLabel={`${props.testIDPrefix} action ${idx() + 1} address`}
                            value={entry().type === "COMMAND" ? (entry() as Extract<EditorActionEntry, { type: "COMMAND" }>).address : ""}
                            onChange={(address, type) => handleUpdateCommandAddress(entry().id, address, type)}
                          />

                          <View class="gap-1.5">
                            <Each of={indexedParams()} key={(p) => String(p.param.id)}>
                              {(paramRow) => {
                                const param = () => paramRow().param;
                                const pIdx = () => paramRow().paramIndex;
                                return (
                                  <View class="flex-row flex-wrap items-center gap-2">
                                    <View class="w-36">
                                      <Select
                                        testID={`${props.testIDPrefix}-cmd-${idx()}-param-${pIdx()}-type`}
                                        size="sm"
                                        disabled={props.readOnly}
                                        accessibilityLabel={`${props.testIDPrefix} action ${idx() + 1} parameter ${pIdx() + 1} type`}
                                        items={PARAM_TYPE_ITEMS}
                                        value={param().type}
                                        onChange={(e) => {
                                          if (!e.value) return;
                                          handleUpdateParamType(
                                            entry().id,
                                            param().id,
                                            e.value as OscParameterType
                                          );
                                        }}
                                      />
                                    </View>

                                    <If
                                      when={param().type === "Boolean"}
                                      else={
                                        <View class="min-w-28 flex-1">
                                          <Input
                                            testID={`${props.testIDPrefix}-cmd-${idx()}-param-${pIdx()}-value`}
                                            size="sm"
                                            disabled={props.readOnly}
                                            accessibilityLabel={`${props.testIDPrefix} action ${idx() + 1} parameter ${pIdx() + 1} value`}
                                            placeholder="Value"
                                            value={param().value}
                                            onChange={(e) =>
                                              handleUpdateParamValue(
                                                entry().id,
                                                param().id,
                                                e.value
                                              )
                                            }
                                          />
                                        </View>
                                      }
                                    >
                                      <View class="w-28">
                                        <Select
                                          testID={`${props.testIDPrefix}-cmd-${idx()}-param-${pIdx()}-value`}
                                          size="sm"
                                          disabled={props.readOnly}
                                          accessibilityLabel={`${props.testIDPrefix} action ${idx() + 1} parameter ${pIdx() + 1} value`}
                                          items={BOOL_VALUE_ITEMS}
                                          value={param().value === "true" ? "true" : "false"}
                                          onChange={(e) => {
                                            if (!e.value) return;
                                            handleUpdateParamValue(entry().id, param().id, e.value);
                                          }}
                                        />
                                      </View>
                                    </If>

                                    <If when={!props.readOnly && indexedParams().length > 1}>
                                      <IconButton
                                        testID={`${props.testIDPrefix}-cmd-${idx()}-param-${pIdx()}-remove`}
                                        icon="x"
                                        size="sm"
                                        variant="ghost"
                                        accessibilityLabel={t("shared.modals.close")}
                                        onPress={() =>
                                          handleRemoveParameter(entry().id, param().id)
                                        }
                                      />
                                    </If>
                                  </View>
                                );
                              }}
                            </Each>
                          </View>

                          <If
                            when={
                              !props.readOnly &&
                              indexedParams().length < MAX_PARAMETERS_PER_COMMAND
                            }
                          >
                            <View class="flex-row items-center">
                              <Button
                                testID={`${props.testIDPrefix}-cmd-${idx()}-add-param`}
                                variant="ghost"
                                size="sm"
                                icon="plus"
                                label={t("comp.osc-script-simple-editor.addParameter")}
                                onPress={() => handleAddParameter(entry().id)}
                              />
                            </View>
                          </If>
                        </View>
                      </If>

                      <If when={entry().type === "SLEEP"}>
                        <View class="flex-row items-center gap-2">
                          <View class="w-36">
                            <NumberInput
                              testID={`${props.testIDPrefix}-cmd-${idx()}-sleep-ms`}
                              size="sm"
                              disabled={props.readOnly}
                              accessibilityLabel={`${props.testIDPrefix} action ${idx() + 1} sleep duration`}
                              min={1}
                              max={5000}
                              step={100}
                              value={entry().type === "SLEEP" ? (entry() as Extract<EditorActionEntry, { type: "SLEEP" }>).duration : 500}
                              onChange={(e) => {
                                if (e.value !== null) {
                                  handleUpdateSleepDuration(entry().id, e.value);
                                }
                              }}
                            />
                          </View>
                          <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                            ms
                          </Text>
                        </View>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          <If when={!props.readOnly}>
            <View class="gap-2 rounded-(--radius) border border-surface-3 bg-surface-0 p-3">
              <View class="flex-row flex-wrap items-center gap-2">
                <View class="w-36">
                  <Select
                    testID={`${props.testIDPrefix}-quick-type`}
                    size="sm"
                    accessibilityLabel={`${props.testIDPrefix} parameter type`}
                    items={PARAM_TYPE_ITEMS}
                    value={quickParamType()}
                    onChange={(e) => {
                      if (!e.value) return;
                      const nextType = e.value as OscParameterType;
                      quickParamType.set(nextType);
                      quickParamValue.set(DEFAULT_PARAM_VALUES[nextType]);
                    }}
                  />
                </View>
                <View class="w-28">
                  <Input
                    testID={`${props.testIDPrefix}-quick-value`}
                    size="sm"
                    accessibilityLabel={`${props.testIDPrefix} parameter value`}
                    placeholder="Value"
                    value={quickParamValue()}
                    onChange={(e) => quickParamValue.set(e.value)}
                  />
                </View>
                <View class="min-w-48 flex-1">
                  <OscAddressInput
                    testID={`${props.testIDPrefix}-quick-address`}
                    accessibilityLabel={`${props.testIDPrefix} OSC address`}
                    value={quickAddress()}
                    onChange={(address, type) => {
                      quickAddress.set(address);
                      if (type && type !== quickParamType()) {
                        quickParamType.set(type);
                        quickParamValue.set(DEFAULT_PARAM_VALUES[type]);
                      }
                    }}
                  />
                </View>
                <Button
                  testID={`${props.testIDPrefix}-quick-add-btn`}
                  variant="secondary"
                  size="sm"
                  icon="plus"
                  label={t("comp.osc-script-simple-editor.addCommand")}
                  disabled={quickAddress().trim().length === 0}
                  onPress={handleAddCommand}
                />
              </View>

              <View class="flex-row flex-wrap items-center gap-2">
                <View class="w-36">
                  <NumberInput
                    testID={`${props.testIDPrefix}-quick-sleep-ms`}
                    size="sm"
                    accessibilityLabel={`${props.testIDPrefix} sleep duration milliseconds`}
                    min={1}
                    max={5000}
                    step={100}
                    value={quickSleepMs()}
                    onChange={(e) => quickSleepMs.set(e.value)}
                  />
                </View>
                <Button
                  testID={`${props.testIDPrefix}-quick-sleep-btn`}
                  variant="outline"
                  size="sm"
                  icon="clock"
                  label={t("comp.osc-script-simple-editor.commands.SLEEP.title")}
                  onPress={handleAddSleep}
                />
              </View>
            </View>
          </If>
        </View>
      </If>

      <If when={editorMode() === "CODE"}>
        <CodeEditor
          testID={`${props.testIDPrefix}-editor`}
          accessibilityLabel={`${props.testIDPrefix} ${t("comp.osc-script-code-editor.title")}`}
          value={draft().code}
          language="plain"
          readOnly={props.readOnly}
          minRows={props.minRows ?? 4}
          maxRows={props.maxRows ?? 10}
          placeholder="b true /avatar/parameters/Sleeping"
          diagnostics={editorDiagnostics()}
          onChange={(e) => handleCodeChange(e.value)}
        />
      </If>

      <If when={hasErrors()}>
        <Alert
          testID={`${props.testIDPrefix}-error-alert`}
          tone="destructive"
          title={t("comp.osc-script-simple-editor.errorCounter", {
            count: diagnostics().length,
          })}
        >
          <View class="gap-1 pt-1">
            <Each of={diagnostics()} key={(item, index) => `${item.line}:${item.column}:${index}`}>
              {(item) => (
                <Text class="font-mono text-(length:--type-xs) text-foreground">
                  {editorMode() === "CODE"
                    ? `Line ${item().line + 1}, Col ${item().column}: ${item().message}`
                    : `#${item().line + 1}: ${item().message}`}
                </Text>
              )}
            </Each>
          </View>
        </Alert>
      </If>
    </View>
  );
}
