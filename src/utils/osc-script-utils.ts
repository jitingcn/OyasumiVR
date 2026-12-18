import {
  OSC_SCRIPT_VERSION,
  type OscParameter,
  type OscScript,
  type OscScriptAction,
  type OscScriptActionValidationError,
  type OscScriptCodeValidationError,
  type OscScriptCommandAction,
  type OscScriptSleepAction,
} from '../models/osc-script';
import { floatPrecision } from './number-utils';

export const MAX_OSC_SCRIPT_COMMANDS = 100;
export const MAX_PARAMETERS_PER_COMMAND = 5;
export const MAX_STRING_VALUE_LENGTH = 144;
export const MAX_SLEEP_DURATION_MS = 5000;
export const MAX_TOTAL_SLEEP_DURATION_MS = 10000;

const SLEEP_ACTION_REGEX = /^\s*sleep\s+(?<VALUE>[0-9]+([.][0-9]+)?)(?<UNIT>ms|s)?\s*$/i;
const COMMAND_ACTION_REGEX =
  /(?:(?<FLOAT_TYPE>f)\s+(?<FLOAT_VALUE>-?[0-9]+(?:\.[0-9]+)?)|(?<INT_TYPE>i)\s+(?<INT_VALUE>[0-9]+)|(?<BOOL_TYPE>b)\s+(?<BOOL_VALUE>true|false|1|0|yes|no)|(?<STRING_TYPE>s)\s+"(?<STRING_VALUE>(?:\\"|[^"])*)")|(?:(?<ADDRESS>\/[^\n\r]+))/gi;
const ASCII_ADDRESS_BODY_REGEX = /^[\x00-\x7F]+$/;

function findSyntaxErrorSpan(
  scriptLineContent: string,
  matches: RegExpMatchArray[]
): { start: number; end: number } | null {
  let matchedLength = 0;
  for (const match of matches) {
    matchedLength += match[0].length;
  }
  if (matches.length > 1) {
    matchedLength += matches.length - 1;
  }
  if (matchedLength === scriptLineContent.length) {
    return null;
  }

  let cursor = 0;
  for (const match of matches) {
    const start = match.index ?? cursor;
    const expectedStart = cursor === 0 ? 0 : cursor + 1;
    if (start !== expectedStart) {
      return {
        start: Math.min(cursor, start),
        end: Math.max(start, expectedStart, cursor + 1),
      };
    }
    if (cursor > 0 && scriptLineContent[cursor] !== ' ') {
      return { start: cursor, end: cursor + 1 };
    }
    cursor = start + match[0].length;
  }
  if (cursor < scriptLineContent.length) {
    return { start: cursor, end: scriptLineContent.length };
  }
  return { start: 0, end: scriptLineContent.length };
}

export function getOscScriptDuration(script: OscScript): number {
  let duration = 0;
  for (const command of script.commands) {
    if (command.type === 'SLEEP') {
      duration += command.duration;
    }
  }
  return duration;
}

export function parseOscScriptFromCode(code: string): {
  script: OscScript;
  errors: OscScriptCodeValidationError[];
} {
  const script: OscScript = {
    version: OSC_SCRIPT_VERSION,
    commands: [],
  };
  const errors: OscScriptCodeValidationError[] = [];
  let totalSleepDuration = 0;

  const lines = code
    .split('\n')
    .map((raw, index) => {
      const cleaned = raw.replace(/\r$/, '');
      const trimmedStart = cleaned.trimStart();
      const leadingSpaces = cleaned.length - trimmedStart.length;
      return { text: cleaned.trim(), leadingSpaces, index };
    })
    .filter((l) => !!l.text);

  for (const line of lines) {
    const lineStartCol = line.leadingSpaces + 1;
    const lineEndCol = lineStartCol + line.text.length;

    const sleepActionMatch = line.text.match(SLEEP_ACTION_REGEX);
    if (sleepActionMatch) {
      const rawValue = sleepActionMatch.groups!['VALUE'];
      const isFloat = rawValue.includes('.');
      let duration = parseFloat(rawValue);
      const unit: 's' | 'ms' =
        (sleepActionMatch.groups!['UNIT']?.toLowerCase() as 's' | 'ms') || (isFloat ? 's' : 'ms');
      const valueOffset = line.text.indexOf(rawValue);
      const valueCol = valueOffset >= 0 ? lineStartCol + valueOffset : lineStartCol;

      if (unit === 'ms' && duration % 1 !== 0) {
        errors.push({
          line: line.index,
          column: valueCol,
          endColumn: lineEndCol,
          message: 'misc.oscScriptEditorErrors.noFloatMilliseconds',
        });
      }
      if (unit === 's') duration *= 1000;
      if (duration > MAX_SLEEP_DURATION_MS) {
        errors.push({
          line: line.index,
          column: valueCol,
          endColumn: lineEndCol,
          message: 'misc.oscScriptEditorErrors.durationTooLong',
        });
      }
      totalSleepDuration += duration;
      if (totalSleepDuration > MAX_TOTAL_SLEEP_DURATION_MS) {
        errors.push({
          line: line.index,
          column: lineStartCol,
          endColumn: lineEndCol,
          message: 'misc.oscScriptEditorErrors.totalDurationTooLong',
        });
      }
      script.commands.push({
        type: 'SLEEP',
        duration,
      } satisfies OscScriptSleepAction);
      continue;
    }

    const matches = [...line.text.matchAll(COMMAND_ACTION_REGEX)];
    if (matches.length === 0) {
      errors.push({
        line: line.index,
        column: lineStartCol,
        endColumn: lineEndCol,
        message: 'misc.oscScriptEditorErrors.invalidSyntax',
      });
      continue;
    }

    const parameters: OscParameter[] = [];
    for (const match of matches) {
      const matchCol = lineStartCol + (match.index ?? 0);
      const matchEndCol = matchCol + match[0].length;

      if (match.groups!['FLOAT_TYPE'] && match.groups!['FLOAT_VALUE']) {
        const floatValue = parseFloat(match.groups!['FLOAT_VALUE']);
        if (!isNaN(floatValue)) {
          parameters.push({
            type: 'Float',
            value: floatValue + '',
          });
        } else {
          errors.push({
            line: line.index,
            column: matchCol,
            endColumn: matchEndCol,
            message: 'misc.oscScriptEditorErrors.invalidFloat',
          });
        }
      }

      if (match.groups!['INT_TYPE'] && match.groups!['INT_VALUE']) {
        const intValue = parseInt(match.groups!['INT_VALUE'], 10);
        if (!isNaN(intValue)) {
          parameters.push({
            type: 'Int',
            value: intValue + '',
          });
        } else {
          errors.push({
            line: line.index,
            column: matchCol,
            endColumn: matchEndCol,
            message: 'misc.oscScriptEditorErrors.invalidInteger',
          });
        }
      }

      if (match.groups!['BOOL_TYPE'] && match.groups!['BOOL_VALUE']) {
        const boolValue = ['1', 'true', 'yes'].includes(
          match.groups!['BOOL_VALUE'].toLowerCase()
        );
        parameters.push({
          type: 'Boolean',
          value: boolValue + '',
        });
      }

      if (match.groups!['STRING_TYPE'] && typeof match.groups!['STRING_VALUE'] === 'string') {
        const stringValue = match.groups!['STRING_VALUE'];
        if (stringValue.length < MAX_STRING_VALUE_LENGTH) {
          parameters.push({
            type: 'String',
            value: stringValue.replace(/\\"/g, '"'),
          });
        } else {
          errors.push({
            line: line.index,
            column: matchCol,
            endColumn: matchEndCol,
            message: {
              string: 'misc.oscScriptEditorErrors.stringTooLong',
              values: { value: MAX_STRING_VALUE_LENGTH + '' },
            },
          });
        }
      }
    }

    let address: string | undefined;
    let addressCol = lineStartCol;
    let addressEndCol = lineEndCol;
    for (const match of matches) {
      if (match.groups!['ADDRESS']) {
        address = match.groups!['ADDRESS'];
        addressCol = lineStartCol + (match.index ?? 0);
        addressEndCol = addressCol + address.length;
        break;
      }
    }

    if (!address) {
      errors.push({
        line: line.index,
        column: lineStartCol,
        endColumn: lineEndCol,
        message: 'misc.oscScriptEditorErrors.addressNoSlash',
      });
    } else if (!ASCII_ADDRESS_BODY_REGEX.test(address.substring(1))) {
      errors.push({
        line: line.index,
        column: addressCol,
        endColumn: addressEndCol,
        message: 'misc.oscScriptEditorErrors.addressNotASCII',
      });
    }

    const syntaxErrorSpan = findSyntaxErrorSpan(line.text, matches);
    if (syntaxErrorSpan) {
      errors.push({
        line: line.index,
        column: lineStartCol + syntaxErrorSpan.start,
        endColumn: lineStartCol + syntaxErrorSpan.end,
        message: 'misc.oscScriptEditorErrors.invalidSyntax',
      });
    }

    if (parameters.length > MAX_PARAMETERS_PER_COMMAND) {
      errors.push({
        line: line.index,
        column: lineStartCol,
        endColumn: lineEndCol,
        message: {
          string: 'misc.oscScriptEditorErrors.maxParameterCountExceeded',
          values: { value: MAX_PARAMETERS_PER_COMMAND + '' },
        },
      });
      continue;
    }

    script.commands.push({
      type: 'COMMAND',
      parameters,
      address: address ?? '',
    } satisfies OscScriptCommandAction);
  }

  if (script.commands.length > MAX_OSC_SCRIPT_COMMANDS) {
    errors.push({
      line: 0,
      column: 1,
      message: {
        string: 'misc.oscScriptEditorErrors.tooManyCommands',
        values: { value: MAX_OSC_SCRIPT_COMMANDS + '' },
      },
    });
  }

  return { script, errors };
}

/** Validates a structured OSC script using the simple-editor parameter and duration bounds. */
export function validateOscScript(script: OscScript): OscScriptActionValidationError[] {
  const errors: OscScriptActionValidationError[] = [];
  let totalSleepDuration = 0;

  script.commands.forEach((command, actionIndex) => {
    switch (command.type) {
      case 'COMMAND':
        if (!command.address) {
          errors.push({
            actionIndex,
            message: 'misc.oscScriptEditorErrors.addressRequired',
          });
        } else {
          if (!command.address.startsWith('/')) {
            errors.push({
              actionIndex,
              message: 'misc.oscScriptEditorErrors.addressNoSlash',
            });
          }
          if (!ASCII_ADDRESS_BODY_REGEX.test(command.address.substring(1))) {
            errors.push({
              actionIndex,
              message: 'misc.oscScriptEditorErrors.addressNotASCII',
            });
          }
        }
        if (command.parameters.length > MAX_PARAMETERS_PER_COMMAND) {
          errors.push({
            actionIndex,
            message: {
              string: 'misc.oscScriptEditorErrors.maxParameterCountExceeded',
              values: { value: MAX_PARAMETERS_PER_COMMAND + '' },
            },
          });
        }
        command.parameters.forEach((parameter) => {
          switch (parameter.type) {
            case 'Int': {
              const intValue = parseInt(parameter.value, 10);
              if (isNaN(intValue) || intValue < 0 || intValue > 255) {
                errors.push({
                  actionIndex,
                  message: 'misc.oscScriptEditorErrors.intOutOfBounds',
                });
              }
              break;
            }
            case 'Float': {
              const floatValue = parseFloat(parameter.value);
              if (isNaN(floatValue) || floatValue < -1.0 || floatValue > 1.0) {
                errors.push({
                  actionIndex,
                  message: 'misc.oscScriptEditorErrors.floatOutOfBounds',
                });
              } else if (floatPrecision(floatValue) > 3) {
                errors.push({
                  actionIndex,
                  message: 'misc.oscScriptEditorErrors.floatTooPrecise',
                });
              }
              break;
            }
            case 'String': {
              if (parameter.value.length > MAX_STRING_VALUE_LENGTH) {
                errors.push({
                  actionIndex,
                  message: {
                    string: 'misc.oscScriptEditorErrors.stringTooLong',
                    values: { value: MAX_STRING_VALUE_LENGTH + '' },
                  },
                });
              }
              break;
            }
          }
        });
        break;
      case 'SLEEP':
        if (command.duration === null || command.duration === undefined || isNaN(command.duration)) {
          errors.push({
            actionIndex,
            message: 'misc.oscScriptEditorErrors.durationRequired',
          });
        } else {
          if (command.duration < 1) {
            errors.push({
              actionIndex,
              message: 'misc.oscScriptEditorErrors.durationTooShort',
            });
          }
          if (command.duration > MAX_SLEEP_DURATION_MS) {
            errors.push({
              actionIndex,
              message: 'misc.oscScriptEditorErrors.durationTooLong',
            });
          }
          totalSleepDuration += command.duration;
          if (totalSleepDuration > MAX_TOTAL_SLEEP_DURATION_MS) {
            errors.push({
              actionIndex,
              message: 'misc.oscScriptEditorErrors.totalDurationTooLong',
            });
          }
        }
        break;
    }
  });

  if (script.commands.length > MAX_OSC_SCRIPT_COMMANDS) {
    errors.push({
      actionIndex: 0,
      message: {
        string: 'misc.oscScriptEditorErrors.tooManyCommands',
        values: { value: MAX_OSC_SCRIPT_COMMANDS + '' },
      },
    });
  }

  return errors;
}

/** Serializes a single OSC script action to its canonical script-code line. */
export function serializeOscScriptCommand(command: OscScriptAction): string {
  switch (command.type) {
    case 'SLEEP':
      return `sleep ${command.duration}ms`;
    case 'COMMAND': {
      let commandParametersString = '';
      for (const parameter of command.parameters) {
        const typeCode = { Float: 'f', Int: 'i', Boolean: 'b', String: 's' }[parameter.type];
        const formattedValue = {
          Float: (v: string) => `${parseFloat(v)}`,
          Int: (v: string) => `${parseInt(v, 10)}`,
          Boolean: (v: string) => (v === 'true' ? 'true' : 'false'),
          String: (v: string) => `"${v.replace(/"/g, '\\"')}"`,
        }[parameter.type](parameter.value);
        commandParametersString += `${typeCode} ${formattedValue} `;
      }
      return commandParametersString + command.address;
    }
  }
}

/** Serializes an entire `OscScript` into canonical script text. */
export function serializeOscScriptToCode(script: OscScript): string {
  return script.commands.map(serializeOscScriptCommand).join('\n');
}

export const oscScriptToCode = serializeOscScriptToCode;

/** Formats OSC script source text when valid, or preserves the original source if errors exist. */
export function formatOscScriptCode(code: string): {
  code: string;
  script: OscScript;
  errors: OscScriptCodeValidationError[];
} {
  const { script, errors } = parseOscScriptFromCode(code);
  if (errors.length > 0) {
    return { code, script, errors };
  }
  return {
    code: serializeOscScriptToCode(script),
    script,
    errors,
  };
}
