import { joinLocalPath, areEquivalentLocalPaths } from "./localPath";
import { getRuntimePlatformInfo } from "./runtimePlatform";

export const REPLICATION_CONDA_PREFIX = ".paperpilot/conda";
export const REPLICATION_CONDA_MANIFEST = "environment.yml";

export type ReplicationCondaPaths = {
  prefix: string;
  pythonExecutable: string;
  manifest: string;
};

type IOUtilsLike = {
  exists?: (path: string) => Promise<boolean>;
};

export function getReplicationCondaPaths(
  projectDirectory: string,
): ReplicationCondaPaths {
  const prefix = joinLocalPath(projectDirectory, REPLICATION_CONDA_PREFIX);
  const pythonExecutable =
    getRuntimePlatformInfo().platform === "windows"
      ? joinLocalPath(prefix, "python.exe")
      : joinLocalPath(prefix, "bin", "python");
  return {
    prefix,
    pythonExecutable,
    manifest: joinLocalPath(projectDirectory, REPLICATION_CONDA_MANIFEST),
  };
}

export function buildReplicationCondaCreateCommand(): string {
  return (
    `conda env create --yes --prefix "${REPLICATION_CONDA_PREFIX}" ` +
    `--file "${REPLICATION_CONDA_MANIFEST}"`
  );
}

export function buildReplicationCondaUpdateCommand(): string {
  return (
    `conda env update --yes --prune --prefix "${REPLICATION_CONDA_PREFIX}" ` +
    `--file "${REPLICATION_CONDA_MANIFEST}"`
  );
}

function parseCommandWords(command: string): string[] | null {
  if (/[;&|<>`$]/.test(command)) return null;
  const words: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(command))) {
    words.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return words;
}

function isExpectedProjectPath(
  value: string,
  relativePath: string,
  absolutePath: string,
): boolean {
  const normalized = value.replace(/\\/g, "/").replace(/^\.\//, "");
  return (
    normalized === relativePath || areEquivalentLocalPaths(value, absolutePath)
  );
}

/**
 * Accept only a Conda create/update command that targets this project's local
 * prefix and manifest. This prevents a model from silently using a named,
 * shared, or otherwise unrelated Conda environment.
 */
export function isReplicationCondaSetupCommand(
  command: string,
  cwd: string | undefined,
  projectDirectory: string,
): boolean {
  if (!cwd || !areEquivalentLocalPaths(cwd, projectDirectory)) return false;
  const words = parseCommandWords(command.trim());
  if (!words || words.length < 5) return false;
  if (!/^conda(?:\.exe)?$/i.test(words[0])) return false;
  if (
    words[1]?.toLowerCase() !== "env" ||
    !["create", "update"].includes(words[2]?.toLowerCase() || "")
  ) {
    return false;
  }

  let prefix = "";
  let manifest = "";
  let confirmed = false;
  for (let index = 3; index < words.length; index += 1) {
    const word = words[index];
    if (word === "--yes" || word === "-y") {
      confirmed = true;
      continue;
    }
    if (word === "--prune" || word === "--quiet" || word === "-q") continue;
    const [option, inlineValue] = word.includes("=")
      ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)]
      : [word, ""];
    if (option === "--prefix" || option === "-p") {
      prefix = inlineValue || words[++index] || "";
      continue;
    }
    if (option === "--file" || option === "-f") {
      manifest = inlineValue || words[++index] || "";
      continue;
    }
  }
  if (!confirmed || !prefix || !manifest) return false;

  const expected = getReplicationCondaPaths(projectDirectory);
  return (
    isExpectedProjectPath(prefix, REPLICATION_CONDA_PREFIX, expected.prefix) &&
    isExpectedProjectPath(
      manifest,
      REPLICATION_CONDA_MANIFEST,
      expected.manifest,
    )
  );
}

export async function isReplicationCondaEnvironmentReady(
  projectDirectory: string,
): Promise<boolean> {
  const io = (globalThis as typeof globalThis & { IOUtils?: IOUtilsLike })
    .IOUtils;
  const executable =
    getReplicationCondaPaths(projectDirectory).pythonExecutable;
  if (!io?.exists) return false;
  try {
    return Boolean(await io.exists(executable));
  } catch {
    return false;
  }
}

function isPythonExecutable(value: string): boolean {
  const unquoted = value.replace(/^["']|["']$/g, "");
  const basename = unquoted.split(/[\\/]/).pop() || unquoted;
  return /^(?:python(?:\d+(?:\.\d+)*)?|py)(?:\.exe)?$/i.test(basename);
}

function getPythonToolModule(value: string): "pip" | "pytest" | undefined {
  const unquoted = value.replace(/^["']|["']$/g, "");
  const basename = (unquoted.split(/[\\/]/).pop() || unquoted).toLowerCase();
  if (/^(?:pip|pip3)(?:\.exe)?$/.test(basename)) return "pip";
  if (/^pytest(?:\.exe)?$/.test(basename)) return "pytest";
  return undefined;
}

const PYTHON_COMMAND_START =
  /(^|(?:&&|\|\||;|\|)\s*)((?:(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*)(?:(?:env|command)\s+(?:(?:-[^\s]+\s+)|(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+))*)?(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s;&|]+))(?=\s|$)/gi;

export function containsPythonCommand(command: string): boolean {
  PYTHON_COMMAND_START.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PYTHON_COMMAND_START.exec(command))) {
    const invocation = match[2] || "";
    const token = invocation.match(/"[^"]*"|'[^']*'|[^\s]+$/)?.[0] || "";
    if (isPythonExecutable(token) || getPythonToolModule(token) !== undefined) {
      return true;
    }
  }
  return false;
}

export function rewritePythonCommandForReplication(
  command: string,
  pythonExecutable: string,
): string {
  if (!pythonExecutable.trim()) return command;
  const quotedExecutable = `"${pythonExecutable.replace(/"/g, '\\"')}"`;
  PYTHON_COMMAND_START.lastIndex = 0;
  return command.replace(PYTHON_COMMAND_START, (match, prefix: string) => {
    const prefixIndex = match.indexOf(prefix) + prefix.length;
    const invocation = match.slice(prefixIndex);
    const token = invocation.match(/"[^"]*"|'[^']*'|[^\s]+$/)?.[0] || "";
    if (isPythonExecutable(token)) {
      return `${prefix}${invocation.slice(0, -token.length)}${quotedExecutable}`;
    }
    const module = getPythonToolModule(token);
    if (!module) return match;
    return `${prefix}${invocation.slice(0, -token.length)}${quotedExecutable} -m ${module}`;
  });
}
