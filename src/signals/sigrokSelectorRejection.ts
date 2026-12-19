import type { AnalysisInputIssue } from "../domain/analysisErrorCore.js";
import type { InspectSignalDecodersInput } from "../domain/signals/signalDecoders.js";
import type { DecodeSignalRecordingInput } from "../domain/signals/signalRecording.js";

export type SigrokSelectorRejection = AnalysisInputIssue & {
  readonly message: string;
};

export type SigrokSelection =
  | Pick<
      DecodeSignalRecordingInput,
      "decoders" | "annotations" | "input_format"
    >
  | Pick<InspectSignalDecodersInput, "decoder">;

type SigrokDiagnosticMatcher = (message: string) => boolean;

const rejectedSelector = (
  field: "decoder" | "decoders" | "annotations" | "input_format",
  producerMessage: string,
  recovery: string,
): SigrokSelectorRejection => ({
  path: [field],
  reason: "invalid_value",
  message: `sigrok-cli rejected the ${field} selector: ${producerMessage} ${recovery}`,
});

const DECODE_RECOVERY =
  "Use inspect_signal_decoders to list installed decoder IDs, or pass a decoder ID to show its options and annotation classes.";
const HELP_RECOVERY =
  "Omit decoder to list installed decoder IDs, optionally filtered by query, then request help for one of those IDs.";
const CHANNEL_RECOVERY =
  "Set each decoder channel target to a channel present in the recording; inspect_signal_decoders shows the selected decoder's channel IDs.";
const INPUT_FORMAT_RECOVERY =
  "Use a supported sigrok input format name, or omit input_format to let sigrok-cli autodetect the recording.";
const INPUT_OPTION_RECOVERY =
  "Use options supported by the selected sigrok input format, or remove the rejected option.";

const unknownDecoderRefusal = (
  hasDiagnostic: SigrokDiagnosticMatcher,
  id: string,
): string | undefined => {
  const producerMessage = `Failed to load protocol decoder ${id}.`;
  return id !== "" &&
    hasDiagnostic(producerMessage) &&
    hasDiagnostic(
      `srd: ModuleNotFoundError: Failed to load decoder ${id}: import by name failed: No module named '${id}'`,
    )
    ? producerMessage
    : undefined;
};

const missingSelectedChannelRefusal = (
  hasDiagnostic: SigrokDiagnosticMatcher,
  decoders: string,
): string | undefined => {
  const selectedValues = new Set<string>();
  for (const decoder of decoders.split(",")) {
    for (const assignment of decoder.split(":").slice(1)) {
      const separator = assignment.indexOf("=");
      if (separator < 0 && assignment !== "") {
        const producerMessage = `Channel name for "${assignment}" missing.`;
        if (hasDiagnostic(`cli: ${producerMessage}`)) return producerMessage;
      }
      if (separator > 0) selectedValues.add(assignment.slice(separator + 1));
    }
  }
  for (const channel of selectedValues) {
    const producerMessage = `No channel with name "${channel}" found.`;
    if (hasDiagnostic(`cli: ${producerMessage}`)) return producerMessage;
  }
  return undefined;
};

const decoderOptionRefusal = (
  stderr: string,
  hasDiagnostic: SigrokDiagnosticMatcher,
  decoders: string,
): string | undefined => {
  for (const decoder of decoders.split(",")) {
    for (const assignment of decoder.split(":").slice(1)) {
      const separator = assignment.indexOf("=");
      const key = separator < 0 ? assignment : assignment.slice(0, separator);
      if (key === "") continue;
      const unknown = `Unknown option or channel '${key}'`;
      if (hasDiagnostic(unknown)) return unknown;
      if (separator < 0) continue;
      const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const invalidValue = new RegExp(
        `(?:^|\\n)(Protocol decoder '[^'\\n]+' option '${escapedKey}' requires a (?:float )?number\\.)(?:\\n|$)`,
      ).exec(stderr)?.[1];
      if (invalidValue !== undefined) return invalidValue;
    }
  }
  return undefined;
};

export const parseSigrokSelectorRejection = (
  stderr: string,
  selection: SigrokSelection,
): SigrokSelectorRejection | undefined => {
  const hasDiagnostic: SigrokDiagnosticMatcher = (message) =>
    stderr === message ||
    stderr.startsWith(`${message}\n`) ||
    stderr.endsWith(`\n${message}`) ||
    stderr.includes(`\n${message}\n`);
  if ("decoder" in selection) {
    const refusal =
      selection.decoder === null
        ? undefined
        : unknownDecoderRefusal(hasDiagnostic, selection.decoder);
    return refusal === undefined
      ? undefined
      : rejectedSelector("decoder", refusal, HELP_RECOVERY);
  }
  const [inputFormat = "", ...inputOptions] =
    selection.input_format?.split(":") ?? [];
  const inputFormatRefusal = `Error: unknown input module '${inputFormat}'.`;
  if (inputFormat !== "" && hasDiagnostic(`cli: ${inputFormatRefusal}`))
    return rejectedSelector(
      "input_format",
      inputFormatRefusal,
      INPUT_FORMAT_RECOVERY,
    );
  for (const option of inputOptions) {
    const key = option.split("=", 1)[0] ?? "";
    const producerMessage = `Unknown keyword: ${key}.`;
    if (key !== "" && hasDiagnostic(producerMessage))
      return rejectedSelector(
        "input_format",
        producerMessage,
        INPUT_OPTION_RECOVERY,
      );
  }
  for (const entry of selection.decoders.split(",")) {
    const refusal = unknownDecoderRefusal(
      hasDiagnostic,
      entry.split(":")[0] ?? "",
    );
    if (refusal !== undefined)
      return rejectedSelector("decoders", refusal, DECODE_RECOVERY);
  }
  const optionRefusal = decoderOptionRefusal(
    stderr,
    hasDiagnostic,
    selection.decoders,
  );
  if (optionRefusal !== undefined)
    return rejectedSelector("decoders", optionRefusal, DECODE_RECOVERY);
  const missingChannel = missingSelectedChannelRefusal(
    hasDiagnostic,
    selection.decoders,
  );
  if (missingChannel !== undefined)
    return rejectedSelector("decoders", missingChannel, CHANNEL_RECOVERY);
  for (const entry of selection.annotations?.split(",") ?? []) {
    const [decoder = "", classes, ...rest] = entry.split("=");
    if (decoder === "") continue;
    for (const producerMessage of [
      `Protocol decoder '${decoder}' not found.`,
      `Protocol decoder '${decoder}' has no annotations.`,
    ])
      if (hasDiagnostic(producerMessage))
        return rejectedSelector(
          "annotations",
          producerMessage,
          DECODE_RECOVERY,
        );
    if (classes === undefined || rest.length > 0) continue;
    for (const annotation of classes.split(":")) {
      const producerMessage = `Annotation '${annotation}' not found for protocol decoder '${decoder}'.`;
      if (annotation !== "" && hasDiagnostic(producerMessage))
        return rejectedSelector(
          "annotations",
          producerMessage,
          DECODE_RECOVERY,
        );
    }
  }
  return undefined;
};
