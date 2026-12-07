import { version as addonVersion } from "../../package.json";
import type { MineruMcpTier } from "./mineruConfig";

const MCP_PROTOCOL_VERSION = "2025-06-18";
const MINERU_TOOL_NAME = "parse_document";

type JsonRpcMessage = {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string };
};

type SubprocessStream = {
  close: () => Promise<void> | void;
  readString: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
};

type SubprocessProcess = {
  stdin?: SubprocessStream;
  stdout?: Pick<SubprocessStream, "readString">;
  stderr?: Pick<SubprocessStream, "readString">;
  wait: () => Promise<{ exitCode: number }>;
  kill: () => void;
};

type SubprocessApi = {
  call: (options: {
    command: string;
    arguments: string[];
    stdin: "pipe";
    stdout: "pipe";
    stderr: "pipe";
  }) => Promise<SubprocessProcess>;
};

type ChromeUtilsApi = {
  importESModule?: (uri: string) => { Subprocess?: SubprocessApi };
  import?: (uri: string) => { Subprocess?: SubprocessApi };
};

type MineruMcpPaths = {
  python: string;
  server: string;
};

function getMineruMcpPaths(): MineruMcpPaths {
  const Components = (
    globalThis as typeof globalThis & {
      Components?: {
        classes?: Record<
          string,
          {
            getService?: (iface: unknown) => {
              get?: (key: string, iface: unknown) => { path?: string };
            };
          }
        >;
        interfaces?: Record<string, unknown>;
      };
    }
  ).Components;
  const home = Components?.classes?.["@mozilla.org/file/directory_service;1"]
    ?.getService?.(Components.interfaces?.nsIProperties)
    ?.get?.("Home", Components.interfaces?.nsIFile)?.path;
  if (!home) {
    throw new Error("Could not locate the user home directory for MinerU.");
  }

  const separator = home.includes("\\") ? "\\" : "/";
  const root = `${home}${separator}.mineru`;
  const pythonDirectory = separator === "\\" ? "Scripts" : "bin";
  const pythonName = separator === "\\" ? "python.exe" : "python";
  return {
    python: `${root}${separator}${pythonDirectory}${separator}${pythonName}`,
    server: `${root}${separator}scripts${separator}mineru_mcp_server.py`,
  };
}

function getSubprocess(): SubprocessApi {
  const chromeUtils = (
    globalThis as typeof globalThis & {
      ChromeUtils?: ChromeUtilsApi;
    }
  ).ChromeUtils;
  let subprocess: SubprocessApi | undefined;
  try {
    subprocess = chromeUtils?.importESModule?.(
      "resource://gre/modules/Subprocess.sys.mjs",
    )?.Subprocess;
  } catch {
    // Older Zotero versions expose the same API as a JSM.
  }
  if (!subprocess) {
    try {
      subprocess = chromeUtils?.import?.(
        "resource://gre/modules/Subprocess.jsm",
      )?.Subprocess;
    } catch {
      // Report a single actionable error below.
    }
  }
  if (!subprocess?.call) {
    throw new Error(
      "Zotero process I/O is unavailable for the MinerU MCP server.",
    );
  }
  return subprocess;
}

function buildMessage(
  id: number,
  method: string,
  params: Record<string, unknown>,
): JsonRpcMessage {
  return { jsonrpc: "2.0", id, method, params };
}

function createMineruMcpMessages(
  method: "tools/list" | "tools/call",
  argumentsValue?: Record<string, unknown>,
): JsonRpcMessage[] {
  return [
    buildMessage(1, "initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "paperpilot", version: addonVersion },
    }),
    {
      jsonrpc: "2.0",
      method: "notifications/initialized",
      params: {},
    },
    buildMessage(
      2,
      method,
      method === "tools/call"
        ? { name: MINERU_TOOL_NAME, arguments: argumentsValue || {} }
        : {},
    ),
  ];
}

export function buildMineruMcpRequests(
  method: "tools/list" | "tools/call",
  argumentsValue?: Record<string, unknown>,
): string {
  return `${createMineruMcpMessages(method, argumentsValue)
    .map((message) => JSON.stringify(message))
    .join("\n")}\n`;
}

function parseResponseMessage(line: string): JsonRpcMessage {
  try {
    return JSON.parse(line) as JsonRpcMessage;
  } catch (error) {
    throw new Error("MinerU MCP server returned invalid JSON-RPC output.", {
      cause: error,
    });
  }
}

async function writeMessage(
  stream: SubprocessStream,
  message: JsonRpcMessage,
): Promise<void> {
  await stream.write(`${JSON.stringify(message)}\n`);
}

async function readResponseById(
  stream: Pick<SubprocessStream, "readString">,
  id: number,
  pendingMessages: JsonRpcMessage[],
): Promise<JsonRpcMessage> {
  let outputBuffer = "";
  while (true) {
    const pendingIndex = pendingMessages.findIndex(
      (message) => message.id === id,
    );
    if (pendingIndex >= 0) {
      const [message] = pendingMessages.splice(pendingIndex, 1);
      if (message.error) {
        throw new Error(
          `MinerU MCP request failed: ${message.error.message || "unknown server error"}`,
        );
      }
      return message;
    }

    const chunk = await stream.readString();
    if (!chunk) {
      throw new Error("MinerU MCP server closed before returning a response.");
    }
    outputBuffer += chunk;
    const lines = outputBuffer.split(/\r?\n/);
    outputBuffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = parseResponseMessage(line);
      if (message.id !== undefined) pendingMessages.push(message);
    }
  }
}

function readResultText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return content
    .map((entry) => {
      if (!entry || typeof entry !== "object") return "";
      const item = entry as { type?: unknown; text?: unknown };
      return item.type === "text" && typeof item.text === "string"
        ? item.text
        : "";
    })
    .filter(Boolean)
    .join("\n");
}

async function readAll(
  stream: Pick<SubprocessStream, "readString"> | undefined,
): Promise<string> {
  if (!stream) return "";
  let output = "";
  let chunk: string | null;
  while ((chunk = await stream.readString())) output += chunk;
  return output;
}

async function callMineruMcp(
  method: "tools/list" | "tools/call",
  argumentsValue?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<JsonRpcMessage> {
  if (signal?.aborted) throw new MineruMcpCancelledError();
  const paths = getMineruMcpPaths();
  const process = await getSubprocess().call({
    command: paths.python,
    arguments: [paths.server],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const onAbort = () => {
    process.kill();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();

  try {
    if (!process.stdin) {
      throw new Error("Could not open input for the MinerU MCP server.");
    }
    if (!process.stdout) {
      throw new Error("Could not read output from the MinerU MCP server.");
    }
    const errorPromise = readAll(process.stderr);
    const messages = createMineruMcpMessages(method, argumentsValue);
    const pendingMessages: JsonRpcMessage[] = [];
    await writeMessage(process.stdin, messages[0]);
    await readResponseById(process.stdout, 1, pendingMessages);
    await writeMessage(process.stdin, messages[1]);
    await writeMessage(process.stdin, messages[2]);
    const response = await readResponseById(process.stdout, 2, pendingMessages);
    await process.stdin.close();
    const [errorOutput, { exitCode }] = await Promise.all([
      errorPromise,
      process.wait(),
    ]);
    if (signal?.aborted) throw new MineruMcpCancelledError();
    if (exitCode !== 0) {
      throw new Error(
        `MinerU MCP server exited with code ${exitCode}.${errorOutput.trim() ? ` ${errorOutput.trim().slice(-2000)}` : ""}`,
      );
    }
    return response;
  } catch (error) {
    if (signal?.aborted) throw new MineruMcpCancelledError();
    try {
      process.kill();
    } catch {
      // The process may already have exited.
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export class MineruMcpCancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "MineruMcpCancelledError";
  }
}

export async function parseDocumentWithMineruMcp(
  filePath: string,
  tier: MineruMcpTier,
  signal?: AbortSignal,
): Promise<string> {
  const response = await callMineruMcp(
    "tools/call",
    { file_path: filePath, tier },
    signal,
  );
  const result = response.result as { isError?: boolean } | undefined;
  if (result?.isError) {
    throw new Error(
      readResultText(result) || "MinerU document parsing failed.",
    );
  }
  const markdown = readResultText(result);
  if (!markdown.trim()) {
    throw new Error("MinerU MCP returned no Markdown for the document.");
  }
  return markdown;
}

export async function testMineruMcpConnection(): Promise<void> {
  const response = await callMineruMcp("tools/list");
  const tools = (response.result as { tools?: unknown } | undefined)?.tools;
  if (
    !Array.isArray(tools) ||
    !tools.some(
      (tool) =>
        Boolean(tool) &&
        typeof tool === "object" &&
        (tool as { name?: unknown }).name === MINERU_TOOL_NAME,
    )
  ) {
    throw new Error(
      `The configured MinerU MCP server does not expose ${MINERU_TOOL_NAME}.`,
    );
  }
}
