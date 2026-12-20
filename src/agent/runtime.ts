import { AgentToolRegistry } from "./tools/registry";
import {
  DEFAULT_AGENT_APPROVAL_TIMEOUT_MS,
  getAgentApprovalMode,
} from "../utils/agentApprovalConfig";
import {
  createSubagentTaskTool,
  SUBAGENT_TASK_TOOL_NAME,
  validateSubagentTaskInput,
} from "./tools/subagentTask";
import { isSubagentsEnabled } from "../utils/subagentConfig";
import { readAttachmentBytes } from "../modules/contextPanel/attachmentStorage";
import { encodeBytesBase64 } from "./model/shared";
import { recordAgentTurn } from "./store/conversationMemory";
import {
  appendAgentTranscriptMessages,
  buildAgentTranscriptCompatibilityKey,
  loadAgentTranscriptSegment,
  replaceAgentTranscriptSegment,
} from "./store/transcriptStore";
import type {
  AgentInheritedApproval,
  AgentContentInputCapabilities,
  AgentModelCapabilities,
  AgentModelContentPart,
  AgentConfirmationResolution,
  AgentEvent,
  AgentModelMessage,
  AgentModelStep,
  AgentPendingAction,
  AgentRuntimeOutcome,
  AgentRuntimeRequest,
  AgentToolCall,
  AgentToolArtifact,
  AgentToolContext,
  AgentToolResult,
} from "./types";
import type { AgentModelAdapter } from "./model/adapter";
import type {
  AgentAdapterToolCallResult,
  AgentAdapterToolContentItem,
} from "./model/adapter";
import {
  normalizeAgentContentInputs,
  resolveCapabilitiesContentInputs,
} from "./model/contentCapabilities";
import { resolveAgentLimits } from "./model/limits";
import { classifyRequest } from "./model/requestClassifier";
import {
  buildAgentInitialMessages,
  normalizeHistoryMessages,
} from "./model/messageBuilder";
import { classifyWriteNoteDestination } from "./writeNoteDestination";
import { detectSkillIntent } from "./model/skillClassifier";
import { getAllSkills, getMatchedSkillIds } from "./skills";
import { shouldContinuePaperTutor } from "./skills/tutorContinuity";
import {
  beginLearningTurn,
  commitLearningCheckpoint,
  discardLearningCheckpoint,
  hasLearningCheckpoint,
  learningSourceKey,
  loadLearningNoteBinding,
  loadLearningProgressBySourceKey,
  saveLearningNoteBinding,
  takeLearningNoteBinding,
} from "./store/learningStore";
import { synchronizeLearningNote } from "./services/learningNoteSync";
import type { LearningProgress } from "./services/paperLearning";

const learningNoteJobs = new Map<string, Promise<void>>();

async function syncLearningNotes(
  request: AgentRuntimeRequest,
  progress: readonly LearningProgress[],
): Promise<void> {
  const binding = takeLearningNoteBinding(request);
  const keys = new Set(
    progress.map((entry) => learningSourceKey(entry.source)),
  );
  if (binding) keys.add(binding.sourceKey);
  for (const key of keys) {
    const operation = async () => {
      const records = await loadLearningProgressBySourceKey(key);
      const previous =
        binding?.sourceKey === key
          ? binding.binding
          : await loadLearningNoteBinding(key);
      const result = await synchronizeLearningNote(records, previous);
      if (result) await saveLearningNoteBinding(key, result);
    };
    const job = (learningNoteJobs.get(key) || Promise.resolve()).then(
      operation,
      operation,
    );
    learningNoteJobs.set(key, job);
    try {
      await job;
    } finally {
      if (learningNoteJobs.get(key) === job) learningNoteJobs.delete(key);
    }
  }
}
import {
  buildAgentResourceContextPlan,
  commitAgentReadActivities,
  hydrateAgentEvidenceCache,
  type AgentPendingReadActivity,
} from "./context/resourceContextPlan";
import {
  commitAgentCoverageActivities,
  hydrateAgentCoverageLedger,
} from "./context/coverageLedger";
import {
  buildNotesDirectoryWritePolicy,
  getNotesDirectoryNickname,
  isLocalPathInsideOrEqual,
  isNotesDirectoryConfigured,
} from "../utils/notesDirectoryConfig";
import {
  getPaperWorkspaceFolderPath,
  getWorkspaceDirectory,
} from "../utils/workspaceDirectoryConfig";
import {
  containsPythonCommand,
  getReplicationCondaPaths,
  isReplicationCondaEnvironmentReady,
  isReplicationCondaSetupCommand,
  rewritePythonCommandForReplication,
} from "../utils/replicationEnvironmentConfig";
import {
  classifyPaperReplicationCommand,
  writePaperReplicationCommandReceipt,
} from "./services/paperReplicationReceipts";
import {
  buildAgentContextBudgetState,
  resolveAgentContextBudgetPolicy,
} from "./context/budgetPolicy";
import { compactAgentTranscript } from "./context/transcriptCompactor";
import {
  AgentEventLocalDocumentStreamRedactor,
  acquireLocalDocumentPathLease,
  LocalDocumentPathStreamRedactor,
} from "./privacy/localDocumentPathRedaction";
import { validateLocalPdfDocumentBatch } from "./context/localDocumentBatch";
import {
  AgentPromptBudgetError,
  enforceAgentPromptBudget,
} from "./context/promptBudget";
import {
  appendAgentRunEvent,
  createAgentRun,
  finishAgentRun,
  getAgentRunTrace,
} from "./store/traceStore";
import {
  hasAgentToolResultHandles,
  hydrateAgentToolResultHandles,
  upsertAgentToolResultHandles,
} from "./store/toolResultHandles";

const TOOL_RESULT_READ_TOOL_NAME = "tool_result_read";

type AgentRuntimeDeps = {
  registry: AgentToolRegistry;
  adapterFactory: (request: AgentRuntimeRequest) => AgentModelAdapter;
  now?: () => number;
  setTimeoutFn?: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
};

type PendingConfirmation = {
  resolve: (resolution: AgentConfirmationResolution) => void;
};

function createRunId(): string {
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createConfirmationRequestId(): string {
  return `confirm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function toDataUrl(
  storedPath: string,
  mimeType: string,
): Promise<string> {
  const bytes = await readAttachmentBytes(storedPath);
  return `data:${mimeType};base64,${encodeBytesBase64(bytes)}`;
}

function summarizeArtifacts(artifacts: AgentToolArtifact[]): string {
  const imagePages = artifacts
    .filter(
      (artifact): artifact is Extract<AgentToolArtifact, { kind: "image" }> => {
        return artifact.kind === "image";
      },
    )
    .map(
      (artifact) =>
        artifact.pageLabel ||
        (Number.isFinite(artifact.pageIndex)
          ? `${artifact.pageIndex! + 1}`
          : ""),
    );
  const fileTitles = artifacts
    .filter(
      (
        artifact,
      ): artifact is Extract<AgentToolArtifact, { kind: "file_ref" }> => {
        return artifact.kind === "file_ref";
      },
    )
    .map((artifact) => artifact.title || artifact.name);
  const parts: string[] = [];
  if (imagePages.length) {
    parts.push(
      `Prepared PDF page image${imagePages.length === 1 ? "" : "s"} (${
        imagePages
          .filter(Boolean)
          .map((entry) => `p${entry}`)
          .join(", ") ||
        `${imagePages.length} page${imagePages.length === 1 ? "" : "s"}`
      }) for visual inspection.`,
    );
  }
  if (fileTitles.length) {
    parts.push(
      `Prepared the PDF file${fileTitles.length === 1 ? "" : "s"} ${fileTitles
        .map((entry) => `"${entry}"`)
        .join(", ")} for direct reading.`,
    );
  }
  parts.push(
    "Use the attached pages or PDF directly when answering. Do not ask the user to re-upload them.",
  );
  return parts.join(" ");
}

type OmittedContentInputCounts = {
  images: number;
  pdfDocuments: number;
  nativeFiles: number;
};

function hasOmittedContentInputs(counts: OmittedContentInputCounts): boolean {
  return counts.images > 0 || counts.pdfDocuments > 0 || counts.nativeFiles > 0;
}

function summarizeUnsupportedContentInputs(
  counts: OmittedContentInputCounts,
  modelName?: string,
): string {
  const omitted: string[] = [];
  const unsupportedKinds: string[] = [];
  if (counts.images) {
    omitted.push(
      `${counts.images} image input${counts.images === 1 ? "" : "s"}`,
    );
    unsupportedKinds.push("image input");
  }
  if (counts.pdfDocuments) {
    omitted.push(
      `${counts.pdfDocuments} PDF/document input${
        counts.pdfDocuments === 1 ? "" : "s"
      }`,
    );
    unsupportedKinds.push("PDF/document input");
  }
  if (counts.nativeFiles) {
    omitted.push(
      `${counts.nativeFiles} native file input${
        counts.nativeFiles === 1 ? "" : "s"
      }`,
    );
    unsupportedKinds.push("native file input");
  }
  const target = (modelName || "The selected model").trim();
  const omittedLabel = omitted.length ? omitted.join(" and ") : "artifacts";
  const unsupportedLabel = unsupportedKinds.length
    ? unsupportedKinds.join(" or ")
    : "that content type";
  return (
    `${omittedLabel} prepared by the tool were not attached because ${target} does not support ${unsupportedLabel}. ` +
    "Use the tool result text, MinerU manifest/full.md content, captions, and surrounding extracted text instead. " +
    "If direct visual or document inspection is required, say that a model with the needed content-input support is required."
  );
}

function isPdfFileRefPart(
  part: Extract<AgentModelContentPart, { type: "file_ref" }>,
): boolean {
  return part.file_ref.mimeType.trim().toLowerCase() === "application/pdf";
}

function supportsFileRefPart(
  part: Extract<AgentModelContentPart, { type: "file_ref" }>,
  contentInputs: AgentContentInputCapabilities,
): boolean {
  if (contentInputs.nativeFiles) return true;
  return isPdfFileRefPart(part) && contentInputs.pdfDocuments;
}

function countOmittedFileRefPart(
  part: Extract<AgentModelContentPart, { type: "file_ref" }>,
  counts: OmittedContentInputCounts,
): void {
  if (isPdfFileRefPart(part)) {
    counts.pdfDocuments += 1;
  } else {
    counts.nativeFiles += 1;
  }
}

async function buildArtifactFollowupMessage(
  result: AgentToolResult,
  options: {
    contentInputs?: AgentContentInputCapabilities;
    modelName?: string;
  } = {},
): Promise<AgentModelMessage | null> {
  const artifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
  if (!artifacts.length || !result.ok) return null;
  const contentInputs = normalizeAgentContentInputs(options.contentInputs);
  const parts: AgentModelContentPart[] = [];
  const attachedArtifacts: AgentToolArtifact[] = [];
  const omitted: OmittedContentInputCounts = {
    images: 0,
    pdfDocuments: 0,
    nativeFiles: 0,
  };
  for (const artifact of artifacts) {
    if (artifact.kind === "image") {
      if (!contentInputs.images) {
        omitted.images += 1;
        continue;
      }
      if (!artifact.storedPath || !artifact.mimeType) continue;
      try {
        const url = await toDataUrl(artifact.storedPath, artifact.mimeType);
        attachedArtifacts.push(artifact);
        parts.push({
          type: "image_url",
          image_url: {
            url,
            detail: "high",
          },
        });
      } catch (error) {
        ztoolkit.log(
          "LLM Agent: Failed to load image artifact",
          artifact,
          error,
        );
      }
      continue;
    }
    const fileRefPart: Extract<AgentModelContentPart, { type: "file_ref" }> = {
      type: "file_ref",
      file_ref: {
        name: artifact.name,
        mimeType: artifact.mimeType,
        storedPath: artifact.storedPath,
        contentHash: artifact.contentHash,
      },
    };
    if (!supportsFileRefPart(fileRefPart, contentInputs)) {
      countOmittedFileRefPart(fileRefPart, omitted);
      continue;
    }
    attachedArtifacts.push(artifact);
    parts.push(fileRefPart);
  }
  const textParts: string[] = [];
  if (attachedArtifacts.length) {
    textParts.push(summarizeArtifacts(attachedArtifacts));
  }
  if (hasOmittedContentInputs(omitted)) {
    textParts.push(
      summarizeUnsupportedContentInputs(omitted, options.modelName),
    );
  }
  if (textParts.length) {
    parts.unshift({
      type: "text",
      text: textParts.join("\n\n"),
    });
  }
  if (parts.length === 1 && parts[0].type === "text") {
    return {
      role: "user",
      content: parts[0].text,
    };
  }
  return parts.length
    ? {
        role: "user",
        content: parts,
      }
    : null;
}

function filterFollowupMessageForCapabilities(
  message: AgentModelMessage | null,
  capabilities: AgentModelCapabilities,
  modelName?: string,
): AgentModelMessage | null {
  if (!message) return null;
  if (message.role === "tool") return message;
  if (typeof message.content === "string") return message;

  const contentInputs = resolveCapabilitiesContentInputs(capabilities);
  const parts: AgentModelContentPart[] = [];
  const omitted: OmittedContentInputCounts = {
    images: 0,
    pdfDocuments: 0,
    nativeFiles: 0,
  };
  for (const part of message.content) {
    if (part.type === "text") {
      if (part.text.trim()) parts.push(part);
      continue;
    }
    if (part.type === "image_url") {
      if (contentInputs.images) {
        parts.push(part);
      } else {
        omitted.images += 1;
      }
      continue;
    }
    if (supportsFileRefPart(part, contentInputs)) {
      parts.push(part);
    } else {
      countOmittedFileRefPart(part, omitted);
    }
  }

  if (hasOmittedContentInputs(omitted)) {
    parts.push({
      type: "text",
      text: summarizeUnsupportedContentInputs(omitted, modelName),
    });
  }

  const hasNonTextPart = parts.some((part) => part.type !== "text");
  if (!hasNonTextPart) {
    return {
      ...message,
      content: parts
        .filter(
          (part): part is Extract<AgentModelContentPart, { type: "text" }> =>
            part.type === "text",
        )
        .map((part) => part.text)
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  return parts.length
    ? {
        ...message,
        content: parts,
      }
    : null;
}

type ToolWorkflowDelivery = {
  callId: string;
  name: string;
  content: unknown;
  followupMessages: AgentModelMessage[];
};

type ToolWorkflowOutcome = {
  toolResult: AgentToolResult;
  delivery?: ToolWorkflowDelivery;
  stopRun?: boolean;
  finalText?: string;
};

function stringifyToolDeliveryContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (content === null || content === undefined) {
    return "";
  }
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content);
  }
}

function pushAdapterTextItem(
  target: AgentAdapterToolContentItem[],
  text: string,
): void {
  if (!text) return;
  target.push({ type: "inputText", text });
}

function pushAdapterMessageItems(
  target: AgentAdapterToolContentItem[],
  message: AgentModelMessage,
): void {
  if (typeof message.content === "string") {
    pushAdapterTextItem(target, message.content);
    return;
  }
  for (const part of message.content) {
    if (part.type === "text") {
      pushAdapterTextItem(target, part.text);
      continue;
    }
    if (part.type === "image_url") {
      target.push({
        type: "inputImage",
        imageUrl: part.image_url.url,
      });
      continue;
    }
    pushAdapterTextItem(target, `[Prepared file: ${part.file_ref.name}]`);
  }
}

function buildAdapterToolCallResult(
  outcome: ToolWorkflowOutcome,
): AgentAdapterToolCallResult {
  const contentItems: AgentAdapterToolContentItem[] = [];
  if (outcome.delivery) {
    pushAdapterTextItem(
      contentItems,
      stringifyToolDeliveryContent(outcome.delivery.content),
    );
    for (const followupMessage of outcome.delivery.followupMessages) {
      pushAdapterMessageItems(contentItems, followupMessage);
    }
  } else if (outcome.finalText) {
    pushAdapterTextItem(contentItems, outcome.finalText);
  } else {
    pushAdapterTextItem(
      contentItems,
      stringifyToolDeliveryContent(outcome.toolResult.content),
    );
  }
  if (!contentItems.length) {
    pushAdapterTextItem(
      contentItems,
      outcome.toolResult.ok ? "Tool completed successfully." : "Tool failed.",
    );
  }
  return {
    contentItems,
    success: outcome.toolResult.ok,
  };
}

function isManualCompactRequest(request: AgentRuntimeRequest): boolean {
  return /^\/compact(?:\s|$)/i.test((request.userText || "").trim());
}

function buildTranscriptUserMessage(
  request: AgentRuntimeRequest,
): AgentModelMessage {
  return {
    role: "user",
    content: `User request:\n${request.userText || ""}`,
    ...(request.forcedSkillIds?.length
      ? { forcedSkillIds: [...request.forcedSkillIds] }
      : {}),
  };
}

function transcriptContentToPlainText(
  content: AgentModelMessage["content"],
): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

function normalizeTranscriptUserText(value: string): string {
  return value
    .replace(/^User request:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isCurrentTurnUserTranscriptMessage(
  message: AgentModelMessage | undefined,
  request: AgentRuntimeRequest,
): boolean {
  if (!message || message.role !== "user") return false;
  return (
    normalizeTranscriptUserText(
      transcriptContentToPlainText(message.content),
    ) === normalizeTranscriptUserText(request.userText || "")
  );
}

type ExecutedToolCall = {
  toolResult: AgentToolResult;
  toolDefinition?: import("./types").AgentToolDefinition<any, any>;
  input?: unknown;
};

function buildSyntheticToolCall(name: string, args: unknown): AgentToolCall {
  return {
    id: `synthetic-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    arguments: args,
  };
}

function deriveSubagentTitle(task: string): string {
  const normalized = task.replace(/\s+/g, " ").trim();
  if (!normalized) return "Subagent task";
  const firstSentence =
    normalized.split(/(?<=[.!?。！？])\s*/)[0] || normalized;
  return firstSentence.length > 72
    ? `${firstSentence.slice(0, 71).trim()}…`
    : firstSentence;
}

function readToolError(result: AgentToolResult): string {
  return result.content &&
    typeof result.content === "object" &&
    "error" in result.content
    ? String((result.content as { error: unknown }).error || "")
    : "";
}

function countsTowardToolErrorCircuitBreaker(error: string): boolean {
  if (!error) return false;
  if (/^Unknown tool:/i.test(error)) return true;
  if (/\bis not available for this request\b/i.test(error)) return true;
  return /^Invalid confirmation input for /i.test(error);
}

function isUserDeniedToolResult(result: AgentToolResult): boolean {
  return readToolError(result).toLowerCase() === "user denied action";
}

function setToolResultReadAvailability(
  request: AgentRuntimeRequest,
  available: boolean,
): void {
  const metadata = { ...(request.metadata || {}) };
  if (available) {
    metadata.agentToolResultReadAvailable = true;
  } else {
    delete metadata.agentToolResultReadAvailable;
  }
  request.metadata = metadata;
}

function filterTransientRecoveryTool<T extends { name: string }>(
  tools: T[],
): T[] {
  return tools.filter((tool) => tool.name !== TOOL_RESULT_READ_TOOL_NAME);
}

function isWriteNoteFileRequest(
  request: AgentRuntimeRequest,
  matchedSkills: ReadonlyArray<string>,
): boolean {
  const activeSkillIds = new Set([
    ...matchedSkills,
    ...(request.forcedSkillIds || []),
  ]);
  if (!activeSkillIds.has("write-note")) return false;
  return (
    classifyWriteNoteDestination(
      request.userText,
      getNotesDirectoryNickname(),
    ) === "file"
  );
}

function isPaperReplicationPreparationRequest(
  request: AgentRuntimeRequest,
  matchedSkills: ReadonlyArray<string>,
): boolean {
  const activeSkillIds = new Set([
    ...matchedSkills,
    ...(request.forcedSkillIds || []),
  ]);
  if (!activeSkillIds.has("paper-replication")) return false;
  if (!getPaperWorkspaceFolderPath(request.item)) return false;
  return !isPaperReplicationContinuationRequest(request);
}

function isPaperReplicationContinuationRequest(
  request: AgentRuntimeRequest,
): boolean {
  return (
    /\b(continue|resume|next (?:step|experiment)|status|progress|prerequisites? (?:are )?ready|data (?:is )?ready|run|start|execute|train|evaluate|eval|smoke[_ -]?test|preflight|validate[_ -]?data)\b/i.test(
      request.userText || "",
    ) ||
    /(继续|下一步|进展|状态|准备好了|数据.*(?:准备好|就绪)|前置条件.*完成|训练|评估|运行实验|开始实验|执行实验|冒烟测试|预检|校验数据)/.test(
      request.userText || "",
    )
  );
}

function isPaperReplicationExecutionIntent(
  request: AgentRuntimeRequest,
): boolean {
  return (
    /\b(?:continue|resume|next experiment|run (?:the )?(?:experiment|training|evaluation)|start (?:the )?(?:experiment|training)|train|evaluate|data (?:is )?ready|prerequisites? (?:are )?ready)\b/i.test(
      request.userText || "",
    ) ||
    /(继续|下一步实验|开始实验|运行实验|训练|评估|数据.*(?:准备好|就绪)|前置条件.*完成)/.test(
      request.userText || "",
    )
  );
}

function isPaperReplicationContinuationWorkflow(
  request: AgentRuntimeRequest,
  matchedSkills: ReadonlyArray<string>,
): boolean {
  const activeSkillIds = new Set([
    ...matchedSkills,
    ...(request.forcedSkillIds || []),
  ]);
  return (
    activeSkillIds.has("paper-replication") &&
    Boolean(getPaperWorkspaceFolderPath(request.item)) &&
    isPaperReplicationContinuationRequest(request)
  );
}

type PaperReplicationObjectiveMode =
  "replicate" | "reimplement" | "audit" | "not_feasible";

type PaperReplicationProjectState = {
  schemaVersion: 2;
  paperTitle: string;
  objective: { mode: PaperReplicationObjectiveMode };
  phase: string;
  nextAction: string;
  blockers: string[];
  environment: {
    manager: "conda";
    prefix: ".paperpilot/conda";
    manifest: "environment.yml";
  };
};

function parsePaperReplicationProjectState(
  records: ReadonlyArray<{
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  }>,
  projectDirectory: string,
): PaperReplicationProjectState | null {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (!record || record.name !== "file_io" || !record.ok) continue;
    if (!record.input || typeof record.input !== "object") continue;
    const input = record.input as {
      action?: unknown;
      filePath?: unknown;
      content?: unknown;
    };
    if (
      typeof input.filePath !== "string" ||
      !input.filePath
        .replace(/\\/g, "/")
        .endsWith("/paperpilot-replication.json") ||
      !isLocalPathInsideOrEqual(input.filePath, projectDirectory)
    ) {
      continue;
    }

    let raw: unknown;
    if (input.action === "write" && typeof input.content === "string") {
      raw = input.content;
    } else if (
      input.action === "read" &&
      record.content &&
      typeof record.content === "object"
    ) {
      raw = (record.content as { text?: unknown }).text;
    }
    if (typeof raw !== "string") continue;

    try {
      const state: unknown = JSON.parse(raw);
      if (!state || typeof state !== "object" || Array.isArray(state)) {
        return null;
      }
      const value = state as Record<string, unknown>;
      const paper =
        value.paper && typeof value.paper === "object"
          ? (value.paper as Record<string, unknown>)
          : null;
      const objective =
        value.objective && typeof value.objective === "object"
          ? (value.objective as Record<string, unknown>)
          : null;
      const environment =
        value.environment && typeof value.environment === "object"
          ? (value.environment as Record<string, unknown>)
          : null;
      const mode = objective?.mode;
      if (
        value.schemaVersion !== 2 ||
        typeof paper?.title !== "string" ||
        !paper.title.trim() ||
        typeof objective?.target !== "string" ||
        !objective.target.trim() ||
        typeof value.phase !== "string" ||
        !value.phase.trim() ||
        typeof value.nextAction !== "string" ||
        !value.nextAction.trim() ||
        !["replicate", "reimplement", "audit", "not_feasible"].includes(
          String(mode),
        ) ||
        environment?.manager !== "conda" ||
        environment.prefix !== ".paperpilot/conda" ||
        environment.manifest !== "environment.yml"
      ) {
        return null;
      }
      return {
        schemaVersion: 2,
        paperTitle: paper.title,
        objective: { mode: mode as PaperReplicationObjectiveMode },
        phase: value.phase,
        nextAction: value.nextAction,
        blockers: Array.isArray(value.blockers)
          ? value.blockers.filter(
              (blocker): blocker is string => typeof blocker === "string",
            )
          : [],
        environment: {
          manager: "conda",
          prefix: ".paperpilot/conda",
          manifest: "environment.yml",
        },
      };
    } catch {
      return null;
    }
  }
  return null;
}

function isReplicationPythonCommand(command: string): boolean {
  return containsPythonCommand(command);
}

function isReplicationPythonVersionQuery(command: string): boolean {
  return (
    containsPythonCommand(command) &&
    /^(?:"[^"]+"|'[^']+'|\S+)\s+(?:--version|-V)$/i.test(command.trim())
  );
}

function isReplicationPipInstallCommand(command: string): boolean {
  return /\b(?:pip(?:3)?\s+install|python(?:\d+(?:\.\d+)*)?(?:\.exe)?\s+-m\s+pip\s+install)\b/i.test(
    command,
  );
}

function isCondaEnvironmentMutationCommand(command: string): boolean {
  return /(?:^|(?:&&|\|\||;|\|)\s*)(?:conda|mamba|micromamba)(?:\.exe)?\s+(?:create|install|remove|update|env\s+(?:create|update))\b/i.test(
    command,
  );
}

function isCondaEnvironmentActivationCommand(command: string): boolean {
  return /(?:^|(?:&&|\|\||;|\|)\s*)(?:(?:conda|mamba|micromamba)(?:\.exe)?\s+(?:run|activate)\b|(?:source\s+)?activate\b)/i.test(
    command,
  );
}

async function localReplicationFileExists(filePath: string): Promise<boolean> {
  const io = (
    globalThis as typeof globalThis & {
      IOUtils?: { exists?: (path: string) => Promise<boolean> };
    }
  ).IOUtils;
  if (!io?.exists) return false;
  try {
    return Boolean(await io.exists(filePath));
  } catch {
    return false;
  }
}

function isSuccessfulFileIoWrite(record: {
  name: string;
  ok: boolean;
  input?: unknown;
  content?: unknown;
}): boolean {
  if (record.name !== "file_io" || !record.ok) return false;
  if (!record.input || typeof record.input !== "object") return false;
  if ((record.input as { action?: unknown }).action !== "write") return false;
  return !(
    record.content &&
    typeof record.content === "object" &&
    "error" in record.content
  );
}

function isSuccessfulFileIoRead(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  filePathSuffix: string,
): boolean {
  if (record.name !== "file_io" || !record.ok) return false;
  if (!record.input || typeof record.input !== "object") return false;
  const input = record.input as { action?: unknown; filePath?: unknown };
  if (input.action !== "read" || typeof input.filePath !== "string") {
    return false;
  }
  return input.filePath.replace(/\\/g, "/").endsWith(filePathSuffix);
}

const IMPLEMENTATION_SOURCE_FILE_PATTERN =
  /\.(?:py|js|mjs|cjs|ts|tsx|jsx|r|R|jl|java|c|cc|cpp|cxx|h|hpp|cs|go|rs|sh)$/;

function isSuccessfulWorkspaceFileWrite(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  workspaceDirectory: string,
): boolean {
  if (!isSuccessfulFileIoWrite(record)) return false;
  const input = record.input as { filePath?: unknown };
  return (
    typeof input.filePath === "string" &&
    isLocalPathInsideOrEqual(input.filePath, workspaceDirectory)
  );
}

function isSuccessfulImplementationSourceWrite(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  projectDirectory: string,
): boolean {
  if (!isSuccessfulWorkspaceFileWrite(record, projectDirectory)) return false;
  const input = record.input as { filePath?: unknown };
  return (
    typeof input.filePath === "string" &&
    IMPLEMENTATION_SOURCE_FILE_PATTERN.test(input.filePath)
  );
}

function isSuccessfulGitCommit(record: {
  name: string;
  ok: boolean;
  input?: unknown;
  content?: unknown;
}): boolean {
  if (record.name !== "run_command" || !record.ok) return false;
  if (!record.input || typeof record.input !== "object") return false;
  const command = (record.input as { command?: unknown }).command;
  if (
    typeof command !== "string" ||
    !/\bgit\b[\s\S]*\bcommit\b/i.test(command)
  ) {
    return false;
  }
  const result = record.content;
  if (!result || typeof result !== "object") return false;
  return (result as { exitCode?: unknown }).exitCode === 0;
}

function isSuccessfulPaperReplicationProjectInspection(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  projectDirectory: string,
): boolean {
  if (!isRunCommandMatching(record, /\b(?:find|ls|dir)\b/i)) {
    return false;
  }
  const input = record.input as { cwd?: unknown; command?: unknown };
  if (typeof input.command !== "string") return false;
  if (!/\bgit\b[\s\S]*\b(?:status|rev-parse)\b/i.test(input.command)) {
    return false;
  }
  const result = record.content;
  if (!result || typeof result !== "object") return false;
  const { exitCode, stdout, stderr } = result as {
    exitCode?: unknown;
    stdout?: unknown;
    stderr?: unknown;
  };
  const isConfirmedNonRepository =
    exitCode === 128 &&
    [stdout, stderr]
      .filter((value): value is string => typeof value === "string")
      .join("\n")
      .toLowerCase()
      .includes("not a git repository");
  if (exitCode !== 0 && !isConfirmedNonRepository) return false;
  const exactWorkingDirectory =
    typeof input.cwd === "string" &&
    isLocalPathInsideOrEqual(input.cwd, projectDirectory) &&
    isLocalPathInsideOrEqual(projectDirectory, input.cwd);
  if (exactWorkingDirectory) return true;

  const normalizedProjectDirectory = projectDirectory
    .replace(/\\/g, "/")
    .replace(/\/+$/g, "");
  const normalizedCommand = input.command.replace(/\\/g, "/");
  return (
    normalizedProjectDirectory.length > 0 &&
    normalizedCommand.includes(normalizedProjectDirectory)
  );
}

function isRunCommandMatching(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  pattern: RegExp,
  options: { requireSuccess?: boolean } = {},
): boolean {
  if (record.name !== "run_command" || !record.ok) return false;
  if (!record.input || typeof record.input !== "object") return false;
  const command = (record.input as { command?: unknown }).command;
  if (typeof command !== "string" || !pattern.test(command)) return false;
  if (!options.requireSuccess) return true;
  const content = record.content;
  return (
    Boolean(content) &&
    typeof content === "object" &&
    (content as { exitCode?: unknown }).exitCode === 0
  );
}

function wasRunCommandAttempted(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  pattern: RegExp,
): boolean {
  if (
    record.name !== "run_command" ||
    !record.input ||
    typeof record.input !== "object"
  ) {
    return false;
  }
  const command = (record.input as { command?: unknown }).command;
  if (typeof command !== "string" || !pattern.test(command)) return false;
  const content =
    record.content && typeof record.content === "object"
      ? (record.content as { exitCode?: unknown })
      : null;
  return typeof content?.exitCode === "number";
}

function isSuccessfulPaperReplicationStateWrite(
  record: {
    name: string;
    ok: boolean;
    input?: unknown;
    content?: unknown;
  },
  projectDirectory: string,
): boolean {
  if (!isSuccessfulWorkspaceFileWrite(record, projectDirectory)) return false;
  const input = record.input as { filePath?: unknown };
  return (
    typeof input.filePath === "string" &&
    input.filePath.replace(/\\/g, "/").endsWith("/paperpilot-replication.json")
  );
}

export class AgentRuntime {
  private readonly registry: AgentToolRegistry;
  private readonly adapterFactory: AgentRuntimeDeps["adapterFactory"];
  private readonly now: () => number;
  private readonly setTimeoutFn: NonNullable<AgentRuntimeDeps["setTimeoutFn"]>;
  private readonly clearTimeoutFn: NonNullable<
    AgentRuntimeDeps["clearTimeoutFn"]
  >;
  private readonly pendingConfirmations = new Map<
    string,
    PendingConfirmation
  >();

  constructor(deps: AgentRuntimeDeps) {
    this.registry = deps.registry;
    if (!this.registry.getTool(SUBAGENT_TASK_TOOL_NAME)) {
      this.registry.register(createSubagentTaskTool());
    }
    this.adapterFactory = deps.adapterFactory;
    this.now = deps.now || (() => Date.now());
    this.setTimeoutFn =
      deps.setTimeoutFn ||
      ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearTimeoutFn =
      deps.clearTimeoutFn || ((timer) => clearTimeout(timer));
  }

  listTools() {
    return this.registry.listTools();
  }

  getToolDefinition(name: string) {
    return this.registry.getTool(name);
  }

  registerTool<TInput, TResult>(
    tool: import("./types").AgentToolDefinition<TInput, TResult>,
  ): void {
    this.registry.register(tool);
  }

  unregisterTool(name: string): boolean {
    return this.registry.unregister(name);
  }

  getCapabilities(request: AgentRuntimeRequest) {
    return this.adapterFactory(request).getCapabilities(request);
  }

  /**
   * Registers an external pending confirmation so that `resolveConfirmation`
   * can settle it.  Used by the action-picker UI to wire action HITL cards
   * into the same resolution path as agent-turn confirmations.
   */
  registerPendingConfirmation(
    requestId: string,
    resolve: (resolution: AgentConfirmationResolution) => void,
  ): void {
    this.pendingConfirmations.set(requestId, { resolve });
  }

  resolveConfirmation(
    requestId: string,
    approvedOrResolution: boolean | AgentConfirmationResolution,
    data?: unknown,
  ): boolean {
    const pending = this.pendingConfirmations.get(requestId);
    if (!pending) return false;
    this.pendingConfirmations.delete(requestId);
    const resolution =
      typeof approvedOrResolution === "boolean"
        ? {
            approved: approvedOrResolution,
            actionId: approvedOrResolution ? undefined : "cancel",
            data,
          }
        : {
            approved: Boolean(approvedOrResolution.approved),
            actionId: approvedOrResolution.actionId,
            data: approvedOrResolution.data,
          };
    pending.resolve(resolution);
    return true;
  }

  async getRunTrace(runId: string) {
    return getAgentRunTrace(runId);
  }

  async runTurn(params: {
    request: AgentRuntimeRequest;
    onEvent?: (event: AgentEvent) => void | Promise<void>;
    onStart?: (runId: string) => void | Promise<void>;
    signal?: AbortSignal;
  }): Promise<AgentRuntimeOutcome> {
    const request = params.request;
    if (request.learningMode !== undefined) {
      request.forcedSkillIds = (request.forcedSkillIds || []).filter(
        (id) => id !== "paper-guide" && id !== "paper-tutor",
      );
      if (request.learningMode !== "normal")
        request.forcedSkillIds.push(`paper-${request.learningMode}`);
    }
    const learningActive =
      request.learningMode === "guide" || request.learningMode === "tutor";
    validateLocalPdfDocumentBatch({
      pdfPaperContexts: request.pdfPaperContexts,
      localDocuments: request.localDocuments,
    });
    const pathLease = acquireLocalDocumentPathLease(
      request.conversationKey,
      request.localDocuments,
    );
    try {
      beginLearningTurn(request);
      const runId = createRunId();
      const adapter = this.adapterFactory(request);
      const adapterCapabilities = adapter.getCapabilities(request);
      const eventStreamRedactor = new AgentEventLocalDocumentStreamRedactor(
        request.conversationKey,
      );
      const turnPathRedactor = new LocalDocumentPathStreamRedactor(
        request.conversationKey,
      );
      let eventSeq = 0;
      let currentAnswerText = "";
      const item = request.item || null;
      await createAgentRun({
        runId,
        conversationKey: request.conversationKey,
        mode: "agent",
        model: request.model,
        status: "running",
        createdAt: this.now(),
      });
      await params.onStart?.(runId);

      const emit = async (event: AgentEvent) => {
        for (const redactedEvent of eventStreamRedactor.process(event)) {
          eventSeq += 1;
          await appendAgentRunEvent(runId, eventSeq, redactedEvent);
          await params.onEvent?.(redactedEvent);
        }
      };

      if (!adapter.supportsTools(request)) {
        if (learningActive) {
          const text =
            "Learning mode requires a tool-capable Agent model; select another model or switch to Normal.";
          await emit({ type: "final", text });
          await finishAgentRun(runId, "failed", text);
          return { kind: "failed", runId, text, usedFallback: false };
        }
        const reason =
          "Agent tools unavailable for this model; used direct response instead.";
        await emit({
          type: "fallback",
          reason,
        });
        await finishAgentRun(runId, "completed");
        return {
          kind: "fallback",
          runId,
          reason,
          usedFallback: true,
        };
      }

      const context: AgentToolContext = {
        request,
        item,
        currentAnswerText,
        modelName: request.model || "unknown",
        modelProviderLabel: request.modelProviderLabel,
        signal: params.signal,
      };
      const toolsUsedThisTurn: string[] = [];
      const toolExecutionRecords: Array<{
        name: string;
        ok: boolean;
        input?: unknown;
        content?: unknown;
      }> = [];
      const pendingReadActivities: AgentPendingReadActivity[] = [];
      await hydrateAgentToolResultHandles(request.conversationKey);
      let toolResultReadAvailable = hasAgentToolResultHandles(
        request.conversationKey,
      );
      setToolResultReadAvailability(request, false);
      const toolDefinitions =
        this.registry.listToolDefinitionsForRequest(request);
      const toolSpecs = filterTransientRecoveryTool(
        this.registry.listToolsForRequest(request),
      );
      await hydrateAgentEvidenceCache(request.conversationKey);
      await hydrateAgentCoverageLedger({
        conversationKey: request.conversationKey,
        request,
      });
      const resourceContextPlan = buildAgentResourceContextPlan(request);
      context.resourceSignature = resourceContextPlan.resourceSignature;
      request.contextCache = resourceContextPlan.contextCache;
      const transcriptCompatibilityKey = buildAgentTranscriptCompatibilityKey({
        request,
        resourceSignature: resourceContextPlan.resourceSignature,
        stableContextBlock: resourceContextPlan.stableContextBlock,
        tools: toolSpecs,
      });
      let transcriptSegment = await loadAgentTranscriptSegment({
        conversationKey: request.conversationKey,
        compatibilityKey: transcriptCompatibilityKey,
      });
      let transcriptMessagesForPrompt = transcriptSegment.messages.length
        ? transcriptSegment.messages
        : normalizeHistoryMessages(request);

      if (isManualCompactRequest(request)) {
        const policy = resolveAgentContextBudgetPolicy();
        const budget = buildAgentContextBudgetState({
          messages: transcriptMessagesForPrompt,
          model: request.model,
          inputTokenCap: request.advanced?.inputTokenCap,
          policy,
          forceCompact: true,
        });
        const compacted = compactAgentTranscript({
          messages: transcriptMessagesForPrompt,
          budget,
          force: true,
          conversationKey: request.conversationKey,
          resourceSignature: resourceContextPlan.resourceSignature,
        });
        const text = compacted.compacted
          ? "Conversation compacted"
          : "Nothing to compact yet";
        if (compacted.compacted) {
          transcriptSegment = {
            ...transcriptSegment,
            messages: compacted.messages,
            compactedAt: this.now(),
          };
          await upsertAgentToolResultHandles(compacted.handleRecords);
          if (compacted.handleRecords.length) toolResultReadAvailable = true;
          await replaceAgentTranscriptSegment(
            turnPathRedactor.redactTerminalValue(transcriptSegment),
          );
          await emit({ type: "context_compacted", automatic: false });
        }
        await emit({ type: "final", text });
        await finishAgentRun(runId, "completed", text);
        return {
          kind: "completed",
          runId,
          text,
          usedFallback: false,
        };
      }

      // Intent/skill selection runs ONCE per user turn, before the system
      // prompt is built. The flow:
      //   1. detectSkillIntent — one LLM call against the primary model,
      //      returns which skills the user's message is asking for. Falls
      //      back to regex `match:` patterns on any error.
      //   2. getMatchedSkillIds — unions classifier output with explicit
      //      forcedSkillIds (slash menu) and runtime-context forces
      //      (e.g. notes-directory nickname mention).
      //   3. matchedSkills is threaded into buildAgentInitialMessages so
      //      only those skills' instructions ship in current-turn guidance,
      //      and emitted as trace events for UI visibility.
      // The resulting prompt package is reused across every model inference
      // inside the agent loop — no per-step classification cost.
      if (
        request.learningMode === undefined &&
        shouldContinuePaperTutor(
          transcriptSegment.messages,
          request.forcedSkillIds,
        ) &&
        !/^[$/][A-Za-z0-9_-]+(?:\s|$)/.test(request.userText.trim())
      ) {
        request.forcedSkillIds = ["paper-tutor"];
      }
      const classifiedSkillIds = await detectSkillIntent(
        request,
        getAllSkills(),
      );
      const matchedSkills = getMatchedSkillIds(request, classifiedSkillIds);
      if (
        learningActive &&
        !matchedSkills.includes(`paper-${request.learningMode}`)
      ) {
        const text =
          "The selected learning Skill is unavailable for this context. Select one paper or restore the Skill in settings.";
        await emit({ type: "final", text });
        await finishAgentRun(runId, "failed", text);
        return { kind: "failed", runId, text, usedFallback: false };
      }
      if (
        learningActive &&
        !toolDefinitions.some((tool) => tool.spec.name === "paper_learning")
      ) {
        const text =
          "Learning state storage is unavailable in this Agent context. Switch to Normal or select a supported paper context.";
        await emit({ type: "final", text });
        await finishAgentRun(runId, "failed", text);
        return { kind: "failed", runId, text, usedFallback: false };
      }
      request.metadata = {
        ...request.metadata,
        learningUserAnswers: [
          ...transcriptSegment.messages
            .filter((message) => message.role === "user")
            .map((message) =>
              transcriptContentToPlainText(message.content)
                .replace(/^User request:\s*/i, "")
                .trim(),
            ),
          request.userText,
        ],
      };
      const requiresFileNoteWrite = isWriteNoteFileRequest(
        request,
        matchedSkills,
      );
      const requiresPaperReplicationProjectWrite =
        isPaperReplicationPreparationRequest(request, matchedSkills);
      const requiresPaperReplicationContinuation =
        isPaperReplicationContinuationWorkflow(request, matchedSkills);
      const requiresPaperReplicationExecution =
        requiresPaperReplicationContinuation &&
        isPaperReplicationExecutionIntent(request);
      const workspaceDirectory = getWorkspaceDirectory().trim();
      const paperWorkspaceDirectory = getPaperWorkspaceFolderPath(request.item);
      const replicationProjectDirectory = paperWorkspaceDirectory || "";
      const requiresPaperReplicationSubagentOrchestration =
        isSubagentsEnabled() &&
        (requiresPaperReplicationProjectWrite ||
          requiresPaperReplicationExecution);
      const requiredPaperReplicationSubtasks =
        requiresPaperReplicationProjectWrite
          ? 3
          : requiresPaperReplicationExecution
            ? 2
            : 0;
      const replicationCondaPaths = replicationProjectDirectory
        ? getReplicationCondaPaths(replicationProjectDirectory)
        : null;
      const replicationPythonExecutable =
        replicationCondaPaths?.pythonExecutable || "";
      const shouldUseReplicationPython =
        Boolean(replicationProjectDirectory) &&
        (requiresPaperReplicationProjectWrite ||
          requiresPaperReplicationContinuation);
      let replicationCondaEnvironmentReady =
        shouldUseReplicationPython && replicationProjectDirectory
          ? await isReplicationCondaEnvironmentReady(
              replicationProjectDirectory,
            )
          : false;
      const noteWritePolicy = requiresFileNoteWrite
        ? buildNotesDirectoryWritePolicy({ userText: request.userText })
        : null;
      if (noteWritePolicy) {
        request.metadata = {
          ...(request.metadata || {}),
          fileNoteWritePolicy: noteWritePolicy,
        };
      }
      await emit({
        type: "provider_event",
        providerType: "agent_context_envelope",
        payload: {
          resourceSignature: resourceContextPlan.resourceSignature,
          selectedPaperCount: request.selectedPaperContexts?.length || 0,
          fullTextPaperCount: request.fullTextPaperContexts?.length || 0,
          selectedCollectionCount:
            request.selectedCollectionContexts?.length || 0,
          selectedTagCount: request.selectedTagContexts?.length || 0,
          attachmentCount: request.attachments?.length || 0,
          screenshotCount: request.screenshots?.length || 0,
        },
      });
      const messages = (await buildAgentInitialMessages(
        request,
        toolDefinitions,
        matchedSkills,
        resourceContextPlan,
        {
          transcriptMessages: transcriptMessagesForPrompt,
          contentInputs: resolveCapabilitiesContentInputs(adapterCapabilities),
        },
      )) as AgentModelMessage[];

      const budgetState = buildAgentContextBudgetState({
        messages,
        model: request.model,
        inputTokenCap: request.advanced?.inputTokenCap,
        recentlyCompacted: Boolean(transcriptSegment.compactedAt),
      });
      if (budgetState.shouldCompact && transcriptMessagesForPrompt.length) {
        await emit({ type: "status", text: "Compacting context…" });
        const compacted = compactAgentTranscript({
          messages: transcriptMessagesForPrompt,
          budget: budgetState,
          conversationKey: request.conversationKey,
          resourceSignature: resourceContextPlan.resourceSignature,
        });
        if (compacted.compacted) {
          transcriptSegment = {
            ...transcriptSegment,
            messages: compacted.messages,
            compactedAt: this.now(),
          };
          transcriptMessagesForPrompt = transcriptSegment.messages;
          await upsertAgentToolResultHandles(compacted.handleRecords);
          if (compacted.handleRecords.length) toolResultReadAvailable = true;
          await replaceAgentTranscriptSegment(
            turnPathRedactor.redactTerminalValue(transcriptSegment),
          );
          await emit({ type: "context_compacted", automatic: true });
          messages.splice(
            0,
            messages.length,
            ...((await buildAgentInitialMessages(
              request,
              toolDefinitions,
              matchedSkills,
              resourceContextPlan,
              {
                transcriptMessages: transcriptMessagesForPrompt,
                contentInputs:
                  resolveCapabilitiesContentInputs(adapterCapabilities),
              },
            )) as AgentModelMessage[]),
          );
        }
      }
      const seedTranscriptMessages = transcriptSegment.messages.length
        ? []
        : transcriptMessagesForPrompt;
      const currentUserTranscriptMessage = buildTranscriptUserMessage(request);
      const newTranscriptMessages: AgentModelMessage[] = [
        ...seedTranscriptMessages,
        ...(isCurrentTurnUserTranscriptMessage(
          seedTranscriptMessages[seedTranscriptMessages.length - 1],
          request,
        )
          ? []
          : [currentUserTranscriptMessage]),
      ];

      for (const skillId of matchedSkills) {
        await emit({ type: "status", text: `Skill activated: ${skillId}` });
      }

      let consecutiveToolErrors = 0;
      const intent = classifyRequest(request);
      const { maxRounds, maxToolCallsPerRound } = resolveAgentLimits(
        intent.isBulkOperation,
      );
      let noteWriteCorrectionUsed = false;
      let paperReplicationCompletionCorrections = 0;
      let paperReplicationContinuationCorrections = 0;
      let paperReplicationStatePreflightUsed = false;
      const paperReplicationCondaSetupDecisions = new Map<string, boolean>();
      const approvedPaperReplicationExperimentCommands = new Set<string>();
      const deniedPaperReplicationExperimentCommands = new Set<string>();
      let paperReplicationReceiptSequence = 0;
      let replicationWorkspaceApproval: "unknown" | "approved" | "denied" =
        "unknown";
      let fullReadCorrectionUsed = false;
      let subagentTaskNumber = 0;
      let subagentTaskInstanceCount = 0;
      const hasSuccessfulFileWrite = () =>
        toolExecutionRecords.some((record) => isSuccessfulFileIoWrite(record));
      const hasSuccessfulPaperReplicationProjectWrite = () =>
        toolExecutionRecords.some((record) =>
          isSuccessfulWorkspaceFileWrite(
            record,
            replicationProjectDirectory || workspaceDirectory,
          ),
        );
      const hasSuccessfulPaperReplicationImplementationSource = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) =>
          isSuccessfulImplementationSourceWrite(
            record,
            replicationProjectDirectory,
          ),
        );
      const hasSuccessfulPaperReplicationGitCommit = () =>
        toolExecutionRecords.some((record) => isSuccessfulGitCommit(record));
      const hasSuccessfulPaperReplicationProjectInspection = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) =>
          isSuccessfulPaperReplicationProjectInspection(
            record,
            replicationProjectDirectory,
          ),
        );
      const getPaperReplicationProjectState = () =>
        replicationProjectDirectory
          ? parsePaperReplicationProjectState(
              toolExecutionRecords,
              replicationProjectDirectory,
            )
          : null;
      const hasSuccessfulPaperReplicationStateWrite = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) =>
          isSuccessfulPaperReplicationStateWrite(
            record,
            replicationProjectDirectory,
          ),
        );
      const hasSuccessfulPaperReplicationProjectFile = (fileName: string) =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) => {
          if (
            !isSuccessfulWorkspaceFileWrite(record, replicationProjectDirectory)
          ) {
            return false;
          }
          const input = record.input as { filePath?: unknown };
          return (
            typeof input.filePath === "string" &&
            input.filePath
              .replace(/\\/g, "/")
              .toLowerCase()
              .endsWith(`/${fileName.toLowerCase()}`)
          );
        });
      const completedPaperReplicationSubtasks = () =>
        toolExecutionRecords.filter(
          (record) => record.name === SUBAGENT_TASK_TOOL_NAME && record.ok,
        ).length;
      const hasCompletedPaperReplicationSubtasks = () =>
        !requiresPaperReplicationSubagentOrchestration ||
        completedPaperReplicationSubtasks() >= requiredPaperReplicationSubtasks;
      const hasReadPaperReplicationState = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) => {
          if (
            !isSuccessfulFileIoRead(record, "/paperpilot-replication.json") ||
            !record.input ||
            typeof record.input !== "object"
          ) {
            return false;
          }
          const input = record.input as { filePath?: unknown };
          return (
            typeof input.filePath === "string" &&
            isLocalPathInsideOrEqual(
              input.filePath,
              replicationProjectDirectory,
            )
          );
        });
      const hasValidPaperReplicationState = () =>
        Boolean(getPaperReplicationProjectState());
      const hasSuccessfulPaperReplicationCondaSetup = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) => {
          if (
            !isRunCommandMatching(
              record,
              /^\s*conda(?:\.exe)?\s+env\s+(?:create|update)\b/i,
              { requireSuccess: true },
            )
          ) {
            return false;
          }
          const input = record.input as {
            command?: unknown;
            cwd?: unknown;
          };
          return (
            typeof input.command === "string" &&
            isReplicationCondaSetupCommand(
              input.command,
              typeof input.cwd === "string" ? input.cwd : undefined,
              replicationProjectDirectory,
            )
          );
        });
      const hasAttemptedPaperReplicationDataValidation = () =>
        toolExecutionRecords.some((record) =>
          wasRunCommandAttempted(record, /validate[_ -]?data|data[_ -]?check/i),
        );
      const hasSuccessfulPaperReplicationDataValidation = () =>
        toolExecutionRecords.some((record) => {
          if (
            !isRunCommandMatching(
              record,
              /validate[_ -]?data|data[_ -]?check/i,
              { requireSuccess: true },
            ) ||
            !record.content ||
            typeof record.content !== "object"
          ) {
            return false;
          }
          const stdout = (record.content as { stdout?: unknown }).stdout;
          return (
            typeof stdout === "string" &&
            /(?:^|\n)PAPERPILOT_DATA_FINGERPRINT=\S+/.test(stdout)
          );
        });
      const hasAttemptedPaperReplicationSmokeTest = () =>
        toolExecutionRecords.some((record) =>
          wasRunCommandAttempted(record, /smoke[_ -]?test|preflight/i),
        );
      const hasSuccessfulPaperReplicationSmokeTest = () =>
        toolExecutionRecords.some((record) =>
          isRunCommandMatching(record, /smoke[_ -]?test|preflight/i, {
            requireSuccess: true,
          }),
        );
      const hasSuccessfulPaperReplicationExperiment = () =>
        toolExecutionRecords.some((record) =>
          isRunCommandMatching(
            record,
            /\b(train|run[_ -]?experiment|evaluate|eval)\b/i,
            { requireSuccess: true },
          ),
        );
      const hasAttemptedPaperReplicationExperiment = () =>
        toolExecutionRecords.some((record) =>
          wasRunCommandAttempted(
            record,
            /\b(train|run[_ -]?experiment|evaluate|eval)\b/i,
          ),
        );
      const hasPaperReplicationExperimentReceipt = () =>
        toolExecutionRecords.some((record) => {
          if (
            !wasRunCommandAttempted(
              record,
              /\b(train|run[_ -]?experiment|evaluate|eval)\b/i,
            ) ||
            !record.content ||
            typeof record.content !== "object"
          ) {
            return false;
          }
          return (
            typeof (record.content as { replicationReceiptPath?: unknown })
              .replicationReceiptPath === "string"
          );
        });
      const hasSuccessfulPaperReplicationExperimentResults = () =>
        Boolean(replicationProjectDirectory) &&
        toolExecutionRecords.some((record) => {
          if (
            !isSuccessfulWorkspaceFileWrite(record, replicationProjectDirectory)
          ) {
            return false;
          }
          const input = record.input as { filePath?: unknown };
          return (
            typeof input.filePath === "string" &&
            input.filePath
              .replace(/\\/g, "/")
              .endsWith("/docs/EXPERIMENT_RESULTS.md")
          );
        });
      const hasPaperReplicationStateWriteAfterExperiment = () => {
        let lastExperimentIndex = -1;
        let lastStateWriteIndex = -1;
        toolExecutionRecords.forEach((record, index) => {
          if (
            isRunCommandMatching(
              record,
              /\b(train|run[_ -]?experiment|evaluate|eval)\b/i,
              { requireSuccess: true },
            )
          ) {
            lastExperimentIndex = index;
          }
          if (
            replicationProjectDirectory &&
            isSuccessfulPaperReplicationStateWrite(
              record,
              replicationProjectDirectory,
            )
          ) {
            lastStateWriteIndex = index;
          }
        });
        return (
          lastExperimentIndex >= 0 && lastStateWriteIndex > lastExperimentIndex
        );
      };
      const hasGitCommitAfterExperiment = () => {
        let lastExperimentIndex = -1;
        const commitIndexes: number[] = [];
        toolExecutionRecords.forEach((record, index) => {
          if (
            isRunCommandMatching(
              record,
              /\b(train|run[_ -]?experiment|evaluate|eval)\b/i,
              { requireSuccess: true },
            )
          ) {
            lastExperimentIndex = index;
          }
          if (isSuccessfulGitCommit(record)) commitIndexes.push(index);
        });
        return (
          lastExperimentIndex >= 0 &&
          commitIndexes.some((index) => index > lastExperimentIndex)
        );
      };
      const hasFullReadAttempt = () =>
        toolExecutionRecords.some(
          (record) =>
            record.name === "paper_read" &&
            record.ok &&
            record.input &&
            typeof record.input === "object" &&
            (record.input as { mode?: unknown }).mode === "full",
        );
      const hasPaperReadScope =
        request.conversationKind === "paper" ||
        Boolean(request.activeItemId) ||
        Boolean(request.selectedPaperContexts?.length) ||
        Boolean(request.fullTextPaperContexts?.length) ||
        Boolean(request.pinnedPaperContexts?.length);
      const shouldFlushStreamBuffer = (value: string): boolean => {
        if (!value) return false;
        if (value.length >= 8) return true;
        return /(?:\n|[.!?,:;]\s?)$/u.test(value);
      };
      const completeRun = async (
        finalText: string,
        status: "completed" | "failed" = "completed",
        options: { emitFinalEvent?: boolean } = {},
      ): Promise<AgentRuntimeOutcome> => {
        let redactedFinalText = turnPathRedactor.redactTerminalText(finalText);
        if (
          status === "completed" &&
          hasLearningCheckpoint(request) &&
          params.signal?.aborted
        ) {
          status = "failed";
          redactedFinalText +=
            "\n\nLearning progress was not saved because this turn was cancelled.";
        }
        if (status === "completed") {
          let committed: LearningProgress[] = [];
          try {
            committed = await commitLearningCheckpoint(request);
          } catch (error) {
            status = "failed";
            redactedFinalText += `\n\nLearning state could not be saved: ${error instanceof Error ? error.message : String(error)}`;
          }
          if (status === "completed") {
            try {
              await syncLearningNotes(request, committed);
              if (committed.length)
                await emit({ type: "status", text: "Learning state saved" });
            } catch (error) {
              const warning = `Learning state saved, but note synchronization failed: ${error instanceof Error ? error.message : String(error)}`;
              redactedFinalText += `\n\n${warning}`;
              await emit({ type: "status", text: warning });
            }
          }
        }
        if (options.emitFinalEvent !== false) {
          await emit({
            type: "final",
            text: redactedFinalText,
          });
        }
        await finishAgentRun(runId, status, redactedFinalText);
        if (status === "completed") {
          await commitAgentReadActivities({
            conversationKey: request.conversationKey,
            activities: pendingReadActivities,
            resourceSignature: resourceContextPlan.resourceSignature,
          });
          await commitAgentCoverageActivities({
            conversationKey: request.conversationKey,
            activities: pendingReadActivities,
          });
          await appendAgentTranscriptMessages({
            conversationKey: request.conversationKey,
            compatibilityKey: transcriptCompatibilityKey,
            messages: turnPathRedactor.redactTerminalValue(
              newTranscriptMessages,
            ),
          });
          if (redactedFinalText) {
            await recordAgentTurn(
              request.conversationKey,
              turnPathRedactor.redactTerminalText(request.userText),
              toolsUsedThisTurn,
              redactedFinalText,
            );
          }
        }
        return status === "completed"
          ? {
              kind: "completed",
              runId,
              text: redactedFinalText,
              usedFallback: false,
            }
          : {
              kind: "failed",
              runId,
              text: redactedFinalText,
              usedFallback: false,
            };
      };
      const emitFinalStep = async (
        step: Extract<AgentModelStep, { kind: "final" }>,
        stepStreamedText: string,
      ): Promise<AgentRuntimeOutcome> => {
        const returnedText = step.text || "";
        const streamedTextOffset = stepStreamedText
          ? returnedText.indexOf(stepStreamedText)
          : -1;
        const finalText = stepStreamedText
          ? streamedTextOffset >= 0
            ? returnedText.slice(streamedTextOffset)
            : stepStreamedText
          : returnedText || currentAnswerText || "No response.";
        if (finalText) {
          if (!stepStreamedText) {
            currentAnswerText = finalText;
            await emit({
              type: "message_delta",
              text: finalText,
            });
          } else if (finalText.startsWith(stepStreamedText)) {
            const remainder = finalText.slice(stepStreamedText.length);
            if (remainder) {
              currentAnswerText += remainder;
              await emit({
                type: "message_delta",
                text: remainder,
              });
            }
          } else {
            currentAnswerText = finalText;
          }
        }
        newTranscriptMessages.push(
          step.assistantMessage ?? {
            role: "assistant",
            content: finalText,
          },
        );
        return completeRun(finalText, "completed");
      };
      const runModelStep = async (
        round: number,
        statusText: string,
      ): Promise<{ step: AgentModelStep; stepStreamedText: string }> => {
        if (params.signal?.aborted) {
          await finishAgentRun(
            runId,
            "cancelled",
            turnPathRedactor.redactTerminalText(currentAnswerText),
          );
          throw new Error("Aborted");
        }
        await emit({
          type: "status",
          text: statusText,
        });
        let stepStreamedText = "";
        let stepPendingDelta = "";
        const flushStepDelta = async () => {
          if (!stepPendingDelta) return;
          const text = stepPendingDelta;
          stepPendingDelta = "";
          currentAnswerText += text;
          await emit({
            type: "message_delta",
            text,
          });
        };
        const rollbackStepStreamedText = async () => {
          await flushStepDelta();
          if (!stepStreamedText) return;
          currentAnswerText = currentAnswerText.slice(
            0,
            Math.max(0, currentAnswerText.length - stepStreamedText.length),
          );
          await emit({
            type: "message_rollback",
            length: stepStreamedText.length,
            text: stepStreamedText,
          });
          stepStreamedText = "";
          stepPendingDelta = "";
        };
        const preflight = enforceAgentPromptBudget({
          messages,
          model: request.model,
          inputTokenCap: request.advanced?.inputTokenCap,
          conversationKey: request.conversationKey,
          resourceSignature: resourceContextPlan.resourceSignature,
        });
        if (preflight.changed) {
          await upsertAgentToolResultHandles(preflight.handleRecords);
          if (preflight.handleRecords.length) toolResultReadAvailable = true;
          messages.splice(0, messages.length, ...preflight.messages);
          adapter.resetState?.();
          await emit({
            type: "provider_event",
            providerType: "agent_context_budget",
            payload: {
              action: "compacted_model_prompt",
              beforeTokens: preflight.estimatedBeforeTokens,
              afterTokens: preflight.estimatedAfterTokens,
              softLimitTokens: preflight.softLimitTokens,
              contextWindow: preflight.contextWindow,
              reductions: preflight.reductions,
              handleCount: preflight.handleRecords.length,
            },
          });
        }
        const stepToolResultReadAvailable =
          toolResultReadAvailable || preflight.handleRecords.length > 0;
        setToolResultReadAvailability(request, stepToolResultReadAvailable);
        const stepToolSpecs = this.registry.listToolsForRequest(request);
        const stepContextWindow = preflight.contextWindow;
        const stepContextTokens = preflight.estimatedAfterTokens;
        if (stepContextTokens > 0 && stepContextWindow > 0) {
          await emit({
            type: "usage",
            round,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            contextTokens: stepContextTokens,
            contextWindow: stepContextWindow,
          });
        }
        const step = await adapter.runStep({
          request,
          messages,
          tools: stepToolSpecs,
          signal: params.signal,
          onTextDelta: async (delta) => {
            if (!delta) return;
            stepStreamedText += delta;
            stepPendingDelta += delta;
            if (shouldFlushStreamBuffer(stepPendingDelta)) {
              await flushStepDelta();
            }
          },
          onReasoning: async (reasoning) => {
            if (!reasoning.summary && !reasoning.details) return;
            await emit({
              type: "reasoning",
              round,
              stepId: reasoning.stepId,
              stepLabel: reasoning.stepLabel,
              summary: reasoning.summary,
              details: reasoning.details,
            });
          },
          onUsage: async (usage) => {
            const usageRecord = usage as unknown as Record<string, unknown>;
            const totalTokens = Math.max(0, usage.totalTokens || 0);
            const promptTokens = Math.max(0, usage.promptTokens || 0);
            const completionTokens = Math.max(0, usage.completionTokens || 0);
            const contextTokens =
              typeof usageRecord.contextTokens === "number" &&
              Number.isFinite(usageRecord.contextTokens)
                ? Math.max(0, usageRecord.contextTokens)
                : undefined;
            const contextWindow =
              typeof usageRecord.contextWindow === "number" &&
              Number.isFinite(usageRecord.contextWindow)
                ? Math.max(0, usageRecord.contextWindow)
                : typeof contextTokens === "number" && contextTokens > 0
                  ? stepContextWindow
                  : undefined;
            const contextWindowIsAuthoritative =
              usageRecord.contextWindowIsAuthoritative === true;
            const percentage =
              typeof usageRecord.percentage === "number" &&
              Number.isFinite(usageRecord.percentage)
                ? Math.max(0, Math.min(100, usageRecord.percentage))
                : undefined;
            const sessionId =
              typeof usageRecord.sessionId === "string" &&
              usageRecord.sessionId.trim()
                ? usageRecord.sessionId.trim()
                : undefined;
            const model =
              typeof usageRecord.model === "string" && usageRecord.model.trim()
                ? usageRecord.model.trim()
                : undefined;
            const cacheReadTokens =
              typeof usageRecord.cacheReadTokens === "number" &&
              Number.isFinite(usageRecord.cacheReadTokens)
                ? Math.max(0, usageRecord.cacheReadTokens)
                : undefined;
            const cacheWriteTokens =
              typeof usageRecord.cacheWriteTokens === "number" &&
              Number.isFinite(usageRecord.cacheWriteTokens)
                ? Math.max(0, usageRecord.cacheWriteTokens)
                : undefined;
            const cacheMissTokens =
              typeof usageRecord.cacheMissTokens === "number" &&
              Number.isFinite(usageRecord.cacheMissTokens)
                ? Math.max(0, usageRecord.cacheMissTokens)
                : undefined;
            const cacheHitRatio =
              typeof usageRecord.cacheHitRatio === "number" &&
              Number.isFinite(usageRecord.cacheHitRatio)
                ? Math.max(0, Math.min(1, usageRecord.cacheHitRatio))
                : undefined;
            const cacheProvider =
              typeof usageRecord.cacheProvider === "string" &&
              usageRecord.cacheProvider.trim()
                ? usageRecord.cacheProvider.trim()
                : undefined;
            if (
              totalTokens <= 0 &&
              promptTokens <= 0 &&
              completionTokens <= 0 &&
              !(typeof contextTokens === "number" && contextTokens > 0) &&
              !(typeof contextWindow === "number" && contextWindow > 0)
            ) {
              return;
            }
            await emit({
              type: "usage",
              round,
              promptTokens,
              completionTokens,
              totalTokens,
              ...(typeof contextTokens === "number" ? { contextTokens } : {}),
              ...(typeof contextWindow === "number" ? { contextWindow } : {}),
              ...(contextWindowIsAuthoritative
                ? { contextWindowIsAuthoritative: true }
                : {}),
              ...(typeof percentage === "number" ? { percentage } : {}),
              ...(sessionId ? { sessionId } : {}),
              ...(model ? { model } : {}),
              ...(typeof cacheReadTokens === "number"
                ? { cacheReadTokens }
                : {}),
              ...(typeof cacheWriteTokens === "number"
                ? { cacheWriteTokens }
                : {}),
              ...(typeof cacheMissTokens === "number"
                ? { cacheMissTokens }
                : {}),
              ...(typeof cacheHitRatio === "number" ? { cacheHitRatio } : {}),
              ...(cacheProvider ? { cacheProvider } : {}),
            });
          },
          onToolCall: async (call) => {
            await rollbackStepStreamedText();
            const outcome = await executeToolWorkflow(call, round, {
              modelCallId: call.id,
            });
            newTranscriptMessages.push({
              role: "assistant",
              content: "",
              tool_calls: [call],
            });
            if (outcome.delivery) {
              newTranscriptMessages.push({
                role: "tool",
                tool_call_id: outcome.delivery.callId,
                name: outcome.delivery.name,
                content: JSON.stringify(
                  outcome.delivery.content ?? {},
                  null,
                  2,
                ),
              });
              newTranscriptMessages.push(...outcome.delivery.followupMessages);
            }
            if (outcome.stopRun && outcome.finalText) {
              newTranscriptMessages.push({
                role: "assistant",
                content: outcome.finalText,
              });
            }
            return buildAdapterToolCallResult(outcome);
          },
        });
        await flushStepDelta();
        return {
          step,
          stepStreamedText,
        };
      };
      const requestActionResolution = async (
        action: AgentPendingAction,
      ): Promise<{
        requestId: string;
        resolution: AgentConfirmationResolution;
      }> => {
        const requestId = createConfirmationRequestId();
        if (
          getAgentApprovalMode() === "allow_all" &&
          action.mode !== "review"
        ) {
          const resolution: AgentConfirmationResolution = {
            approved: true,
            actionId: action.defaultActionId || "allow_all",
          };
          await emit({
            type: "status",
            text: `Automatically approved: ${action.title}`,
          });
          await emit({
            type: "confirmation_resolved",
            requestId,
            approved: true,
            actionId: resolution.actionId,
          });
          return { requestId, resolution };
        }
        let abortListener: (() => void) | undefined;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const resolution = new Promise<AgentConfirmationResolution>(
          (resolve) => {
            const settle = (value: AgentConfirmationResolution) => {
              if (timeout !== undefined) {
                this.clearTimeoutFn(timeout);
                timeout = undefined;
              }
              if (abortListener && params.signal) {
                params.signal.removeEventListener("abort", abortListener);
              }
              this.pendingConfirmations.delete(requestId);
              resolve(value);
            };
            this.pendingConfirmations.set(requestId, { resolve: settle });
            abortListener = () =>
              settle({ approved: false, actionId: "cancel" });
            timeout = this.setTimeoutFn(
              () => settle({ approved: false, actionId: "timeout" }),
              DEFAULT_AGENT_APPROVAL_TIMEOUT_MS,
            );
            if (params.signal?.aborted) abortListener();
            else
              params.signal?.addEventListener("abort", abortListener, {
                once: true,
              });
          },
        );
        await emit({
          type: "confirmation_required",
          requestId,
          action,
        });
        const settled = await resolution;
        if (settled.actionId === "timeout") {
          await emit({
            type: "status",
            text: "Approval timed out and was denied. Progress was saved; ask to continue when ready.",
          });
        }
        await emit({
          type: "confirmation_resolved",
          requestId,
          approved: settled.approved,
          actionId: settled.actionId,
          data: settled.data,
        });
        return {
          requestId,
          resolution: settled,
        };
      };
      const requestReplicationWorkspaceApproval =
        async (): Promise<boolean> => {
          if (replicationWorkspaceApproval === "approved") return true;
          if (replicationWorkspaceApproval === "denied") return false;
          const { resolution } = await requestActionResolution({
            toolName: "paper_replication_workspace",
            title: "Prepare paper-replication workspace",
            mode: "approval",
            requiresExplicitApproval: true,
            description:
              "Allow Paper Pilot to create or update the replication project in this paper's workspace. Git initialization and commits will still request their own confirmation.",
            confirmLabel: "Approve project preparation",
            cancelLabel: "Cancel",
            fields: [
              {
                type: "text",
                id: "workspacePath",
                label: "Project workspace",
                value: replicationProjectDirectory,
              },
              {
                type: "checklist",
                id: "plannedChanges",
                label: "Planned changes",
                items: [
                  {
                    id: "implementation",
                    label: "Create or update implementation source code",
                    checked: true,
                  },
                  {
                    id: "documentation",
                    label: "Create or update reproduction documentation",
                    checked: true,
                  },
                  {
                    id: "dataContract",
                    label:
                      "Create data validation and experiment configuration",
                    checked: true,
                  },
                  {
                    id: "condaEnvironment",
                    label:
                      "Create a project-local Conda environment from environment.yml",
                    checked: true,
                  },
                ],
              },
            ],
          });
          replicationWorkspaceApproval = resolution.approved
            ? "approved"
            : "denied";
          return resolution.approved;
        };
      const requestReplicationCondaSetupApproval = async (
        command: string,
        cwd: string,
      ): Promise<boolean> => {
        const previousDecision =
          paperReplicationCondaSetupDecisions.get(command);
        if (previousDecision !== undefined) return previousDecision;
        const { resolution } = await requestActionResolution({
          toolName: "paper_replication_conda_setup",
          title: "Create this project's Conda environment",
          mode: "review",
          requiresExplicitApproval: true,
          description:
            "Conda will install the packages declared in this project's environment.yml into its private .paperpilot/conda directory. This may download packages and use substantial disk space; it does not modify other projects' environments.",
          confirmLabel: "Create project environment",
          cancelLabel: "Cancel",
          fields: [
            {
              type: "code_preview",
              id: "command",
              label: "Conda command",
              value: command,
              language: "sh",
            },
            {
              type: "text",
              id: "cwd",
              label: "Project directory",
              value: cwd,
            },
            {
              type: "text",
              id: "timeout",
              label: "Maximum runtime (ms)",
              value: "300000",
            },
          ],
        });
        paperReplicationCondaSetupDecisions.set(command, resolution.approved);
        return resolution.approved;
      };
      const requestReplicationExperimentApproval = async (
        command: string,
        cwd: string,
        timeoutMs: number,
        kind: "smoke_test" | "experiment",
      ): Promise<boolean> => {
        if (approvedPaperReplicationExperimentCommands.has(command)) {
          return true;
        }
        if (deniedPaperReplicationExperimentCommands.has(command)) {
          return false;
        }
        const { resolution } = await requestActionResolution({
          toolName: "paper_replication_experiment",
          title:
            kind === "smoke_test"
              ? "Run bounded paper-replication preflight"
              : "Run bounded paper-replication experiment",
          mode: "review",
          requiresExplicitApproval: true,
          description:
            kind === "smoke_test"
              ? "Run the project's bounded data-backed smoke test using its isolated Conda interpreter."
              : "Run this local experiment using the current project's isolated Conda interpreter. Review its data inputs, resource use, and timeout before approving.",
          confirmLabel:
            kind === "smoke_test" ? "Run preflight" : "Run experiment",
          cancelLabel: "Cancel",
          fields: [
            {
              type: "code_preview",
              id: "command",
              label: "Command",
              value: command,
              language: "sh",
            },
            {
              type: "text",
              id: "cwd",
              label: "Project directory",
              value: cwd,
            },
            {
              type: "text",
              id: "timeout",
              label: "Maximum runtime (ms)",
              value: String(timeoutMs),
            },
          ],
        });
        if (resolution.approved) {
          approvedPaperReplicationExperimentCommands.add(command);
        } else {
          deniedPaperReplicationExperimentCommands.add(command);
        }
        return resolution.approved;
      };
      const runSubagentTask = async (
        call: AgentToolCall,
      ): Promise<ExecutedToolCall> => {
        const validation = validateSubagentTaskInput(call.arguments);
        if (!validation.ok) {
          return {
            input: call.arguments,
            toolResult: {
              callId: call.id,
              name: call.name,
              ok: false,
              content: { error: validation.error },
            },
          };
        }
        const title = `${++subagentTaskNumber}. ${
          validation.value.title || deriveSubagentTitle(validation.value.task)
        }`;
        const taskId = `subagent-${++subagentTaskInstanceCount}-${call.id}`;

        const subagentRequest: AgentRuntimeRequest = {
          ...request,
          userText: validation.value.task,
          history: [],
        };
        const paperContexts = [
          ...(request.selectedPaperContexts || []).map((paper) => ({
            ...paper,
            source: "selected" as const,
          })),
          ...(request.fullTextPaperContexts || []).map((paper) => ({
            ...paper,
            source: "full_text" as const,
          })),
          ...(request.pinnedPaperContexts || []).map((paper) => ({
            ...paper,
            source: "pinned" as const,
          })),
        ].filter(
          (paper, index, all) =>
            all.findIndex(
              (candidate) =>
                candidate.contextItemId === paper.contextItemId &&
                candidate.source === paper.source,
            ) === index,
        );
        const subagentModel = request.model || "unknown";
        await emit({
          type: "subagent_started",
          taskId,
          callId: call.id,
          title,
          task: validation.value.task,
          model: subagentModel,
          paperContexts,
        });
        const failSubagentTask = async (
          error: string,
        ): Promise<ExecutedToolCall> => {
          await emit({
            type: "subagent_failed",
            taskId,
            callId: call.id,
            title,
            task: validation.value.task,
            error,
          });
          return {
            input: validation.value,
            toolResult: {
              callId: call.id,
              name: call.name,
              ok: false,
              content: { error },
            },
          };
        };
        const subagent = this.adapterFactory(subagentRequest);
        if (!subagent.supportsTools(subagentRequest)) {
          return failSubagentTask(
            "The currently selected model does not support tools, so it cannot run a subagent task.",
          );
        }
        const readOnlyToolDefinitions = this.registry
          .listToolDefinitionsForRequest(subagentRequest)
          .filter(
            (tool) =>
              tool.spec.mutability === "read" &&
              tool.spec.name !== SUBAGENT_TASK_TOOL_NAME,
          );
        const readOnlyTools = readOnlyToolDefinitions.map((tool) => tool.spec);
        const initialSubagentMessages = await buildAgentInitialMessages(
          subagentRequest,
          readOnlyToolDefinitions,
          matchedSkills,
          undefined,
          { transcriptMessages: [] },
        );
        const subagentUserMessage =
          initialSubagentMessages[initialSubagentMessages.length - 1];
        const subagentMessages: AgentModelMessage[] = [
          ...initialSubagentMessages.slice(0, -1),
          {
            role: "system",
            content:
              "You are a focused subagent. Complete only the delegated task using the available read-only tools when needed. Do not propose or attempt edits, commands, or other side effects. Return a concise, evidence-based summary with concrete findings, uncertainties, and recommended next steps. You have a fresh conversation history: do not assume access to the parent conversation. Any active skill instructions that require writing files, running commands, Git operations, or user confirmations apply only to the orchestrating main Agent; perform only the evidence-gathering and read-only portions.",
          },
          ...(paperContexts.length
            ? [
                {
                  role: "system" as const,
                  content:
                    "The parent chat passed these paper contexts to you: " +
                    paperContexts
                      .map(
                        (paper) =>
                          `${paper.title} (${paper.source.replace("_", " ")})`,
                      )
                      .join("; ") +
                    ". Use paper_read to inspect the relevant sections or full text instead of assuming details from the parent conversation.",
                },
              ]
            : []),
          {
            ...subagentUserMessage,
            content: [
              typeof subagentUserMessage?.content === "string"
                ? subagentUserMessage.content
                : `Delegated task:\n${validation.value.task}`,
              validation.value.context
                ? `Essential context:\n${validation.value.context}`
                : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
          },
        ];
        let summary = "";
        const maxRounds = 6;
        try {
          for (
            let subagentRound = 1;
            subagentRound <= maxRounds;
            subagentRound++
          ) {
            const step = await subagent.runStep({
              request: subagentRequest,
              messages: subagentMessages,
              tools: readOnlyTools,
              signal: params.signal,
              onTextDelta: (delta) => {
                summary += delta;
                void emit({
                  type: "subagent_output_delta",
                  taskId,
                  text: delta,
                });
              },
              onToolCall: async (subagentCall) => {
                await emit({
                  type: "subagent_tool_activity",
                  taskId,
                  phase: "started",
                  name: subagentCall.name,
                  args: subagentCall.arguments,
                });
                const prepared = await this.registry.prepareExecution(
                  subagentCall,
                  {
                    ...context,
                    request: subagentRequest,
                    currentAnswerText: "",
                  },
                );
                if (prepared.kind === "confirmation") {
                  await emit({
                    type: "subagent_tool_activity",
                    taskId,
                    phase: "completed",
                    name: subagentCall.name,
                    args: subagentCall.arguments,
                    ok: false,
                  });
                  return {
                    success: false,
                    contentItems: [
                      {
                        type: "inputText",
                        text: "This subagent is restricted to read-only tools that do not require confirmation.",
                      },
                    ],
                  };
                }
                await emit({
                  type: "subagent_tool_activity",
                  taskId,
                  phase: "completed",
                  name: subagentCall.name,
                  args: subagentCall.arguments,
                  ok: prepared.execution.result.ok,
                });
                return {
                  success: prepared.execution.result.ok,
                  contentItems: [
                    {
                      type: "inputText",
                      text: stringifyToolDeliveryContent(
                        prepared.execution.result.content,
                      ),
                    },
                  ],
                };
              },
            });
            if (step.kind === "final") {
              summary = step.text || summary;
              if (summary.trim()) {
                const completedSummary = summary.trim().slice(0, 12000);
                await emit({
                  type: "subagent_completed",
                  taskId,
                  callId: call.id,
                  title,
                  task: validation.value.task,
                  model: subagentModel,
                  summary: completedSummary,
                  rounds: subagentRound,
                });
                return {
                  input: validation.value,
                  toolResult: {
                    callId: call.id,
                    name: call.name,
                    ok: true,
                    content: {
                      title,
                      task: validation.value.task,
                      summary: completedSummary,
                      model: subagentModel,
                      rounds: subagentRound,
                    },
                  },
                };
              }
              break;
            }
            subagentMessages.push(
              step.assistantMessage ?? {
                role: "assistant",
                content: "",
                tool_calls: step.calls,
              },
            );
            for (const toolCall of step.calls) {
              const toolDefinition = this.registry.getTool(toolCall.name);
              if (
                !toolDefinition ||
                toolDefinition.spec.mutability !== "read" ||
                toolCall.name === SUBAGENT_TASK_TOOL_NAME
              ) {
                await emit({
                  type: "subagent_tool_activity",
                  taskId,
                  phase: "completed",
                  name: toolCall.name,
                  ok: false,
                });
                subagentMessages.push({
                  role: "tool",
                  tool_call_id: toolCall.id,
                  name: toolCall.name,
                  content:
                    "This subagent can execute only registered read-only tools.",
                });
                continue;
              }
              await emit({
                type: "subagent_tool_activity",
                taskId,
                phase: "started",
                name: toolCall.name,
                args: toolCall.arguments,
              });
              const prepared = await this.registry.prepareExecution(toolCall, {
                ...context,
                request: subagentRequest,
                currentAnswerText: "",
              });
              const result =
                prepared.kind === "result"
                  ? prepared.execution.result
                  : {
                      callId: toolCall.id,
                      name: toolCall.name,
                      ok: false,
                      content: {
                        error:
                          "Subagents cannot execute tools that require confirmation.",
                      },
                    };
              await emit({
                type: "subagent_tool_activity",
                taskId,
                phase: "completed",
                name: toolCall.name,
                args: toolCall.arguments,
                ok: result.ok,
              });
              subagentMessages.push({
                role: "tool",
                tool_call_id: toolCall.id,
                name: toolCall.name,
                content: stringifyToolDeliveryContent(result.content),
              });
            }
          }
        } catch (error) {
          return failSubagentTask(
            error instanceof Error
              ? `Subagent task failed: ${error.message}`
              : `Subagent task failed: ${String(error)}`,
          );
        }
        return failSubagentTask(
          "Subagent did not return a final summary within the six-round limit.",
        );
      };
      const runPaperReplicationSubagents = async (): Promise<void> => {
        if (!requiresPaperReplicationSubagentOrchestration) return;
        const tasks = requiresPaperReplicationProjectWrite
          ? [
              {
                title: "Method and implementation evidence",
                task: "Extract the paper's confirmed method, architecture, loss functions, optimization details, and implementation-critical hyperparameters. Distinguish evidence from assumptions.",
              },
              {
                title: "Data and evaluation contract",
                task: "Derive the complete data contract and experiment protocol: required data layout, schema, preprocessing, splits, metrics, baselines, and reproducibility controls.",
              },
              {
                title: "Project compatibility plan",
                task: "Inspect the current paper-replication project context for compatibility when available; otherwise propose a minimal but complete implementation module structure, CLI/configuration layout, and verification plan.",
              },
            ]
          : [
              {
                title: "Data validation status",
                task: "Inspect the replication state and identify the exact data-validation checks, expected artifacts, and blockers before the next experiment.",
              },
              {
                title: "Next experiment plan",
                task: "Analyze the next bounded experiment: required command, metrics, acceptance criteria, likely failure modes, and the result/conclusion content that must be recorded.",
              },
            ];
        const summaries: string[] = [];
        await emit({
          type: "status",
          text: `Delegating ${tasks.length} paper-replication subtasks…`,
        });
        for (const [index, task] of tasks.entries()) {
          const call = buildSyntheticToolCall(SUBAGENT_TASK_TOOL_NAME, {
            title: task.title,
            task: task.task,
          });
          const executed = await runSubagentTask(call);
          const result = executed.toolResult;
          toolsUsedThisTurn.push(result.name);
          toolExecutionRecords.push({
            name: result.name,
            ok: result.ok,
            input: executed.input,
            content: result.content,
          });
          if (
            result.ok &&
            result.content &&
            typeof result.content === "object" &&
            typeof (result.content as { summary?: unknown }).summary ===
              "string"
          ) {
            summaries.push(
              `Subagent ${index + 1} report:\n${(
                result.content as { summary: string }
              ).summary.slice(0, 4000)}`,
            );
          }
        }
        if (summaries.length) {
          messages.push({
            role: "user",
            content:
              "Use the following isolated subagent reports as your working evidence. Integrate them, resolve conflicts against tool evidence, and do not repeat their full investigation in the main context.\n\n" +
              summaries.join("\n\n"),
          });
        }
      };
      await runPaperReplicationSubagents();
      const completedRunCommands = new Map<
        string,
        {
          toolResult: AgentToolResult;
          toolDefinition?: import("./types").AgentToolDefinition<any, any>;
        }
      >();
      const executePreparedToolCall = async (
        call: AgentToolCall,
        round: number,
        options: {
          inheritedApproval?: AgentInheritedApproval;
        } = {},
      ): Promise<ExecutedToolCall> => {
        const commandArguments =
          call.name === "run_command" &&
          call.arguments &&
          typeof call.arguments === "object"
            ? (call.arguments as Record<string, unknown>)
            : null;
        const command =
          typeof commandArguments?.command === "string"
            ? commandArguments.command
            : typeof commandArguments?.cmd === "string"
              ? commandArguments.cmd
              : typeof commandArguments?.shell_command === "string"
                ? commandArguments.shell_command
                : typeof commandArguments?.shellCommand === "string"
                  ? commandArguments.shellCommand
                  : null;
        const requestedCwd =
          typeof commandArguments?.cwd === "string"
            ? commandArguments.cwd
            : undefined;
        const effectiveCwd =
          shouldUseReplicationPython && !requestedCwd
            ? replicationProjectDirectory
            : requestedCwd;
        const hasPythonInvocation =
          command !== null && isReplicationPythonCommand(command);
        const classifiedReplicationCommand =
          shouldUseReplicationPython && command
            ? classifyPaperReplicationCommand(command)
            : null;
        const isPythonVersionQuery =
          command !== null && isReplicationPythonVersionQuery(command);
        const blocksUnclassifiedPythonCommand =
          shouldUseReplicationPython &&
          hasPythonInvocation &&
          !classifiedReplicationCommand &&
          !isPythonVersionQuery &&
          !requiresPaperReplicationExecution;
        const replicationCommandKind =
          classifiedReplicationCommand ||
          (shouldUseReplicationPython &&
          hasPythonInvocation &&
          requiresPaperReplicationExecution
            ? "experiment"
            : null);
        const isValidReplicationCondaSetup =
          replicationCommandKind === "conda_setup" &&
          Boolean(replicationProjectDirectory) &&
          isReplicationCondaSetupCommand(
            command || "",
            effectiveCwd,
            replicationProjectDirectory,
          );
        const isInvalidCondaEnvironmentMutation =
          shouldUseReplicationPython &&
          command !== null &&
          isCondaEnvironmentMutationCommand(command) &&
          !isValidReplicationCondaSetup;
        const isUnsupportedCondaEnvironmentActivation =
          shouldUseReplicationPython &&
          command !== null &&
          isCondaEnvironmentActivationCommand(command);
        const resolvedCall =
          command !== null
            ? {
                ...call,
                arguments: {
                  ...commandArguments,
                  ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
                  ...(isValidReplicationCondaSetup
                    ? { timeoutMs: 300000 }
                    : {}),
                  command: shouldUseReplicationPython
                    ? rewritePythonCommandForReplication(
                        command,
                        replicationPythonExecutable,
                      )
                    : command,
                },
              }
            : call;
        const runCommandKey =
          resolvedCall.name === "run_command" &&
          resolvedCall.arguments &&
          typeof resolvedCall.arguments === "object" &&
          typeof (resolvedCall.arguments as { command?: unknown }).command ===
            "string"
            ? JSON.stringify([
                (resolvedCall.arguments as { cwd?: unknown }).cwd || "",
                (resolvedCall.arguments as { command: string }).command.trim(),
              ])
            : null;
        if (runCommandKey) {
          const cached = completedRunCommands.get(runCommandKey);
          if (cached) {
            return {
              input: resolvedCall.arguments,
              toolDefinition: cached.toolDefinition,
              toolResult: {
                ...cached.toolResult,
                callId: resolvedCall.id,
              },
            };
          }
        }
        await emit({
          type: "tool_call",
          callId: resolvedCall.id,
          name: resolvedCall.name,
          args: resolvedCall.arguments,
        });
        toolsUsedThisTurn.push(resolvedCall.name);
        let executedCall: {
          toolResult: AgentToolResult;
          toolDefinition?: import("./types").AgentToolDefinition<any, any>;
          input?: unknown;
        };
        if (resolvedCall.name === SUBAGENT_TASK_TOOL_NAME) {
          executedCall = await runSubagentTask(resolvedCall);
        } else {
          let commandStartedAt: number;
          const resolvedCommand =
            resolvedCall.name === "run_command" &&
            resolvedCall.arguments &&
            typeof resolvedCall.arguments === "object" &&
            typeof (resolvedCall.arguments as { command?: unknown }).command ===
              "string"
              ? (resolvedCall.arguments as { command: string }).command
              : "";
          const projectState = getPaperReplicationProjectState();
          const isReplicationExperimentCommand =
            replicationCommandKind === "experiment";
          const isReplicationDataValidationCommand =
            replicationCommandKind === "data_validation";
          const isReplicationSmokeTestCommand =
            replicationCommandKind === "smoke_test";
          const isReplicationContinuationExecution =
            requiresPaperReplicationExecution;
          const blocksExperimentForInvalidData =
            isReplicationExperimentCommand &&
            isReplicationContinuationExecution &&
            (!hasSuccessfulPaperReplicationDataValidation() ||
              !hasSuccessfulPaperReplicationSmokeTest());
          const blocksSmokeTestBeforeDataValidation =
            isReplicationSmokeTestCommand &&
            isReplicationContinuationExecution &&
            !hasSuccessfulPaperReplicationDataValidation();
          const needsValidReplicationState =
            (isReplicationDataValidationCommand ||
              isReplicationSmokeTestCommand ||
              isReplicationExperimentCommand) &&
            isReplicationContinuationExecution &&
            (!hasReadPaperReplicationState() || !projectState);
          const blocksExperimentForNonExecutionObjective =
            isReplicationExperimentCommand &&
            isReplicationContinuationExecution &&
            projectState !== null &&
            !["replicate", "reimplement"].includes(projectState.objective.mode);
          const blocksPythonWithoutProjectEnvironment =
            shouldUseReplicationPython &&
            hasPythonInvocation &&
            !replicationCondaEnvironmentReady;
          const isReplicationPipInstall =
            shouldUseReplicationPython &&
            command !== null &&
            isReplicationPipInstallCommand(command);
          const replicationCondaManifestExists =
            hasSuccessfulPaperReplicationProjectFile("environment.yml") ||
            (replicationCondaPaths
              ? await localReplicationFileExists(replicationCondaPaths.manifest)
              : false);
          const isReplicationFileWrite =
            (requiresPaperReplicationProjectWrite ||
              requiresPaperReplicationContinuation) &&
            resolvedCall.name === "file_io" &&
            resolvedCall.arguments &&
            typeof resolvedCall.arguments === "object" &&
            (resolvedCall.arguments as { action?: unknown }).action === "write";
          const blocksProjectWriteBeforeInspection =
            requiresPaperReplicationProjectWrite &&
            isReplicationFileWrite &&
            !hasSuccessfulPaperReplicationProjectInspection();
          const blocksProjectWriteBeforeSubtasks =
            isReplicationFileWrite && !hasCompletedPaperReplicationSubtasks();
          const requiresReplicationWorkspaceApproval =
            requiresPaperReplicationProjectWrite &&
            isReplicationFileWrite &&
            replicationWorkspaceApproval !== "approved";
          if (blocksProjectWriteBeforeSubtasks) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error: `Paper-replication orchestration requires ${requiredPaperReplicationSubtasks} successful subagent task summaries before writing project files. Delegate narrow evidence, implementation/data, and evaluation/project-inspection tasks with subagent_task, then integrate their concise results.`,
                },
              },
            };
          } else if (blocksProjectWriteBeforeInspection) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Refusing to write a paper-replication project before its workspace directory has been inspected. Enumerate the project directory and inspect Git status first; if existing content is unrelated to the current paper, ask the user how to proceed.",
                },
              },
            };
          } else if (
            requiresReplicationWorkspaceApproval &&
            !(await requestReplicationWorkspaceApproval())
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "User did not approve paper-replication workspace preparation.",
                },
              },
            };
          } else if (isUnsupportedCondaEnvironmentActivation) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Do not activate or run a named/shared Conda environment for paper replication. Use the project's absolute `.paperpilot/conda` Python executable; Paper Pilot rewrites Python, pip, and pytest commands to that prefix.",
                },
              },
            };
          } else if (isInvalidCondaEnvironmentMutation) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Refusing to create or modify a shared/named Conda environment. Use `conda env create --yes --prefix .paperpilot/conda --file environment.yml` (or `conda env update --yes --prune --prefix .paperpilot/conda --file environment.yml`) with this paper project as the working directory.",
                },
              },
            };
          } else if (isReplicationPipInstall) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Do not install packages ad hoc with pip in a replication project. Add pinned dependencies to environment.yml and use the explicitly approved project-local `conda env update` command so the environment remains reproducible.",
                },
              },
            };
          } else if (
            isValidReplicationCondaSetup &&
            !replicationCondaManifestExists
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Refusing to create a project environment before its environment.yml has been written and verified in this project.",
                },
              },
            };
          } else if (
            blocksPythonWithoutProjectEnvironment &&
            !isValidReplicationCondaSetup
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "This paper project has no usable private Conda interpreter yet. Create or update `.paperpilot/conda` from this project's `environment.yml` first; system or another project's Python, pip, or pytest is not used.",
                },
              },
            };
          } else if (blocksUnclassifiedPythonCommand) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Python code in paper-replication projects must be run as the declared validator, bounded smoke test, or a separately approved experiment. Give the check an explicit command/script name and document its budget; arbitrary Python commands are not run implicitly.",
                },
              },
            };
          } else if (
            needsValidReplicationState &&
            !hasValidPaperReplicationState()
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "The saved paperpilot-replication.json is missing or invalid. Read/update it to schemaVersion 2 with an explicit objective mode, phase, and project-local Conda environment before running data validation or experiments.",
                },
              },
            };
          } else if (
            blocksExperimentForNonExecutionObjective ||
            (isReplicationExperimentCommand &&
              isReplicationContinuationExecution &&
              !projectState)
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Training/evaluation is allowed only for a project whose schema-versioned objective is `replicate` or `reimplement`. Audit and infeasible objectives must not be reported as experiments; update the project scope only when supported by the user's decision and paper evidence.",
                },
              },
            };
          } else if (
            isReplicationExperimentCommand &&
            isReplicationContinuationExecution &&
            hasAttemptedPaperReplicationExperiment()
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Only one experiment command is allowed per continuation turn. Record its result and request another approved run in a later turn.",
                },
              },
            };
          } else if (blocksSmokeTestBeforeDataValidation) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "The data validator must exit zero and print `PAPERPILOT_DATA_FINGERPRINT=<stable-id>` before a data-backed smoke test. Fix the validation/fingerprint issue first.",
                },
              },
            };
          } else if (blocksExperimentForInvalidData) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "Refusing to run an experiment until both data validation and the bounded smoke test succeed in this turn. Write a preflight report and fix the reported issues first.",
                },
              },
            };
          } else if (
            isValidReplicationCondaSetup &&
            !(await requestReplicationCondaSetupApproval(
              resolvedCommand,
              effectiveCwd || replicationProjectDirectory,
            ))
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "User declined or cancelled this project's Conda environment setup.",
                },
              },
            };
          } else if (
            isReplicationSmokeTestCommand &&
            !(await requestReplicationExperimentApproval(
              resolvedCommand,
              effectiveCwd || replicationProjectDirectory,
              typeof (resolvedCall.arguments as { timeoutMs?: unknown })
                .timeoutMs === "number"
                ? (resolvedCall.arguments as { timeoutMs: number }).timeoutMs
                : 60000,
              "smoke_test",
            ))
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error:
                    "User declined or cancelled the replication smoke test.",
                },
              },
            };
          } else if (
            isReplicationExperimentCommand &&
            !(await requestReplicationExperimentApproval(
              resolvedCommand,
              effectiveCwd || replicationProjectDirectory,
              typeof (resolvedCall.arguments as { timeoutMs?: unknown })
                .timeoutMs === "number"
                ? (resolvedCall.arguments as { timeoutMs: number }).timeoutMs
                : 60000,
              "experiment",
            ))
          ) {
            executedCall = {
              input: resolvedCall.arguments,
              toolResult: {
                callId: resolvedCall.id,
                name: resolvedCall.name,
                ok: false,
                content: {
                  error: "User declined or cancelled the experiment.",
                },
              },
            };
          } else {
            const previousCondaApproval =
              request.metadata?.approvedPaperReplicationCondaCommand;
            const previousReplicationRunApproval =
              request.metadata?.approvedPaperReplicationRunCommand;
            if (isValidReplicationCondaSetup) {
              request.metadata = {
                ...(request.metadata || {}),
                approvedPaperReplicationCondaCommand: resolvedCommand.trim(),
              };
            }
            if (
              isReplicationSmokeTestCommand ||
              isReplicationExperimentCommand
            ) {
              request.metadata = {
                ...(request.metadata || {}),
                approvedPaperReplicationRunCommand: resolvedCommand.trim(),
              };
            }
            commandStartedAt = this.now();
            let execution;
            try {
              execution = await this.registry.prepareExecution(
                resolvedCall,
                {
                  ...context,
                  currentAnswerText,
                },
                {
                  inheritedApproval: options.inheritedApproval,
                },
              );
            } finally {
              if (isValidReplicationCondaSetup) {
                const metadata = { ...(request.metadata || {}) };
                if (previousCondaApproval === undefined) {
                  delete metadata.approvedPaperReplicationCondaCommand;
                } else {
                  metadata.approvedPaperReplicationCondaCommand =
                    previousCondaApproval;
                }
                request.metadata = metadata;
              }
              if (
                isReplicationSmokeTestCommand ||
                isReplicationExperimentCommand
              ) {
                const metadata = { ...(request.metadata || {}) };
                if (previousReplicationRunApproval === undefined) {
                  delete metadata.approvedPaperReplicationRunCommand;
                } else {
                  metadata.approvedPaperReplicationRunCommand =
                    previousReplicationRunApproval;
                }
                request.metadata = metadata;
              }
            }
            if (execution.kind === "confirmation") {
              const { resolution } = await requestActionResolution(
                execution.action,
              );
              if (resolution.approved) commandStartedAt = this.now();
              const confirmedExecution = resolution.approved
                ? await execution.execute(resolution.data)
                : execution.deny(resolution.data);
              executedCall = {
                toolResult: confirmedExecution.result,
                toolDefinition: confirmedExecution.tool,
                input: confirmedExecution.input,
              };
            } else {
              executedCall = {
                toolResult: execution.execution.result,
                toolDefinition: execution.execution.tool,
                input: execution.execution.input,
              };
            }
            if (
              shouldUseReplicationPython &&
              replicationCommandKind &&
              executedCall.toolResult.name === "run_command" &&
              executedCall.toolResult.content &&
              typeof executedCall.toolResult.content === "object" &&
              typeof (executedCall.toolResult.content as { exitCode?: unknown })
                .exitCode === "number"
            ) {
              const content =
                executedCall.toolResult.content &&
                typeof executedCall.toolResult.content === "object"
                  ? (executedCall.toolResult.content as Record<string, unknown>)
                  : {};
              const exitCode =
                typeof content.exitCode === "number" ? content.exitCode : -1;
              if (isValidReplicationCondaSetup && exitCode === 0) {
                replicationCondaEnvironmentReady =
                  await isReplicationCondaEnvironmentReady(
                    replicationProjectDirectory,
                  );
                if (!replicationCondaEnvironmentReady) {
                  executedCall.toolResult = {
                    ...executedCall.toolResult,
                    ok: false,
                    content: {
                      ...content,
                      error:
                        "Conda returned exit code 0, but the project's private Python executable was not found at the expected prefix.",
                    },
                  };
                }
              }
              paperReplicationReceiptSequence += 1;
              const stdout =
                typeof content.stdout === "string" ? content.stdout : "";
              const stderr =
                typeof content.stderr === "string" ? content.stderr : "";
              const dataFingerprint = toolExecutionRecords
                .slice()
                .reverse()
                .map((record) => {
                  const recordContent =
                    record.content && typeof record.content === "object"
                      ? (record.content as Record<string, unknown>)
                      : {};
                  return typeof recordContent.stdout === "string"
                    ? recordContent.stdout.match(
                        /(?:^|\n)PAPERPILOT_DATA_FINGERPRINT=(\S+)/,
                      )?.[1]
                    : undefined;
                })
                .find((value): value is string => Boolean(value));
              const previousGitRevision = toolExecutionRecords
                .slice()
                .reverse()
                .find((record) =>
                  isRunCommandMatching(
                    record,
                    /\bgit\b.*\brev-parse\s+HEAD\b/i,
                    { requireSuccess: true },
                  ),
                )?.content;
              const revisionText =
                previousGitRevision && typeof previousGitRevision === "object"
                  ? (previousGitRevision as { stdout?: unknown }).stdout
                  : undefined;
              const revision =
                typeof revisionText === "string"
                  ? revisionText.trim().match(/\b[0-9a-f]{40}\b/i)?.[0]
                  : undefined;
              try {
                const receiptPath = await writePaperReplicationCommandReceipt(
                  {
                    projectDirectory: replicationProjectDirectory,
                    runId,
                    sequence: paperReplicationReceiptSequence,
                    timestamp: new Date(commandStartedAt).toISOString(),
                    durationMs: this.now() - commandStartedAt,
                    command:
                      typeof (resolvedCall.arguments as { command?: unknown })
                        .command === "string"
                        ? (resolvedCall.arguments as { command: string })
                            .command
                        : resolvedCommand,
                    cwd: effectiveCwd,
                    exitCode,
                    stdout,
                    stderr,
                    ...(revision ? { gitRevision: revision } : {}),
                    ...(dataFingerprint ? { dataFingerprint } : {}),
                  },
                  replicationCommandKind,
                );
                executedCall.toolResult = {
                  ...executedCall.toolResult,
                  content: {
                    ...content,
                    replicationReceiptPath: receiptPath,
                  },
                };
              } catch (error) {
                executedCall.toolResult = {
                  ...executedCall.toolResult,
                  ok: false,
                  content: {
                    ...content,
                    error:
                      error instanceof Error
                        ? `Command finished, but its experiment receipt could not be saved: ${error.message}`
                        : `Command finished, but its experiment receipt could not be saved: ${String(error)}`,
                  },
                };
              }
            }
          }
        }
        const { toolResult } = executedCall;
        toolExecutionRecords.push({
          name: toolResult.name,
          ok: toolResult.ok,
          input: executedCall.input,
          content: toolResult.content,
        });
        if (
          toolResult.ok &&
          toolResult.name === "file_io" &&
          executedCall.input &&
          typeof executedCall.input === "object"
        ) {
          const fileInput = executedCall.input as {
            action?: unknown;
            filePath?: unknown;
          };
          if (
            (fileInput.action === "read" || fileInput.action === "write") &&
            typeof fileInput.filePath === "string" &&
            fileInput.filePath
              .replace(/\\/g, "/")
              .endsWith("/paperpilot-replication.json")
          ) {
            const state = getPaperReplicationProjectState();
            if (state) {
              await emit({
                type: "status",
                text:
                  `Paper replication · ${state.objective.mode} · ${state.phase} · Next: ` +
                  state.nextAction.replace(/\s+/g, " ").slice(0, 180),
              });
            }
          }
        }
        if (toolResult.ok) {
          consecutiveToolErrors = 0;
          pendingReadActivities.push({
            toolName: toolResult.name,
            toolLabel:
              typeof executedCall.toolDefinition?.presentation?.label ===
              "string"
                ? executedCall.toolDefinition.presentation.label
                : undefined,
            input: executedCall.input,
            content: toolResult.content,
            artifacts: toolResult.artifacts,
            request,
            timestamp: this.now(),
          });
        } else {
          const rawError = readToolError(toolResult);
          if (countsTowardToolErrorCircuitBreaker(rawError)) {
            consecutiveToolErrors += 1;
          } else {
            consecutiveToolErrors = 0;
          }
          if (rawError && rawError.toLowerCase() !== "user denied action") {
            await emit({
              type: "tool_error",
              callId: toolResult.callId,
              name: toolResult.name,
              error: rawError,
              round,
            });
          }
        }
        await emit({
          type: "tool_result",
          callId: toolResult.callId,
          name: toolResult.name,
          ok: toolResult.ok,
          content: toolResult.content,
          artifacts: toolResult.artifacts,
        });
        if (runCommandKey) {
          completedRunCommands.set(runCommandKey, {
            toolResult,
            toolDefinition: executedCall.toolDefinition,
          });
        }
        return executedCall;
      };
      const buildToolDelivery = async (
        toolResult: AgentToolResult,
        callId: string,
        toolDefinition?: import("./types").AgentToolDefinition<any, any>,
        contentOverride?: unknown,
        extraFollowupMessages: AgentModelMessage[] = [],
      ): Promise<ToolWorkflowDelivery> => {
        const followupMessage = toolDefinition?.buildFollowupMessage
          ? await toolDefinition.buildFollowupMessage(toolResult, {
              ...context,
              currentAnswerText,
            })
          : await buildArtifactFollowupMessage(toolResult, {
              contentInputs:
                resolveCapabilitiesContentInputs(adapterCapabilities),
              modelName: request.model,
            });
        const filteredFollowupMessage = filterFollowupMessageForCapabilities(
          followupMessage,
          adapterCapabilities,
          request.model,
        );
        const followupMessages = extraFollowupMessages
          .map((message) =>
            filterFollowupMessageForCapabilities(
              message,
              adapterCapabilities,
              request.model,
            ),
          )
          .filter((message): message is AgentModelMessage => Boolean(message));
        if (filteredFollowupMessage) {
          followupMessages.push(filteredFollowupMessage);
        }
        return {
          callId,
          name: toolResult.name,
          content: contentOverride ?? toolResult.content,
          followupMessages,
        };
      };
      const executeToolWorkflow = async (
        call: AgentToolCall,
        round: number,
        options: {
          modelCallId?: string;
          suppressModelDelivery?: boolean;
          inheritedApproval?: AgentInheritedApproval;
        } = {},
      ): Promise<ToolWorkflowOutcome> => {
        const executedCall = await executePreparedToolCall(call, round, {
          inheritedApproval: options.inheritedApproval,
        });
        const { toolResult, toolDefinition, input } = executedCall;
        const deliveryCallId = options.modelCallId || call.id;

        if (
          toolResult.ok &&
          toolDefinition?.createResultReviewAction &&
          toolDefinition.resolveResultReview
        ) {
          const currentResult = toolResult;
          const currentInput = input;
          while (true) {
            const reviewAction = await toolDefinition.createResultReviewAction(
              currentInput as never,
              currentResult,
              {
                ...context,
                currentAnswerText,
              },
            );
            if (!reviewAction) {
              if (options.suppressModelDelivery) {
                return { toolResult: currentResult };
              }
              return {
                toolResult: currentResult,
                delivery: await buildToolDelivery(
                  currentResult,
                  deliveryCallId,
                  toolDefinition,
                ),
              };
            }

            const { resolution } = await requestActionResolution(reviewAction);
            const reviewOutcome = await toolDefinition.resolveResultReview(
              currentInput as never,
              currentResult,
              resolution,
              {
                ...context,
                currentAnswerText,
              },
            );

            if (reviewOutcome.kind === "deliver") {
              return options.suppressModelDelivery
                ? { toolResult: currentResult }
                : {
                    toolResult: currentResult,
                    delivery: await buildToolDelivery(
                      currentResult,
                      deliveryCallId,
                      toolDefinition,
                      reviewOutcome.toolMessageContent,
                      reviewOutcome.followupMessages || [],
                    ),
                  };
            }

            if (reviewOutcome.kind === "stop") {
              return {
                toolResult: currentResult,
                stopRun: true,
                finalText: reviewOutcome.finalText,
              };
            }

            const chainedCall = buildSyntheticToolCall(
              reviewOutcome.call.name,
              reviewOutcome.call.arguments,
            );
            const chainedOutcome = await executeToolWorkflow(
              chainedCall,
              round,
              {
                modelCallId: deliveryCallId,
                suppressModelDelivery: Boolean(reviewOutcome.terminalText),
                inheritedApproval: reviewOutcome.call.inheritedApproval,
              },
            );
            if (reviewOutcome.terminalText) {
              const finalText = chainedOutcome.toolResult.ok
                ? reviewOutcome.terminalText.onSuccess
                : isUserDeniedToolResult(chainedOutcome.toolResult)
                  ? reviewOutcome.terminalText.onDenied
                  : reviewOutcome.terminalText.onError;
              return {
                toolResult: chainedOutcome.toolResult,
                stopRun: true,
                finalText,
              };
            }
            return chainedOutcome;
          }
        }

        if (options.suppressModelDelivery) {
          return { toolResult };
        }
        return {
          toolResult,
          delivery: await buildToolDelivery(
            toolResult,
            deliveryCallId,
            toolDefinition,
          ),
        };
      };
      const rollbackCommittedStreamedText = async (
        stepStreamedText: string,
      ): Promise<void> => {
        if (!stepStreamedText) return;
        currentAnswerText = currentAnswerText.slice(
          0,
          Math.max(0, currentAnswerText.length - stepStreamedText.length),
        );
        await emit({
          type: "message_rollback",
          length: stepStreamedText.length,
          text: stepStreamedText,
        });
      };
      const readPaperReplicationStateBeforeContinuation = async (
        round: number,
      ): Promise<{
        stopRun: boolean;
        finalText?: string;
      }> => {
        paperReplicationStatePreflightUsed = true;
        const call = buildSyntheticToolCall("file_io", {
          action: "read",
          filePath: `${replicationProjectDirectory}/paperpilot-replication.json`,
        });
        const assistantToolMessage: AgentModelMessage = {
          role: "assistant",
          content: "",
          tool_calls: [call],
        };
        messages.push(assistantToolMessage);
        newTranscriptMessages.push(assistantToolMessage);
        const outcome = await executeToolWorkflow(call, round, {
          modelCallId: call.id,
        });
        if (outcome.delivery) {
          const toolMessage: AgentModelMessage = {
            role: "tool",
            tool_call_id: outcome.delivery.callId,
            name: outcome.delivery.name,
            content: JSON.stringify(outcome.delivery.content ?? {}, null, 2),
          };
          messages.push(toolMessage);
          newTranscriptMessages.push(toolMessage);
          for (const followupMessage of outcome.delivery.followupMessages) {
            messages.push(followupMessage);
            newTranscriptMessages.push(followupMessage);
          }
        }
        return {
          stopRun: Boolean(outcome.stopRun),
          finalText: outcome.finalText,
        };
      };
      const continuationRounds =
        requiresPaperReplicationProjectWrite ||
        requiresPaperReplicationContinuation
          ? 8
          : 4;
      const totalRoundLimit = maxRounds + continuationRounds;
      let continuationCheckpointCreated = false;
      const createContinuationCheckpoint = async (): Promise<void> => {
        if (continuationCheckpointCreated) return;
        continuationCheckpointCreated = true;
        await emit({
          type: "status",
          text: "Checkpointing progress and continuing agent…",
        });
        const compacted = compactAgentTranscript({
          messages,
          budget: budgetState,
          force: true,
          conversationKey: request.conversationKey,
          resourceSignature: resourceContextPlan.resourceSignature,
        });
        if (compacted.compacted) {
          const systemMessages = messages.filter(
            (message) => message.role === "system",
          );
          messages.splice(
            0,
            messages.length,
            ...systemMessages,
            ...compacted.messages,
          );
          await upsertAgentToolResultHandles(compacted.handleRecords);
          if (compacted.handleRecords.length) toolResultReadAvailable = true;
          await emit({ type: "context_compacted", automatic: true });
        }
        const continuationMessage: AgentModelMessage = {
          role: "user",
          content:
            "Execution checkpoint reached. Continue from the completed tool results and preserved context. Complete the next bounded necessary actions, then return a concise final answer with completed work, remaining blockers, and the exact next step. Do not repeat completed inspections or tool calls unless new evidence requires it.",
        };
        messages.push(continuationMessage);
        newTranscriptMessages.push(continuationMessage);
      };
      let learningResumeUsed = false;
      let learningCheckpointCorrectionUsed = false;
      for (let round = 1; round <= totalRoundLimit; round += 1) {
        if (learningActive && !learningResumeUsed) {
          learningResumeUsed = true;
          const call = buildSyntheticToolCall("paper_learning", {
            mode: "resume",
          });
          const assistantMessage: AgentModelMessage = {
            role: "assistant",
            content: "",
            tool_calls: [call],
          };
          messages.push(assistantMessage);
          newTranscriptMessages.push(assistantMessage);
          const result = await executeToolWorkflow(call, round, {
            modelCallId: call.id,
          });
          const toolMessage: AgentModelMessage = {
            role: "tool",
            tool_call_id: call.id,
            name: call.name,
            content: stringifyToolDeliveryContent(
              result.delivery?.content ?? result.toolResult.content,
            ),
          };
          messages.push(toolMessage);
          newTranscriptMessages.push(toolMessage);
        }
        if (round === maxRounds + 1) {
          await createContinuationCheckpoint();
        }
        let stepResult: { step: AgentModelStep; stepStreamedText: string };
        try {
          stepResult = await runModelStep(
            round,
            round === 1
              ? "Running agent"
              : `Continuing agent (${round}/${totalRoundLimit})`,
          );
        } catch (err) {
          if (err instanceof AgentPromptBudgetError) {
            return await completeRun(err.message, "failed");
          }
          throw err;
        }
        const { step, stepStreamedText } = stepResult;
        if (step.kind === "final") {
          if (learningActive && !hasLearningCheckpoint(request)) {
            await rollbackCommittedStreamedText(stepStreamedText);
            if (!learningCheckpointCorrectionUsed) {
              learningCheckpointCorrectionUsed = true;
              const correction: AgentModelMessage = {
                role: "user",
                content:
                  "Learning mode requires an automatic database checkpoint for this completed round. Call paper_learning with mode:'progress' and a source-grounded LearningProgress record, without filePath. Retain prior goals and statuses only when valid; new explained points remain explained_unverified unless a recorded substantive user answer supports assessment. Include actual coverage, gaps and nextEntry. Never fabricate an answer or paper evidence just to save. If the source cannot be read, state the storage blocker explicitly.",
              };
              messages.push(
                step.assistantMessage ?? {
                  role: "assistant",
                  content: step.text || stepStreamedText,
                },
                correction,
              );
              newTranscriptMessages.push(correction);
              continue;
            }
            return await completeRun(
              `${step.text || stepStreamedText}\n\nLearning progress was not saved because no valid source-checked checkpoint was produced.`,
              "failed",
            );
          }
          if (
            intent.requiresFullPaperRead &&
            hasPaperReadScope &&
            !hasFullReadAttempt()
          ) {
            await rollbackCommittedStreamedText(stepStreamedText);
            if (!fullReadCorrectionUsed) {
              fullReadCorrectionUsed = true;
              const assistantCorrectionMessage: AgentModelMessage =
                step.assistantMessage ?? {
                  role: "assistant",
                  content: step.text || stepStreamedText,
                };
              const userCorrectionMessage: AgentModelMessage = {
                role: "user",
                content:
                  "Correction for this turn: the user explicitly requested exhaustive full-text reading. Call `paper_read({ mode:'full' })` for the active or explicitly targeted paper now. Overview and targeted retrieval do not satisfy this request. Preserve the returned coverage receipt, and if it is partial or unreadable, state that limitation instead of claiming the whole text was read.",
              };
              messages.push(assistantCorrectionMessage, userCorrectionMessage);
              newTranscriptMessages.push(
                assistantCorrectionMessage,
                userCorrectionMessage,
              );
              continue;
            }
            return await completeRun(
              "I could not complete the requested full-text read because the model did not call `paper_read({ mode:'full' })` after being corrected.",
              "failed",
            );
          }
          if (
            requiresFileNoteWrite &&
            !hasSuccessfulFileWrite() &&
            isNotesDirectoryConfigured()
          ) {
            await rollbackCommittedStreamedText(stepStreamedText);
            if (!noteWriteCorrectionUsed) {
              noteWriteCorrectionUsed = true;
              const assistantCorrectionMessage: AgentModelMessage =
                step.assistantMessage ?? {
                  role: "assistant",
                  content: stepStreamedText,
                };
              const userCorrectionMessage: AgentModelMessage = {
                role: "user",
                content:
                  'Correction for this turn: the user\'s request requires writing a Markdown note to the configured notes directory. Call `file_io` with `action: "write"` now, using the configured notes directory/default target path and a clear `.md` filename.' +
                  (noteWritePolicy
                    ? ` Default target path: ${noteWritePolicy.defaultTargetPath}.`
                    : "") +
                  " Do not put the note body in chat. If a write is impossible, explain the setup problem briefly.",
              };
              messages.push(assistantCorrectionMessage, userCorrectionMessage);
              newTranscriptMessages.push(
                assistantCorrectionMessage,
                userCorrectionMessage,
              );
              continue;
            }
            const nickname = getNotesDirectoryNickname().trim();
            const targetLabel = nickname ? `${nickname} note` : "note";
            return await completeRun(
              `I could not complete the ${targetLabel} write because the model did not call \`file_io({ action:'write', filePath, content })\` after being corrected.`,
              "failed",
            );
          }
          const preparationState = getPaperReplicationProjectState();
          const requiresRunnableReplication =
            preparationState?.objective.mode === "replicate" ||
            preparationState?.objective.mode === "reimplement";
          const requiresProjectCondaEnvironment =
            Boolean(preparationState) &&
            preparationState?.objective.mode !== "not_feasible";
          if (
            requiresPaperReplicationProjectWrite &&
            (!hasSuccessfulPaperReplicationProjectInspection() ||
              !hasSuccessfulPaperReplicationProjectWrite() ||
              !hasSuccessfulPaperReplicationStateWrite() ||
              !preparationState ||
              (requiresProjectCondaEnvironment &&
                !hasSuccessfulPaperReplicationProjectFile("environment.yml")) ||
              (requiresProjectCondaEnvironment &&
                (!hasSuccessfulPaperReplicationCondaSetup() ||
                  !replicationCondaEnvironmentReady)) ||
              (requiresRunnableReplication &&
                (!hasSuccessfulPaperReplicationImplementationSource() ||
                  (!hasSuccessfulPaperReplicationProjectFile(
                    "scripts/smoke_test.py",
                  ) &&
                    !hasSuccessfulPaperReplicationProjectFile(
                      "scripts/smoke_test.sh",
                    ) &&
                    !hasSuccessfulPaperReplicationProjectFile(
                      "scripts/smoke_test.R",
                    )) ||
                  !hasSuccessfulPaperReplicationSmokeTest())) ||
              !hasSuccessfulPaperReplicationGitCommit())
          ) {
            await rollbackCommittedStreamedText(stepStreamedText);
            if (replicationWorkspaceApproval === "unknown") {
              if (!(await requestReplicationWorkspaceApproval())) {
                return await completeRun(
                  "Paper-replication project preparation was cancelled. No project files were created or changed.",
                );
              }
              const approvalMessage: AgentModelMessage = {
                role: "user",
                content:
                  "The user explicitly approved paper-replication workspace preparation. Inspect the workspace first, then call the required tools to create the implementation, documentation, and initial Git commit. Do not only describe those actions in chat.",
              };
              messages.push(approvalMessage);
              newTranscriptMessages.push(approvalMessage);
              continue;
            }
            if (paperReplicationCompletionCorrections < 3) {
              paperReplicationCompletionCorrections += 1;
              const missing: string[] = [];
              if (!hasSuccessfulPaperReplicationProjectInspection()) {
                missing.push(
                  "a successful project-directory inspection before writing",
                );
              }
              if (!hasSuccessfulPaperReplicationProjectWrite()) {
                missing.push("a project file write");
              }
              if (!preparationState) {
                missing.push(
                  "a valid schemaVersion 2 paperpilot-replication.json with objective mode",
                );
              }
              if (
                requiresProjectCondaEnvironment &&
                !hasSuccessfulPaperReplicationProjectFile("environment.yml")
              ) {
                missing.push("the project's pinned environment.yml");
              }
              if (
                requiresProjectCondaEnvironment &&
                !hasSuccessfulPaperReplicationCondaSetup()
              ) {
                missing.push(
                  "a confirmed Conda create/update using the private project prefix",
                );
              }
              if (
                requiresProjectCondaEnvironment &&
                !replicationCondaEnvironmentReady
              ) {
                missing.push("the project's Conda Python executable");
              }
              if (
                requiresRunnableReplication &&
                !hasSuccessfulPaperReplicationImplementationSource()
              ) {
                missing.push("a runnable implementation source-file write");
              }
              if (
                requiresRunnableReplication &&
                !hasSuccessfulPaperReplicationSmokeTest()
              ) {
                missing.push(
                  "a successful bounded smoke test in the project Conda environment",
                );
              }
              if (!hasSuccessfulPaperReplicationGitCommit()) {
                missing.push("a successful Git commit");
              }
              const assistantCorrectionMessage: AgentModelMessage =
                step.assistantMessage ?? {
                  role: "assistant",
                  content: stepStreamedText,
                };
              const userCorrectionMessage: AgentModelMessage = {
                role: "user",
                content:
                  "Correction for this turn: this paper-replication preparation request is not complete. Missing: " +
                  `${missing.join(", ")}. ` +
                  `Use the exact paper workspace directory opened by the UI: ${replicationProjectDirectory}. ` +
                  "For replicate/reimplement objectives, write actual runnable implementation code and a bounded smoke test. Write environment.yml and schemaVersion 2 project state with the selected objective. Create/update the private Conda prefix only with the approved project-local Conda command, then run the smoke test with its private Python executable. Add the Conda prefix to .gitignore and commit only project files. " +
                  "Do not claim completion in chat before all missing actions are confirmed. If an action is impossible, report its specific tool or setup error.",
              };
              messages.push(assistantCorrectionMessage, userCorrectionMessage);
              newTranscriptMessages.push(
                assistantCorrectionMessage,
                userCorrectionMessage,
              );
              continue;
            }
            return await completeRun(
              "I could not prepare the paper-replication project because its project state, isolated Conda environment, validation/smoke test, or Git commit was not confirmed after repeated corrections.",
              "failed",
            );
          }
          if (
            requiresPaperReplicationContinuation &&
            !hasReadPaperReplicationState() &&
            !paperReplicationStatePreflightUsed &&
            toolExecutionRecords.length === 0 &&
            this.registry.getTool("file_io")
          ) {
            await rollbackCommittedStreamedText(stepStreamedText);
            const preflight =
              await readPaperReplicationStateBeforeContinuation(round);
            if (preflight.stopRun) {
              return await completeRun(
                preflight.finalText || currentAnswerText,
                "completed",
              );
            }
            continue;
          }
          const continuationState = getPaperReplicationProjectState();
          const isExecutableProjectObjective =
            continuationState?.objective.mode === "replicate" ||
            continuationState?.objective.mode === "reimplement";
          const validationFailed =
            hasAttemptedPaperReplicationDataValidation() &&
            !hasSuccessfulPaperReplicationDataValidation();
          const smokeTestFailed =
            hasAttemptedPaperReplicationSmokeTest() &&
            !hasSuccessfulPaperReplicationSmokeTest();
          const preflightFailed = validationFailed || smokeTestFailed;
          const experimentWasAttempted =
            hasAttemptedPaperReplicationExperiment();
          const successfulExperimentNeedsReceipt =
            hasSuccessfulPaperReplicationExperiment() &&
            !hasPaperReplicationExperimentReceipt();
          const successfulExperimentNeedsReport =
            hasSuccessfulPaperReplicationExperiment() &&
            !hasSuccessfulPaperReplicationExperimentResults();
          const successfulExperimentNeedsState =
            hasSuccessfulPaperReplicationExperiment() &&
            !hasPaperReplicationStateWriteAfterExperiment();
          const successfulExperimentNeedsCommit =
            hasSuccessfulPaperReplicationExperiment() &&
            !hasGitCommitAfterExperiment();
          const experimentReceiptMissing =
            experimentWasAttempted && !hasPaperReplicationExperimentReceipt();
          const validationAndSmokeTestsPassed =
            hasSuccessfulPaperReplicationDataValidation() &&
            hasSuccessfulPaperReplicationSmokeTest();
          const failedPreflightReportMissing =
            preflightFailed &&
            ((validationFailed &&
              !hasSuccessfulPaperReplicationProjectFile(
                "docs/DATA_VALIDATION.md",
              )) ||
              (smokeTestFailed &&
                !hasSuccessfulPaperReplicationProjectFile(
                  "docs/PREFLIGHT_REPORT.md",
                )) ||
              !hasSuccessfulPaperReplicationStateWrite());
          const experimentOutcomeIncomplete =
            !experimentWasAttempted ||
            experimentReceiptMissing ||
            (hasSuccessfulPaperReplicationExperiment() &&
              (successfulExperimentNeedsReceipt ||
                successfulExperimentNeedsReport ||
                successfulExperimentNeedsState ||
                successfulExperimentNeedsCommit)) ||
            (!hasSuccessfulPaperReplicationExperiment() &&
              (!hasSuccessfulPaperReplicationExperimentResults() ||
                !hasSuccessfulPaperReplicationStateWrite()));
          const continuationIsIncomplete =
            !hasReadPaperReplicationState() ||
            !continuationState ||
            (requiresPaperReplicationExecution &&
              isExecutableProjectObjective &&
              (!hasAttemptedPaperReplicationDataValidation() ||
                failedPreflightReportMissing ||
                (hasSuccessfulPaperReplicationDataValidation() &&
                  !hasAttemptedPaperReplicationSmokeTest()) ||
                (validationAndSmokeTestsPassed &&
                  !preflightFailed &&
                  experimentOutcomeIncomplete)));
          if (
            requiresPaperReplicationContinuation &&
            continuationIsIncomplete
          ) {
            await rollbackCommittedStreamedText(stepStreamedText);
            if (paperReplicationContinuationCorrections < 5) {
              paperReplicationContinuationCorrections += 1;
              const missing: string[] = [];
              if (!hasReadPaperReplicationState()) {
                missing.push("a read of paperpilot-replication.json");
              }
              if (!continuationState) {
                missing.push("a valid schemaVersion 2 objective/state record");
              }
              if (
                requiresPaperReplicationExecution &&
                isExecutableProjectObjective &&
                !hasAttemptedPaperReplicationDataValidation()
              ) {
                missing.push("a data-validation command attempt");
              }
              if (
                requiresPaperReplicationExecution &&
                isExecutableProjectObjective &&
                hasSuccessfulPaperReplicationDataValidation() &&
                !hasAttemptedPaperReplicationSmokeTest()
              ) {
                missing.push("a bounded data-backed smoke test");
              }
              if (validationFailed) {
                missing.push(
                  "docs/DATA_VALIDATION.md and an updated project state",
                );
              } else if (smokeTestFailed) {
                missing.push(
                  "docs/PREFLIGHT_REPORT.md and an updated project state",
                );
              } else if (
                requiresPaperReplicationExecution &&
                isExecutableProjectObjective &&
                hasSuccessfulPaperReplicationDataValidation() &&
                hasSuccessfulPaperReplicationSmokeTest()
              ) {
                if (!experimentWasAttempted) {
                  missing.push("one bounded experiment command");
                }
                if (successfulExperimentNeedsReceipt) {
                  missing.push("an automatically saved command receipt");
                }
                if (
                  successfulExperimentNeedsReport ||
                  (!hasSuccessfulPaperReplicationExperiment() &&
                    !hasSuccessfulPaperReplicationExperimentResults())
                ) {
                  missing.push("docs/EXPERIMENT_RESULTS.md");
                }
                if (
                  successfulExperimentNeedsState ||
                  (!hasSuccessfulPaperReplicationExperiment() &&
                    !hasSuccessfulPaperReplicationStateWrite())
                ) {
                  missing.push("updated schemaVersion 2 project state");
                }
                if (successfulExperimentNeedsCommit) {
                  missing.push("a Git commit after the experiment");
                }
              }
              const assistantCorrectionMessage: AgentModelMessage =
                step.assistantMessage ?? {
                  role: "assistant",
                  content: stepStreamedText,
                };
              const userCorrectionMessage: AgentModelMessage = {
                role: "user",
                content: validationFailed
                  ? "Correction for this turn: data validation did not pass the runtime acceptance check (nonzero exit or missing `PAPERPILOT_DATA_FINGERPRINT=<stable-id>`). Do not run training or evaluation. " +
                    `Write ${replicationProjectDirectory}/docs/DATA_VALIDATION.md with the exact failed checks and remediation, and update paperpilot-replication.json to a blocked/awaiting-data phase. ` +
                    "Then explain that the data is not yet accepted."
                  : smokeTestFailed
                    ? "Correction for this turn: the bounded smoke test failed. Do not run training/evaluation. " +
                      `Write ${replicationProjectDirectory}/docs/PREFLIGHT_REPORT.md with the exact command, failure, and remediation, and update paperpilot-replication.json.`
                    : "Correction for this turn: this continuation is not complete. Missing: " +
                      `${missing.join(", ")}. ` +
                      `Work in ${replicationProjectDirectory}. For replicate/reimplement objectives, read state, validate data, run a data-backed smoke test, then execute one approved bounded experiment. Each executed validator, preflight, and experiment command is automatically recorded under docs/experiment-receipts/. ` +
                      "Write results and updated state, and commit only the generated project files before claiming the experiment completed. For audit/not_feasible objectives, do not run training or evaluation.",
              };
              messages.push(assistantCorrectionMessage, userCorrectionMessage);
              newTranscriptMessages.push(
                assistantCorrectionMessage,
                userCorrectionMessage,
              );
              continue;
            }
            return await completeRun(
              "I could not complete the paper-replication continuation because its saved state, data validation, preflight, experiment report, or commit requirements remained incomplete after repeated corrections.",
              "failed",
            );
          }
          return await emitFinalStep(step, stepStreamedText);
        }

        // The step returned tool_calls, not a final answer.  Any text the
        // model streamed during this step is intermediate "thinking" text
        // (e.g. "Let me read more of the paper...") that should appear in
        // the agent trace but NOT in the final chat answer.  Roll it back.
        await rollbackCommittedStreamedText(stepStreamedText);

        const calls = step.calls.slice(0, maxToolCallsPerRound);
        const assistantToolMessage: AgentModelMessage = {
          ...step.assistantMessage,
          tool_calls: Array.isArray(step.assistantMessage.tool_calls)
            ? step.assistantMessage.tool_calls.slice(0, maxToolCallsPerRound)
            : step.assistantMessage.tool_calls,
        };
        messages.push(assistantToolMessage);
        newTranscriptMessages.push(assistantToolMessage);
        if (!calls.length) break;
        for (const call of calls) {
          const outcome = await executeToolWorkflow(call, round, {
            modelCallId: call.id,
          });
          if (outcome.delivery) {
            const toolMessage: AgentModelMessage = {
              role: "tool",
              tool_call_id: outcome.delivery.callId,
              name: outcome.delivery.name,
              content: JSON.stringify(outcome.delivery.content ?? {}, null, 2),
            };
            messages.push(toolMessage);
            newTranscriptMessages.push(toolMessage);
            for (const followupMessage of outcome.delivery.followupMessages) {
              messages.push(followupMessage);
              newTranscriptMessages.push(followupMessage);
            }
          }
          if (outcome.stopRun) {
            const stopFinalText = outcome.finalText || currentAnswerText;
            if (stopFinalText) {
              newTranscriptMessages.push({
                role: "assistant",
                content: stopFinalText,
              });
            }
            return await completeRun(stopFinalText, "completed");
          }
          if (consecutiveToolErrors >= 3) {
            const finalText =
              currentAnswerText ||
              "Agent stopped after repeated tool errors. Please adjust the request and try again.";
            return await completeRun(finalText, "failed");
          }
        }
      }

      const finalText =
        currentAnswerText ||
        "Agent reached its bounded execution limit before producing a final answer. Progress was checkpointed; ask it to continue to resume from the completed work.";
      return await completeRun(finalText, "failed");
    } finally {
      discardLearningCheckpoint(request);
      pathLease.release();
    }
  }
}
