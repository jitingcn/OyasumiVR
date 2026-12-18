import { computed, linkedSignal, signal, Text, View } from "nsh";
import type { EditorDiagnostic } from "nsh/base";
import { t } from "../../i18n";
import type { OscParameterType, OscScript } from "../../models";
import { testOscScript } from "../../services";
import { Alert, Badge, Button, CodeEditor, Input, NumberInput, Select, type SelectItem } from "../../ui";
import {
  formatOscScriptCode,
  parseOscScriptFromCode,
  serializeOscScriptCommand,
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

const PARAM_TYPE_ITEMS: SelectItem[] = [
  { value: "Boolean", title: "Boolean (b)" },
  { value: "Int", title: "Int (i)" },
  { value: "Float", title: "Float (f)" },
  { value: "String", title: "String (s)" },
];

const DEFAULT_PARAM_VALUES: Record<OscParameterType, string> = {
  Boolean: "true",
  Int: "1",
  Float: "1.0",
  String: "hello",
};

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

/**
 * Reusable OSC Script Editor combining `CodeEditor`, live `parseOscScriptFromCode`
 * and `validateOscScript` diagnostics, a Simple quick-add row, and Test execution.
 */
export function OscScriptEditor(props: OscScriptEditorProps) {
  const serializedProp = computed(() => (props.script ? serializeOscScriptToCode(props.script) : ""));

  let lastCommittedCanonical = serializedProp();
  let draftSnapshot = lastCommittedCanonical;

  const code = linkedSignal<string>(() => {
    const incoming = serializedProp();
    if (incoming === lastCommittedCanonical && draftSnapshot !== "") {
      return draftSnapshot;
    }
    draftSnapshot = incoming;
    lastCommittedCanonical = incoming;
    return incoming;
  });

  const quickParamType = signal<OscParameterType>("Boolean");
  const quickParamValue = signal<string>("true");
  const quickAddress = signal<string>("/avatar/parameters/");
  const quickSleepMs = signal<number | null>(500);
  const testing = signal<boolean>(false);

  const validation = computed(() => computeOscDiagnostics(code()));
  const diagnostics = computed(() => validation().diagnostics);
  const commandCount = computed(() => validation().script.commands.length);
  const hasErrors = computed(() => diagnostics().length > 0);
  const canTest = computed(() => !hasErrors() && commandCount() > 0 && !testing());

  const editorDiagnostics = computed<EditorDiagnostic[]>(() =>
    diagnostics().map((d) => ({
      range: {
        start: { line: d.line, column: Math.max(0, d.column - 1) },
        end: { line: d.line, column: Math.max(0, d.endColumn - 1) },
      },
      severity: "error",
      message: d.message,
      source: "osc-script",
    })),
  );

  const handleCodeChange = (nextCode: string) => {
    draftSnapshot = nextCode;
    code.set(nextCode);

    const nextValidation = computeOscDiagnostics(nextCode);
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

  const handleFormat = () => {
    const formatted = formatOscScriptCode(code());
    if (formatted.errors.length > 0) return;
    draftSnapshot = formatted.code;
    lastCommittedCanonical = formatted.code;
    code.set(formatted.code);
    props.onChange(formatted.script.commands.length > 0 ? formatted.script : undefined);
  };

  const handleClear = () => {
    draftSnapshot = "";
    lastCommittedCanonical = "";
    code.set("");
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
    const line = serializeOscScriptCommand({
      type: "COMMAND",
      address,
      parameters: [{ type, value: rawVal }],
    });
    const current = code().trimEnd();
    const nextCode = current.length > 0 ? `${current}\n${line}` : line;
    handleCodeChange(nextCode);
  };

  const handleAddSleep = () => {
    const ms = Math.max(1, Math.min(5000, Math.round(quickSleepMs() ?? 500)));
    const line = serializeOscScriptCommand({ type: "SLEEP", duration: ms });
    const current = code().trimEnd();
    const nextCode = current.length > 0 ? `${current}\n${line}` : line;
    handleCodeChange(nextCode);
  };

  return (
    <View testID={`${props.testIDPrefix}-root`} class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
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
          <If when={!props.readOnly}>
            <Button
              testID={`${props.testIDPrefix}-format-btn`}
              variant="outline"
              size="sm"
              icon="code"
              label={t("comp.osc-script-code-editor.format")}
              disabled={hasErrors() || commandCount() === 0}
              onPress={handleFormat}
            />
            <Button
              testID={`${props.testIDPrefix}-clear-btn`}
              variant="ghost"
              size="sm"
              icon="trash"
              label={t("comp.event-log.clearLog")}
              disabled={code().length === 0}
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

      <CodeEditor
        testID={`${props.testIDPrefix}-editor`}
        accessibilityLabel={`${props.testIDPrefix} ${t("comp.osc-script-code-editor.title")}`}
        value={code()}
        language="plain"
        readOnly={props.readOnly}
        minRows={props.minRows ?? 4}
        maxRows={props.maxRows ?? 10}
        placeholder="b true /avatar/parameters/Sleeping"
        diagnostics={editorDiagnostics()}
        onChange={(e) => handleCodeChange(e.value)}
      />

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
                  {`Line ${item().line + 1}, Col ${item().column}: ${item().message}`}
                </Text>
              )}
            </Each>
          </View>
        </Alert>
      </If>

      <If when={!props.readOnly}>
        <View class="gap-2 rounded-(--radius) border border-border bg-surface-1 p-3">
          <Text class="text-(length:--type-xs) font-semibold text-muted-foreground">
            {t("comp.osc-script-modal.simple")}
          </Text>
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
              <Input
                testID={`${props.testIDPrefix}-quick-address`}
                size="sm"
                accessibilityLabel={`${props.testIDPrefix} OSC address`}
                placeholder="/avatar/parameters/Example"
                value={quickAddress()}
                onChange={(e) => quickAddress.set(e.value)}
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
  );
}
