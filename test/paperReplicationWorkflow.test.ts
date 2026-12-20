import { strict as assert } from "node:assert";
import { AgentRuntime } from "../src/agent/runtime";
import { AgentToolRegistry } from "../src/agent/tools/registry";
import { setUserSkills } from "../src/agent/skills";
import { parseSkill } from "../src/agent/skills/skillLoader";
import { getReplicationCondaPaths } from "../src/utils/replicationEnvironmentConfig";
import type { AgentModelAdapter } from "../src/agent/model/adapter";
import type {
  AgentModelCapabilities,
  AgentModelStep,
  AgentRuntimeRequest,
  AgentToolDefinition,
} from "../src/agent/types";

const capabilities: AgentModelCapabilities = {
  streaming: false,
  toolCalls: true,
  contentInputs: { images: false, pdfDocuments: false, nativeFiles: false },
  fileInputs: false,
  reasoning: false,
};

const preferences = new Map<string, unknown>();
const projectDirectory = "/workspace/Paper Workspace";
const replicationState = JSON.stringify({
  schemaVersion: 2,
  paper: { title: "Paper Workspace" },
  objective: { mode: "replicate", target: "reported accuracy" },
  phase: "awaiting_data",
  environment: {
    manager: "conda",
    prefix: ".paperpilot/conda",
    manifest: "environment.yml",
  },
  data: { status: "not_ready" },
  nextAction: "Place data in the documented directory.",
});
let condaEnvironmentReady = false;
let condaPythonExecutable = "";
let receiptFiles: Array<{ path: string; content: string }> = [];
let originalZotero: unknown;
let originalIOUtils: unknown;

function request(
  userText = "Please reproduce this paper in my workspace.",
): AgentRuntimeRequest {
  return {
    conversationKey: 99,
    mode: "agent",
    userText,
    model: "local-test",
    providerProtocol: "openai_chat_compat",
    apiBase: "http://localhost:11434/v1",
    item: {
      getField: (field: string) =>
        field === "shortTitle" ? "Paper Workspace" : "",
    } as Zotero.Item,
  };
}

function adapter(steps: AgentModelStep[]): AgentModelAdapter {
  return {
    getCapabilities: () => capabilities,
    supportsTools: () => true,
    runStep: async () => {
      const step = steps.shift();
      if (!step) throw new Error("Unexpected extra model step");
      return step;
    },
  };
}

describe("paper replication project writes", function () {
  beforeEach(function () {
    originalZotero = (globalThis as Record<string, unknown>).Zotero;
    originalIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    condaEnvironmentReady = false;
    receiptFiles = [];
    preferences.clear();
    (globalThis as Record<string, unknown>).Zotero = {
      isWin: process.platform === "win32",
      isMac: process.platform === "darwin",
      DB: {
        async queryAsync() {
          return [];
        },
        async executeTransaction(callback: () => Promise<void>) {
          await callback();
        },
      },
      Prefs: {
        get: (key: string) => preferences.get(key),
        set: (key: string, value: unknown) => preferences.set(key, value),
      },
    };
    condaPythonExecutable =
      getReplicationCondaPaths(projectDirectory).pythonExecutable;
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: async (path: string) =>
        condaEnvironmentReady && path === condaPythonExecutable,
      makeDirectory: async () => undefined,
      write: async (path: string, bytes: Uint8Array) => {
        receiptFiles.push({
          path,
          content: new TextDecoder().decode(bytes),
        });
      },
    };
    (globalThis as Record<string, unknown>).ztoolkit = {
      log: () => undefined,
    };
    preferences.set(
      "extensions.zotero.paperpilot.workspaceDirectory",
      "/workspace",
    );
    setUserSkills([
      parseSkill(`---
id: paper-replication
description: test
version: 1
contexts: single-paper
activation: both
match: /reproduce|ready|continue|复现/i
---
test`),
    ]);
  });

  afterEach(function () {
    if (originalZotero === undefined) {
      delete (globalThis as Record<string, unknown>).Zotero;
    } else {
      (globalThis as Record<string, unknown>).Zotero = originalZotero;
    }
    if (originalIOUtils === undefined) {
      delete (globalThis as Record<string, unknown>).IOUtils;
    } else {
      (globalThis as Record<string, unknown>).IOUtils = originalIOUtils;
    }
  });

  it("corrects a local model that finishes without writing project files", async function () {
    const writes: string[] = [];
    const commands: Array<{ command: string; cwd?: string }> = [];
    const fileTool: AgentToolDefinition<{
      action: string;
      filePath: string;
      content: string;
    }> = {
      spec: {
        name: "file_io",
        description: "write files",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({ ok: true, value: value as never }),
      execute: async (input) => {
        writes.push(input.filePath);
        return {
          action: input.action,
          filePath: input.filePath,
          ...(input.action === "read" ? { text: replicationState } : {}),
        };
      },
    };
    const registry = new AgentToolRegistry();
    registry.register(fileTool);
    registry.register({
      spec: {
        name: "run_command",
        description: "run command",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({
        ok: true,
        value: value as { command: string; cwd?: string; timeoutMs?: number },
      }),
      execute: async (input) => {
        commands.push({ command: input.command, cwd: input.cwd });
        if (input.command.includes("conda env create")) {
          condaEnvironmentReady = true;
        }
        return input.command.includes("find")
          ? {
              exitCode: 128,
              stderr:
                "fatal: not a git repository (or any of the parent directories): .git",
            }
          : { exitCode: 0 };
      },
    });

    const makeToolCallStep = (
      calls: Array<{
        id: string;
        name: string;
        arguments: Record<string, unknown>;
      }>,
    ): AgentModelStep => ({
      kind: "tool_calls",
      calls,
      assistantMessage: {
        role: "assistant",
        content: "",
        tool_calls: calls,
      },
    });
    const runtime = new AgentRuntime({
      registry,
      adapterFactory: () =>
        adapter([
          { kind: "final", text: "I created the project." },
          makeToolCallStep([
            {
              id: "inspect-project",
              name: "run_command",
              arguments: {
                command:
                  'find "/workspace/Paper Workspace" -maxdepth 2 -print && git -C "/workspace/Paper Workspace" status --short 2>&1 || true',
              },
            },
            {
              id: "write-state",
              name: "file_io",
              arguments: {
                action: "write",
                filePath: `${projectDirectory}/paperpilot-replication.json`,
                content: replicationState,
              },
            },
            {
              id: "write-conda-manifest",
              name: "file_io",
              arguments: {
                action: "write",
                filePath: `${projectDirectory}/environment.yml`,
                content:
                  "name: paper-workspace\nchannels: [conda-forge]\ndependencies:\n  - python=3.12\n",
              },
            },
            {
              id: "write-project",
              name: "file_io",
              arguments: {
                action: "write",
                filePath: `${projectDirectory}/src/main.py`,
                content: "def main():\n    pass\n",
              },
            },
            {
              id: "write-smoke-test",
              name: "file_io",
              arguments: {
                action: "write",
                filePath: `${projectDirectory}/scripts/smoke_test.py`,
                content: "def main():\n    pass\n",
              },
            },
            {
              id: "create-conda-env",
              name: "run_command",
              arguments: {
                command:
                  'conda env create --yes --prefix ".paperpilot/conda" --file "environment.yml"',
                cwd: projectDirectory,
                timeoutMs: 300000,
              },
            },
          ]),
          makeToolCallStep([
            {
              id: "smoke-test",
              name: "run_command",
              arguments: {
                command: "python scripts/smoke_test.py",
                cwd: projectDirectory,
                timeoutMs: 120000,
              },
            },
            {
              id: "commit-project",
              name: "run_command",
              arguments: {
                command:
                  "git init && git add src/main.py scripts/smoke_test.py environment.yml paperpilot-replication.json && git commit -m 'Initial paper replication'",
                cwd: projectDirectory,
              },
            },
          ]),
          { kind: "final", text: "Project prepared." },
        ]),
    });

    let approvalRequested = false;
    const requestedActions: string[] = [];
    const result = await runtime.runTurn({
      request: request(),
      onEvent: (event) => {
        if (event.type !== "confirmation_required") return;
        requestedActions.push(event.action.toolName);
        if (
          event.action.toolName === "paper_replication_workspace" ||
          event.action.toolName === "paper_replication_conda_setup" ||
          event.action.toolName === "paper_replication_experiment"
        ) {
          if (event.action.toolName === "paper_replication_workspace") {
            approvalRequested = true;
            preferences.set(
              "extensions.zotero.paperpilot.agentApprovalMode",
              "allow_all",
            );
          }
          runtime.resolveConfirmation(event.requestId, true);
        }
      },
    });

    assert.equal(result.kind, "completed");
    assert.equal(result.text, "Project prepared.");
    assert.equal(approvalRequested, true);
    assert.deepEqual(writes, [
      `${projectDirectory}/paperpilot-replication.json`,
      `${projectDirectory}/environment.yml`,
      `${projectDirectory}/src/main.py`,
      `${projectDirectory}/scripts/smoke_test.py`,
    ]);
    assert.deepEqual(
      commands.map(({ command }) => command),
      [
        'find "/workspace/Paper Workspace" -maxdepth 2 -print && git -C "/workspace/Paper Workspace" status --short 2>&1 || true',
        'conda env create --yes --prefix ".paperpilot/conda" --file "environment.yml"',
        `"${condaPythonExecutable}" scripts/smoke_test.py`,
        "git init && git add src/main.py scripts/smoke_test.py environment.yml paperpilot-replication.json && git commit -m 'Initial paper replication'",
      ],
    );
    assert.ok(
      requestedActions.includes("paper_replication_conda_setup"),
      "Conda environment creation requires its own approval",
    );
    assert.ok(
      requestedActions.includes("paper_replication_experiment"),
      "the smoke test requires explicit command approval",
    );
    assert.equal(receiptFiles.length, 2);
  });

  it("automatically delegates replication evidence summaries when subagents are enabled", async function () {
    preferences.set("extensions.zotero.paperpilot.enableSubagents", true);
    const writes: string[] = [];
    const registry = new AgentToolRegistry();
    registry.register({
      spec: {
        name: "file_io",
        description: "write files",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({
        ok: true,
        value: value as { action: string; filePath: string; content: string },
      }),
      execute: async (input) => {
        writes.push(input.filePath);
        return { action: input.action, filePath: input.filePath };
      },
    });
    const runtime = new AgentRuntime({
      registry,
      adapterFactory: () =>
        adapter([
          {
            kind: "tool_calls",
            calls: [
              {
                id: "write-before-subtasks",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath: "/workspace/Paper Workspace/src/main.py",
                  content: "print('unexpected')",
                },
              },
            ],
            assistantMessage: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "write-before-subtasks",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath: "/workspace/Paper Workspace/src/main.py",
                    content: "print('unexpected')",
                  },
                },
              ],
            },
          },
          { kind: "final", text: "I need to delegate the analysis first." },
        ]),
    });
    let orchestrationError = "";
    let completedSubagents = 0;
    const result = await runtime.runTurn({
      request: request(),
      onEvent: (event) => {
        if (
          event.type === "confirmation_required" &&
          event.action.toolName === "paper_replication_workspace"
        ) {
          runtime.resolveConfirmation(event.requestId, false);
          return;
        }
        if (
          event.type === "tool_error" &&
          typeof event.error === "string" &&
          event.error.includes("orchestration requires")
        ) {
          orchestrationError = event.error;
        }
        if (event.type === "subagent_completed") {
          completedSubagents += 1;
        }
      },
    });

    assert.equal(result.kind, "completed");
    assert.deepEqual(writes, []);
    assert.equal(completedSubagents, 3);
    assert.equal(orchestrationError, "");
  });

  it("ends safely when project preparation approval is denied", async function () {
    const runtime = new AgentRuntime({
      registry: new AgentToolRegistry(),
      adapterFactory: () =>
        adapter([{ kind: "final", text: "I will prepare the project." }]),
    });

    const result = await runtime.runTurn({
      request: request(),
      onEvent: (event) => {
        if (
          event.type === "confirmation_required" &&
          event.action.toolName === "paper_replication_workspace"
        ) {
          runtime.resolveConfirmation(event.requestId, false);
        }
      },
    });

    assert.equal(result.kind, "completed");
    assert.match(result.text, /cancelled/i);
  });

  it("validates ready data before running an experiment and recording results", async function () {
    condaEnvironmentReady = true;
    const python = `"${condaPythonExecutable}"`;
    const fileCalls: Array<{ action: string; filePath: string }> = [];
    const commands: string[] = [];
    const registry = new AgentToolRegistry();
    registry.register({
      spec: {
        name: "file_io",
        description: "read and write files",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) =>
        ({
          ok: true,
          value: value as {
            action: string;
            filePath: string;
            content?: string;
          },
        }) as const,
      execute: async (input) => {
        fileCalls.push({ action: input.action, filePath: input.filePath });
        return {
          action: input.action,
          filePath: input.filePath,
          ...(input.action === "read" ? { text: replicationState } : {}),
        };
      },
    });
    registry.register({
      spec: {
        name: "run_command",
        description: "run command",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({
        ok: true,
        value: value as {
          command: string;
          cwd?: string;
          timeoutMs?: number;
        },
      }),
      execute: async (input) => {
        commands.push(input.command);
        if (input.command.includes("validate_data")) {
          return {
            exitCode: 0,
            stdout: "PAPERPILOT_DATA_FINGERPRINT=sha256:testdata\n",
          };
        }
        if (input.command.includes("src.train")) {
          return {
            exitCode: 0,
            stdout:
              'PAPERPILOT_RESULT_JSON={"schemaVersion":1,"seed":42,"metrics":{"accuracy":0.91},"artifacts":["outputs/model.bin"]}\n',
          };
        }
        return { exitCode: 0 };
      },
    });
    const runtime = new AgentRuntime({
      registry,
      adapterFactory: () =>
        adapter([
          { kind: "final", text: "I will start the experiment now." },
          {
            kind: "tool_calls",
            calls: [
              {
                id: "read-state",
                name: "file_io",
                arguments: {
                  action: "read",
                  filePath:
                    "/workspace/Paper Workspace/paperpilot-replication.json",
                },
              },
              {
                id: "validate-data",
                name: "run_command",
                arguments: {
                  command: "python scripts/validate_data.py --data data",
                },
              },
              {
                id: "smoke-test",
                name: "run_command",
                arguments: {
                  command: "python scripts/smoke_test.py --data data --limit 8",
                },
              },
              {
                id: "run-experiment",
                name: "run_command",
                arguments: {
                  command: "python -m src.train --config config/default.yaml",
                },
              },
              {
                id: "write-results",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/docs/EXPERIMENT_RESULTS.md",
                  content: "# Experiment results",
                },
              },
              {
                id: "update-state",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/paperpilot-replication.json",
                  content: replicationState.replace(
                    '"awaiting_data"',
                    '"experiment_complete"',
                  ),
                },
              },
              {
                id: "commit-results",
                name: "run_command",
                arguments: {
                  command:
                    "git add docs/EXPERIMENT_RESULTS.md && git commit -m 'Record experiment results'",
                },
              },
            ],
            assistantMessage: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "read-state",
                  name: "file_io",
                  arguments: {
                    action: "read",
                    filePath:
                      "/workspace/Paper Workspace/paperpilot-replication.json",
                  },
                },
                {
                  id: "validate-data",
                  name: "run_command",
                  arguments: {
                    command: "python scripts/validate_data.py --data data",
                  },
                },
                {
                  id: "smoke-test",
                  name: "run_command",
                  arguments: {
                    command:
                      "python scripts/smoke_test.py --data data --limit 8",
                  },
                },
                {
                  id: "run-experiment",
                  name: "run_command",
                  arguments: {
                    command: "python -m src.train --config config/default.yaml",
                  },
                },
                {
                  id: "write-results",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/docs/EXPERIMENT_RESULTS.md",
                    content: "# Experiment results",
                  },
                },
                {
                  id: "update-state",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/paperpilot-replication.json",
                    content: replicationState.replace(
                      '"awaiting_data"',
                      '"experiment_complete"',
                    ),
                  },
                },
                {
                  id: "commit-results",
                  name: "run_command",
                  arguments: {
                    command:
                      "git add docs/EXPERIMENT_RESULTS.md && git commit -m 'Record experiment results'",
                  },
                },
              ],
            },
          },
          { kind: "final", text: "Experiment completed with valid data." },
        ]),
    });

    const result = await runtime.runTurn({
      request: request("My data is ready. Please continue the experiment."),
      onEvent: (event) => {
        if (
          event.type === "confirmation_required" &&
          event.action.toolName === "paper_replication_experiment"
        ) {
          runtime.resolveConfirmation(event.requestId, true);
        }
      },
    });

    assert.equal(result.kind, "completed");
    assert.equal(result.text, "Experiment completed with valid data.");
    assert.deepEqual(fileCalls, [
      {
        action: "read",
        filePath: "/workspace/Paper Workspace/paperpilot-replication.json",
      },
      {
        action: "read",
        filePath: "/workspace/Paper Workspace/paperpilot-replication.json",
      },
      {
        action: "write",
        filePath: "/workspace/Paper Workspace/docs/EXPERIMENT_RESULTS.md",
      },
      {
        action: "write",
        filePath: "/workspace/Paper Workspace/paperpilot-replication.json",
      },
    ]);
    assert.deepEqual(commands, [
      `${python} scripts/validate_data.py --data data`,
      `${python} scripts/smoke_test.py --data data --limit 8`,
      `${python} -m src.train --config config/default.yaml`,
      "git add docs/EXPERIMENT_RESULTS.md && git commit -m 'Record experiment results'",
    ]);
    assert.equal(receiptFiles.length, 3);
    const experimentReceipt = receiptFiles
      .map((file) => JSON.parse(file.content) as Record<string, unknown>)
      .find((receipt) => receipt.kind === "experiment");
    assert.equal(
      (
        (experimentReceipt?.result as { metrics?: Record<string, number> })
          ?.metrics || {}
      ).accuracy,
      0.91,
    );
  });

  it("blocks experiments when a zero-exit validator omits its data fingerprint", async function () {
    condaEnvironmentReady = true;
    const commands: string[] = [];
    const writes: string[] = [];
    const registry = new AgentToolRegistry();
    registry.register({
      spec: {
        name: "file_io",
        description: "read and write files",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) =>
        ({
          ok: true,
          value: value as {
            action: string;
            filePath: string;
            content?: string;
          },
        }) as const,
      execute: async (input) => {
        if (input.action === "write") writes.push(input.filePath);
        return {
          action: input.action,
          filePath: input.filePath,
          ...(input.action === "read" ? { text: replicationState } : {}),
        };
      },
    });
    registry.register({
      spec: {
        name: "run_command",
        description: "run command",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({
        ok: true,
        value: value as {
          command: string;
          cwd?: string;
          timeoutMs?: number;
        },
      }),
      execute: async (input) => {
        commands.push(input.command);
        return {
          exitCode: 0,
          stdout: input.command.includes("validate_data")
            ? "All required files are present.\n"
            : "",
        };
      },
    });
    const runtime = new AgentRuntime({
      registry,
      adapterFactory: () =>
        adapter([
          {
            kind: "tool_calls",
            calls: [
              {
                id: "read-state",
                name: "file_io",
                arguments: {
                  action: "read",
                  filePath:
                    "/workspace/Paper Workspace/paperpilot-replication.json",
                },
              },
              {
                id: "validate-data",
                name: "run_command",
                arguments: {
                  command: "python scripts/validate_data.py --data data",
                },
              },
              {
                id: "blocked-experiment",
                name: "run_command",
                arguments: {
                  command: "python -m src.train --config config/default.yaml",
                },
              },
              {
                id: "write-validation",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
                  content: "# Data validation failed",
                },
              },
              {
                id: "update-state",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/paperpilot-replication.json",
                  content: replicationState.replace(
                    '"awaiting_data"',
                    '"blocked"',
                  ),
                },
              },
            ],
            assistantMessage: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "read-state",
                  name: "file_io",
                  arguments: {
                    action: "read",
                    filePath:
                      "/workspace/Paper Workspace/paperpilot-replication.json",
                  },
                },
                {
                  id: "validate-data",
                  name: "run_command",
                  arguments: {
                    command: "python scripts/validate_data.py --data data",
                  },
                },
                {
                  id: "blocked-experiment",
                  name: "run_command",
                  arguments: {
                    command: "python -m src.train --config config/default.yaml",
                  },
                },
                {
                  id: "write-validation",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
                    content: "# Data validation failed",
                  },
                },
                {
                  id: "update-state",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/paperpilot-replication.json",
                    content: replicationState.replace(
                      '"awaiting_data"',
                      '"blocked"',
                    ),
                  },
                },
              ],
            },
          },
          {
            kind: "final",
            text: "Data validation failed; experiment not run.",
          },
        ]),
    });

    const result = await runtime.runTurn({
      request: request("数据已经准备好，请继续复现实验。"),
    });

    assert.equal(result.kind, "completed");
    assert.equal(result.text, "Data validation failed; experiment not run.");
    assert.deepEqual(commands, [
      `"${condaPythonExecutable}" scripts/validate_data.py --data data`,
    ]);
    assert.deepEqual(writes, [
      "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
      "/workspace/Paper Workspace/paperpilot-replication.json",
    ]);
  });

  it("reads persisted state before correcting a continuation that ends early", async function () {
    condaEnvironmentReady = true;
    const fileCalls: Array<{ action: string; filePath: string }> = [];
    const commands: string[] = [];
    const registry = new AgentToolRegistry();
    registry.register({
      spec: {
        name: "file_io",
        description: "read and write files",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) =>
        ({
          ok: true,
          value: value as {
            action: string;
            filePath: string;
            content?: string;
          },
        }) as const,
      execute: async (input) => {
        fileCalls.push({ action: input.action, filePath: input.filePath });
        return {
          action: input.action,
          filePath: input.filePath,
          ...(input.action === "read" ? { text: replicationState } : {}),
        };
      },
    });
    registry.register({
      spec: {
        name: "run_command",
        description: "run command",
        inputSchema: { type: "object" },
        mutability: "write",
        requiresConfirmation: false,
      },
      validate: (value) => ({
        ok: true,
        value: value as {
          command: string;
          cwd?: string;
          timeoutMs?: number;
        },
      }),
      execute: async (input) => {
        commands.push(input.command);
        return { exitCode: 1, stderr: "data directory is missing" };
      },
    });
    const runtime = new AgentRuntime({
      registry,
      adapterFactory: () =>
        adapter([
          { kind: "final", text: "I will continue." },
          {
            kind: "tool_calls",
            calls: [
              {
                id: "validate-data",
                name: "run_command",
                arguments: {
                  command: "python scripts/validate_data.py --data data",
                },
              },
              {
                id: "write-validation",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
                  content: "# Data validation failed",
                },
              },
              {
                id: "update-state",
                name: "file_io",
                arguments: {
                  action: "write",
                  filePath:
                    "/workspace/Paper Workspace/paperpilot-replication.json",
                  content: replicationState.replace(
                    '"awaiting_data"',
                    '"blocked"',
                  ),
                },
              },
            ],
            assistantMessage: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "validate-data",
                  name: "run_command",
                  arguments: {
                    command: "python scripts/validate_data.py --data data",
                  },
                },
                {
                  id: "write-validation",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
                    content: "# Data validation failed",
                  },
                },
                {
                  id: "update-state",
                  name: "file_io",
                  arguments: {
                    action: "write",
                    filePath:
                      "/workspace/Paper Workspace/paperpilot-replication.json",
                    content: replicationState.replace(
                      '"awaiting_data"',
                      '"blocked"',
                    ),
                  },
                },
              ],
            },
          },
          {
            kind: "final",
            text: "The persisted state is awaiting data; validation failed.",
          },
        ]),
    });

    const result = await runtime.runTurn({
      request: request("数据已经准备好，请继续复现实验。"),
    });

    assert.equal(result.kind, "completed");
    assert.equal(
      result.text,
      "The persisted state is awaiting data; validation failed.",
    );
    assert.deepEqual(fileCalls, [
      {
        action: "read",
        filePath: "/workspace/Paper Workspace/paperpilot-replication.json",
      },
      {
        action: "write",
        filePath: "/workspace/Paper Workspace/docs/DATA_VALIDATION.md",
      },
      {
        action: "write",
        filePath: "/workspace/Paper Workspace/paperpilot-replication.json",
      },
    ]);
    assert.deepEqual(commands, [
      `"${condaPythonExecutable}" scripts/validate_data.py --data data`,
    ]);
  });
});
