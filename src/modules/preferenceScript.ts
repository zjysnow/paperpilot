import { config } from "../../package.json";
import { t } from "../utils/i18n";
import {
  isLearningNoteSyncEnabled,
  setLearningNoteSyncEnabled,
} from "../utils/learningNoteSyncConfig";
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_TEMPERATURE,
} from "../utils/llmDefaults";
import { HTML_NS } from "../utils/domHelpers";
import { registerAddonDialog } from "../utils/dialogRegistry";
import {
  normalizeMaxTokensForModel,
  normalizeOptionalInputTokenCap,
  normalizeTemperature,
} from "../utils/normalization";
import {
  getModelInputModeLabel,
  getModelInputModeOptionsForRuntime,
  normalizeModelInputModeForRuntime,
  resolveModelInputMode,
} from "../utils/modelInputMode";
import {
  createEmptyProviderGroup,
  createProviderModelEntry,
  getModelProviderGroups,
  getProviderDisplayName,
  setModelProviderGroups,
  type ModelProviderAuthMode,
  type ModelProviderGroup,
  type ModelProviderModel,
} from "../utils/modelProviders";
import {
  PROVIDER_PRESETS,
  detectProviderPreset,
  getProviderPreset,
  getProviderPresetProtocolOptions,
  type ProviderPresetId,
} from "../utils/providerPresets";
import {
  isProviderProtocol,
  normalizeProviderProtocolForAuthMode,
  getProviderProtocolSpec,
  type ProviderProtocol,
} from "../utils/providerProtocol";
import { runProviderConnectionTest } from "../utils/providerConnectionTest";
import { requiresProviderApiKey } from "../utils/providerAuth";
import {
  startCopilotDeviceFlow,
  pollCopilotDeviceAuth,
  resolveCopilotAccessToken,
  fetchCopilotModelList,
  fetchOpenAICompatibleModelList,
  callEmbeddings,
} from "../utils/llmClient";
import { resetEmbeddingFailedFlags } from "./contextPanel/pdfContext";
import { clearRetrievalCandidateCache } from "./contextPanel/multiContextPlanner";
import {
  FONT_SCALE_DEFAULT_PERCENT,
  FONT_SCALE_MAX_PERCENT,
  FONT_SCALE_MIN_PERCENT,
  MESSAGE_LINE_SPACING_DEFAULT_PERCENT,
  MESSAGE_LINE_SPACING_MAX_PERCENT,
  MESSAGE_LINE_SPACING_MIN_PERCENT,
  MESSAGE_PARAGRAPH_SPACING_DEFAULT_PX,
  MESSAGE_PARAGRAPH_SPACING_MAX_PX,
  MESSAGE_PARAGRAPH_SPACING_MIN_PX,
  MESSAGE_WORD_SPACING_DEFAULT_PX,
  MESSAGE_WORD_SPACING_MAX_PX,
  MESSAGE_WORD_SPACING_MIN_PX,
} from "./contextPanel/constants";
import {
  applyPanelFontScale,
  getFontScalePref,
  getMessageFontFamilyPref,
  getMessageLineSpacingPref,
  getMessageParagraphSpacingPref,
  getMessageWordSpacingPref,
  setFontScalePref,
  setMessageFontFamilyPref,
  setMessageLineSpacingPref,
  setMessageParagraphSpacingPref,
  setMessageWordSpacingPref,
} from "./contextPanel/prefHelpers";
import {
  setPanelFontScalePercent,
  setMessageFontFamily,
  setMessageLineSpacingPercent,
  setMessageParagraphSpacingPx,
  setMessageWordSpacingPx,
} from "./contextPanel/state";
import { openSkillManagerWindow } from "./skillManagerWindow";
import {
  DifyClient,
  discoverDifyAppMetadata,
  createDifyBackendId,
  getDifyBackends,
  getDifyConfig,
  createDifyChatAppId,
  setDifyConfig,
  DEFAULT_DIFY_BASE_URL,
  type DifyBackendConfig,
  type DifyChatAppConfig,
} from "../utils/dify";

import { joinLocalPath } from "../utils/localPath";
import {
  isMineruEnabled,
  getMineruApiKey,
  getMineruCloudModel,
  isMineruForceOcrEnabled,
  getMineruMcpTier,
  getMineruMode,
  type MineruCloudModel,
  type MineruMcpTier,
  type MineruMode,
  normalizeMineruCloudModel,
  normalizeMineruMcpTier,
  setMineruEnabled,
  setMineruApiKey,
  setMineruCloudModel,
  setMineruForceOcrEnabled,
  setMineruMcpTier,
  setMineruMode,
  isGlobalAutoParseEnabled,
  setGlobalAutoParseEnabled,
  isMineruSyncEnabled,
  setMineruSyncEnabled,
  getMineruMaxAutoPages,
  normalizeMineruMaxAutoPages,
  setMineruMaxAutoPages,
  getMineruExcludePatterns,
  setMineruExcludePatterns,
} from "../utils/mineruConfig";
import {
  getNotesDirectoryPath,
  setNotesDirectoryPath,
  getNotesDirectoryFolder,
  setNotesDirectoryFolder,
  getNotesDirectoryAttachmentsFolder,
  setNotesDirectoryAttachmentsFolder,
  getNotesDirectoryNickname,
  setNotesDirectoryNickname,
  getObsidianExecutablePath,
  setObsidianExecutablePath,
} from "../utils/notesDirectoryConfig";
import {
  getWorkspaceDirectory,
  setWorkspaceDirectory,
  getVSCodeExecutablePath,
  setVSCodeExecutablePath,
  verifyWorkspaceDirectoryAccess,
} from "../utils/workspaceDirectoryConfig";
import {
  discoverReplicationPythonEnvironments,
  getReplicationPythonEnvironment,
  setReplicationPythonEnvironment,
} from "../utils/replicationEnvironmentConfig";
import {
  isSubagentsEnabled,
  setSubagentsEnabled,
} from "../utils/subagentConfig";
import { testMineruConnection } from "../utils/mineruClient";
import { testMineruMcpConnection } from "../utils/mineruMcp";
import {
  getOrCreateZoteroMcpBearerToken,
  getZoteroMcpServerUrl,
  getZoteroMcpVSCodeConfig,
  isZoteroMcpServerEnabled,
  resetZoteroMcpBearerToken,
} from "../agent/mcp/server";
import {
  MINERU_PARSE_FILTERS_CHANGED_EVENT,
  registerMineruManagerScript,
} from "./mineruManagerScript";
import {
  cleanSyncedMineruPackages,
  repairMineruSyncPackages,
} from "./contextPanel/mineruSync";

type PrefKey = "systemPrompt";

const pref = (key: PrefKey) => `${config.prefsPrefix}.${key}`;

const getPref = (key: PrefKey): string => {
  const value = Zotero.Prefs.get(pref(key), true);
  return typeof value === "string" ? value : "";
};

const setPref = (key: PrefKey, value: string) =>
  Zotero.Prefs.set(pref(key), value, true);

const CUSTOMIZED_API_HELPER_TEXT =
  "Choose a preset above, or switch to Customized to enter a full base URL or endpoint manually.";

const COPILOT_API_HELPER_TEXT =
  "GitHub Copilot uses device-based login. Click Login to authenticate via GitHub.";
const DEFAULT_COPILOT_API_BASE = "https://api.githubcopilot.com";
const MAX_PROVIDER_COUNT = 10;
const INITIAL_PROVIDER_COUNT = 1;
const DEFAULT_LOCAL_API_BASE = "http://127.0.0.1:8080/v1";
const registeredPreferenceWindows = new WeakSet<Window>();

type ProviderProfile = {
  label: string;
  modelPlaceholder: string;
  defaultModel: string;
};

const PROVIDER_PROFILES: ProviderProfile[] = [
  {
    label: "Provider A",
    modelPlaceholder: "llama-swap model alias",
    defaultModel: "",
  },
  { label: "Provider B", modelPlaceholder: "gpt-4o", defaultModel: "" },
  { label: "Provider C", modelPlaceholder: "gemini-2.5-pro", defaultModel: "" },
  {
    label: "Provider D",
    modelPlaceholder: "deepseek-v4-flash",
    defaultModel: "",
  },
];

function getProviderProfile(index: number): ProviderProfile {
  if (index < PROVIDER_PROFILES.length) {
    const p = PROVIDER_PROFILES[index];
    return { ...p, label: t(p.label) };
  }
  const letter = String.fromCharCode("A".charCodeAt(0) + index);
  return {
    label: t(`Provider ${letter}`),
    modelPlaceholder: "",
    defaultModel: "",
  };
}

function normalizeProviderPresetId(value: unknown): ProviderPresetId {
  if (typeof value !== "string") return "customized";
  if (value === "ollama") return "local_openai_compatible";
  return value === "local_openai_compatible" || value === "customized"
    ? (value as ProviderPresetId)
    : "customized";
}

function getPresetSelectHelperText(presetId: ProviderPresetId): string {
  if (presetId === "customized") {
    return t(CUSTOMIZED_API_HELPER_TEXT);
  }
  return `${t(getProviderPreset(presetId).helperText)} ${t("Switch to Customized to edit the URL manually.")}`;
}

function getProtocolOptions(
  authMode: ModelProviderAuthMode,
  presetId: ProviderPresetId,
): ProviderProtocol[] {
  if (authMode === "copilot_auth")
    return ["openai_chat_compat", "responses_api"];
  return getProviderPresetProtocolOptions(presetId);
}

function resolveSelectedProtocol(
  group: ModelProviderGroup,
  presetId: ProviderPresetId,
): ProviderProtocol {
  const allowed = getProtocolOptions(group.authMode, presetId);
  if (presetId !== "customized") {
    const defaultProtocol =
      group.authMode === "copilot_auth"
        ? "openai_chat_compat"
        : getProviderPreset(presetId).defaultProtocol;
    return allowed.includes(defaultProtocol) ? defaultProtocol : allowed[0];
  }
  const shouldInferCustomizedProtocol =
    presetId === "customized" &&
    group.providerProtocol === "openai_chat_compat";
  const normalized = normalizeProviderProtocolForAuthMode({
    protocol: shouldInferCustomizedProtocol
      ? undefined
      : group.providerProtocol,
    authMode: group.authMode,
    apiBase: group.apiBase,
  });
  return allowed.includes(normalized) ? normalized : allowed[0];
}

function resolveModelSelectedProtocol(
  group: ModelProviderGroup,
  presetId: ProviderPresetId,
  modelEntry: ModelProviderModel,
): ProviderProtocol {
  const allowed = getProtocolOptions(group.authMode, presetId);
  if (modelEntry.providerProtocol) {
    const normalized = normalizeProviderProtocolForAuthMode({
      protocol: modelEntry.providerProtocol,
      authMode: group.authMode,
      apiBase: group.apiBase,
      ...(presetId === "customized"
        ? {}
        : { fallback: getProviderPreset(presetId).defaultProtocol }),
    });
    if (allowed.includes(normalized)) return normalized;
  }
  return resolveSelectedProtocol(group, presetId);
}

// ── DOM helpers ────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  style?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  if (style) node.setAttribute("style", style);
  if (text !== undefined) node.textContent = text;
  return node;
}

function preparePreferenceSelect(select: HTMLSelectElement): HTMLSelectElement {
  // Preference panes are hosted in XUL. Keep native HTML select popup events
  // from being intercepted by the surrounding XUL panel.
  select.style.setProperty("pointer-events", "auto");
  select.style.setProperty("appearance", "auto");
  select.addEventListener("mousedown", (event) => event.stopPropagation());
  select.addEventListener("pointerdown", (event) => event.stopPropagation());
  return select;
}

function iconBtn(
  doc: Document,
  label: string,
  title: string,
): HTMLButtonElement {
  const btn = el(
    doc,
    "button",
    "padding: 0; width: 22px; height: 22px; border: none; background: transparent;" +
      " color: var(--fill-secondary, #888); font-size: 16px; font-weight: 500;" +
      " display: inline-flex; align-items: center; justify-content: center;" +
      " cursor: pointer; flex-shrink: 0; border-radius: 4px; line-height: 1;",
    label,
  ) as HTMLButtonElement;
  btn.type = "button";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  return btn;
}

// ── Data helpers ───────────────────────────────────────────────────

function cloneGroups(groups: ModelProviderGroup[]): ModelProviderGroup[] {
  return groups.map((g) => ({ ...g, models: g.models.map((m) => ({ ...m })) }));
}

function persistGroups(groups: ModelProviderGroup[]) {
  setModelProviderGroups(cloneGroups(groups));
}

function ensureModels(
  group: ModelProviderGroup,
  profile: ProviderProfile,
): ModelProviderModel[] {
  if (group.models.length > 0) return group.models.map((m) => ({ ...m }));
  return [createProviderModelEntry(profile.defaultModel)];
}

function isProviderEmpty(group: ModelProviderGroup): boolean {
  return (
    !group.apiBase.trim() &&
    !group.apiKey.trim() &&
    group.models.every((m) => !m.model.trim())
  );
}

function hasEmptyModel(group: ModelProviderGroup): boolean {
  return group.models.some((m) => !m.model.trim());
}

function normalizeAuthMode(value: unknown): ModelProviderAuthMode {
  if (value === "copilot_auth") return "copilot_auth";
  return "api_key";
}

// ── Style tokens ───────────────────────────────────────────────────

// Inputs use CSS system colors (Field / FieldText) so they automatically
// match Zotero's native input appearance in both light and dark mode.
// Borders use --stroke-secondary, the real Zotero border variable.
const INPUT_STYLE =
  "width: 100%; padding: 6px 10px; font-size: 13px;" +
  " border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 6px;" +
  " box-sizing: border-box; background: Field; color: FieldText;";

const INPUT_SM_STYLE =
  "width: 88px; padding: 4px 7px; font-size: 12px;" +
  " border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 5px;" +
  " box-sizing: border-box; background: Field; color: FieldText;";

const INPUT_MODE_SELECT_SM_STYLE = INPUT_SM_STYLE + " width: 108px;";
const PROTOCOL_SELECT_SM_STYLE = INPUT_SM_STYLE + " width: 135px;";

const LABEL_STYLE =
  "display: block; font-weight: 600; font-size: 12px;" +
  " color: var(--fill-primary, inherit); margin-bottom: 4px;";

const HELPER_STYLE =
  "font-size: 11px; color: var(--fill-secondary, #888); margin-top: 3px; display: block;";

const SECTION_LABEL_STYLE =
  "font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase;" +
  " color: var(--fill-secondary, #888);";

const PRIMARY_BTN_STYLE =
  "padding: 5px 12px; font-size: 12px; font-weight: 600;" +
  " background: var(--color-accent, #2563eb); color: #fff;" +
  " border: none; border-radius: 6px; cursor: pointer; white-space: nowrap; flex-shrink: 0;";

const OUTLINE_BTN_STYLE =
  "padding: 4px 10px; font-size: 12px; font-weight: 500; white-space: nowrap; flex-shrink: 0;" +
  " background: transparent; color: var(--color-accent, #2563eb);" +
  " border: 1px solid var(--color-accent, #2563eb); border-radius: 5px; cursor: pointer;";

const CARD_STYLE =
  "border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 8px; overflow: hidden;";

const CARD_HEADER_STYLE =
  "display: flex; align-items: center; justify-content: space-between; padding: 8px 12px;" +
  " background: Field; color: FieldText;" +
  " border-bottom: 1px solid var(--stroke-secondary, #c8c8c8);";

const CARD_BODY_STYLE =
  "display: flex; flex-direction: column; gap: 12px; padding: 14px;";

const ADV_ROW_STYLE =
  "display: none; flex-direction: column; gap: 8px; padding: 10px 12px;" +
  " background: rgba(128,128,128,0.06);" +
  " border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 6px; margin-top: 4px;";

async function confirmMineruSyncPackageDeletion(
  disableSync: boolean,
): Promise<boolean> {
  const dialogData: { [key: string]: unknown } = {
    loadCallback: () => {
      return;
    },
    unloadCallback: () => {
      return;
    },
  };
  const message = disableSync
    ? t(
        "Synced MinerU ZIP packages are Zotero attachment items. MinerU sync will be disabled, then those package attachments will be deleted. Zotero may show sync conflicts while it syncs these deletions. If that happens, choose the local/deleted version to remove already-uploaded packages from Zotero sync.",
      )
    : t(
        "Synced MinerU ZIP packages are Zotero attachment items. Those package attachments will be deleted. Zotero may show sync conflicts while it syncs these deletions. If that happens, choose the local/deleted version to remove already-uploaded packages from Zotero sync.",
      );

  const dialog = new ztoolkit.Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      properties: { textContent: message },
      styles: {
        width: "420px",
        lineHeight: "1.45",
        whiteSpace: "pre-line",
      },
    })
    .addButton(
      t(disableSync ? "Disable sync and delete" : "Delete packages"),
      "delete",
    )
    .addButton(t("Cancel"), "cancel")
    .setDialogData(dialogData)
    .open(t("Delete MinerU sync packages?"));
  const unregisterDialog = registerAddonDialog(dialog);
  try {
    await (dialogData as { unloadLock: { promise: Promise<void> } }).unloadLock
      .promise;
  } finally {
    unregisterDialog();
  }
  return (dialogData as { _lastButtonId?: string })._lastButtonId === "delete";
}

// ── Main export ────────────────────────────────────────────────────

export async function registerPrefsScripts(_window: Window | undefined | null) {
  if (!_window) {
    ztoolkit.log("Preferences window not available");
    return;
  }
  if (registeredPreferenceWindows.has(_window)) return;
  registeredPreferenceWindows.add(_window);

  const doc = _window.document;
  const notesSettingsPanel = doc.querySelector(
    `#${config.addonRef}-pref-panel-notes`,
  );
  const notesDirectorySection = doc.querySelector(
    `#${config.addonRef}-notes-directory-section`,
  );
  if (notesSettingsPanel && notesDirectorySection) {
    notesSettingsPanel.appendChild(notesDirectorySection);
  } else {
    ztoolkit.log("Paper Pilot: Notes settings panel could not be initialized");
  }
  const notifyMineruParseFiltersChanged = () => {
    _window.dispatchEvent(
      new _window.CustomEvent(MINERU_PARSE_FILTERS_CHANGED_EVENT),
    );
  };
  await new Promise((resolve) => setTimeout(resolve, 100));

  // ── Translate static XHTML text ────────────────────────────────
  // Tab buttons
  const tabButtons = doc.querySelectorAll("[data-pref-tab]");
  for (let i = 0; i < tabButtons.length; i++) {
    const btn = tabButtons[i] as HTMLElement;
    const text = btn.textContent?.trim();
    if (text) btn.textContent = t(text);
  }
  // Walk all labels, spans, and helper text in the preference panels
  // and translate their text content if it matches a known key.
  // Collapse multi-line whitespace into a single space for translation lookup
  const normalizeWs = (s: string): string => s.replace(/\s+/g, " ").trim();

  const translateTextNodes = (container: Element) => {
    const elements = container.querySelectorAll(
      "label, span, div, summary, button, option, a",
    );
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i] as HTMLElement;
      // For labels with inputs, translate the text node after the input
      if (el.tagName.toLowerCase() === "label" && el.querySelector("input")) {
        for (const child of Array.from(el.childNodes)) {
          if (
            child &&
            child.nodeType === 3 /* TEXT_NODE */ &&
            child.textContent &&
            child.textContent.trim()
          ) {
            const original = normalizeWs(child.textContent);
            const translated = t(original);
            if (translated !== original) {
              child.textContent = ` ${translated}`;
            }
          }
        }
        continue;
      }
      // For plain text elements (no children) — replace directly
      if (el.children.length === 0) {
        const text = normalizeWs(el.textContent || "");
        if (text) {
          const translated = t(text);
          if (translated !== text) {
            el.textContent = translated;
          }
        }
        continue;
      }
      // For elements with inline children (e.g., <a>, <br>, <strong>) —
      // translate each text node individually
      for (const child of Array.from(el.childNodes)) {
        if (
          child &&
          child.nodeType === 3 /* TEXT_NODE */ &&
          child.textContent &&
          child.textContent.trim()
        ) {
          const original = normalizeWs(child.textContent);
          const translated = t(original);
          if (translated !== original) {
            child.textContent = ` ${translated} `;
          }
        }
      }
    }
  };
  const translateAttributes = (container: Element) => {
    const elements = container.querySelectorAll(
      "[placeholder], [title], [aria-label]",
    );
    const attrs = ["placeholder", "title", "aria-label"] as const;
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      for (const attr of attrs) {
        const value = el.getAttribute(attr);
        if (!value?.trim()) continue;
        const translated = t(normalizeWs(value));
        if (translated !== value) el.setAttribute(attr, translated);
      }
    }
  };
  const prefPanels = doc.querySelectorAll("[data-pref-panel]");
  for (let i = 0; i < prefPanels.length; i++) {
    translateTextNodes(prefPanels[i]);
    translateAttributes(prefPanels[i]);
  }
  // Translate textarea placeholder
  const systemPrompt = doc.querySelector(
    `#${config.addonRef}-system-prompt`,
  ) as HTMLTextAreaElement | null;
  if (systemPrompt?.placeholder) {
    systemPrompt.placeholder = t(systemPrompt.placeholder);
  }
  const mineruApiKeyEl = doc.querySelector(
    `#${config.addonRef}-mineru-api-key`,
  ) as HTMLInputElement | null;
  if (mineruApiKeyEl?.placeholder) {
    mineruApiKeyEl.placeholder = t(mineruApiKeyEl.placeholder);
  }
  // Translate language dropdown options
  const localeSelectEl = doc.querySelector(
    `#${config.addonRef}-locale-select`,
  ) as HTMLSelectElement | null;
  if (localeSelectEl) {
    const autoOption = localeSelectEl.querySelector(
      'option[value="auto"]',
    ) as HTMLOptionElement | null;
    if (autoOption) autoOption.textContent = t("Auto (follow Zotero)");
  }
  // Translate restart hint
  const restartHint = doc.querySelector(
    `#${config.addonRef}-locale-restart-hint`,
  ) as HTMLElement | null;
  if (restartHint)
    restartHint.textContent = t("Restart Zotero to apply language change.");

  // ── Tab bar switching ───────────────────────────────────────────
  const tabBar = doc.querySelector(
    `#${config.addonRef}-pref-tab-bar`,
  ) as HTMLElement | null;
  if (tabBar) {
    const switchTab = (tabId: string) => {
      // Hide all panels
      const panels = doc.querySelectorAll("[data-pref-panel]");
      for (let i = 0; i < panels.length; i++) {
        (panels[i] as HTMLElement).style.display = "none";
      }
      // Show target panel
      const target = doc.querySelector(
        `[data-pref-panel="${tabId}"]`,
      ) as HTMLElement | null;
      if (target) target.style.display = "flex";
      // Update tab button styles
      const tabs = tabBar.querySelectorAll("[data-pref-tab]");
      for (let i = 0; i < tabs.length; i++) {
        const btn = tabs[i] as HTMLElement;
        if (btn.getAttribute("data-pref-tab") === tabId) {
          btn.style.color = "FieldText";
          btn.style.background = "Field";
          btn.style.fontWeight = "600";
          btn.style.boxShadow = "0 1px 3px rgba(0,0,0,0.12)";
        } else {
          btn.style.color = "var(--fill-secondary, #888)";
          btn.style.background = "transparent";
          btn.style.fontWeight = "500";
          btn.style.boxShadow = "none";
        }
      }
    };
    // Wire click handlers
    const tabBtns = tabBar.querySelectorAll("[data-pref-tab]");
    for (let i = 0; i < tabBtns.length; i++) {
      const btn = tabBtns[i] as HTMLElement;
      btn.addEventListener("click", () => {
        switchTab(btn.getAttribute("data-pref-tab") || "models");
      });
    }
    // Activate first tab
    switchTab("models");
  }

  const modelSections = doc.querySelector(
    `#${config.addonRef}-model-sections`,
  ) as HTMLDivElement | null;
  const systemPromptInput = doc.querySelector(
    `#${config.addonRef}-system-prompt`,
  ) as HTMLTextAreaElement | null;
  const popupAddTextEnabledInput = doc.querySelector(
    `#${config.addonRef}-popup-add-text-enabled`,
  ) as HTMLInputElement | null;
  const enableAgentModeInput = doc.querySelector(
    `#${config.addonRef}-enable-agent-mode`,
  ) as HTMLInputElement | null;
  const enableSubagentsInput = doc.querySelector(
    `#${config.addonRef}-enable-subagents`,
  ) as HTMLInputElement | null;
  const openSkillManagementButton = doc.querySelector(
    `#${config.addonRef}-open-skill-management`,
  ) as HTMLButtonElement | null;
  openSkillManagementButton?.addEventListener("click", () => {
    openSkillManagerWindow();
  });
  const difyPanel = doc.querySelector(
    `#${config.addonRef}-pref-panel-dify`,
  ) as HTMLDivElement | null;
  let difyBackends: DifyBackendConfig[] = getDifyBackends(getDifyConfig()).map(
    (backend) => ({
      ...backend,
      chatApps: backend.chatApps?.map((chatApp) => ({ ...chatApp })),
    }),
  );

  const persistDifyBackends = () => {
    const primary = difyBackends[0] || {
      id: "legacy",
      baseUrl: DEFAULT_DIFY_BASE_URL,
      apiKey: "",
      user: "paperpilot",
    };
    setDifyConfig({ ...primary, backends: difyBackends });
  };

  const renderDifyBackends = () => {
    if (!difyPanel) return;
    difyPanel.innerHTML = "";
    const wrap = el(
      doc,
      "div",
      "display: flex; flex-direction: column; gap: 10px;",
    );
    const heading = el(
      doc,
      "div",
      "display: flex; flex-direction: column; gap: 2px; margin-bottom: 2px;",
    );
    heading.append(
      el(
        doc,
        "span",
        "font-size: 14px; font-weight: 800; color: var(--fill-primary, inherit);",
        t("AI Backend"),
      ),
      el(
        doc,
        "span",
        "font-size: 11.5px; color: var(--fill-secondary, #888);",
        t(
          "Each backend connects to one Dify instance and can contain multiple chat robot modules.",
        ),
      ),
    );
    wrap.appendChild(heading);

    const appendField = (
      body: HTMLElement,
      label: string,
      value: string,
      onChange: (value: string) => void,
      options: { type?: string; helper?: string; placeholder?: string } = {},
    ) => {
      const field = el(doc, "div", "display: flex; flex-direction: column;");
      const fieldLabel = el(doc, "label", LABEL_STYLE, t(label));
      const input = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
      input.type = options.type || "text";
      input.value = value;
      if (options.placeholder) input.placeholder = options.placeholder;
      const id = `${config.addonRef}-dify-${Math.random().toString(36).slice(2)}`;
      input.id = id;
      fieldLabel.setAttribute("for", id);
      input.addEventListener("change", () => {
        onChange(input.value.trim());
        persistDifyBackends();
      });
      field.append(fieldLabel, input);
      if (options.helper)
        field.appendChild(el(doc, "span", HELPER_STYLE, t(options.helper)));
      body.appendChild(field);
    };

    difyBackends.forEach((backend, backendIndex) => {
      const card = el(doc, "div", CARD_STYLE);
      const header = el(doc, "div", CARD_HEADER_STYLE);
      const title = el(
        doc,
        "span",
        "font-weight: 700; font-size: 13px;",
        backend.name?.trim() ||
          t("Dify Backend %n").replace("%n", String(backendIndex + 1)),
      );
      header.appendChild(title);
      const removeBackend = iconBtn(doc, "×", t("Remove backend"));
      removeBackend.addEventListener("click", () => {
        difyBackends = difyBackends.filter((item) => item.id !== backend.id);
        persistDifyBackends();
        renderDifyBackends();
      });
      header.appendChild(removeBackend);

      const body = el(doc, "div", CARD_BODY_STYLE);
      appendField(
        body,
        "Backend name",
        backend.name || "",
        (value) => {
          backend.name = value || undefined;
          title.textContent =
            backend.name ||
            t("Dify Backend %n").replace("%n", String(backendIndex + 1));
        },
        { helper: "Optional; shown as the provider name in model selection." },
      );
      appendField(
        body,
        "Base URL",
        backend.baseUrl,
        (value) => {
          backend.baseUrl = value || DEFAULT_DIFY_BASE_URL;
        },
        {
          type: "url",
          placeholder: DEFAULT_DIFY_BASE_URL,
          helper: "Use your Dify instance URL, including its API version path.",
        },
      );
      appendField(
        body,
        "API Key",
        backend.apiKey,
        (value) => {
          backend.apiKey = value;
        },
        { type: "password" },
      );
      appendField(
        body,
        "User",
        backend.user,
        (value) => {
          backend.user = value || "paperpilot";
        },
        { helper: "Identifier sent with requests to this Dify backend." },
      );

      const modulesHeader = el(doc, "span", SECTION_LABEL_STYLE, t("Modules"));
      body.appendChild(modulesHeader);
      const chatApps = backend.chatApps || (backend.chatApps = []);
      if (!chatApps.length) {
        body.appendChild(
          el(
            doc,
            "span",
            HELPER_STYLE,
            t("No chat robot modules configured yet."),
          ),
        );
      }
      chatApps.forEach((chatApp, moduleIndex) => {
        const moduleCard = el(
          doc,
          "div",
          "border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 6px; padding: 10px; display: flex; flex-direction: column; gap: 8px;",
        );
        const moduleHeader = el(
          doc,
          "div",
          "display: flex; align-items: center; justify-content: space-between;",
        );
        const moduleTitle = el(
          doc,
          "span",
          "font-size: 12px; font-weight: 700;",
          chatApp.name ||
            backend.chatAppMetadata?.[chatApp.id]?.name ||
            t("Chat robot %n").replace("%n", String(moduleIndex + 1)),
        );
        const removeModule = iconBtn(doc, "×", t("Remove chat robot module"));
        removeModule.addEventListener("click", () => {
          backend.chatApps = chatApps.filter((item) => item.id !== chatApp.id);
          persistDifyBackends();
          renderDifyBackends();
        });
        moduleHeader.append(moduleTitle, removeModule);
        moduleCard.appendChild(moduleHeader);
        appendField(
          moduleCard,
          "Module name",
          chatApp.name || "",
          (value) => {
            chatApp.name = value || undefined;
            moduleTitle.textContent =
              chatApp.name ||
              backend.chatAppMetadata?.[chatApp.id]?.name ||
              t("Chat robot %n").replace("%n", String(moduleIndex + 1));
          },
          { helper: "Optional; falls back to the Dify app name once fetched." },
        );
        appendField(
          moduleCard,
          "Chat App Key",
          chatApp.appKey,
          (value) => {
            chatApp.appKey = value;
          },
          { type: "password" },
        );
        body.appendChild(moduleCard);
      });

      const addModule = el(
        doc,
        "button",
        OUTLINE_BTN_STYLE,
        t("+ Add Module"),
      ) as HTMLButtonElement;
      addModule.type = "button";
      addModule.addEventListener("click", () => {
        chatApps.push({ id: createDifyChatAppId(), appKey: "" });
        persistDifyBackends();
        renderDifyBackends();
      });
      body.appendChild(addModule);

      const advanced = el(doc, "details", "margin-top: 2px;");
      advanced.appendChild(
        el(
          doc,
          "summary",
          "font-size: 12px; cursor: pointer;",
          t("Additional Dify applications"),
        ),
      );
      const advancedBody = el(
        doc,
        "div",
        "display: flex; flex-direction: column; gap: 10px; margin-top: 10px;",
      );
      appendField(
        advancedBody,
        "Completion App Key",
        backend.appKeys?.completion || "",
        (value) => {
          backend.appKeys = { ...backend.appKeys, completion: value };
        },
        { type: "password" },
      );
      appendField(
        advancedBody,
        "Workflow App Key",
        backend.appKeys?.workflow || "",
        (value) => {
          backend.appKeys = { ...backend.appKeys, workflow: value };
        },
        { type: "password" },
      );
      appendField(
        advancedBody,
        "Dataset ID",
        backend.datasetId || "",
        (value) => {
          backend.datasetId = value || undefined;
        },
        { helper: "Optional Dify dataset used when syncing Markdown notes." },
      );
      advanced.appendChild(advancedBody);
      body.appendChild(advanced);

      const actions = el(
        doc,
        "div",
        "display: flex; align-items: center; gap: 8px; flex-wrap: wrap;",
      );
      const testButton = el(
        doc,
        "button",
        OUTLINE_BTN_STYLE,
        t("Test Connection"),
      ) as HTMLButtonElement;
      testButton.type = "button";
      const status = el(doc, "span", "font-size: 11.5px; display: none;");
      testButton.addEventListener("click", async () => {
        persistDifyBackends();
        testButton.disabled = true;
        status.style.display = "inline";
        status.style.color = "var(--fill-secondary, #888)";
        status.textContent = t("Testing…");
        try {
          await new DifyClient(backend).testConnection();
          status.textContent = t("✓ Connection successful");
          status.style.color = "green";
        } catch (error) {
          status.textContent = `✗ ${(error as Error).message}`;
          status.style.color = "red";
        } finally {
          testButton.disabled = false;
        }
      });
      const refreshButton = el(
        doc,
        "button",
        OUTLINE_BTN_STYLE,
        t("Refresh app names"),
      ) as HTMLButtonElement;
      refreshButton.type = "button";
      refreshButton.addEventListener("click", async () => {
        persistDifyBackends();
        refreshButton.disabled = true;
        status.style.display = "inline";
        status.style.color = "var(--fill-secondary, #888)";
        status.textContent = t("Refreshing…");
        try {
          const refreshed = await discoverDifyAppMetadata(
            new DifyClient(backend),
            backend,
          );
          Object.assign(backend, refreshed);
          persistDifyBackends();
          renderDifyBackends();
        } catch (error) {
          status.textContent = `✗ ${(error as Error).message}`;
          status.style.color = "red";
        } finally {
          refreshButton.disabled = false;
        }
      });
      actions.append(testButton, refreshButton, status);
      body.appendChild(actions);
      card.append(header, body);
      wrap.appendChild(card);
    });

    const addBackend = el(
      doc,
      "button",
      PRIMARY_BTN_STYLE +
        " margin-top: 2px; font-size: 12.5px; text-align: center;",
      t("+ Add Backend"),
    ) as HTMLButtonElement;
    addBackend.type = "button";
    addBackend.addEventListener("click", () => {
      difyBackends.push({
        id: createDifyBackendId(),
        baseUrl: DEFAULT_DIFY_BASE_URL,
        apiKey: "",
        user: "paperpilot",
        chatApps: [],
      });
      persistDifyBackends();
      renderDifyBackends();
    });
    wrap.appendChild(addBackend);
    difyPanel.appendChild(wrap);
  };
  renderDifyBackends();

  if (!modelSections) return;

  const storedGroupsRaw = Zotero.Prefs.get(
    `${config.prefsPrefix}.modelProviderGroups`,
    true,
  );
  const hasStoredConfig =
    typeof storedGroupsRaw === "string" && storedGroupsRaw.trim().length > 0;

  const groups: ModelProviderGroup[] = (() => {
    const parsed = getModelProviderGroups();
    if (hasStoredConfig) return parsed;
    const result = [...parsed];
    while (result.length < INITIAL_PROVIDER_COUNT)
      result.push(createEmptyProviderGroup());
    const defaultGroup = result[0];
    if (defaultGroup) {
      defaultGroup.apiBase = DEFAULT_LOCAL_API_BASE;
      defaultGroup.providerProtocol = "openai_chat_compat";
      defaultGroup.models = [
        createProviderModelEntry("", undefined, "openai_chat_compat"),
      ];
      setModelProviderGroups(result);
    }
    return result;
  })();

  // Mutable reference so input listeners inside rerender can update the
  // "Add Provider" button state without triggering a full rerender.
  let syncAddProviderBtn: () => void = () => undefined;
  // ── Render ────────────────────────────────────────────────────────

  const rerender = () => {
    modelSections.innerHTML = "";

    const wrap = el(
      doc,
      "div",
      "display: flex; flex-direction: column; gap: 10px;",
    );

    // Section heading
    const headingLeft = el(
      doc,
      "div",
      "display: flex; flex-direction: column; gap: 2px; margin-bottom: 2px;",
    );
    headingLeft.append(
      el(
        doc,
        "span",
        "font-size: 14px; font-weight: 800; color: var(--fill-primary, inherit);",
        t("AI Providers"),
      ),
      el(
        doc,
        "span",
        "font-size: 11.5px; color: var(--fill-secondary, #888);",
        t(
          "Each provider has an auth mode, API URL, and one or more model variants.",
        ),
      ),
    );
    wrap.appendChild(headingLeft);

    // ── Per-provider cards ─────────────────────────────────────────

    groups.forEach((group, groupIndex) => {
      const profile = getProviderProfile(groupIndex);
      group.authMode = normalizeAuthMode(group.authMode);
      group.models = ensureModels(group, profile);
      const isLocalProviderGroup =
        groupIndex === 0 &&
        group.authMode === "api_key" &&
        (normalizeProviderPresetId(group.presetIdOverride) ===
          "local_openai_compatible" ||
          detectProviderPreset(group.apiBase) === "local_openai_compatible");

      const card = el(doc, "div", CARD_STYLE);

      // Card header: label + remove button
      const cardHeader = el(doc, "div", CARD_HEADER_STYLE);
      cardHeader.append(
        el(
          doc,
          "span",
          "font-weight: 700; font-size: 13px;",
          getProviderDisplayName(group, groupIndex + 1),
        ),
      );
      const removeProvBtn = iconBtn(doc, "×", t("Remove provider"));
      removeProvBtn.disabled = isLocalProviderGroup;
      removeProvBtn.title = isLocalProviderGroup
        ? t("Local provider cannot be removed")
        : t("Remove provider");
      if (!isLocalProviderGroup) {
        removeProvBtn.addEventListener("click", () => {
          groups.splice(groupIndex, 1);
          persistGroups(groups);
          rerender();
        });
      }
      cardHeader.appendChild(removeProvBtn);

      // Card body
      const cardBody = el(doc, "div", CARD_BODY_STYLE);

      // ── Provider name ─────────────────────────────────────────────
      const providerNameWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      const providerNameLabel = el(
        doc,
        "label",
        LABEL_STYLE,
        t("Provider name"),
      );
      const providerNameInput = el(
        doc,
        "input",
        INPUT_STYLE,
      ) as HTMLInputElement;
      providerNameInput.id = `${config.addonRef}-provider-name-${group.id}`;
      providerNameLabel.setAttribute("for", providerNameInput.id);
      providerNameInput.type = "text";
      providerNameInput.placeholder = getProviderDisplayName(
        { ...group, providerName: undefined },
        groupIndex + 1,
      );
      providerNameInput.value = group.providerName || "";
      providerNameInput.addEventListener("input", () => {
        group.providerName = providerNameInput.value.trim() || undefined;
        persistGroups(groups);
        cardHeader.querySelector("span")!.textContent = getProviderDisplayName(
          group,
          groupIndex + 1,
        );
      });
      providerNameWrap.append(
        providerNameLabel,
        providerNameInput,
        el(doc, "span", HELPER_STYLE, t("Optional; shown in model selection.")),
      );
      cardBody.appendChild(providerNameWrap);

      // ── Auth mode ────────────────────────────────────────────────
      const authModeWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      const authModeLabel = el(doc, "label", LABEL_STYLE, t("Auth Mode"));
      const authModeSelect = preparePreferenceSelect(
        el(doc, "select", INPUT_STYLE) as HTMLSelectElement,
      );
      authModeSelect.id = `${config.addonRef}-auth-mode-${group.id}`;
      authModeLabel.setAttribute("for", authModeSelect.id);
      const apiKeyOption = el(doc, "option") as HTMLOptionElement;
      apiKeyOption.value = "api_key";
      apiKeyOption.textContent = t("API Key");
      apiKeyOption.selected = group.authMode === "api_key";
      const copilotOption = el(doc, "option") as HTMLOptionElement;
      copilotOption.value = "copilot_auth";
      copilotOption.textContent = t("GitHub Copilot");
      copilotOption.selected = group.authMode === "copilot_auth";
      authModeSelect.append(apiKeyOption);
      authModeSelect.append(copilotOption);
      authModeSelect.addEventListener("change", () => {
        const nextAuthMode = normalizeAuthMode(authModeSelect.value);
        group.authMode = nextAuthMode;
        if (nextAuthMode === "copilot_auth") {
          group.providerProtocol = "openai_chat_compat";
        }
        if (nextAuthMode === "copilot_auth" && !group.apiBase.trim()) {
          group.apiBase = DEFAULT_COPILOT_API_BASE;
        }
        persistGroups(groups);
        setTimeout(() => rerender(), 0);
      });
      const authModeHelperText =
        group.authMode === "copilot_auth" ? t(COPILOT_API_HELPER_TEXT) : "";
      authModeWrap.append(
        authModeLabel,
        authModeSelect,
        el(doc, "span", HELPER_STYLE, authModeHelperText),
      );

      const detectedPresetId =
        group.authMode === "copilot_auth"
          ? "customized"
          : normalizeProviderPresetId(
              group.presetIdOverride ?? detectProviderPreset(group.apiBase),
            );
      const selectedPresetId: ProviderPresetId =
        detectedPresetId === "local_openai_compatible"
          ? "local_openai_compatible"
          : "customized";
      const selectedPreset =
        selectedPresetId === "customized"
          ? null
          : getProviderPreset(selectedPresetId);
      const isLocalProviderPreset =
        selectedPresetId === "local_openai_compatible";
      const isCustomizedPreset =
        group.authMode !== "copilot_auth" && selectedPresetId === "customized";
      group.providerProtocol = resolveSelectedProtocol(group, selectedPresetId);

      // ── Provider preset ─────────────────────────────────────────
      const providerPresetWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      if (group.authMode !== "copilot_auth") {
        const providerPresetLabel = el(
          doc,
          "label",
          LABEL_STYLE,
          t("Provider"),
        );
        const providerPresetSelect = preparePreferenceSelect(
          el(doc, "select", INPUT_STYLE) as HTMLSelectElement,
        );
        providerPresetSelect.id = `${config.addonRef}-provider-preset-${group.id}`;
        providerPresetLabel.setAttribute("for", providerPresetSelect.id);

        for (const preset of PROVIDER_PRESETS) {
          if (preset.id !== "local_openai_compatible") continue;
          const option = el(doc, "option") as HTMLOptionElement;
          option.value = preset.id;
          option.textContent = preset.label;
          option.selected = preset.id === selectedPresetId;
          providerPresetSelect.appendChild(option);
        }
        const customizedOption = el(doc, "option") as HTMLOptionElement;
        customizedOption.value = "customized";
        customizedOption.textContent = t("Customized");
        customizedOption.selected = selectedPresetId === "customized";
        providerPresetSelect.appendChild(customizedOption);
        providerPresetSelect.addEventListener("change", () => {
          const nextPresetId = normalizeProviderPresetId(
            providerPresetSelect.value,
          );
          if (nextPresetId === "customized") {
            group.presetIdOverride = "customized";
            // Keep existing apiBase so user can edit it
          } else {
            group.presetIdOverride = undefined;
            group.apiBase = getProviderPreset(nextPresetId).defaultApiBase;
            group.providerProtocol =
              getProviderPreset(nextPresetId).defaultProtocol;
          }
          persistGroups(groups);
          // Defer rerender so the browser can close the dropdown before we replace the DOM
          // (avoids "this.element is null" in Firefox's SelectChild.sys.mjs)
          setTimeout(() => rerender(), 0);
        });

        providerPresetWrap.append(providerPresetLabel, providerPresetSelect);
      }

      // ── API URL ──────────────────────────────────────────────────
      const apiUrlWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      const apiUrlLabel = el(doc, "label", LABEL_STYLE, t("API URL"));
      const apiUrlInput = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
      apiUrlInput.id = `${config.addonRef}-api-base-${group.id}`;
      apiUrlLabel.setAttribute("for", apiUrlInput.id);
      apiUrlInput.type = "text";
      apiUrlInput.placeholder =
        group.authMode === "copilot_auth"
          ? DEFAULT_COPILOT_API_BASE
          : selectedPreset?.defaultApiBase || "https://api.openai.com/v1";
      apiUrlInput.value = group.apiBase;
      apiUrlInput.readOnly =
        group.authMode !== "copilot_auth" &&
        !isCustomizedPreset &&
        !isLocalProviderPreset;
      apiUrlInput.style.opacity = apiUrlInput.readOnly ? "0.85" : "1";
      apiUrlInput.style.cursor = apiUrlInput.readOnly ? "default" : "text";
      apiUrlInput.style.pointerEvents = apiUrlInput.readOnly ? "none" : "auto";
      apiUrlInput.title = apiUrlInput.readOnly
        ? t("Switch Provider to Customized to edit this URL manually.")
        : "";
      apiUrlInput.addEventListener("input", () => {
        group.apiBase = apiUrlInput.value;
        if (isLocalProviderPreset) {
          group.presetIdOverride = "local_openai_compatible";
        }
        persistGroups(groups);
        syncAddProviderBtn();
      });
      const apiUrlHelper = el(
        doc,
        "span",
        HELPER_STYLE,
        group.authMode === "copilot_auth"
          ? t(COPILOT_API_HELPER_TEXT)
          : getPresetSelectHelperText(selectedPresetId),
      );
      apiUrlWrap.append(apiUrlLabel, apiUrlInput, apiUrlHelper);

      // ── API Key ──────────────────────────────────────────────────
      const apiKeyWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      const apiKeyLabel = el(doc, "label", LABEL_STYLE, t("API Key"));
      const apiKeyInput = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
      apiKeyInput.id = `${config.addonRef}-api-key-${group.id}`;
      apiKeyLabel.setAttribute("for", apiKeyInput.id);
      apiKeyInput.type = "password";
      apiKeyInput.placeholder = "sk-…";
      apiKeyInput.value = group.apiKey;
      apiKeyInput.addEventListener("input", () => {
        group.apiKey = apiKeyInput.value;
        persistGroups(groups);
        syncAddProviderBtn();
      });
      apiKeyWrap.append(apiKeyLabel, apiKeyInput);
      if (group.authMode === "copilot_auth") {
        apiKeyWrap.style.display = "none";
      }

      let copilotFetchModelsRow: HTMLElement | null = null;
      let localFetchModelsRow: HTMLElement | null = null;
      // ── Copilot Login ────────────────────────────────────────────
      const copilotLoginWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column; gap: 6px;",
      );
      if (group.authMode === "copilot_auth") {
        const isLoggedIn = group.apiKey.startsWith("ghu_");
        const copilotStatus = el(
          doc,
          "span",
          HELPER_STYLE + " font-weight: 500;",
          isLoggedIn ? t("Logged in to GitHub Copilot") : "",
        );

        const copilotLoginBtn = el(
          doc,
          "button",
          PRIMARY_BTN_STYLE + " font-size: 12.5px;",
          isLoggedIn ? t("Re-login") : t("Login with GitHub Copilot"),
        ) as HTMLButtonElement;
        copilotLoginBtn.type = "button";

        const AbortControllerCtor =
          (ztoolkit.getGlobal("AbortController") as
            (new () => AbortController) | undefined) ||
          (
            globalThis as typeof globalThis & {
              AbortController?: new () => AbortController;
            }
          ).AbortController;
        let loginAbort: AbortController | null = null;

        copilotLoginBtn.addEventListener("click", async () => {
          if (loginAbort) {
            loginAbort.abort();
            loginAbort = null;
          }
          loginAbort = AbortControllerCtor ? new AbortControllerCtor() : null;
          const signal = loginAbort?.signal;

          copilotLoginBtn.disabled = true;
          copilotStatus.style.color = "var(--fill-secondary, #888)";
          copilotStatus.textContent = t("Requesting device code…");

          try {
            const device = await startCopilotDeviceFlow(signal);
            copilotStatus.textContent = `${t("Enter this code on GitHub:")} ${device.user_code}`;
            copilotStatus.style.color = "var(--color-accent, #2563eb)";

            // Show popup dialog with the device code
            const dialogOverlay = el(
              doc,
              "div",
              "position: fixed; inset: 0; z-index: 10000;" +
                " background: rgba(0,0,0,0.5);" +
                " display: flex; align-items: center; justify-content: center;",
            );
            const dialogBox = el(
              doc,
              "div",
              "background: var(--material-background, #fff); color: var(--fill-primary, #222);" +
                " border-radius: 12px; padding: 28px 36px; min-width: 340px; max-width: 420px;" +
                " box-shadow: 0 8px 32px rgba(0,0,0,0.25); text-align: center;" +
                " display: flex; flex-direction: column; gap: 16px; position: relative;",
            );
            const closeBtn = el(
              doc,
              "button",
              "position: absolute; top: 10px; right: 14px; background: none; border: none;" +
                " font-size: 20px; cursor: pointer; color: var(--fill-secondary, #888);" +
                " line-height: 1; padding: 2px 6px;",
              "\u00D7",
            ) as HTMLButtonElement;
            closeBtn.type = "button";
            closeBtn.title = t("Close");
            closeBtn.addEventListener("click", () => {
              try {
                dialogOverlay.remove();
              } catch (_e) {
                /* ignore */
              }
            });
            dialogBox.appendChild(closeBtn);
            dialogBox.appendChild(
              el(
                doc,
                "div",
                "font-size: 15px; font-weight: 600;",
                t("Enter this code on GitHub:"),
              ),
            );
            const codeDisplay = el(
              doc,
              "div",
              "font-size: 32px; font-weight: 700;" +
                " font-family: monospace; padding: 12px 0;" +
                " background: var(--material-sidepane, #f4f4f4); border-radius: 8px;" +
                " user-select: all; cursor: text;" +
                " display: flex; justify-content: center;",
            );
            codeDisplay.textContent = device.user_code;
            dialogBox.appendChild(codeDisplay);

            const copyBtn = el(
              doc,
              "button",
              PRIMARY_BTN_STYLE +
                " font-size: 13px; padding: 8px 20px; align-self: center;" +
                " display: flex; align-items: center; justify-content: center; line-height: 1.4;",
              t("Copy code & open GitHub"),
            ) as HTMLButtonElement;
            copyBtn.type = "button";
            copyBtn.addEventListener("click", () => {
              try {
                const clipHelper = (
                  globalThis as typeof globalThis & {
                    Components?: {
                      classes?: Record<
                        string,
                        {
                          getService?: (iface: unknown) => {
                            kSuppressClearClipboard?: unknown;
                            copyString?: (text: string, ctx?: unknown) => void;
                          };
                        }
                      >;
                      interfaces?: Record<string, unknown>;
                    };
                  }
                ).Components;
                const svc = clipHelper?.classes?.[
                  "@mozilla.org/widget/clipboardhelper;1"
                ]?.getService?.(clipHelper?.interfaces?.nsIClipboardHelper);
                if (svc?.copyString) {
                  svc.copyString(device.user_code, svc.kSuppressClearClipboard);
                }
              } catch (_e) {
                /* ignore */
              }
              try {
                const launch = (
                  Zotero as unknown as { launchURL?: (url: string) => void }
                ).launchURL;
                if (typeof launch === "function")
                  launch(device.verification_uri);
              } catch (_e) {
                /* ignore */
              }
            });
            dialogBox.appendChild(copyBtn);

            const waitingText = el(
              doc,
              "div",
              "font-size: 12px; color: var(--fill-secondary, #888);",
              t("Waiting for authorization…"),
            );
            dialogBox.appendChild(waitingText);

            dialogOverlay.addEventListener("click", (e) => {
              if (e.target === dialogOverlay) {
                try {
                  dialogOverlay.remove();
                } catch (_e) {
                  /* ignore */
                }
              }
            });
            dialogOverlay.appendChild(dialogBox);
            const dialogParent = doc.body ?? doc.documentElement;
            if (dialogParent) dialogParent.appendChild(dialogOverlay);

            // Also open browser automatically
            try {
              const launch = (
                Zotero as unknown as { launchURL?: (url: string) => void }
              ).launchURL;
              if (typeof launch === "function") launch(device.verification_uri);
            } catch (_err) {
              /* ignore */
            }

            let dialogDismissed = false;
            const dismissDialog = (msg?: string, color?: string) => {
              if (dialogDismissed) return;
              dialogDismissed = true;
              try {
                dialogOverlay.remove();
              } catch (_e) {
                /* ignore */
              }
              if (msg) {
                copilotStatus.textContent = msg;
                copilotStatus.style.color = color || "green";
              }
            };

            try {
              const token = await pollCopilotDeviceAuth({
                deviceCode: device.device_code,
                interval: device.interval,
                expiresIn: device.expires_in,
                signal,
              });

              group.apiKey = token;
              persistGroups(groups);
              dismissDialog(t("Login successful!"), "green");
              setTimeout(() => rerender(), 500);
            } catch (innerErr) {
              dismissDialog();
              throw innerErr;
            }
          } catch (err) {
            if (!signal?.aborted) {
              copilotStatus.textContent = `✗ ${(err as Error).message}`;
              copilotStatus.style.color = "red";
            }
          } finally {
            copilotLoginBtn.disabled = false;
            loginAbort = null;
          }
        });

        const copilotLogoutBtn = el(
          doc,
          "button",
          OUTLINE_BTN_STYLE + " font-size: 11px; padding: 2px 8px;",
          t("Log out"),
        ) as HTMLButtonElement;
        copilotLogoutBtn.type = "button";
        copilotLogoutBtn.style.display = isLoggedIn ? "inline-block" : "none";
        copilotLogoutBtn.addEventListener("click", () => {
          group.apiKey = "";
          persistGroups(groups);
          rerender();
        });

        const copilotBtnRow = el(
          doc,
          "div",
          "display: flex; gap: 8px; align-items: center;",
        );
        copilotBtnRow.append(copilotLoginBtn, copilotLogoutBtn);

        // ── Fetch models button ──
        const fetchModelsBtn = el(
          doc,
          "button",
          OUTLINE_BTN_STYLE + " font-size: 11px; padding: 3px 10px;",
          t("Fetch available models"),
        ) as HTMLButtonElement;
        fetchModelsBtn.type = "button";
        fetchModelsBtn.style.display = isLoggedIn ? "inline-block" : "none";
        const fetchModelsStatus = el(doc, "span", HELPER_STYLE, "");

        fetchModelsBtn.addEventListener("click", async () => {
          fetchModelsBtn.disabled = true;
          fetchModelsStatus.textContent = t("Fetching models…");
          fetchModelsStatus.style.color = "var(--fill-secondary, #888)";
          try {
            const models = await fetchCopilotModelList({
              githubToken: group.apiKey,
            });
            if (!models.length) {
              fetchModelsStatus.textContent = t("No models found");
              fetchModelsStatus.style.color = "red";
              return;
            }
            // Build a map of existing models to preserve user-customized advanced settings
            const existingAdvanced = new Map<string, ModelProviderModel>();
            for (const m of group.models) {
              existingAdvanced.set(m.model.trim().toLowerCase(), m);
            }
            // Replace the entire model list with fetched models
            group.models = models.map((m) => {
              const existing = existingAdvanced.get(m.id.toLowerCase());
              return createProviderModelEntry(
                m.id,
                existing
                  ? {
                      temperature: existing.temperature,
                      maxTokens: existing.maxTokens,
                      inputTokenCap: existing.inputTokenCap,
                      inputMode: existing.inputMode,
                    }
                  : undefined,
                m.protocol,
              );
            });
            persistGroups(groups);
            fetchModelsStatus.textContent = t("Synced %n models").replace(
              "%n",
              String(models.length),
            );
            fetchModelsStatus.style.color = "green";
            setTimeout(() => rerender(), 300);
          } catch (err) {
            fetchModelsStatus.textContent = `✗ ${(err as Error).message}`;
            fetchModelsStatus.style.color = "red";
          } finally {
            fetchModelsBtn.disabled = false;
          }
        });

        copilotFetchModelsRow = el(
          doc,
          "div",
          "display: flex; gap: 8px; align-items: center;",
        );
        copilotFetchModelsRow.append(fetchModelsBtn, fetchModelsStatus);

        copilotLoginWrap.append(copilotBtnRow, copilotStatus);
      }

      // ── Models list ──────────────────────────────────────────────
      const modelsWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column; gap: 6px;",
      );

      if (isLocalProviderPreset) {
        const fetchModelsBtn = el(
          doc,
          "button",
          OUTLINE_BTN_STYLE + " font-size: 11px; padding: 3px 10px;",
          t("Fetch available models"),
        ) as HTMLButtonElement;
        fetchModelsBtn.type = "button";
        const fetchModelsStatus = el(doc, "span", HELPER_STYLE, "");
        fetchModelsBtn.addEventListener("click", async () => {
          fetchModelsBtn.disabled = true;
          fetchModelsStatus.textContent = t("Fetching models…");
          fetchModelsStatus.style.color = "var(--fill-secondary, #888)";
          try {
            const modelNames = await fetchOpenAICompatibleModelList({
              apiBase: group.apiBase,
              apiKey: group.apiKey,
            });
            if (!modelNames.length) {
              fetchModelsStatus.textContent = t("No models found");
              fetchModelsStatus.style.color = "red";
              return;
            }
            const existingModels = new Map(
              group.models.map((model) => [
                model.model.trim().toLowerCase(),
                model,
              ]),
            );
            group.models = modelNames.map(
              (name) =>
                existingModels.get(name.toLowerCase()) ||
                createProviderModelEntry(name),
            );
            persistGroups(groups);
            fetchModelsStatus.textContent = t("Synced %n models").replace(
              "%n",
              String(modelNames.length),
            );
            fetchModelsStatus.style.color = "green";
            setTimeout(() => rerender(), 300);
          } catch (error) {
            fetchModelsStatus.textContent = `✗ ${(error as Error).message}`;
            fetchModelsStatus.style.color = "red";
          } finally {
            fetchModelsBtn.disabled = false;
          }
        });
        localFetchModelsRow = el(
          doc,
          "div",
          "display: flex; gap: 8px; align-items: center;",
        );
        localFetchModelsRow.append(fetchModelsBtn, fetchModelsStatus);
      }

      const modelsHeaderRow = el(
        doc,
        "div",
        "display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px;",
      );
      modelsHeaderRow.appendChild(
        el(doc, "span", SECTION_LABEL_STYLE, t("Model names")),
      );

      const addModelBtn = iconBtn(doc, "+", t("Add model"));
      addModelBtn.style.color = "var(--color-accent, #2563eb)";

      modelsHeaderRow.appendChild(addModelBtn);
      modelsWrap.appendChild(modelsHeaderRow);
      if (localFetchModelsRow) {
        modelsWrap.appendChild(localFetchModelsRow);
      } else if (copilotFetchModelsRow) {
        modelsWrap.appendChild(copilotFetchModelsRow);
      }

      const syncAddModelBtn = () => {
        const canAdd = !hasEmptyModel(group);
        addModelBtn.disabled = !canAdd;
        addModelBtn.style.opacity = canAdd ? "1" : "0.35";
        addModelBtn.title = canAdd
          ? t("Add model")
          : t("Fill in the current model name first");
      };
      syncAddModelBtn();

      addModelBtn.addEventListener("click", () => {
        if (addModelBtn.disabled) return;
        group.models.push(createProviderModelEntry(""));
        persistGroups(groups);
        rerender();
      });

      // ── Per-model rows ───────────────────────────────────────────
      group.models.forEach((modelEntry, modelIndex) => {
        const rowWrap = el(
          doc,
          "div",
          "display: flex; flex-direction: column; gap: 0;",
        );

        // Main row: [model input] [Test] [⚙] [×?]
        const mainRow = el(
          doc,
          "div",
          "display: flex; align-items: center; gap: 5px;",
        );

        const modelInput = el(
          doc,
          "input",
          "flex: 1; min-width: 0; padding: 6px 10px; font-size: 13px;" +
            " border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 6px;" +
            " box-sizing: border-box; background: Field; color: FieldText;",
        ) as HTMLInputElement;
        modelInput.type = "text";
        modelInput.value = modelEntry.model;
        modelInput.placeholder =
          modelIndex === 0 ? profile.modelPlaceholder : "";

        const testBtn = el(
          doc,
          "button",
          OUTLINE_BTN_STYLE,
          t("Test"),
        ) as HTMLButtonElement;
        testBtn.type = "button";

        const advGearBtn = iconBtn(doc, "⚙", t("Advanced options"));

        mainRow.append(modelInput, testBtn, advGearBtn);

        if (group.models.length > 1) {
          const removeModelBtn = iconBtn(doc, "×", t("Remove model"));
          removeModelBtn.addEventListener("click", () => {
            group.models = group.models.filter((e) => e.id !== modelEntry.id);
            if (!group.models.length) {
              group.models = [createProviderModelEntry(profile.defaultModel)];
            }
            persistGroups(groups);
            rerender();
          });
          mainRow.appendChild(removeModelBtn);
        }

        // Status line (hidden until test runs)
        const statusLine = el(
          doc,
          "span",
          "font-size: 11.5px; display: none; margin-top: 3px; white-space: pre-wrap; word-break: break-all;",
        );

        // ── Advanced section (hidden by default) ──────────────────
        const advRow = el(doc, "div", ADV_ROW_STYLE);

        const advFields = el(
          doc,
          "div",
          "display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end;",
        );

        const makeCompactField = (
          labelText: string,
          value: string,
          placeholder: string,
        ) => {
          const fieldWrap = el(
            doc,
            "div",
            "display: flex; flex-direction: column; gap: 3px;",
          );
          const lbl = el(
            doc,
            "label",
            "font-size: 10.5px; font-weight: 600; color: var(--fill-primary, inherit);",
            labelText,
          );
          const input = el(doc, "input", INPUT_SM_STYLE) as HTMLInputElement;
          input.type = "text";
          input.value = value;
          input.placeholder = t(placeholder);
          fieldWrap.append(lbl, input);
          return { wrap: fieldWrap, input };
        };

        const tempField = makeCompactField(
          t("Temperature"),
          `${modelEntry.temperature ?? DEFAULT_TEMPERATURE}`,
          `${DEFAULT_TEMPERATURE}`,
        );
        const maxTokField = makeCompactField(
          t("Max tokens"),
          `${modelEntry.maxTokens ?? DEFAULT_MAX_TOKENS}`,
          `${DEFAULT_MAX_TOKENS}`,
        );
        const inputCapField = makeCompactField(
          t("Input cap"),
          modelEntry.inputTokenCap !== undefined
            ? `${modelEntry.inputTokenCap}`
            : "",
          "optional",
        );

        const inputModeOptions = getModelInputModeOptionsForRuntime(
          group.authMode,
        );
        let inputModeFieldWrap: HTMLDivElement | null = null;
        let inputModeSelect: HTMLSelectElement | null = null;
        if (inputModeOptions.length > 0) {
          inputModeFieldWrap = el(
            doc,
            "div",
            "display: flex; flex-direction: column; gap: 3px;",
          );
          const inputModeFieldLabel = el(
            doc,
            "label",
            "font-size: 10.5px; font-weight: 600; color: var(--fill-primary, inherit);",
            t("Input mode"),
          );
          inputModeSelect = preparePreferenceSelect(
            el(doc, "select", INPUT_MODE_SELECT_SM_STYLE) as HTMLSelectElement,
          );
          for (const mode of inputModeOptions) {
            const opt = el(doc, "option") as HTMLOptionElement;
            opt.value = mode;
            opt.textContent = t(getModelInputModeLabel(mode));
            inputModeSelect.appendChild(opt);
          }
          inputModeSelect.value = resolveModelInputMode(
            normalizeModelInputModeForRuntime(
              modelEntry.inputMode,
              group.authMode,
            ),
          );
          inputModeFieldWrap.append(inputModeFieldLabel, inputModeSelect);
        }

        // ── Per-model protocol override ──
        const protocolFieldWrap = el(
          doc,
          "div",
          "display: flex; flex-direction: column; gap: 3px;",
        );
        const protocolFieldLabel = el(
          doc,
          "label",
          "font-size: 10.5px; font-weight: 600; color: var(--fill-primary, inherit);",
          t("API protocol override"),
        );
        const protocolFieldSelect = preparePreferenceSelect(
          el(doc, "select", PROTOCOL_SELECT_SM_STYLE) as HTMLSelectElement,
        );
        const autoOption = el(doc, "option") as HTMLOptionElement;
        autoOption.value = "";
        autoOption.textContent = t("auto");
        protocolFieldSelect.appendChild(autoOption);
        const allowedProtocols = getProtocolOptions(
          group.authMode,
          selectedPresetId,
        );
        for (const proto of allowedProtocols) {
          const opt = el(doc, "option") as HTMLOptionElement;
          opt.value = proto;
          opt.textContent = getProviderProtocolSpec(proto).label;
          protocolFieldSelect.appendChild(opt);
        }
        protocolFieldSelect.value = modelEntry.providerProtocol || "";
        protocolFieldWrap.append(protocolFieldLabel, protocolFieldSelect);
        if (allowedProtocols.length <= 1) {
          protocolFieldWrap.style.display = "none";
        }

        advFields.append(tempField.wrap, maxTokField.wrap, inputCapField.wrap);
        if (inputModeFieldWrap) advFields.append(inputModeFieldWrap);
        advFields.append(protocolFieldWrap);
        const inputModeHelpText = inputModeFieldWrap
          ? "Temperature: randomness (0–2)  ·  Max tokens: output limit  ·  Input cap: context limit  ·  Input mode: auto/text-only/vision"
          : "Temperature: randomness (0–2)  ·  Max tokens: output limit  ·  Input cap: context limit (optional)";
        advRow.append(
          advFields,
          el(
            doc,
            "span",
            "font-size: 10.5px; color: var(--fill-secondary, #888); margin-top: 2px; display: block;",
            t(inputModeHelpText),
          ),
        );

        const commitAdvanced = () => {
          modelEntry.temperature = normalizeTemperature(tempField.input.value);
          modelEntry.maxTokens = normalizeMaxTokensForModel(
            maxTokField.input.value,
            modelEntry.model,
          );
          modelEntry.inputTokenCap = normalizeOptionalInputTokenCap(
            inputCapField.input.value,
          );
          const nextInputMode = inputModeSelect
            ? normalizeModelInputModeForRuntime(
                inputModeSelect.value,
                group.authMode,
              )
            : undefined;
          if (nextInputMode) {
            modelEntry.inputMode = nextInputMode;
          } else {
            delete modelEntry.inputMode;
          }
          modelEntry.providerProtocol = isProviderProtocol(
            protocolFieldSelect.value,
          )
            ? protocolFieldSelect.value
            : undefined;
          tempField.input.value = `${modelEntry.temperature}`;
          maxTokField.input.value = `${modelEntry.maxTokens}`;
          inputCapField.input.value =
            modelEntry.inputTokenCap !== undefined
              ? `${modelEntry.inputTokenCap}`
              : "";
          if (inputModeSelect) {
            inputModeSelect.value = resolveModelInputMode(
              normalizeModelInputModeForRuntime(
                modelEntry.inputMode,
                group.authMode,
              ),
            );
          }
          persistGroups(groups);
        };
        for (const f of [tempField, maxTokField, inputCapField]) {
          f.input.addEventListener("change", commitAdvanced);
          f.input.addEventListener("blur", commitAdvanced);
        }
        inputModeSelect?.addEventListener("change", commitAdvanced);
        protocolFieldSelect.addEventListener("change", commitAdvanced);

        const syncAdvAvailability = () => {
          const hasModel = Boolean(modelEntry.model.trim());
          advRow.style.opacity = hasModel ? "1" : "0.45";
          advRow.style.pointerEvents = hasModel ? "" : "none";
          for (const f of [tempField, maxTokField, inputCapField])
            f.input.disabled = !hasModel;
          if (inputModeSelect) inputModeSelect.disabled = !hasModel;
          protocolFieldSelect.disabled = !hasModel;
        };
        syncAdvAvailability();

        let advOpen = false;
        advGearBtn.addEventListener("click", () => {
          advOpen = !advOpen;
          advRow.style.display = advOpen ? "flex" : "none";
          advGearBtn.style.color = advOpen
            ? "var(--color-accent, #2563eb)"
            : "var(--fill-secondary, #888)";
        });

        modelInput.addEventListener("input", () => {
          modelEntry.model = modelInput.value;
          persistGroups(groups);
          syncAddModelBtn();
          syncAddProviderBtn();
          syncAdvAvailability();
        });

        // ── Test connection ──────────────────────────────────────
        const runTest = async () => {
          testBtn.disabled = true;
          statusLine.style.display = "block";
          statusLine.textContent = t("Testing…");
          statusLine.style.color = "var(--fill-secondary, #888)";

          try {
            const authMode = normalizeAuthMode(group.authMode);
            const apiBase = (
              group.apiBase.trim() ||
              (authMode === "copilot_auth" ? DEFAULT_COPILOT_API_BASE : "")
            ).replace(/\/$/, "");

            const apiKey =
              authMode === "copilot_auth"
                ? await resolveCopilotAccessToken({
                    githubToken: group.apiKey.trim(),
                  })
                : group.apiKey.trim();
            const modelName = (
              modelEntry.model ||
              profile.defaultModel ||
              "gpt-5.4"
            ).trim();
            const providerProtocol = resolveModelSelectedProtocol(
              group,
              selectedPresetId,
              modelEntry,
            );

            if (!apiBase) throw new Error(t("API URL is required"));
            if (
              !apiKey &&
              requiresProviderApiKey({
                authMode,
                presetId: selectedPresetId,
              })
            ) {
              throw new Error(
                authMode === "copilot_auth"
                  ? t("Copilot token missing. Click Login first.")
                  : t("API Key is required"),
              );
            }

            const fetchFn = ztoolkit.getGlobal("fetch") as typeof fetch;
            const result = await runProviderConnectionTest({
              fetchFn,
              protocol: providerProtocol,
              authMode,
              apiBase,
              apiKey,
              modelName,
            });
            statusLine.textContent =
              `${t("✓ Success — model says: ")}"${result.reply}"\n` +
              `${t("Agent capability: ")}${result.capabilityLabel}`;
            statusLine.style.color = "green";
          } catch (error) {
            statusLine.textContent = `✗ ${(error as Error).message}`;
            statusLine.style.color = "red";
          } finally {
            testBtn.disabled = false;
          }
        };

        testBtn.addEventListener("click", () => void runTest());
        testBtn.addEventListener("command", () => void runTest());

        rowWrap.append(mainRow, statusLine, advRow);
        modelsWrap.appendChild(rowWrap);
      });

      const divider = el(
        doc,
        "hr",
        "border: none; border-top: 1px solid var(--stroke-secondary, #c8c8c8); margin: 0;",
      );
      if (group.authMode === "copilot_auth") {
        cardBody.append(
          authModeWrap,
          copilotLoginWrap,
          apiUrlWrap,
          divider,
          modelsWrap,
        );
      } else {
        cardBody.append(
          authModeWrap,
          providerPresetWrap,
          apiUrlWrap,
          apiKeyWrap,
          divider,
          modelsWrap,
        );
      }
      card.append(cardHeader, cardBody);
      wrap.appendChild(card);
    });

    // ── Add Provider button ──────────────────────────────────────

    const addProviderBtn = el(
      doc,
      "button",
      PRIMARY_BTN_STYLE +
        " margin-top: 2px; font-size: 12.5px; text-align: center;",
      t("+ Add Provider"),
    ) as HTMLButtonElement;
    addProviderBtn.type = "button";

    const syncAddProviderBtnInner = () => {
      const atMax = groups.length >= MAX_PROVIDER_COUNT;
      const hasEmpty = groups.some(isProviderEmpty);
      const canAdd = !atMax && !hasEmpty;
      addProviderBtn.disabled = !canAdd;
      addProviderBtn.style.opacity = canAdd ? "1" : "0.4";
      addProviderBtn.style.cursor = canAdd ? "pointer" : "default";
      addProviderBtn.title = atMax
        ? `Maximum ${MAX_PROVIDER_COUNT} providers`
        : hasEmpty
          ? t("Complete the empty provider first")
          : t("Add provider");
    };
    syncAddProviderBtnInner();
    syncAddProviderBtn = syncAddProviderBtnInner;

    addProviderBtn.addEventListener("click", () => {
      if (addProviderBtn.disabled) return;
      groups.push(createEmptyProviderGroup());
      persistGroups(groups);
      rerender();
    });

    wrap.appendChild(addProviderBtn);
    modelSections.appendChild(wrap);
  };

  rerender();
  // ── Global settings ────────────────────────────────────────────

  if (systemPromptInput) {
    systemPromptInput.value = getPref("systemPrompt") || "";
    systemPromptInput.addEventListener("input", () => {
      setPref("systemPrompt", systemPromptInput.value);
    });

    const defaultPromptPre = doc.querySelector(
      `#${config.addonRef}-default-system-prompt`,
    ) as HTMLPreElement | null;
    if (defaultPromptPre) {
      defaultPromptPre.textContent = DEFAULT_SYSTEM_PROMPT;
    }
  }

  if (popupAddTextEnabledInput) {
    const prefValue = Zotero.Prefs.get(
      `${config.prefsPrefix}.showPopupAddText`,
      true,
    );
    popupAddTextEnabledInput.checked =
      prefValue !== false && `${prefValue || ""}`.toLowerCase() !== "false";
    popupAddTextEnabledInput.addEventListener("change", () => {
      Zotero.Prefs.set(
        `${config.prefsPrefix}.showPopupAddText`,
        popupAddTextEnabledInput.checked,
        true,
      );
    });
  }

  const fontScaleSlider = doc.querySelector(
    `#${config.addonRef}-panel-font-scale`,
  ) as HTMLInputElement | null;
  const fontScaleReadout = doc.querySelector(
    `#${config.addonRef}-panel-font-scale-readout`,
  ) as HTMLSpanElement | null;
  const fontScaleResetBtn = doc.querySelector(
    `#${config.addonRef}-panel-font-scale-reset`,
  ) as HTMLButtonElement | null;
  const messageLineSpacingSlider = doc.querySelector(
    `#${config.addonRef}-message-line-spacing`,
  ) as HTMLInputElement | null;
  const messageLineSpacingReadout = doc.querySelector(
    `#${config.addonRef}-message-line-spacing-readout`,
  ) as HTMLSpanElement | null;
  const messageLineSpacingResetBtn = doc.querySelector(
    `#${config.addonRef}-message-line-spacing-reset`,
  ) as HTMLButtonElement | null;
  const messageParagraphSpacingSlider = doc.querySelector(
    `#${config.addonRef}-message-paragraph-spacing`,
  ) as HTMLInputElement | null;
  const messageParagraphSpacingReadout = doc.querySelector(
    `#${config.addonRef}-message-paragraph-spacing-readout`,
  ) as HTMLSpanElement | null;
  const messageParagraphSpacingResetBtn = doc.querySelector(
    `#${config.addonRef}-message-paragraph-spacing-reset`,
  ) as HTMLButtonElement | null;
  const messageWordSpacingSlider = doc.querySelector(
    `#${config.addonRef}-message-word-spacing`,
  ) as HTMLInputElement | null;
  const messageWordSpacingReadout = doc.querySelector(
    `#${config.addonRef}-message-word-spacing-readout`,
  ) as HTMLSpanElement | null;
  const messageWordSpacingResetBtn = doc.querySelector(
    `#${config.addonRef}-message-word-spacing-reset`,
  ) as HTMLButtonElement | null;
  const messageFontFamilyInput = doc.querySelector(
    `#${config.addonRef}-message-font-family`,
  ) as HTMLInputElement | null;
  const messageFontFamilyResetBtn = doc.querySelector(
    `#${config.addonRef}-message-font-family-reset`,
  ) as HTMLButtonElement | null;

  const collectTypographyTargets = (): HTMLElement[] => {
    const targets: HTMLElement[] = [];
    const seen = new Set<HTMLElement>();
    const push = (el: HTMLElement | null) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      targets.push(el);
    };
    const wins = ((
      Zotero as unknown as { getMainWindows?: () => Window[] }
    ).getMainWindows?.() || []) as Window[];
    for (const w of wins) {
      const d = w?.document;
      if (!d) continue;
      d.querySelectorAll("#paperpilot-main").forEach((n: Element) =>
        push(n as HTMLElement),
      );
      push(
        d.getElementById(
          "paperpilot-standalone-chat-root",
        ) as HTMLElement | null,
      );
    }
    const standaloneWin = addon?.data?.standaloneWindow as Window | undefined;
    if (standaloneWin && standaloneWin.document) {
      standaloneWin.document
        .querySelectorAll("#paperpilot-main")
        .forEach((n: Element) => push(n as HTMLElement));
      push(
        standaloneWin.document.getElementById(
          "paperpilot-standalone-chat-root",
        ) as HTMLElement | null,
      );
    }
    return targets;
  };

  const applyTypographyTargets = () => {
    for (const target of collectTypographyTargets()) {
      applyPanelFontScale(target);
    }
  };

  if (fontScaleSlider) {
    const applyFontScale = (value: number) => {
      const clamped = Math.max(
        FONT_SCALE_MIN_PERCENT,
        Math.min(value, FONT_SCALE_MAX_PERCENT),
      );
      setPanelFontScalePercent(clamped);
      setFontScalePref(clamped);
      applyTypographyTargets();
      fontScaleSlider.value = String(clamped);
      if (fontScaleReadout) fontScaleReadout.textContent = `${clamped}%`;
    };

    const initial = getFontScalePref();
    fontScaleSlider.value = String(initial);
    if (fontScaleReadout) fontScaleReadout.textContent = `${initial}%`;

    fontScaleSlider.addEventListener("input", () => {
      const next = Number(fontScaleSlider.value);
      if (!Number.isFinite(next)) return;
      applyFontScale(next);
    });

    if (fontScaleResetBtn) {
      fontScaleResetBtn.addEventListener("click", () => {
        applyFontScale(FONT_SCALE_DEFAULT_PERCENT);
      });
    }
  }

  if (messageLineSpacingSlider) {
    const applyMessageLineSpacing = (value: number) => {
      const clamped = Math.max(
        MESSAGE_LINE_SPACING_MIN_PERCENT,
        Math.min(value, MESSAGE_LINE_SPACING_MAX_PERCENT),
      );
      setMessageLineSpacingPercent(clamped);
      setMessageLineSpacingPref(clamped);
      applyTypographyTargets();
      messageLineSpacingSlider.value = String(clamped);
      if (messageLineSpacingReadout) {
        messageLineSpacingReadout.textContent = `${clamped}%`;
      }
    };

    const initial = getMessageLineSpacingPref();
    messageLineSpacingSlider.value = String(initial);
    if (messageLineSpacingReadout) {
      messageLineSpacingReadout.textContent = `${initial}%`;
    }

    messageLineSpacingSlider.addEventListener("input", () => {
      const next = Number(messageLineSpacingSlider.value);
      if (!Number.isFinite(next)) return;
      applyMessageLineSpacing(next);
    });

    if (messageLineSpacingResetBtn) {
      messageLineSpacingResetBtn.addEventListener("click", () => {
        applyMessageLineSpacing(MESSAGE_LINE_SPACING_DEFAULT_PERCENT);
      });
    }
  }

  if (messageParagraphSpacingSlider) {
    const formatParagraphSpacing = (value: number) =>
      `${Number.isInteger(value) ? String(value) : value.toFixed(1)}px`;
    const applyMessageParagraphSpacing = (value: number) => {
      const clamped = Math.max(
        MESSAGE_PARAGRAPH_SPACING_MIN_PX,
        Math.min(value, MESSAGE_PARAGRAPH_SPACING_MAX_PX),
      );
      setMessageParagraphSpacingPx(clamped);
      setMessageParagraphSpacingPref(clamped);
      applyTypographyTargets();
      messageParagraphSpacingSlider.value = String(clamped);
      if (messageParagraphSpacingReadout) {
        messageParagraphSpacingReadout.textContent =
          formatParagraphSpacing(clamped);
      }
    };

    const initial = getMessageParagraphSpacingPref();
    messageParagraphSpacingSlider.value = String(initial);
    if (messageParagraphSpacingReadout) {
      messageParagraphSpacingReadout.textContent =
        formatParagraphSpacing(initial);
    }

    messageParagraphSpacingSlider.addEventListener("input", () => {
      const next = Number(messageParagraphSpacingSlider.value);
      if (!Number.isFinite(next)) return;
      applyMessageParagraphSpacing(next);
    });

    if (messageParagraphSpacingResetBtn) {
      messageParagraphSpacingResetBtn.addEventListener("click", () => {
        applyMessageParagraphSpacing(MESSAGE_PARAGRAPH_SPACING_DEFAULT_PX);
      });
    }
  }

  if (messageWordSpacingSlider) {
    const formatWordSpacing = (value: number) =>
      `${Number.isInteger(value) ? String(value) : value.toFixed(1)}px`;
    const applyMessageWordSpacing = (value: number) => {
      const clamped = Math.max(
        MESSAGE_WORD_SPACING_MIN_PX,
        Math.min(value, MESSAGE_WORD_SPACING_MAX_PX),
      );
      setMessageWordSpacingPx(clamped);
      setMessageWordSpacingPref(clamped);
      applyTypographyTargets();
      messageWordSpacingSlider.value = String(clamped);
      if (messageWordSpacingReadout) {
        messageWordSpacingReadout.textContent = formatWordSpacing(clamped);
      }
    };

    const initial = getMessageWordSpacingPref();
    messageWordSpacingSlider.value = String(initial);
    if (messageWordSpacingReadout) {
      messageWordSpacingReadout.textContent = formatWordSpacing(initial);
    }

    messageWordSpacingSlider.addEventListener("input", () => {
      const next = Number(messageWordSpacingSlider.value);
      if (!Number.isFinite(next)) return;
      applyMessageWordSpacing(next);
    });

    if (messageWordSpacingResetBtn) {
      messageWordSpacingResetBtn.addEventListener("click", () => {
        applyMessageWordSpacing(MESSAGE_WORD_SPACING_DEFAULT_PX);
      });
    }
  }

  if (messageFontFamilyInput) {
    const applyMessageFontFamily = (value: string) => {
      setMessageFontFamily(value);
      setMessageFontFamilyPref(value);
      applyTypographyTargets();
      messageFontFamilyInput.value = value;
    };

    messageFontFamilyInput.value = getMessageFontFamilyPref();
    messageFontFamilyInput.addEventListener("input", () => {
      applyMessageFontFamily(messageFontFamilyInput.value);
    });

    if (messageFontFamilyResetBtn) {
      messageFontFamilyResetBtn.addEventListener("click", () => {
        applyMessageFontFamily("");
      });
    }
  }

  if (enableAgentModeInput) {
    const prefValue = Zotero.Prefs.get(
      `${config.prefsPrefix}.enableAgentMode`,
      true,
    );
    enableAgentModeInput.checked =
      prefValue === true || `${prefValue || ""}`.toLowerCase() === "true";
    enableAgentModeInput.addEventListener("change", () => {
      Zotero.Prefs.set(
        `${config.prefsPrefix}.enableAgentMode`,
        enableAgentModeInput.checked,
        true,
      );
    });
  }
  if (enableSubagentsInput) {
    enableSubagentsInput.checked = isSubagentsEnabled();
    enableSubagentsInput.addEventListener("change", () => {
      setSubagentsEnabled(enableSubagentsInput.checked);
    });
  }

  const copyTextToClipboard = async (text: string) => {
    const value = text.trim();
    if (!value) return;
    const win = doc.defaultView;
    if (win?.navigator?.clipboard?.writeText) {
      try {
        await win.navigator.clipboard.writeText(value);
        return;
      } catch {
        /* ignore */
      }
    }
    try {
      const helper = (globalThis as any).Components;
      const svc = helper?.classes?.[
        "@mozilla.org/widget/clipboardhelper;1"
      ]?.getService?.(helper?.interfaces?.nsIClipboardHelper) as
        { copyString?: (v: string) => void } | undefined;
      svc?.copyString?.(value);
    } catch {
      /* ignore */
    }
  };

  // ── Zotero MCP settings ────────────────────────────────────────
  const zoteroMcpEnabledInput = doc.querySelector(
    `#${config.addonRef}-mcp-server-enabled`,
  ) as HTMLInputElement | null;
  const zoteroMcpEndpointInput = doc.querySelector(
    `#${config.addonRef}-mcp-server-endpoint`,
  ) as HTMLInputElement | null;
  const zoteroMcpCopyConfigButton = doc.querySelector(
    `#${config.addonRef}-mcp-copy-vscode-config`,
  ) as HTMLButtonElement | null;
  const zoteroMcpCopyTokenButton = doc.querySelector(
    `#${config.addonRef}-mcp-copy-token`,
  ) as HTMLButtonElement | null;
  const zoteroMcpResetTokenButton = doc.querySelector(
    `#${config.addonRef}-mcp-reset-token`,
  ) as HTMLButtonElement | null;
  const zoteroMcpStatus = doc.querySelector(
    `#${config.addonRef}-mcp-server-status`,
  ) as HTMLSpanElement | null;

  if (zoteroMcpEndpointInput) {
    zoteroMcpEndpointInput.value = getZoteroMcpServerUrl();
  }
  if (zoteroMcpEnabledInput) {
    zoteroMcpEnabledInput.checked = isZoteroMcpServerEnabled();
    const syncZoteroMcpControls = () => {
      const enabled = zoteroMcpEnabledInput.checked;
      if (zoteroMcpCopyConfigButton)
        zoteroMcpCopyConfigButton.disabled = !enabled;
      if (zoteroMcpCopyTokenButton)
        zoteroMcpCopyTokenButton.disabled = !enabled;
      if (zoteroMcpResetTokenButton)
        zoteroMcpResetTokenButton.disabled = !enabled;
    };
    syncZoteroMcpControls();
    zoteroMcpEnabledInput.addEventListener("change", async () => {
      zoteroMcpEnabledInput.disabled = true;
      if (zoteroMcpStatus) {
        zoteroMcpStatus.textContent = t(
          zoteroMcpEnabledInput.checked
            ? "Starting the local MCP server…"
            : "Stopping the local MCP server…",
        );
        zoteroMcpStatus.style.color = "var(--fill-secondary, #888)";
      }
      try {
        const { configureZoteroMcpServer } = await import("../agent");
        await configureZoteroMcpServer(zoteroMcpEnabledInput.checked);
        if (zoteroMcpStatus) {
          zoteroMcpStatus.textContent = t(
            zoteroMcpEnabledInput.checked
              ? "Local MCP server enabled and ready."
              : "Local MCP server disabled.",
          );
          zoteroMcpStatus.style.color = "green";
        }
      } catch (error) {
        zoteroMcpEnabledInput.checked = false;
        if (zoteroMcpStatus) {
          zoteroMcpStatus.textContent = `${t("Could not configure the local MCP server: ")}${error instanceof Error ? error.message : String(error)}`;
          zoteroMcpStatus.style.color = "red";
        }
        ztoolkit.log("Paper Pilot MCP settings update failed", error);
      } finally {
        zoteroMcpEnabledInput.disabled = false;
        syncZoteroMcpControls();
      }
    });
  }

  const copyMcpValue = async (value: string): Promise<void> => {
    const win = doc.defaultView;
    if (win?.navigator?.clipboard?.writeText) {
      try {
        await win.navigator.clipboard.writeText(value);
        return;
      } catch (error) {
        ztoolkit.log("Clipboard API could not copy the MCP value", error);
      }
    }
    const helper = (globalThis as any).Components;
    const clipboard = helper?.classes?.[
      "@mozilla.org/widget/clipboardhelper;1"
    ]?.getService?.(helper?.interfaces?.nsIClipboardHelper) as
      { copyString?: (value: string) => void } | undefined;
    if (!clipboard?.copyString) {
      throw new Error(t("Clipboard is unavailable."));
    }
    clipboard.copyString(value);
  };

  zoteroMcpCopyConfigButton?.addEventListener("click", async () => {
    try {
      await copyMcpValue(getZoteroMcpVSCodeConfig());
      if (zoteroMcpStatus) {
        zoteroMcpStatus.textContent = t(
          "VS Code MCP configuration copied. Paste it into your MCP config file.",
        );
        zoteroMcpStatus.style.color = "green";
      }
    } catch (error) {
      if (zoteroMcpStatus) {
        zoteroMcpStatus.textContent = `${t("Could not copy the MCP configuration: ")}${error instanceof Error ? error.message : String(error)}`;
        zoteroMcpStatus.style.color = "red";
      }
    }
  });
  zoteroMcpCopyTokenButton?.addEventListener("click", async () => {
    try {
      await copyMcpValue(getOrCreateZoteroMcpBearerToken());
      if (zoteroMcpStatus) {
        zoteroMcpStatus.textContent = t(
          "Local bearer token copied. Treat it as a secret.",
        );
        zoteroMcpStatus.style.color = "green";
      }
    } catch (error) {
      if (zoteroMcpStatus) {
        zoteroMcpStatus.textContent = `${t("Could not copy the bearer token: ")}${error instanceof Error ? error.message : String(error)}`;
        zoteroMcpStatus.style.color = "red";
      }
    }
  });
  zoteroMcpResetTokenButton?.addEventListener("click", () => {
    if (
      !doc.defaultView?.confirm(
        t(
          "Resetting the token invalidates existing MCP client configurations. Continue?",
        ),
      )
    ) {
      return;
    }
    resetZoteroMcpBearerToken();
    if (zoteroMcpStatus) {
      zoteroMcpStatus.textContent = t(
        "Local bearer token reset. Copy the new token for your MCP client.",
      );
      zoteroMcpStatus.style.color = "green";
    }
  });

  // ── Notes Directory settings ─────────────────────────────────────
  {
    const workspaceDirectoryInput = doc.querySelector(
      `#${config.addonRef}-workspace-directory`,
    ) as HTMLInputElement | null;
    const workspaceDirectoryTestButton = doc.querySelector(
      `#${config.addonRef}-test-workspace-directory`,
    ) as HTMLButtonElement | null;
    const workspaceDirectoryTestStatus = doc.querySelector(
      `#${config.addonRef}-workspace-directory-test-status`,
    ) as HTMLSpanElement | null;
    if (
      workspaceDirectoryInput &&
      workspaceDirectoryTestButton &&
      workspaceDirectoryTestStatus
    ) {
      workspaceDirectoryInput.value = getWorkspaceDirectory();
      workspaceDirectoryTestButton.addEventListener("click", async () => {
        const path = workspaceDirectoryInput.value.trim();
        workspaceDirectoryTestButton.disabled = true;
        workspaceDirectoryTestStatus.style.color =
          "var(--fill-secondary, #888)";
        workspaceDirectoryTestStatus.textContent = t("Testing…");
        try {
          await verifyWorkspaceDirectoryAccess(path);
          setWorkspaceDirectory(path);
          workspaceDirectoryInput.value = path;
          workspaceDirectoryTestStatus.style.color = "#16a34a";
          workspaceDirectoryTestStatus.textContent = t(
            "Workspace directory is readable and writable",
          );
        } catch (error) {
          workspaceDirectoryTestStatus.style.color = "#dc2626";
          workspaceDirectoryTestStatus.textContent =
            error instanceof Error ? error.message : String(error);
        } finally {
          workspaceDirectoryTestButton.disabled = false;
        }
      });
    }
    const vscodeExecutablePathInput = doc.querySelector(
      `#${config.addonRef}-vscode-executable-path`,
    ) as HTMLInputElement | null;
    if (vscodeExecutablePathInput) {
      vscodeExecutablePathInput.value = getVSCodeExecutablePath();
      vscodeExecutablePathInput.addEventListener("input", () => {
        setVSCodeExecutablePath(vscodeExecutablePathInput.value);
      });
    }
    const replicationPythonEnvironmentInput = doc.querySelector(
      `#${config.addonRef}-replication-python-environment`,
    ) as HTMLInputElement | null;
    const replicationPythonEnvironmentSelect = doc.querySelector(
      `#${config.addonRef}-replication-python-environment-select`,
    ) as HTMLSelectElement | null;
    const refreshReplicationPythonEnvironmentsButton = doc.querySelector(
      `#${config.addonRef}-refresh-replication-python-environments`,
    ) as HTMLButtonElement | null;
    const replicationPythonEnvironmentStatus = doc.querySelector(
      `#${config.addonRef}-replication-python-environment-status`,
    ) as HTMLSpanElement | null;
    const populateReplicationPythonEnvironments = async () => {
      if (!replicationPythonEnvironmentSelect) return;
      const configuredEnvironment = getReplicationPythonEnvironment();
      replicationPythonEnvironmentSelect.disabled = true;
      if (refreshReplicationPythonEnvironmentsButton) {
        refreshReplicationPythonEnvironmentsButton.disabled = true;
      }
      if (replicationPythonEnvironmentStatus) {
        replicationPythonEnvironmentStatus.textContent = t("Detecting…");
      }
      try {
        const environments = await discoverReplicationPythonEnvironments();
        replicationPythonEnvironmentSelect.replaceChildren();
        const systemOption = doc.createElement("option");
        systemOption.value = "";
        systemOption.textContent = t("System Python (no virtual environment)");
        replicationPythonEnvironmentSelect.appendChild(systemOption);
        for (const environment of environments) {
          const option = doc.createElement("option");
          option.value = environment.environmentPath;
          option.textContent = `${environment.label} — ${environment.executablePath}`;
          replicationPythonEnvironmentSelect.appendChild(option);
        }
        let hasConfiguredOption = false;
        for (
          let index = 0;
          index < replicationPythonEnvironmentSelect.options.length;
          index += 1
        ) {
          if (
            replicationPythonEnvironmentSelect.options[index]?.value ===
            configuredEnvironment
          ) {
            hasConfiguredOption = true;
            break;
          }
        }
        if (configuredEnvironment && !hasConfiguredOption) {
          const option = doc.createElement("option");
          option.value = configuredEnvironment;
          option.textContent = `${t("Custom path")} — ${configuredEnvironment}`;
          replicationPythonEnvironmentSelect.appendChild(option);
        }
        replicationPythonEnvironmentSelect.value = configuredEnvironment;
        if (replicationPythonEnvironmentStatus) {
          replicationPythonEnvironmentStatus.textContent = t(
            "Detected %n environments",
          ).replace("%n", String(environments.length));
        }
      } catch (error) {
        if (replicationPythonEnvironmentStatus) {
          replicationPythonEnvironmentStatus.textContent =
            error instanceof Error ? error.message : String(error);
          replicationPythonEnvironmentStatus.style.color = "red";
        }
      } finally {
        replicationPythonEnvironmentSelect.disabled = false;
        if (refreshReplicationPythonEnvironmentsButton) {
          refreshReplicationPythonEnvironmentsButton.disabled = false;
        }
      }
    };
    if (replicationPythonEnvironmentInput) {
      replicationPythonEnvironmentInput.value =
        getReplicationPythonEnvironment();
      replicationPythonEnvironmentInput.addEventListener("input", () => {
        setReplicationPythonEnvironment(
          replicationPythonEnvironmentInput.value,
        );
      });
    }
    replicationPythonEnvironmentSelect?.addEventListener("change", () => {
      const value = replicationPythonEnvironmentSelect.value;
      setReplicationPythonEnvironment(value);
      if (replicationPythonEnvironmentInput) {
        replicationPythonEnvironmentInput.value = value;
      }
    });
    refreshReplicationPythonEnvironmentsButton?.addEventListener(
      "click",
      () => {
        void populateReplicationPythonEnvironments();
      },
    );
    void populateReplicationPythonEnvironments();

    const notesDirNicknameInput = doc.querySelector(
      `#${config.addonRef}-notes-dir-nickname`,
    ) as HTMLInputElement | null;
    const learningNoteSyncInput = doc.querySelector(
      `#${config.addonRef}-learning-note-sync`,
    ) as HTMLInputElement | null;
    const learningNoteSyncStatus = doc.querySelector(
      `#${config.addonRef}-learning-note-sync-status`,
    ) as HTMLSpanElement | null;
    if (learningNoteSyncInput) {
      learningNoteSyncInput.checked = isLearningNoteSyncEnabled();
      learningNoteSyncInput.addEventListener("change", () => {
        try {
          setLearningNoteSyncEnabled(learningNoteSyncInput.checked);
          if (learningNoteSyncStatus) {
            learningNoteSyncStatus.textContent = learningNoteSyncInput.checked
              ? t("Learning note sync enabled")
              : t("Learning note sync disabled");
            learningNoteSyncStatus.style.color = "var(--fill-secondary, #888)";
          }
        } catch (error) {
          learningNoteSyncInput.checked = isLearningNoteSyncEnabled();
          ztoolkit.log(
            "Paper Pilot: Failed to authorize learning note sync",
            error,
          );
          if (learningNoteSyncStatus) {
            learningNoteSyncStatus.textContent =
              error instanceof Error ? error.message : String(error);
            learningNoteSyncStatus.style.color = "#dc2626";
          }
        }
      });
    }
    const notesDirPathInput = doc.querySelector(
      `#${config.addonRef}-obsidian-vault-path`,
    ) as HTMLInputElement | null;
    const notesDirFolderInput = doc.querySelector(
      `#${config.addonRef}-obsidian-target-folder`,
    ) as HTMLInputElement | null;
    const notesDirTestBtn = doc.querySelector(
      `#${config.addonRef}-obsidian-test`,
    ) as HTMLButtonElement | null;
    const notesDirTestStatus = doc.querySelector(
      `#${config.addonRef}-obsidian-test-status`,
    ) as HTMLSpanElement | null;

    if (notesDirNicknameInput) {
      notesDirNicknameInput.value = getNotesDirectoryNickname();
      notesDirNicknameInput.addEventListener("input", () => {
        setNotesDirectoryNickname(notesDirNicknameInput.value);
      });
    }
    if (notesDirPathInput) {
      notesDirPathInput.value = getNotesDirectoryPath();
      notesDirPathInput.addEventListener("input", () => {
        setNotesDirectoryPath(notesDirPathInput.value);
      });
    }
    const obsidianExecutablePathInput = doc.querySelector(
      `#${config.addonRef}-obsidian-executable-path`,
    ) as HTMLInputElement | null;
    if (obsidianExecutablePathInput) {
      obsidianExecutablePathInput.value = getObsidianExecutablePath();
      obsidianExecutablePathInput.addEventListener("input", () => {
        setObsidianExecutablePath(obsidianExecutablePathInput.value);
      });
    }
    if (notesDirFolderInput) {
      notesDirFolderInput.value = getNotesDirectoryFolder();
      notesDirFolderInput.addEventListener("input", () => {
        setNotesDirectoryFolder(notesDirFolderInput.value);
      });
    }
    const notesDirAttachmentsInput = doc.querySelector(
      `#${config.addonRef}-obsidian-attachments-folder`,
    ) as HTMLInputElement | null;
    if (notesDirAttachmentsInput) {
      notesDirAttachmentsInput.value = getNotesDirectoryAttachmentsFolder();
      notesDirAttachmentsInput.addEventListener("input", () => {
        setNotesDirectoryAttachmentsFolder(notesDirAttachmentsInput.value);
      });
    }
    if (notesDirTestBtn && notesDirTestStatus) {
      notesDirTestBtn.addEventListener("click", async () => {
        const dirPath = (notesDirPathInput?.value || "").trim();
        if (!dirPath) {
          notesDirTestStatus.style.display = "inline";
          notesDirTestStatus.style.color = "#dc2626";
          notesDirTestStatus.textContent = t("Enter a directory path first");
          return;
        }
        const targetFolder = (notesDirFolderInput?.value || "").trim();
        const fullPath = targetFolder
          ? joinLocalPath(dirPath, targetFolder)
          : dirPath;

        notesDirTestBtn.disabled = true;
        notesDirTestStatus.style.display = "inline";
        notesDirTestStatus.style.color = "var(--fill-secondary, #888)";
        notesDirTestStatus.textContent = t("Testing…");

        try {
          const IOUtils = (globalThis as any).IOUtils;
          if (!IOUtils?.exists || !IOUtils?.write || !IOUtils?.remove) {
            throw new Error("File I/O not available");
          }
          const exists = await IOUtils.exists(fullPath);
          if (!exists) {
            throw new Error(`Directory not found: ${fullPath}`);
          }
          const testFile = joinLocalPath(fullPath, ".paperpilot-test");
          const bytes = new TextEncoder().encode("test");
          await IOUtils.write(testFile, bytes);
          await IOUtils.remove(testFile);
          notesDirTestStatus.style.color = "#16a34a";
          notesDirTestStatus.textContent = t("Write access verified");
        } catch (err) {
          notesDirTestStatus.style.color = "#dc2626";
          notesDirTestStatus.textContent =
            err instanceof Error ? err.message : String(err);
        } finally {
          notesDirTestBtn.disabled = false;
        }
      });
    }
  }

  // ── Semantic Search settings ───────────────────────────────────
  // Follows the same toggle + sub-settings pattern as MinerU.

  const semanticSearchToggle = doc.querySelector(
    `#${config.addonRef}-enable-semantic-search`,
  ) as HTMLInputElement | null;
  const semanticSearchSubSettings = doc.querySelector(
    `#${config.addonRef}-semantic-search-sub-settings`,
  ) as HTMLDivElement | null;
  const semanticSearchMount = doc.querySelector(
    `#${config.addonRef}-semantic-search-mount`,
  ) as HTMLDivElement | null;

  if (
    semanticSearchToggle &&
    semanticSearchSubSettings &&
    semanticSearchMount
  ) {
    const EMBEDDING_PRESETS: Record<
      string,
      {
        apiBase: string;
        defaultModel: string;
        models: { value: string; label: string; pricing: string }[];
      }
    > = {
      local_openai_compatible: {
        apiBase: "http://127.0.0.1:8080/v1",
        defaultModel: "",
        models: [],
      },
    };

    // Find an API key from configured provider groups matching a preset ID
    const findProviderApiKey = (targetPresetId: string): string => {
      const groups = getModelProviderGroups();
      for (const group of groups) {
        if (!group.apiKey.trim() || group.authMode !== "api_key") continue;
        if (detectProviderPreset(group.apiBase) === targetPresetId) {
          return group.apiKey;
        }
      }
      return "";
    };

    const readEmbPref = (key: string): string =>
      (Zotero.Prefs.get(`${config.prefsPrefix}.${key}`, true) || "").toString();
    const writeEmbPref = (key: string, val: string | boolean) =>
      Zotero.Prefs.set(`${config.prefsPrefix}.${key}`, val, true);

    // Read the current embedding provider; migrates legacy or unset
    // values to a concrete provider on first open.
    const resolveEmbeddingProvider = (): string => {
      const stored = readEmbPref("embeddingProvider");
      if (stored === "local_openai_compatible" || stored === "custom") {
        if (
          stored === "local_openai_compatible" &&
          !readEmbPref("embeddingApiBase")
        ) {
          writeEmbPref(
            "embeddingApiBase",
            EMBEDDING_PRESETS.local_openai_compatible.apiBase,
          );
        }
        return stored;
      }
      // Legacy or unset values use the local OpenAI-compatible endpoint.
      writeEmbPref("embeddingProvider", "local_openai_compatible");
      writeEmbPref(
        "embeddingApiBase",
        EMBEDDING_PRESETS.local_openai_compatible.apiBase,
      );
      return "local_openai_compatible";
    };

    // Toggle visibility (same pattern as MinerU)
    const syncSemanticVisibility = () => {
      semanticSearchSubSettings.style.display = semanticSearchToggle.checked
        ? "flex"
        : "none";
    };

    const enabledRaw = Zotero.Prefs.get(
      `${config.prefsPrefix}.enableSemanticSearch`,
      true,
    );
    const enabled = enabledRaw === true || enabledRaw === "true";
    semanticSearchToggle.checked = enabled;
    syncSemanticVisibility();

    semanticSearchToggle.addEventListener("change", () => {
      writeEmbPref("enableSemanticSearch", semanticSearchToggle.checked);
      syncSemanticVisibility();
    });

    // Render the embedding config card inside sub-settings
    const renderEmbeddingCard = () => {
      semanticSearchMount.innerHTML = "";

      const provider = resolveEmbeddingProvider();
      const preset = EMBEDDING_PRESETS[provider];
      const isCustom = provider === "custom";
      const isLocal = provider === "local_openai_compatible";

      const card = el(doc, "div", CARD_STYLE);

      // Card header
      const cardHeader = el(doc, "div", CARD_HEADER_STYLE);
      cardHeader.appendChild(
        el(
          doc,
          "span",
          "font-weight: 700; font-size: 13px;",
          t("Embedding Provider"),
        ),
      );
      card.appendChild(cardHeader);

      // Card body
      const cardBody = el(doc, "div", CARD_BODY_STYLE);

      // Provider selector
      const providerWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      providerWrap.appendChild(el(doc, "label", LABEL_STYLE, t("Provider")));
      const providerSelect = preparePreferenceSelect(
        el(doc, "select", INPUT_STYLE) as HTMLSelectElement,
      );
      const providerOptions: [string, string][] = [
        ["local_openai_compatible", "Local OpenAI-Compatible"],
        ["custom", t("Customized")],
      ];
      for (const [val, label] of providerOptions) {
        const opt = el(doc, "option") as HTMLOptionElement;
        opt.value = val;
        opt.textContent = label;
        providerSelect.appendChild(opt);
      }
      providerSelect.value = provider;
      providerSelect.addEventListener("change", () => {
        const selected = providerSelect.value;
        writeEmbPref("embeddingProvider", selected);
        const p = EMBEDDING_PRESETS[selected];
        if (p) {
          writeEmbPref("embeddingApiBase", p.apiBase);
          writeEmbPref("embeddingModel", p.defaultModel);
          // Clear dedicated key — runtime will auto-detect from provider groups
          writeEmbPref("embeddingApiKey", "");
        }
        // Reset failed-embedding flags so queries retry with the new config
        resetEmbeddingFailedFlags();
        // Cached retrieval candidates carry scores from the old provider
        clearRetrievalCandidateCache();
        // Defer re-render so Gecko finishes processing the select change event
        // before we destroy the element (avoids "this.element is null" error).
        doc.defaultView?.setTimeout(() => renderEmbeddingCard(), 0);
      });
      providerWrap.appendChild(providerSelect);
      cardBody.appendChild(providerWrap);

      // Local and custom modes allow configuring the API URL.
      if (isLocal || isCustom) {
        const apiBaseWrap = el(
          doc,
          "div",
          "display: flex; flex-direction: column;",
        );
        apiBaseWrap.appendChild(el(doc, "label", LABEL_STYLE, t("API URL")));
        const apiBaseInput = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
        apiBaseInput.type = "text";
        apiBaseInput.placeholder = "https://api.openai.com/v1";
        apiBaseInput.value = readEmbPref("embeddingApiBase");
        apiBaseInput.addEventListener("change", () => {
          writeEmbPref("embeddingApiBase", apiBaseInput.value.trim());
        });
        apiBaseWrap.appendChild(apiBaseInput);
        cardBody.appendChild(apiBaseWrap);
      }

      // Custom mode also stores its API key directly in the embedding settings.
      if (isCustom) {
        const apiKeyWrap = el(
          doc,
          "div",
          "display: flex; flex-direction: column;",
        );
        apiKeyWrap.appendChild(el(doc, "label", LABEL_STYLE, t("API Key")));
        const apiKeyInput = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
        apiKeyInput.type = "password";
        apiKeyInput.value = readEmbPref("embeddingApiKey");
        apiKeyInput.addEventListener("change", () => {
          writeEmbPref("embeddingApiKey", apiKeyInput.value.trim());
          resetEmbeddingFailedFlags();
          clearRetrievalCandidateCache();
        });
        apiKeyWrap.appendChild(apiKeyInput);
        cardBody.appendChild(apiKeyWrap);
      }

      // Local servers may optionally use an API key; reuse one if configured.
      if (isLocal) {
        const autoKey = findProviderApiKey(provider);
        const explicitKey = readEmbPref("embeddingApiKey");
        if (autoKey || explicitKey) {
          const providerLabel = "Local OpenAI-Compatible";
          const hint =
            autoKey && !explicitKey
              ? t("Using API key from your %provider% provider").replace(
                  "%provider%",
                  providerLabel,
                )
              : t("API key configured");
          cardBody.appendChild(
            el(
              doc,
              "span",
              "font-size: 11px; color: green; display: block;",
              `✓ ${hint}`,
            ),
          );
        } else {
          // No matching key found — show API key input with guidance
          const apiKeyWrap = el(
            doc,
            "div",
            "display: flex; flex-direction: column;",
          );
          apiKeyWrap.appendChild(el(doc, "label", LABEL_STYLE, t("API Key")));
          const apiKeyInput = el(doc, "input", INPUT_STYLE) as HTMLInputElement;
          apiKeyInput.type = "password";
          apiKeyInput.placeholder = "sk-…";
          apiKeyInput.value = "";
          apiKeyInput.addEventListener("change", () => {
            writeEmbPref("embeddingApiKey", apiKeyInput.value.trim());
            resetEmbeddingFailedFlags();
            clearRetrievalCandidateCache();
            doc.defaultView?.setTimeout(() => renderEmbeddingCard(), 0);
          });
          apiKeyWrap.appendChild(apiKeyInput);
          const providerLabel = "Local OpenAI-Compatible";
          apiKeyWrap.appendChild(
            el(
              doc,
              "span",
              HELPER_STYLE,
              t(
                "No %provider% provider found. Enter an API key for embeddings.",
              ).replace("%provider%", providerLabel),
            ),
          );
          cardBody.appendChild(apiKeyWrap);
        }
      }

      // Model + Test button (same row, consistent with AI provider layout)
      const modelWrap = el(
        doc,
        "div",
        "display: flex; flex-direction: column;",
      );
      modelWrap.appendChild(el(doc, "label", LABEL_STYLE, t("Model")));

      const INLINE_INPUT_STYLE =
        "flex: 1; min-width: 0; padding: 6px 10px; font-size: 13px;" +
        " border: 1px solid var(--stroke-secondary, #c8c8c8); border-radius: 6px;" +
        " box-sizing: border-box; background: Field; color: FieldText;";

      const modelRow = el(
        doc,
        "div",
        "display: flex; align-items: center; gap: 5px;",
      );

      // Pricing hint (shown below model row for preset providers)
      const pricingHint = el(doc, "span", HELPER_STYLE);

      const updatePricingHint = (modelValue: string) => {
        if (!preset) return;
        const entry = preset.models.find((m) => m.value === modelValue);
        pricingHint.textContent = entry?.pricing
          ? `${t("Estimated cost")}: ${entry.pricing}`
          : "";
      };

      if (preset && !isLocal) {
        // Dropdown for known providers
        const modelSelect = preparePreferenceSelect(
          el(doc, "select", INLINE_INPUT_STYLE) as HTMLSelectElement,
        );
        const currentModel =
          readEmbPref("embeddingModel") || preset.defaultModel;
        for (const opt of preset.models) {
          const option = el(doc, "option") as HTMLOptionElement;
          option.value = opt.value;
          option.textContent = opt.label;
          if (opt.value === currentModel) option.selected = true;
          modelSelect.appendChild(option);
        }
        // Preserve a previously set model that's not in the preset list
        if (
          !preset.models.some((m) => m.value === currentModel) &&
          currentModel
        ) {
          const customOpt = el(doc, "option") as HTMLOptionElement;
          customOpt.value = currentModel;
          customOpt.textContent = currentModel;
          customOpt.selected = true;
          modelSelect.appendChild(customOpt);
        }
        modelSelect.addEventListener("change", () => {
          writeEmbPref("embeddingModel", modelSelect.value);
          resetEmbeddingFailedFlags();
          clearRetrievalCandidateCache();
          updatePricingHint(modelSelect.value);
        });
        modelRow.appendChild(modelSelect);
        updatePricingHint(currentModel);
      } else {
        // Text input for local and custom providers
        const modelInput = el(
          doc,
          "input",
          INLINE_INPUT_STYLE,
        ) as HTMLInputElement;
        modelInput.type = "text";
        modelInput.placeholder = "Embedding model";
        modelInput.value = readEmbPref("embeddingModel");
        modelInput.addEventListener("change", () => {
          writeEmbPref("embeddingModel", modelInput.value.trim());
        });
        modelRow.appendChild(modelInput);
      }

      // Test button on same row as model
      const testBtn = el(
        doc,
        "button",
        OUTLINE_BTN_STYLE,
        t("Test"),
      ) as HTMLButtonElement;
      testBtn.type = "button";
      modelRow.appendChild(testBtn);

      modelWrap.appendChild(modelRow);

      // Pricing hint (only for preset providers)
      if (preset && !isLocal) {
        modelWrap.appendChild(pricingHint);
      }

      // Test status line (below model row, same pattern as AI provider)
      const testStatus = el(
        doc,
        "span",
        "font-size: 11.5px; display: none; margin-top: 3px; white-space: pre-wrap; word-break: break-all;",
      );
      const runEmbeddingTest = async () => {
        testBtn.disabled = true;
        testStatus.style.display = "inline";
        testStatus.textContent = t("Testing…");
        testStatus.style.color = "var(--fill-secondary, #888)";
        try {
          await callEmbeddings(["test"]);
          testStatus.textContent = t("✓ Connection successful");
          testStatus.style.color = "green";
        } catch (error) {
          testStatus.textContent = `✗ ${(error as Error).message}`.slice(
            0,
            120,
          );
          testStatus.style.color = "red";
        } finally {
          testBtn.disabled = false;
        }
      };
      testBtn.addEventListener("click", () => void runEmbeddingTest());
      testBtn.addEventListener("command", () => void runEmbeddingTest());
      modelWrap.appendChild(testStatus);

      cardBody.appendChild(modelWrap);

      card.appendChild(cardBody);
      semanticSearchMount.appendChild(card);
    };

    renderEmbeddingCard();
  }

  // ── MinerU settings ─────────────────────────────────────────────

  const mineruEnabledInput = doc.querySelector(
    `#${config.addonRef}-mineru-enabled`,
  ) as HTMLInputElement | null;
  const mineruSubSettings = doc.querySelector(
    `#${config.addonRef}-mineru-sub-settings`,
  ) as HTMLDivElement | null;
  const mineruCloudModeButton = doc.querySelector(
    `#${config.addonRef}-mineru-mode-cloud`,
  ) as HTMLButtonElement | null;
  const mineruLocalModeButton = doc.querySelector(
    `#${config.addonRef}-mineru-mode-local`,
  ) as HTMLButtonElement | null;
  const mineruApiKeySection = doc.querySelector(
    `#${config.addonRef}-mineru-api-key-section`,
  ) as HTMLDivElement | null;
  const mineruApiKeyInput = doc.querySelector(
    `#${config.addonRef}-mineru-api-key`,
  ) as HTMLInputElement | null;
  const mineruCloudModelSection = doc.querySelector(
    `#${config.addonRef}-mineru-cloud-model-section`,
  ) as HTMLDivElement | null;
  const mineruCloudModelSelect = doc.querySelector(
    `#${config.addonRef}-mineru-cloud-model`,
  ) as HTMLSelectElement | null;
  const mineruMcpSection = doc.querySelector(
    `#${config.addonRef}-mineru-local-section`,
  ) as HTMLDivElement | null;
  const mineruMcpTierSelect = doc.querySelector(
    `#${config.addonRef}-mineru-mcp-tier`,
  ) as HTMLSelectElement | null;
  const mineruForceOcrSection = doc.querySelector(
    `#${config.addonRef}-mineru-force-ocr-section`,
  ) as HTMLDivElement | null;
  const mineruForceOcrInput = doc.querySelector(
    `#${config.addonRef}-mineru-force-ocr`,
  ) as HTMLInputElement | null;
  const mineruTestBtn = doc.querySelector(
    `#${config.addonRef}-mineru-test`,
  ) as HTMLButtonElement | null;
  const mineruTestStatus = doc.querySelector(
    `#${config.addonRef}-mineru-test-status`,
  ) as HTMLSpanElement | null;
  const mineruSyncEnabledInput = doc.querySelector(
    `#${config.addonRef}-mineru-sync-enabled`,
  ) as HTMLInputElement | null;
  const mineruSyncPrepareBtn = doc.querySelector(
    `#${config.addonRef}-mineru-sync-prepare`,
  ) as HTMLButtonElement | null;
  const mineruSyncCleanBtn = doc.querySelector(
    `#${config.addonRef}-mineru-sync-clean`,
  ) as HTMLButtonElement | null;
  const mineruSyncStatus = doc.querySelector(
    `#${config.addonRef}-mineru-sync-status`,
  ) as HTMLSpanElement | null;

  let selectedMineruMode: MineruMode = getMineruMode();
  const getSelectedMineruMode = (): MineruMode => selectedMineruMode;
  const clearMineruTestStatus = () => {
    if (!mineruTestStatus) return;
    mineruTestStatus.style.display = "none";
    mineruTestStatus.textContent = "";
  };
  const applyMineruModeButtonState = () => {
    const updateButton = (
      button: HTMLButtonElement | null,
      buttonMode: MineruMode,
    ) => {
      if (!button) return;
      const isActive = selectedMineruMode === buttonMode;
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
      button.style.color = isActive
        ? "FieldText"
        : "var(--fill-secondary, #888)";
      button.style.background = isActive ? "Field" : "transparent";
      button.style.fontWeight = isActive ? "600" : "500";
      button.style.boxShadow = isActive ? "0 1px 3px rgba(0,0,0,0.12)" : "none";
    };
    updateButton(mineruCloudModeButton, "cloud");
    updateButton(mineruLocalModeButton, "local");
  };
  const syncMineruModeVisibility = () => {
    const mode = getSelectedMineruMode();
    if (mineruApiKeySection) {
      mineruApiKeySection.style.display = mode === "cloud" ? "flex" : "none";
    }
    if (mineruCloudModelSection) {
      mineruCloudModelSection.style.display =
        mode === "cloud" ? "flex" : "none";
    }
    if (mineruMcpSection) {
      mineruMcpSection.style.display = mode === "local" ? "flex" : "none";
    }
    if (mineruForceOcrSection) {
      mineruForceOcrSection.style.display = mode === "cloud" ? "flex" : "none";
    }
  };
  const selectMineruMode = (mode: MineruMode) => {
    selectedMineruMode = mode;
    setMineruMode(mode);
    applyMineruModeButtonState();
    syncMineruModeVisibility();
    clearMineruTestStatus();
  };

  if (mineruEnabledInput) {
    mineruEnabledInput.checked = isMineruEnabled();
    const syncSubVisibility = () => {
      if (mineruSubSettings) {
        mineruSubSettings.style.display = mineruEnabledInput.checked
          ? "flex"
          : "none";
      }
      syncMineruModeVisibility();
    };
    syncSubVisibility();
    mineruEnabledInput.addEventListener("change", () => {
      setMineruEnabled(mineruEnabledInput.checked);
      syncSubVisibility();
    });
  }

  const isMineruSyncChecked = () =>
    mineruSyncEnabledInput
      ? mineruSyncEnabledInput.checked
      : isMineruSyncEnabled();
  const updateMineruSyncCleanupLabel = () => {
    if (!mineruSyncCleanBtn) return;
    mineruSyncCleanBtn.textContent = t(
      isMineruSyncChecked()
        ? "Disable MinerU sync and delete packages"
        : "Delete synced MinerU packages",
    );
  };
  const syncMineruSyncControls = () => {
    const enabled = isMineruSyncChecked();
    if (mineruSyncPrepareBtn) {
      mineruSyncPrepareBtn.disabled = !enabled;
    }
    updateMineruSyncCleanupLabel();
  };

  if (mineruSyncEnabledInput) {
    mineruSyncEnabledInput.checked = isMineruSyncEnabled();
    syncMineruSyncControls();
    mineruSyncEnabledInput.addEventListener("change", () => {
      const enabled = mineruSyncEnabledInput.checked;
      setMineruSyncEnabled(enabled);
      syncMineruSyncControls();
      if (!mineruSyncStatus) return;
      mineruSyncStatus.style.display = "block";
      mineruSyncStatus.style.color = "var(--fill-secondary, #888)";
      if (!enabled) {
        mineruSyncStatus.textContent = t(
          "MinerU sync disabled. Existing synced packages are kept until deleted.",
        );
        return;
      }
      mineruSyncStatus.textContent = t(
        "MinerU sync enabled. Existing local caches sync only when requested.",
      );
    });
  } else {
    syncMineruSyncControls();
  }

  if (mineruSyncPrepareBtn && mineruSyncStatus) {
    mineruSyncPrepareBtn.addEventListener("click", () => {
      if (!isMineruSyncEnabled()) {
        mineruSyncStatus.style.display = "block";
        mineruSyncStatus.style.color = "#b45309";
        mineruSyncStatus.textContent = t(
          "Enable MinerU sync before preparing packages.",
        );
        return;
      }

      mineruSyncPrepareBtn.disabled = true;
      if (mineruSyncCleanBtn) mineruSyncCleanBtn.disabled = true;
      mineruSyncStatus.style.display = "block";
      mineruSyncStatus.style.color = "var(--fill-secondary, #888)";
      mineruSyncStatus.textContent = t("Syncing existing MinerU caches…");
      void (async () => {
        try {
          const result = await repairMineruSyncPackages({
            onProgress: (progress) => {
              mineruSyncStatus.textContent =
                t("Syncing existing MinerU caches") +
                `: ${progress.scanned} scanned, ` +
                `${progress.published} package(s), ` +
                `${progress.restored} restored.`;
            },
          });
          mineruSyncStatus.textContent =
            t("Existing MinerU caches synced") +
            `: ${result.published} package(s), ` +
            `${result.restored} restored, ${result.upToDate} up to date, ` +
            `${result.skipped} skipped.`;
          mineruSyncStatus.style.color =
            result.failed > 0 || result.diverged > 0 ? "#b45309" : "green";
        } catch (error) {
          mineruSyncStatus.textContent = `\u2717 ${
            error instanceof Error ? error.message : String(error)
          }`;
          mineruSyncStatus.style.color = "red";
        } finally {
          mineruSyncPrepareBtn.disabled = !isMineruSyncEnabled();
          if (mineruSyncCleanBtn) mineruSyncCleanBtn.disabled = false;
        }
      })();
    });
  }

  if (mineruSyncCleanBtn && mineruSyncStatus) {
    const runMineruSyncCleanup = async () => {
      const shouldDisableSync = isMineruSyncChecked();
      const confirmed =
        await confirmMineruSyncPackageDeletion(shouldDisableSync);
      if (!confirmed) return;

      mineruSyncCleanBtn.disabled = true;
      if (shouldDisableSync) {
        setMineruSyncEnabled(false);
        if (mineruSyncEnabledInput) {
          mineruSyncEnabledInput.checked = false;
        }
        syncMineruSyncControls();
      }
      mineruSyncStatus.style.display = "block";
      mineruSyncStatus.style.color = "var(--fill-secondary, #888)";
      mineruSyncStatus.textContent = shouldDisableSync
        ? t("MinerU sync disabled. Deleting synced MinerU packages…")
        : t("Deleting synced MinerU packages…");
      try {
        const result = await cleanSyncedMineruPackages();
        const deletedPrefix = shouldDisableSync
          ? t("MinerU sync disabled. Deleted synced MinerU packages")
          : t("Deleted synced MinerU packages");
        mineruSyncStatus.textContent =
          result.failed > 0
            ? `${deletedPrefix}: ${result.deleted}, ${result.failed} failed.`
            : `${deletedPrefix}: ${result.deleted}.`;
        mineruSyncStatus.style.color = result.failed > 0 ? "#b45309" : "green";
      } catch (error) {
        mineruSyncStatus.textContent = `\u2717 ${
          error instanceof Error ? error.message : String(error)
        }`;
        mineruSyncStatus.style.color = "red";
      } finally {
        mineruSyncCleanBtn.disabled = false;
        syncMineruSyncControls();
      }
    };
    mineruSyncCleanBtn.addEventListener(
      "click",
      () => void runMineruSyncCleanup(),
    );
    mineruSyncCleanBtn.addEventListener(
      "command",
      () => void runMineruSyncCleanup(),
    );
  }

  const mineruGlobalAutoParseInput = doc.querySelector(
    `#${config.addonRef}-mineru-global-auto-parse`,
  ) as HTMLInputElement | null;
  if (mineruGlobalAutoParseInput) {
    mineruGlobalAutoParseInput.checked = isGlobalAutoParseEnabled();
    mineruGlobalAutoParseInput.addEventListener("change", () => {
      setGlobalAutoParseEnabled(mineruGlobalAutoParseInput.checked);
    });
  }

  if (mineruCloudModeButton || mineruLocalModeButton) {
    selectedMineruMode = getMineruMode();
    applyMineruModeButtonState();
    syncMineruModeVisibility();

    mineruCloudModeButton?.addEventListener("click", () => {
      selectMineruMode("cloud");
    });
    mineruLocalModeButton?.addEventListener("click", () => {
      selectMineruMode("local");
    });
  } else {
    syncMineruModeVisibility();
  }

  if (mineruApiKeyInput) {
    mineruApiKeyInput.value = getMineruApiKey();
    const getSelectedMineruApiKeyText = () => {
      const start = mineruApiKeyInput.selectionStart;
      const end = mineruApiKeyInput.selectionEnd;
      if (typeof start === "number" && typeof end === "number") {
        if (start === end) return "";
        return mineruApiKeyInput.value.slice(
          Math.min(start, end),
          Math.max(start, end),
        );
      }
      return mineruApiKeyInput.value;
    };
    const copySelectedMineruApiKeyText = (event?: ClipboardEvent) => {
      const text = getSelectedMineruApiKeyText();
      if (!text) return false;
      const clipboardData = event?.clipboardData;
      if (clipboardData) {
        clipboardData.setData("text/plain", text);
        event.preventDefault();
        return true;
      }
      void copyTextToClipboard(text);
      return true;
    };
    mineruApiKeyInput.addEventListener("input", () => {
      setMineruApiKey(mineruApiKeyInput.value);
    });
    mineruApiKeyInput.addEventListener("copy", (event) => {
      copySelectedMineruApiKeyText(event);
    });
    mineruApiKeyInput.addEventListener("keydown", (event) => {
      if (
        event.key.toLowerCase() !== "c" ||
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      if (copySelectedMineruApiKeyText()) {
        event.preventDefault();
      }
    });
  }

  if (mineruCloudModelSelect) {
    mineruCloudModelSelect.value = getMineruCloudModel();
    mineruCloudModelSelect.addEventListener("change", () => {
      const next: MineruCloudModel = normalizeMineruCloudModel(
        mineruCloudModelSelect.value,
      );
      setMineruCloudModel(next);
      mineruCloudModelSelect.value = next;
      clearMineruTestStatus();
    });
  }

  if (mineruMcpTierSelect) {
    mineruMcpTierSelect.value = getMineruMcpTier();
    mineruMcpTierSelect.addEventListener("change", () => {
      const next: MineruMcpTier = normalizeMineruMcpTier(
        mineruMcpTierSelect.value,
      );
      setMineruMcpTier(next);
      mineruMcpTierSelect.value = next;
      clearMineruTestStatus();
    });
  }

  if (mineruForceOcrInput) {
    mineruForceOcrInput.checked = isMineruForceOcrEnabled();
    mineruForceOcrInput.addEventListener("change", () => {
      setMineruForceOcrEnabled(mineruForceOcrInput.checked);
      clearMineruTestStatus();
    });
  }

  if (mineruTestBtn && mineruTestStatus) {
    const runMineruTest = async () => {
      const mode = getSelectedMineruMode();
      mineruTestBtn.disabled = true;
      mineruTestStatus.style.display = "inline";
      mineruTestStatus.textContent = t("Testing…");
      mineruTestStatus.style.color = "var(--fill-secondary, #888)";
      try {
        if (mode === "local") {
          await testMineruMcpConnection();
        } else {
          const apiKey = getMineruApiKey().trim();
          if (apiKey) {
            await testMineruConnection(apiKey);
          } else {
            mineruTestStatus.textContent = t("Enter your MinerU API key first");
            mineruTestStatus.style.color = "#b45309";
            return;
          }
        }
        mineruTestStatus.textContent = t("✓ Connection successful");
        mineruTestStatus.style.color = "green";
      } catch (error) {
        mineruTestStatus.textContent = `\u2717 ${(error as Error).message}`;
        mineruTestStatus.style.color = "red";
      } finally {
        mineruTestBtn.disabled = false;
      }
    };
    mineruTestBtn.addEventListener("click", () => void runMineruTest());
    mineruTestBtn.addEventListener("command", () => void runMineruTest());
  }

  // ── MinerU advanced parse filters ──────────────────────────────
  const mineruMaxAutoPagesInput = doc.querySelector(
    `#${config.addonRef}-mineru-max-auto-pages`,
  ) as HTMLInputElement | null;
  if (mineruMaxAutoPagesInput) {
    const maxPages = getMineruMaxAutoPages();
    mineruMaxAutoPagesInput.value = String(maxPages);
    const saveMaxAutoPages = () => {
      const digitsOnly = mineruMaxAutoPagesInput.value.replace(/[^\d]/g, "");
      if (mineruMaxAutoPagesInput.value !== digitsOnly) {
        mineruMaxAutoPagesInput.value = digitsOnly;
      }
      const normalized = normalizeMineruMaxAutoPages(digitsOnly);
      setMineruMaxAutoPages(normalized);
      return normalized;
    };
    mineruMaxAutoPagesInput.addEventListener("input", () => {
      saveMaxAutoPages();
    });
    mineruMaxAutoPagesInput.addEventListener("blur", () => {
      const normalized = saveMaxAutoPages();
      mineruMaxAutoPagesInput.value = String(normalized);
    });
  }

  const mineruExcludePatternsInput = doc.querySelector(
    `#${config.addonRef}-mineru-exclude-patterns`,
  ) as HTMLInputElement | null;
  if (mineruExcludePatternsInput) {
    const patterns = getMineruExcludePatterns();
    mineruExcludePatternsInput.value = patterns.join(", ");
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    mineruExcludePatternsInput.addEventListener("input", () => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const parsed = mineruExcludePatternsInput.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        setMineruExcludePatterns(parsed);
        notifyMineruParseFiltersChanged();
      }, 500);
    });
  }

  // ── Language selector ────────────────────────────────────────────
  const localeSelect = doc.querySelector(
    `#${config.addonRef}-locale-select`,
  ) as HTMLSelectElement | null;
  const localeRestartHint = doc.querySelector(
    `#${config.addonRef}-locale-restart-hint`,
  ) as HTMLSpanElement | null;
  if (localeSelect) {
    const prefsPrefix = config.prefsPrefix;
    const currentLocale =
      (Zotero.Prefs.get(`${prefsPrefix}.locale`, true) as string) || "auto";
    localeSelect.value = currentLocale;
    localeSelect.addEventListener("change", () => {
      Zotero.Prefs.set(`${prefsPrefix}.locale`, localeSelect.value, true);
      if (localeRestartHint) {
        localeRestartHint.style.display = "block";
      }
    });
  }

  // ── Embedded MinerU manager ──────────────────────────────────────
  const mineruMgrSidebar = doc.querySelector(
    `#${config.addonRef}-mineru-mgr-sidebar`,
  );
  if (mineruMgrSidebar && _window) {
    void registerMineruManagerScript(_window, config.addonRef);
  }
}
