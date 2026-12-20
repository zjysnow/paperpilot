import { areEquivalentLocalPaths, joinLocalPath } from "../../utils/localPath";
import { REPLICATION_CONDA_PREFIX } from "../../utils/replicationEnvironmentConfig";
import { getRuntimePlatformInfo } from "../../utils/runtimePlatform";

export type PaperReplicationCommandKind =
  "conda_setup" | "data_validation" | "smoke_test" | "experiment";

export type PaperReplicationReceiptInput = {
  projectDirectory: string;
  runId: string;
  sequence: number;
  timestamp: string;
  durationMs: number;
  command: string;
  cwd?: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  gitRevision?: string;
  dataFingerprint?: string;
};

type IOUtilsLike = {
  makeDirectory?: (
    path: string,
    options?: { createAncestors?: boolean; ignoreExisting?: boolean },
  ) => Promise<void>;
  write?: (
    path: string,
    data: Uint8Array,
    options?: { tmpPath?: string },
  ) => Promise<void>;
};

function redactOutput(value: string, projectDirectory: string): string {
  return value
    .replace(
      new RegExp(projectDirectory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
      ".",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(
      /\b(api[_-]?key|token|secret|password|authorization)\s*([:=])\s*([^\s,;]+)/gi,
      "$1$2[REDACTED]",
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g,
      "[REDACTED]",
    )
    .slice(0, 4000);
}

function parseStructuredResult(
  stdout: string,
  projectDirectory: string,
): Record<string, unknown> | null {
  const line = stdout
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("PAPERPILOT_RESULT_JSON="));
  if (!line) return null;
  try {
    const parsed: unknown = JSON.parse(
      line.slice("PAPERPILOT_RESULT_JSON=".length),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const result = parsed as Record<string, unknown>;
    if (result.schemaVersion !== 1) return null;
    const metrics =
      result.metrics && typeof result.metrics === "object"
        ? Object.fromEntries(
            Object.entries(result.metrics as Record<string, unknown>).filter(
              ([, value]) =>
                (typeof value === "number" && Number.isFinite(value)) ||
                typeof value === "string",
            ),
          )
        : undefined;
    const safeMetrics = metrics
      ? Object.fromEntries(
          Object.entries(metrics).map(([name, value]) => [
            redactOutput(name, projectDirectory),
            typeof value === "string"
              ? redactOutput(value, projectDirectory)
              : value,
          ]),
        )
      : undefined;
    const artifacts = Array.isArray(result.artifacts)
      ? result.artifacts.filter(
          (artifact): artifact is string => typeof artifact === "string",
        )
      : undefined;
    return {
      schemaVersion: 1,
      ...(typeof result.seed === "number" && Number.isFinite(result.seed)
        ? { seed: result.seed }
        : {}),
      ...(safeMetrics ? { metrics: safeMetrics } : {}),
      ...(artifacts
        ? {
            artifacts: artifacts.map((artifact) =>
              redactOutput(artifact, projectDirectory),
            ),
          }
        : {}),
      ...(typeof result.dataFingerprint === "string"
        ? {
            dataFingerprint: redactOutput(
              result.dataFingerprint,
              projectDirectory,
            ),
          }
        : {}),
      ...(typeof result.datasetVersion === "string"
        ? {
            datasetVersion: redactOutput(
              result.datasetVersion,
              projectDirectory,
            ),
          }
        : {}),
      ...(typeof result.configuration === "string"
        ? {
            configuration: redactOutput(result.configuration, projectDirectory),
          }
        : {}),
      ...(typeof result.pythonVersion === "string"
        ? {
            pythonVersion: redactOutput(result.pythonVersion, projectDirectory),
          }
        : {}),
      ...(typeof result.hardware === "string"
        ? { hardware: redactOutput(result.hardware, projectDirectory) }
        : {}),
    };
  } catch {
    return null;
  }
}

export function classifyPaperReplicationCommand(
  command: string,
): PaperReplicationCommandKind | null {
  if (/^\s*conda(?:\.exe)?\s+env\s+(?:create|update)\b/i.test(command)) {
    return "conda_setup";
  }
  if (/^\s*git(?:\s|$)/i.test(command)) return null;
  if (/\b(?:train|run[_ -]?experiment|evaluate|eval)\b/i.test(command)) {
    return "experiment";
  }
  if (/\b(?:validate[_ -]?data|data[_ -]?check)\b/i.test(command)) {
    return "data_validation";
  }
  if (/\b(?:smoke[_ -]?test|preflight)\b/i.test(command)) {
    return "smoke_test";
  }
  return null;
}

export async function writePaperReplicationCommandReceipt(
  input: PaperReplicationReceiptInput,
  kind: PaperReplicationCommandKind,
): Promise<string> {
  const io = (globalThis as typeof globalThis & { IOUtils?: IOUtilsLike })
    .IOUtils;
  if (!io?.makeDirectory || !io.write) {
    throw new Error("Zotero file I/O cannot write experiment receipts");
  }

  const receiptDirectory = joinLocalPath(
    input.projectDirectory,
    "docs",
    "experiment-receipts",
  );
  await io.makeDirectory(receiptDirectory, {
    createAncestors: true,
    ignoreExisting: true,
  });

  const receiptPath = joinLocalPath(
    receiptDirectory,
    `command-${input.runId.replace(/[^A-Za-z0-9_-]/g, "_")}-${input.sequence}.json`,
  );
  const structuredResult = parseStructuredResult(
    input.stdout,
    input.projectDirectory,
  );
  const fingerprintMatch = input.stdout.match(
    /(?:^|\n)PAPERPILOT_DATA_FINGERPRINT=(\S+)/,
  );
  const stdout = redactOutput(input.stdout, input.projectDirectory);
  const stderr = redactOutput(input.stderr, input.projectDirectory);
  const receipt = {
    schemaVersion: 1,
    runId: input.runId,
    kind,
    timestamp: input.timestamp,
    durationMs: Math.max(0, Math.floor(input.durationMs)),
    cwd:
      input.cwd && areEquivalentLocalPaths(input.cwd, input.projectDirectory)
        ? "."
        : redactOutput(
            input.cwd || input.projectDirectory,
            input.projectDirectory,
          ),
    command: redactOutput(input.command, input.projectDirectory),
    exitCode: input.exitCode,
    environment: {
      manager: "conda",
      prefix: REPLICATION_CONDA_PREFIX,
      platform: getRuntimePlatformInfo().label,
    },
    ...(input.gitRevision ? { gitRevision: input.gitRevision } : {}),
    ...(input.dataFingerprint
      ? {
          dataFingerprint: redactOutput(
            input.dataFingerprint,
            input.projectDirectory,
          ),
        }
      : fingerprintMatch
        ? { dataFingerprint: fingerprintMatch[1] }
        : {}),
    ...(structuredResult ? { result: structuredResult } : {}),
    stdout,
    stderr,
  };
  await io.write(
    receiptPath,
    new TextEncoder().encode(`${JSON.stringify(receipt, null, 2)}\n`),
    { tmpPath: `${receiptPath}.tmp` },
  );
  return receiptPath;
}
