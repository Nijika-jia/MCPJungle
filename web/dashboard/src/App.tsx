import { Fragment, useEffect, useMemo, useState } from "react";
import type { ClipboardEvent as ReactClipboardEvent } from "react";
import logoUrl from "@repo-assets/logo.png";
import { api } from "@/lib/api";
import type {
  AppSection,
  DashboardCreateToolGroupInput,
  DashboardDiagnosticsResponse,
  DashboardOAuthAuthorizationRequired,
  DashboardOverviewResponse,
  DashboardPrompt,
  DashboardPromptsResponse,
  DashboardRegisterServerInput,
  DashboardResource,
  DashboardResourcesResponse,
  DashboardServer,
  DashboardServersResponse,
  DashboardToolGroup,
  DashboardToolGroupsResponse,
  DashboardTool,
  DashboardToolsResponse,
  DashboardUpdateServerInput,
} from "@/lib/types";
import { CopyButton } from "@/components/CopyButton";
import { EmptyStateCard } from "@/components/EmptyStateCard";
import { NavSidebar } from "@/components/NavSidebar";
import { SectionCard } from "@/components/SectionCard";
import { StatusBadge } from "@/components/StatusBadge";
import { parseMcpConfig } from "@/lib/mcpConfigImport";

function TrashIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 16 16" width="18">
      <path
        d="M2.75 4.25h10.5M6.25 2.75h3.5m-5.75 1.5.44 7.04A1.5 1.5 0 0 0 5.94 12.75h4.12a1.5 1.5 0 0 0 1.5-1.46L12 4.25"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      <path d="M6.5 6.5v3.5M9.5 6.5v3.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
    </svg>
  );
}

type LoadState = "idle" | "loading" | "ready" | "error";
type FeedbackTone = "success" | "error";

interface DashboardData {
  overview?: DashboardOverviewResponse;
  servers?: DashboardServersResponse;
  tools?: DashboardToolsResponse;
  toolGroups?: DashboardToolGroupsResponse;
  prompts?: DashboardPromptsResponse;
  resources?: DashboardResourcesResponse;
  diagnostics?: DashboardDiagnosticsResponse;
}

interface FeedbackMessage {
  tone: FeedbackTone;
  message: string;
}

interface KeyValueRow {
  key: string;
  value: string;
}

interface RegisterServerFormState {
  name: string;
  description: string;
  transport: "stdio" | "streamable_http" | "sse";
  session_mode: "stateless" | "stateful";
  command: string;
  args_text: string;
  env_rows: KeyValueRow[];
  url: string;
  bearer_token: string;
  header_rows: KeyValueRow[];
}

interface RegisterOAuthState {
  authorization: DashboardOAuthAuthorizationRequired;
  hasOpenedBrowser: boolean;
  error: string;
}

interface ToolGroupFormState {
  name: string;
  description: string;
  selectedTools: string[];
}

interface SchemaFieldSummary {
  path: string;
  type: string;
  required: boolean;
  description?: string;
  enumValues?: string[];
  defaultValue?: string;
  note?: string;
}

const sectionMeta: Record<AppSection, { title: string; subtitle: string }> = {
  servers: {
    title: "服务器",
    subtitle: "",
  },
  tools: {
    title: "工具",
    subtitle: "查看已注册服务器发现的全部工具。",
  },
  tool_groups: {
    title: "工具组",
    subtitle: "",
  },
  prompts: {
    title: "提示词",
    subtitle: "MCPJungle 当前提供的提示词模板。",
  },
  resources: {
    title: "资源",
    subtitle: "已注册并通过网关代理的资源。",
  },
  diagnostics: {
    title: "系统信息",
    subtitle: "",
  },
};

function shortVersion(version?: string) {
  if (!version) {
    return "";
  }
  const match = version.match(/v?\d+\.\d+\.\d+/);
  if (match) {
    return match[0];
  }
  return version.length > 16 ? version.slice(0, 16) : version;
}

function transportLabel(value?: string) {
  return value ? value.split("_").join(" ") : "未知";
}

function toolDescription(tool: DashboardTool) {
  return tool.description || "暂无描述";
}

function promptDescription(prompt: DashboardPrompt) {
  return prompt.description || "暂无描述";
}

function resourceDescription(resource: DashboardResource) {
  return resource.description || "暂无描述";
}

function prettyJSON(value?: Record<string, unknown>) {
  if (!value) {
    return "暂无可用的结构。";
  }
  return JSON.stringify(value, null, 2);
}

function prettyPromptArguments(value?: Array<Record<string, unknown>>) {
  if (!value || value.length === 0) {
    return "暂无参数";
  }
  return JSON.stringify(value, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function schemaTypeLabel(schema: Record<string, unknown>) {
  const type = schema.type;
  if (typeof type === "string") {
    return type;
  }
  if (Array.isArray(type) && type.every((item) => typeof item === "string")) {
    return type.join(" | ");
  }
  if (isRecord(schema.properties)) {
    return "object";
  }
  if (schema.items) {
    return "array";
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return "enum";
  }
  return "unknown";
}

function formatSchemaValue(value: unknown) {
  if (value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}

function schemaNote(schema: Record<string, unknown>) {
  const notes: string[] = [];
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    notes.push(`${schema.oneOf.length} 种 oneOf 变体`);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    notes.push(`${schema.anyOf.length} 种 anyOf 变体`);
  }
  if (schema.additionalProperties === true) {
    notes.push("允许额外属性");
  }
  return notes.join(", ");
}

function collectSchemaFields(
  schema: Record<string, unknown>,
  path: string,
  required: boolean,
  fields: SchemaFieldSummary[],
) {
  const entry: SchemaFieldSummary = {
    path,
    type: schemaTypeLabel(schema),
    required,
  };

  if (typeof schema.description === "string" && schema.description.trim()) {
    entry.description = schema.description;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    entry.enumValues = schema.enum.map((value) => formatSchemaValue(value));
  }
  if (schema.default !== undefined) {
    entry.defaultValue = formatSchemaValue(schema.default);
  }
  const note = schemaNote(schema);
  if (note) {
    entry.note = note;
  }
  fields.push(entry);

  if (isRecord(schema.properties)) {
    const requiredFields = new Set(
      Array.isArray(schema.required) ? schema.required.filter((value): value is string => typeof value === "string") : [],
    );
    Object.entries(schema.properties).forEach(([key, value]) => {
      if (!isRecord(value)) {
        return;
      }
      const childPath = path ? `${path}.${key}` : key;
      collectSchemaFields(value, childPath, requiredFields.has(key), fields);
    });
  }

  if (schema.items && isRecord(schema.items)) {
    collectSchemaFields(schema.items, `${path}[]`, true, fields);
  }
}

function parseToolSchemaFields(schema?: Record<string, unknown>) {
  if (!schema) {
    return [] as SchemaFieldSummary[];
  }

  const fields: SchemaFieldSummary[] = [];
  if (isRecord(schema.properties)) {
    const requiredFields = new Set(
      Array.isArray(schema.required) ? schema.required.filter((value): value is string => typeof value === "string") : [],
    );
    Object.entries(schema.properties).forEach(([key, value]) => {
      if (!isRecord(value)) {
        return;
      }
      collectSchemaFields(value, key, requiredFields.has(key), fields);
    });
    return fields;
  }

  collectSchemaFields(schema, "(root)", true, fields);
  return fields;
}

function parsePromptArgumentFields(argumentsValue?: Array<Record<string, unknown>>) {
  if (!argumentsValue || argumentsValue.length === 0) {
    return [] as SchemaFieldSummary[];
  }

  const fields: SchemaFieldSummary[] = [];

  argumentsValue.forEach((argument, index) => {
    const name =
      (typeof argument.name === "string" && argument.name) ||
      (typeof argument.title === "string" && argument.title) ||
      `arg${index + 1}`;

    const entry: SchemaFieldSummary = {
      path: name,
      // Prompt arguments are string-like by default unless the backend explicitly provides a schema type.
      type: (() => {
        const explicitType = schemaTypeLabel(argument);
        return explicitType === "unknown" ? "string" : explicitType;
      })(),
      required: Boolean(argument.required),
    };

    if (typeof argument.description === "string" && argument.description.trim()) {
      entry.description = argument.description;
    }
    if (Array.isArray(argument.enum) && argument.enum.length > 0) {
      entry.enumValues = argument.enum.map((value) => formatSchemaValue(value));
    }
    if (argument.default !== undefined) {
      entry.defaultValue = formatSchemaValue(argument.default);
    }
    const note = schemaNote(argument);
    if (note) {
      entry.note = note;
    }
    fields.push(entry);

    if (isRecord(argument.properties)) {
      const requiredFields = new Set(
        Array.isArray(argument.required)
          ? argument.required.filter((value): value is string => typeof value === "string")
          : [],
      );
      Object.entries(argument.properties).forEach(([key, value]) => {
        if (!isRecord(value)) {
          return;
        }
        collectSchemaFields(value, `${name}.${key}`, requiredFields.has(key), fields);
      });
    }

    if (argument.items && isRecord(argument.items)) {
      collectSchemaFields(argument.items, `${name}[]`, true, fields);
    }
  });

  return fields;
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`row-chevron ${expanded ? "is-expanded" : ""}`}
      fill="none"
      height="16"
      viewBox="0 0 16 16"
      width="16"
    >
      <path
        d="m5.5 3.75 4.25 4.25-4.25 4.25"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function createEmptyPair(): KeyValueRow {
  return { key: "", value: "" };
}

function createInitialRegisterForm(): RegisterServerFormState {
  return {
    name: "",
    description: "",
    transport: "streamable_http",
    session_mode: "stateless",
    command: "",
    args_text: "",
    env_rows: [createEmptyPair()],
    url: "",
    bearer_token: "",
    header_rows: [createEmptyPair()],
  };
}

function rowsToMap(rows: KeyValueRow[]) {
  const output: Record<string, string> = {};
  rows.forEach((row) => {
    const key = row.key.trim();
    if (!key) {
      return;
    }
    output[key] = row.value;
  });
  return output;
}

function splitArgs(input: string) {
  return input
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
}

function getRegisterValidationError(form: RegisterServerFormState) {
  if (!form.name.trim()) {
    return "必须填写服务器名称。";
  }
  if (form.transport === "stdio" && !form.command.trim()) {
    return "stdio 服务器必须填写启动命令。";
  }
  if ((form.transport === "streamable_http" || form.transport === "sse") && !form.url.trim()) {
    return "HTTP 和 SSE 服务器必须填写目标网址。";
  }
  return "";
}

function sessionModeLabel(value?: string) {
  if (value === "stateless") return "调用时启动并关闭（stateless）";
  if (value === "stateful") return "首次调用启动后保持连接（stateful）";
  return value || "未知";
}

function buildRegisterPayload(
  form: RegisterServerFormState,
  importedServer?: DashboardRegisterServerInput,
): DashboardRegisterServerInput {
  const payload: DashboardRegisterServerInput = {
    name: form.name.trim(),
    description: form.description.trim(),
    transport: form.transport,
    session_mode: form.session_mode,
  };

  if (form.transport === "stdio") {
    payload.command = form.command.trim();
    payload.args =
      importedServer?.transport === "stdio" && form.args_text === (importedServer.args ?? []).join("\n")
        ? [...(importedServer.args ?? [])]
        : splitArgs(form.args_text);
    const env = rowsToMap(form.env_rows);
    if (Object.keys(env).length > 0) {
      payload.env = env;
    }
    return payload;
  }

  payload.url = form.url.trim();
  if (form.bearer_token.trim()) {
    payload.bearer_token = form.bearer_token.trim();
  }
  if (form.transport === "streamable_http") {
    const headers = rowsToMap(form.header_rows);
    if (Object.keys(headers).length > 0) {
      payload.headers = headers;
    }
  }
  return payload;
}

function createEditServerForm(server: DashboardServer): RegisterServerFormState {
  const summary = server.config_summary;
  return {
    ...createInitialRegisterForm(),
    name: server.name,
    description: summary.description ?? "",
    transport: server.transport as RegisterServerFormState["transport"],
    session_mode: summary.session_mode === "stateful" ? "stateful" : "stateless",
    command: summary.command ?? "",
    env_rows: summary.env_keys?.map((key) => ({ key, value: "" })) ?? [],
    header_rows: summary.header_keys?.map((key) => ({ key, value: "" })) ?? [],
  };
}

function rowsToPatch(rows: KeyValueRow[], savedKeys: string[] = [], headers = false) {
  const normalize = (key: string) => headers ? key.toLowerCase() : key;
  const saved = new Set(savedKeys.map(normalize));
  const keys = new Set(rows.map((row) => normalize(row.key.trim())).filter(Boolean));
  const patch: Record<string, string | null> = Object.fromEntries(
    savedKeys.filter((key) => !keys.has(normalize(key))).map((key) => [key, null]),
  );
  rows.forEach((row) => {
    const key = row.key.trim();
    if (key && (!saved.has(normalize(key)) || row.value !== "")) patch[key] = row.value;
  });
  return patch;
}

function buildUpdatePayload(
  form: RegisterServerFormState,
  server: DashboardServer,
  replaceArgs: boolean,
  clearBearerToken: boolean,
  clearAuthorizationHeader = false,
): DashboardUpdateServerInput {
  const payload: DashboardUpdateServerInput = {
    description: form.description.trim(),
    session_mode: form.session_mode,
  };
  if (form.transport === "stdio") {
    payload.command = form.command.trim();
    if (replaceArgs) payload.args = splitArgs(form.args_text);
    payload.env = rowsToPatch(form.env_rows, server.config_summary.env_keys);
  } else {
    if (form.url.trim()) payload.url = form.url.trim();
    if (clearBearerToken) payload.bearer_token = "";
    else if (form.bearer_token.trim()) payload.bearer_token = form.bearer_token.trim();
    if (form.transport === "streamable_http") {
      payload.headers = rowsToPatch(form.header_rows, server.config_summary.header_keys, true);
      if (clearAuthorizationHeader) {
        for (const key of Object.keys(payload.headers)) {
          if (key.toLowerCase() === "authorization") delete payload.headers[key];
        }
        payload.headers.Authorization = null;
      }
    }
  }
  return payload;
}

function createInitialToolGroupForm(): ToolGroupFormState {
  return {
    name: "",
    description: "",
    selectedTools: [],
  };
}

export default function App() {
  const [section, setSection] = useState<AppSection>("servers");
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);
  const [data, setData] = useState<DashboardData>({});
  const [serverFilter, setServerFilter] = useState("");
  const [toolFilter, setToolFilter] = useState("");
  const [toolServerFilter, setToolServerFilter] = useState("all");
  const [promptFilter, setPromptFilter] = useState("");
  const [toolGroupToolFilter, setToolGroupToolFilter] = useState("");
  const [toolGroupToolServerFilter, setToolGroupToolServerFilter] = useState("all");
  const [expandedServer, setExpandedServer] = useState<string | null>(null);
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [expandedToolGroup, setExpandedToolGroup] = useState<string | null>(null);
  const [expandedPrompt, setExpandedPrompt] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<DashboardServer | null>(null);
  const [replaceArgs, setReplaceArgs] = useState(false);
  const [clearBearerToken, setClearBearerToken] = useState(false);
  const [clearAuthorizationHeader, setClearAuthorizationHeader] = useState(false);
  const [registerForm, setRegisterForm] = useState<RegisterServerFormState>(createInitialRegisterForm());
  const [registerError, setRegisterError] = useState("");
  const [mcpConfigText, setMcpConfigText] = useState("");
  const [mcpConfigError, setMcpConfigError] = useState("");
  const [importedServers, setImportedServers] = useState<DashboardRegisterServerInput[]>([]);
  const [selectedImportedServer, setSelectedImportedServer] = useState(0);
  const [registerOAuth, setRegisterOAuth] = useState<RegisterOAuthState | null>(null);
  const [toolGroupOpen, setToolGroupOpen] = useState(false);
  const [toolGroupForm, setToolGroupForm] = useState<ToolGroupFormState>(createInitialToolGroupForm());
  const [toolGroupError, setToolGroupError] = useState("");
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});

  async function loadDashboardData(silent = false) {
    if (!silent) {
      setLoadState("loading");
    }
    setErrorMessage("");
    try {
      const [overview, servers, tools, toolGroups, prompts, resources, diagnostics] = await Promise.all([
        api.overview(),
        api.servers(),
        api.tools(),
        api.toolGroups(),
        api.prompts(),
        api.resources(),
        api.diagnostics(),
      ]);
      setData({ overview, servers, tools, toolGroups, prompts, resources, diagnostics });
      setExpandedTool((current) =>
        current && tools.tools.some((tool) => tool.canonical_name === current) ? current : null,
      );
      setExpandedToolGroup((current) =>
        current && toolGroups.tool_groups.some((group) => group.name === current) ? current : null,
      );
      setExpandedPrompt((current) =>
        current && prompts.prompts.some((prompt) => prompt.canonical_name === current) ? current : null,
      );
      setLoadState("ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : "未知错误";
      setErrorMessage(message);
      setLoadState("error");
    }
  }

  useEffect(() => {
    void loadDashboardData();
  }, []);

  const filteredServers = useMemo(() => {
    const servers = data.servers?.servers ?? [];
    if (!serverFilter.trim()) {
      return servers;
    }
    const term = serverFilter.toLowerCase();
    return servers.filter(
      (server) =>
        server.name.toLowerCase().includes(term) ||
        server.transport.toLowerCase().includes(term) ||
        server.connection_summary.toLowerCase().includes(term),
    );
  }, [data.servers?.servers, serverFilter]);

  const filteredTools = useMemo(() => {
    let tools = data.tools?.tools ?? [];
    if (toolServerFilter !== "all") {
      tools = tools.filter((tool) => tool.server === toolServerFilter);
    }
    if (!toolFilter.trim()) {
      return tools;
    }
    const term = toolFilter.toLowerCase();
    return tools.filter(
      (tool) =>
        tool.name.toLowerCase().includes(term) ||
        tool.server.toLowerCase().includes(term) ||
        tool.canonical_name.toLowerCase().includes(term) ||
        toolDescription(tool).toLowerCase().includes(term),
    );
  }, [data.tools?.tools, toolFilter, toolServerFilter]);

  const uniqueToolServers = useMemo(() => {
    const servers = new Set((data.tools?.tools ?? []).map((tool) => tool.server));
    return Array.from(servers).sort();
  }, [data.tools?.tools]);

  const availableToolGroupTools = useMemo(() => {
    let tools = data.tools?.tools ?? [];
    if (toolGroupToolServerFilter !== "all") {
      tools = tools.filter((tool) => tool.server === toolGroupToolServerFilter);
    }
    if (!toolGroupToolFilter.trim()) {
      return tools;
    }
    const term = toolGroupToolFilter.toLowerCase();
    return tools.filter(
      (tool) =>
        tool.name.toLowerCase().includes(term) ||
        tool.canonical_name.toLowerCase().includes(term) ||
        tool.server.toLowerCase().includes(term) ||
        toolDescription(tool).toLowerCase().includes(term),
    );
  }, [data.tools?.tools, toolGroupToolFilter, toolGroupToolServerFilter]);

  const filteredPrompts = useMemo(() => {
    const prompts = data.prompts?.prompts ?? [];
    if (!promptFilter.trim()) {
      return prompts;
    }
    const term = promptFilter.toLowerCase();
    return prompts.filter(
      (prompt) =>
        prompt.name.toLowerCase().includes(term) ||
        prompt.canonical_name.toLowerCase().includes(term) ||
        prompt.server.toLowerCase().includes(term) ||
        promptDescription(prompt).toLowerCase().includes(term),
    );
  }, [data.prompts?.prompts, promptFilter]);

  const overview = data.overview;
  const diagnostics = data.diagnostics;
  const currentSectionMeta = sectionMeta[section];

  function setBusy(key: string, value: boolean) {
    setBusyKeys((current) => {
      const next = { ...current };
      if (value) {
        next[key] = true;
      } else {
        delete next[key];
      }
      return next;
    });
  }

  function isBusy(key: string) {
    return Boolean(busyKeys[key]);
  }

  async function runMutation(key: string, action: () => Promise<void>, successMessage: string) {
    setFeedback(null);
    setBusy(key, true);
    try {
      await action();
      await loadDashboardData(true);
      setFeedback({ tone: "success", message: successMessage });
    } catch (error) {
      const message = error instanceof Error ? error.message : "请求失败";
      setFeedback({ tone: "error", message });
      throw error;
    } finally {
      setBusy(key, false);
    }
  }

  function updateRegisterField<K extends keyof RegisterServerFormState>(field: K, value: RegisterServerFormState[K]) {
    setRegisterForm((current) => ({ ...current, [field]: value }));
  }

  function updateKeyValueRow(
    field: "env_rows" | "header_rows",
    index: number,
    key: "key" | "value",
    value: string,
  ) {
    setRegisterForm((current) => {
      const rows = current[field].map((row, rowIndex) =>
        rowIndex === index ? { ...row, [key]: value } : row,
      );
      return { ...current, [field]: rows };
    });
  }

  function addKeyValueRow(field: "env_rows" | "header_rows") {
    setRegisterForm((current) => ({ ...current, [field]: [...current[field], createEmptyPair()] }));
  }

  function removeKeyValueRow(field: "env_rows" | "header_rows", index: number) {
    setRegisterForm((current) => {
      const rows = current[field].filter((_, rowIndex) => rowIndex !== index);
      return { ...current, [field]: rows.length > 0 ? rows : [createEmptyPair()] };
    });
  }

  function applyImportedServer(server: DashboardRegisterServerInput) {
    setRegisterForm({
      name: server.name,
      description: server.description ?? "",
      transport: server.transport,
      session_mode: server.session_mode ?? "stateless",
      command: server.command ?? "",
      args_text: server.args?.join("\n") ?? "",
      env_rows: server.env
        ? Object.entries(server.env).map(([key, value]) => ({ key, value }))
        : [createEmptyPair()],
      url: server.url ?? "",
      bearer_token: server.bearer_token ?? "",
      header_rows: server.headers
        ? Object.entries(server.headers).map(([key, value]) => ({ key, value }))
        : [createEmptyPair()],
    });
    setRegisterError("");
  }

  function handleImportedServerSelect(index: number) {
    setSelectedImportedServer(index);
    const server = importedServers[index];
    if (server) applyImportedServer(server);
  }

  function importMcpConfig(text: string) {
    try {
      const servers = parseMcpConfig(text);
      setImportedServers(servers);
      setSelectedImportedServer(0);
      if (servers[0]) applyImportedServer(servers[0]);
      setMcpConfigError("");
    } catch (error) {
      setImportedServers([]);
      setSelectedImportedServer(0);
      setMcpConfigError(error instanceof Error ? error.message : "配置无法识别。");
    }
  }

  function handleMcpConfigPaste(event: ReactClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    const text = event.clipboardData.getData("text");
    setMcpConfigText(text);
    importMcpConfig(text);
  }

  function openRegisterModal() {
    if (isBusy("register-server")) return;
    setEditingServer(null);
    setReplaceArgs(false);
    setClearBearerToken(false);
    setClearAuthorizationHeader(false);
    setRegisterForm(createInitialRegisterForm());
    setRegisterError("");
    setMcpConfigText("");
    setMcpConfigError("");
    setImportedServers([]);
    setSelectedImportedServer(0);
    setRegisterOAuth(null);
    setRegisterOpen(true);
  }

  function openEditServerModal(server: DashboardServer) {
    if (isBusy("register-server")) return;
    openRegisterModal();
    setEditingServer(server);
    setRegisterForm(createEditServerForm(server));
  }

  function closeRegisterModal() {
    if (isBusy("register-server")) return;
    resetRegisterModal();
  }

  function resetRegisterModal() {
    setEditingServer(null);
    setRegisterOpen(false);
    setRegisterError("");
    setMcpConfigText("");
    setMcpConfigError("");
    setImportedServers([]);
    setSelectedImportedServer(0);
    setRegisterOAuth(null);
    setRegisterForm(createInitialRegisterForm());
  }

  function resetRegisterOAuthStep(message = "") {
    setRegisterOAuth(null);
    setRegisterError(message);
  }

  function openToolGroupModal() {
    setToolGroupForm(createInitialToolGroupForm());
    setToolGroupError("");
    setToolGroupToolFilter("");
    setToolGroupToolServerFilter("all");
    setToolGroupOpen(true);
  }

  function closeToolGroupModal() {
    setToolGroupOpen(false);
    setToolGroupForm(createInitialToolGroupForm());
    setToolGroupError("");
  }

  function toggleToolGroupSelection(canonicalName: string) {
    setToolGroupForm((current) => ({
      ...current,
      selectedTools: current.selectedTools.includes(canonicalName)
        ? current.selectedTools.filter((name) => name !== canonicalName)
        : [...current.selectedTools, canonicalName],
    }));
  }

  function removeToolGroupSelection(canonicalName: string) {
    setToolGroupForm((current) => ({
      ...current,
      selectedTools: current.selectedTools.filter((name) => name !== canonicalName),
    }));
  }

  async function submitRegisterServer() {
    const validationError = getRegisterValidationError({
      ...registerForm,
      url: registerForm.url || editingServer?.config_summary.target || "",
    });
    if (validationError) {
      setRegisterError(validationError);
      return;
    }

    setRegisterError("");
    try {
      setFeedback(null);
      setBusy("register-server", true);
      if (editingServer) {
        await api.updateServer(editingServer.name, buildUpdatePayload(registerForm, editingServer, replaceArgs, clearBearerToken, clearAuthorizationHeader));
        await loadDashboardData(true);
        setFeedback({ tone: "success", message: `已更新服务器“${editingServer.name}”，后续调用将使用新配置。` });
        resetRegisterModal();
        return;
      }
      const response = await api.registerServer(buildRegisterPayload(registerForm, importedServers[selectedImportedServer]));
      if (response.authorization_required) {
        setRegisterOAuth({
          authorization: response.authorization_required,
          hasOpenedBrowser: false,
          error: "",
        });
        setFeedback(null);
        return;
      }
      await loadDashboardData(true);
      setFeedback({ tone: "success", message: `已注册服务器“${registerForm.name.trim()}”。` });
      resetRegisterModal();
    } catch (error) {
      const message = error instanceof Error ? error.message : "请求失败";
      setRegisterError(message);
      setFeedback({ tone: "error", message });
    } finally {
      setBusy("register-server", false);
    }
  }

  function startRegisterOAuth() {
    if (!registerOAuth) {
      return;
    }
    window.open(registerOAuth.authorization.authorization_url, "_blank", "noopener,noreferrer");
    setRegisterOAuth((current) =>
      current
        ? {
            ...current,
            hasOpenedBrowser: true,
            error: "",
          }
        : current,
    );
  }

  useEffect(() => {
    if (!registerOAuth?.hasOpenedBrowser) {
      return;
    }

    let cancelled = false
    const sessionID = registerOAuth.authorization.session_id

    async function pollOAuthSession() {
      try {
        const response = await api.getOAuthSession(sessionID)
        if (cancelled) {
          return
        }
        if (response.status === "pending") {
          return
        }
        if (response.status === "completed") {
          await loadDashboardData(true)
          if (cancelled) {
            return
          }
          setFeedback({
            tone: "success",
            message: `已注册服务器“${response.server_name ?? registerForm.name.trim()}”。`,
          })
          closeRegisterModal()
          return
        }

        setRegisterOAuth((current) =>
          current
            ? {
                ...current,
                hasOpenedBrowser: false,
                error: response.error || "OAuth 授权未完成，请重新注册。",
              }
            : current,
        )
      } catch (error) {
        if (cancelled) {
          return
        }
        const message = error instanceof Error ? error.message : "检查 OAuth 授权状态失败。"
        setRegisterOAuth((current) =>
          current
            ? {
                ...current,
                hasOpenedBrowser: false,
                error: message,
              }
            : current,
        )
      }
    }

    void pollOAuthSession()
    const timer = window.setInterval(() => {
      void pollOAuthSession()
    }, 2000)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [registerOAuth?.authorization.session_id, registerOAuth?.hasOpenedBrowser])

  async function toggleServerEnabled(server: DashboardServer) {
    const nextEnabled = !server.enabled;
    await runMutation(
      `server-toggle:${server.name}`,
      async () => {
        await api.setServerEnabled(server.name, nextEnabled);
      },
      `${server.name} 已${nextEnabled ? "启用" : "停用"}。`,
    );
  }

  async function deleteServer(server: DashboardServer) {
    const confirmed = window.confirm(
      `确定删除服务器“${server.name}”吗？这会移除注册信息以及 MCPJungle 中发现的工具、提示词和资源。`,
    );
    if (!confirmed) {
      return;
    }
    await runMutation(
      `server-delete:${server.name}`,
      async () => {
        await api.deleteServer(server.name);
      },
      `已删除服务器“${server.name}”。`,
    );
    if (expandedServer === server.name) {
      setExpandedServer(null);
    }
  }

  async function toggleToolEnabled(tool: DashboardTool) {
    const nextEnabled = !tool.enabled;
    await runMutation(
      `tool-toggle:${tool.canonical_name}`,
      async () => {
        await api.setToolEnabled(tool.canonical_name, nextEnabled);
      },
      `${tool.canonical_name} 已${nextEnabled ? "启用" : "停用"}。`,
    );
  }

  async function togglePromptEnabled(prompt: DashboardPrompt) {
    const nextEnabled = !prompt.enabled;
    await runMutation(
      `prompt-toggle:${prompt.canonical_name}`,
      async () => {
        await api.setPromptEnabled(prompt.canonical_name, nextEnabled);
      },
      `${prompt.canonical_name} 已${nextEnabled ? "启用" : "停用"}。`,
    );
  }

  async function submitToolGroup() {
    const name = toolGroupForm.name.trim();
    if (!name) {
      setToolGroupError("必须填写工具组名称。");
      return;
    }
    if (toolGroupForm.selectedTools.length === 0) {
      setToolGroupError("请至少选择一个工具。");
      return;
    }
    if ((data.toolGroups?.tool_groups ?? []).some((group) => group.name === name)) {
      setToolGroupError("已存在同名工具组。");
      return;
    }

    setToolGroupError("");
    setFeedback(null);
    setBusy("tool-group-create", true);
    try {
      const payload: DashboardCreateToolGroupInput = {
        name,
        description: toolGroupForm.description.trim(),
        tools: toolGroupForm.selectedTools,
      };
      await api.createToolGroup(payload);
      await loadDashboardData(true);
      setFeedback({ tone: "success", message: `已创建工具组“${name}”。` });
      closeToolGroupModal();
      setSection("tool_groups");
    } catch (error) {
      const message = error instanceof Error ? error.message : "请求失败";
      setToolGroupError(message);
      setFeedback({ tone: "error", message });
    } finally {
      setBusy("tool-group-create", false);
    }
  }

  async function deleteToolGroup(group: DashboardToolGroup) {
    const confirmed = window.confirm(`确定删除工具组“${group.name}”吗？`);
    if (!confirmed) {
      return;
    }
    await runMutation(
      `tool-group-delete:${group.name}`,
      async () => {
        await api.deleteToolGroup(group.name);
      },
      `已删除工具组“${group.name}”。`,
    );
    if (expandedToolGroup === group.name) {
      setExpandedToolGroup(null);
    }
  }

  return (
    <div className="app-shell">
      <NavSidebar active={section} logoUrl={logoUrl} onSelect={setSection} />
      <main className="main-shell">
        <header className="topbar">
          <div>
            <h1>{currentSectionMeta.title}</h1>
            {currentSectionMeta.subtitle ? (
              <p className="topbar-subtitle">{currentSectionMeta.subtitle}</p>
            ) : null}
          </div>
          <div className="topbar-meta">
            {overview?.version ? (
              <span className="version-chip">{`服务器版本 ${shortVersion(overview.version)}`}</span>
            ) : null}
            {overview?.endpoints[0] ? (
              <div className="topbar-endpoint">
                <span className="topbar-endpoint-label">接入地址</span>
                <code title={overview.endpoints[0].url}>{overview.endpoints[0].url}</code>
                <CopyButton ariaLabel="复制接入地址" title="复制接入地址" value={overview.endpoints[0].url} />
              </div>
            ) : null}
          </div>
        </header>

        {feedback ? (
          <section className={`feedback-banner feedback-${feedback.tone}`}>
            <strong>{feedback.tone === "success" ? "已更新" : "请求失败"}</strong>
            <span>{feedback.message}</span>
          </section>
        ) : null}

        {loadState === "loading" ? (
          <section className="loading-screen panel">
            <h2>正在加载控制台</h2>
            <p>正在读取本地 MCPJungle 的服务器、工具、提示词和资源。</p>
          </section>
        ) : null}

        {loadState === "error" ? (
          <section className="loading-screen panel error-screen">
            <h2>控制台接口不可用</h2>
            <p>无法从本地服务加载控制台数据。</p>
            <code>{errorMessage}</code>
          </section>
        ) : null}

        {loadState === "ready" ? (
          <div className="content-grid">
            {section === "servers" && data.servers ? (
              <>
                {overview ? (
                  <section className="dense-metrics-grid">
                    <div className="metric-card compact-metric">
                      <span>服务器</span>
                      <strong>{overview.server_count}</strong>
                    </div>
                    <div className="metric-card compact-metric">
                      <span>工具</span>
                      <strong>{overview.tool_count}</strong>
                    </div>
                    <div className="metric-card compact-metric">
                      <span>提示词</span>
                      <strong>{overview.prompt_count}</strong>
                    </div>
                    <div className="metric-card compact-metric">
                      <span>资源</span>
                      <strong>{overview.resource_count}</strong>
                    </div>
                  </section>
                ) : null}

                <SectionCard
                  title="服务器"
                  subtitle="已注册的 MCP 服务器"
                  action={
                    <div className="toolbar-cluster">
                      <input
                        className="table-filter compact-filter"
                        onChange={(event) => setServerFilter(event.target.value)}
                        placeholder="搜索服务器"
                        value={serverFilter}
                      />
                      <button className="primary-action" onClick={openRegisterModal} type="button">
                        + 添加服务器
                      </button>
                    </div>
                  }
                >
                  {data.servers.empty_state && filteredServers.length === 0 ? (
                    <EmptyStateCard emptyState={data.servers.empty_state} />
                  ) : (
                    <div className="server-list compact-server-list">
                      {filteredServers.map((server) => {
                        const expanded = expandedServer === server.name;
                        return (
                          <article
                            className={`server-row compact-server-row ${
                              server.enabled ? "" : "server-row-disabled"
                            }`}
                            key={server.name}
                          >
                            <div className="server-row-head compact-server-head">
                              <div className="server-row-layout">
                                <button
                                  className="server-expand-button"
                                  onClick={() => setExpandedServer(expanded ? null : server.name)}
                                  type="button"
                                >
                                  <div className="server-head-main">
                                    <h3>{server.name}</h3>
                                    <p>{server.connection_summary}</p>
                                  </div>
                                </button>
                                <div className="server-row-meta compact-server-meta">
                                  <div className="server-meta-cell">
                                    <code>{transportLabel(server.transport)}</code>
                                  </div>
                                  <div className="server-meta-cell">
                                    <StatusBadge
                                      text={server.enabled ? "已启用" : "已停用"}
                                      tone={server.enabled ? "good" : "muted"}
                                    />
                                  </div>
                                  <div className="server-meta-cell server-tool-count">
                                    <strong>{server.tool_count} 个工具</strong>
                                  </div>
                                  <div className="server-meta-cell">
                                    <button
                                      aria-label={`编辑服务器 ${server.name}`}
                                      className="secondary-action server-action-button"
                                      onClick={() => openEditServerModal(server)}
                                      type="button"
                                    >
                                      编辑
                                    </button>
                                  </div>
                                  <div className="server-meta-cell">
                                    <button
                                      className="secondary-action server-action-button"
                                      disabled={isBusy(`server-toggle:${server.name}`)}
                                      onClick={() => void toggleServerEnabled(server)}
                                      type="button"
                                    >
                                      {isBusy(`server-toggle:${server.name}`)
                                        ? "保存中..."
                                        : server.enabled
                                          ? "停用"
                                          : "启用"}
                                    </button>
                                  </div>
                                  <div className="server-meta-cell">
                                    <button
                                      aria-label="删除服务器"
                                      className="danger-action server-action-button icon-button danger-icon-button"
                                      disabled={isBusy(`server-delete:${server.name}`)}
                                      onClick={() => void deleteServer(server)}
                                      title="删除服务器"
                                      type="button"
                                    >
                                      <TrashIcon />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                            {expanded ? (
                              <div className="server-detail">
                                {!server.enabled ? (
                                  <p className="detail-note">
                                    此服务器已注册，但当前未向 MCP 客户端提供。
                                  </p>
                                ) : null}
                                <dl>
                                  <div>
                                    <dt>目标</dt>
                                    <dd>
                                      <div className="detail-copy-row">
                                        <code className="detail-target-code">
                                          {server.config_summary.target ??
                                            server.config_summary.command ??
                                            "未知"}
                                        </code>
                                        {server.config_summary.target ||
                                        server.config_summary.command ? (
                                          <CopyButton
                                            ariaLabel="复制目标"
                                            title="复制目标"
                                            value={
                                              server.config_summary.target ??
                                              server.config_summary.command ??
                                              ""
                                            }
                                          />
                                        ) : null}
                                      </div>
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>连接生命周期</dt>
                                    <dd>
                                      <code>{sessionModeLabel(server.config_summary.session_mode)}</code>
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>请求头键</dt>
                                    <dd>
                                      <code>{server.config_summary.header_keys?.join(", ") || "无"}</code>
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>环境变量键</dt>
                                    <dd>
                                      <code>{server.config_summary.env_keys?.join(", ") || "无"}</code>
                                    </dd>
                                  </div>
                                </dl>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </SectionCard>
              </>
            ) : null}

            {section === "tools" && data.tools ? (
              <SectionCard
                title="工具"
                subtitle="已注册服务器发现的工具"
                action={
                  <div className="toolbar-cluster">
                    <input
                      className="table-filter compact-filter"
                      onChange={(event) => setToolFilter(event.target.value)}
                      placeholder="搜索工具"
                      value={toolFilter}
                    />
                    <select
                      className="table-filter compact-filter compact-select"
                      onChange={(event) => setToolServerFilter(event.target.value)}
                      value={toolServerFilter}
                    >
                      <option value="all">全部服务器</option>
                      {uniqueToolServers.map((server) => (
                        <option key={server} value={server}>
                          {server}
                        </option>
                      ))}
                    </select>
                  </div>
                }
              >
                {data.tools.empty_state && filteredTools.length === 0 ? (
                  <EmptyStateCard emptyState={data.tools.empty_state} />
                ) : (
                  <div className="tools-table-wrap">
                    <table className="data-table compact-table tools-table">
                      <thead>
                        <tr>
                          <th aria-hidden="true" className="expand-column"></th>
                          <th>工具</th>
                          <th>规范名称</th>
                          <th>服务器</th>
                          <th>描述</th>
                          <th>状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTools.map((tool) => {
                          const muted = !tool.enabled || !tool.server_enabled;
                          const expanded = expandedTool === tool.canonical_name;
                          const fields = parseToolSchemaFields(tool.input_schema);
                          return (
                            <Fragment key={tool.canonical_name}>
                              <tr
                                aria-expanded={expanded}
                                className={`${expanded ? "is-selected" : ""} ${muted ? "is-muted" : ""} tool-summary-row`}
                                onClick={() =>
                                  setExpandedTool(expanded ? null : tool.canonical_name)
                                }
                              >
                                <td className="expand-column">
                                  <ChevronIcon expanded={expanded} />
                                </td>
                                <td>
                                  <div className="table-primary">{tool.name}</div>
                                </td>
                                <td>
                                  <code className="identifier-code" title={tool.canonical_name}>
                                    {tool.canonical_name}
                                  </code>
                                </td>
                                <td>{tool.server}</td>
                                <td>
                                  <div className="clamped-description" title={toolDescription(tool)}>
                                    {toolDescription(tool)}
                                  </div>
                                </td>
                                <td>
                                  <div className="tool-state-line">
                                    <StatusBadge
                                      text={tool.enabled ? "已启用" : "已停用"}
                                      tone={tool.enabled ? "good" : "muted"}
                                    />
                                    {!tool.server_enabled ? (
                                      <StatusBadge text="服务器已停用" tone="warn" />
                                    ) : null}
                                  </div>
                                </td>
                                <td>
                                  <div
                                    className="row-actions"
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    <CopyButton
                                      ariaLabel="复制规范名称"
                                      title="复制规范名称"
                                      value={tool.canonical_name}
                                    />
                                    <button
                                      className="secondary-action"
                                      disabled={isBusy(`tool-toggle:${tool.canonical_name}`)}
                                      onClick={() => void toggleToolEnabled(tool)}
                                      type="button"
                                    >
                                      {isBusy(`tool-toggle:${tool.canonical_name}`)
                                        ? "保存中..."
                                        : tool.enabled
                                          ? "停用"
                                          : "启用"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {expanded ? (
                                <tr className="tool-expanded-row">
                                  <td className="tool-expanded-cell" colSpan={7}>
                                    <div className="tool-detail-panel">
                                      <div className="tool-detail-header">
                                        <p className="panel-label">工具详情</p>
                                      </div>

                                      <dl className="tool-detail-meta">
                                        <div className="tool-detail-description">
                                          <dt>描述</dt>
                                          <dd>{toolDescription(tool)}</dd>
                                        </div>
                                      </dl>

                                      <div className="tool-schema-section">
                                        <div className="tool-schema-header">
                                          <h4>输入字段</h4>
                                        </div>
                                        {fields.length > 0 ? (
                                          <div className="schema-field-list">
                                            {fields.map((field) => (
                                              <article className="schema-field-card" key={field.path}>
                                                <div className="schema-field-head">
                                                  <code>{field.path}</code>
                                                  <span className="schema-type-pill">
                                                    <code>{field.type}</code>
                                                  </span>
                                                </div>
                                                <dl className="schema-field-meta">
                                                  <div>
                                                    <dt>必填</dt>
                                                    <dd>{field.required ? "是" : "否"}</dd>
                                                  </div>
                                                  {field.description ? (
                                                    <div>
                                                      <dt>描述</dt>
                                                      <dd>{field.description}</dd>
                                                    </div>
                                                  ) : null}
                                                  {field.enumValues?.length ? (
                                                    <div>
                                                      <dt>枚举</dt>
                                                      <dd>
                                                        <code>{field.enumValues.join(", ")}</code>
                                                      </dd>
                                                    </div>
                                                  ) : null}
                                                  {field.defaultValue ? (
                                                    <div>
                                                      <dt>默认值</dt>
                                                      <dd>
                                                        <code>{field.defaultValue}</code>
                                                      </dd>
                                                    </div>
                                                  ) : null}
                                                  {field.note ? (
                                                    <div>
                                                      <dt>备注</dt>
                                                      <dd>{field.note}</dd>
                                                    </div>
                                                  ) : null}
                                                </dl>
                                              </article>
                                            ))}
                                          </div>
                                        ) : (
                                          <p className="empty-inline">没有提供结构化输入字段。</p>
                                        )}
                                      </div>

                                      <details className="raw-schema-disclosure">
                                        <summary>原始结构</summary>
                                        <div className="raw-schema-code-wrap">
                                          <CopyButton
                                            ariaLabel="复制原始结构"
                                            title="复制原始结构"
                                            value={prettyJSON(tool.input_schema)}
                                          />
                                          <pre className="schema-code">
                                          <code>{prettyJSON(tool.input_schema)}</code>
                                          </pre>
                                        </div>
                                      </details>
                                    </div>
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            ) : null}

            {section === "tool_groups" && data.toolGroups ? (
              <SectionCard
                title="工具组"
                subtitle=""
                action={
                  <button className="primary-action" onClick={openToolGroupModal} type="button">
                    + 添加工具组
                  </button>
                }
              >
                {data.toolGroups.empty_state && data.toolGroups.tool_groups.length === 0 ? (
                  <EmptyStateCard emptyState={data.toolGroups.empty_state} />
                ) : (
                  <div className="tools-table-wrap">
                    <table className="data-table compact-table prompts-table">
                      <thead>
                        <tr>
                          <th aria-hidden="true" className="expand-column"></th>
                          <th>工具组</th>
                          <th>工具数量</th>
                          <th>描述</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.toolGroups.tool_groups.map((group) => {
                          const expanded = expandedToolGroup === group.name;
                          return (
                            <Fragment key={group.name}>
                              <tr
                                aria-expanded={expanded}
                                className={`${expanded ? "is-selected" : ""} tool-summary-row`}
                                onClick={() => setExpandedToolGroup(expanded ? null : group.name)}
                              >
                                <td className="expand-column">
                                  <ChevronIcon expanded={expanded} />
                                </td>
                                <td>
                                  <div className="table-primary">{group.name}</div>
                                </td>
                                <td>
                                  <strong>{group.tool_count}</strong>
                                </td>
                                <td>
                                  <div className="clamped-description" title={group.description || "暂无描述"}>
                                    {group.description || "暂无描述"}
                                  </div>
                                </td>
                                <td>
                                  <div className="row-actions" onClick={(event) => event.stopPropagation()}>
                                    <button
                                      aria-label="删除工具组"
                                      className="danger-action icon-button danger-icon-button"
                                      disabled={isBusy(`tool-group-delete:${group.name}`)}
                                      onClick={() => void deleteToolGroup(group)}
                                      title="删除工具组"
                                      type="button"
                                    >
                                      <TrashIcon />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {expanded ? (
                                <tr className="tool-expanded-row">
                                  <td className="tool-expanded-cell" colSpan={5}>
                                    <div className="tool-detail-panel">
                                      <div className="tool-detail-header">
                                        <p className="panel-label">工具组详情</p>
                                      </div>
                                      {group.description ? (
                                        <dl className="tool-detail-meta">
                                          <div className="tool-detail-description">
                                            <dt>描述</dt>
                                            <dd>{group.description}</dd>
                                          </div>
                                        </dl>
                                      ) : null}
                                      <div className="tool-schema-section">
                                        <div className="tool-schema-header">
                                          <h4>MCP 接入点</h4>
                                        </div>
                                        <div className="tool-group-endpoints">
                                          <div className="tool-group-endpoint-row">
                                            <span className="tool-group-endpoint-label">可流式 HTTP</span>
                                            <div className="tool-group-endpoint-value">
                                              <code className="detail-target-code" title={group.streamable_http_endpoint}>
                                                {group.streamable_http_endpoint}
                                              </code>
                                              <CopyButton
                                                ariaLabel="复制可流式 HTTP 接入点"
                                                title="复制可流式 HTTP 接入点"
                                                value={group.streamable_http_endpoint}
                                              />
                                            </div>
                                          </div>
                                          <div className="tool-group-endpoint-row">
                                            <span className="tool-group-endpoint-label">SSE</span>
                                            <div className="tool-group-endpoint-stack">
                                              <div className="tool-group-endpoint-value">
                                                <code className="detail-target-code" title={group.sse_endpoint}>
                                                  {group.sse_endpoint}
                                                </code>
                                                <CopyButton
                                                  ariaLabel="复制 SSE 接入点"
                                                  title="复制 SSE 接入点"
                                                  value={group.sse_endpoint}
                                                />
                                              </div>
                                              <div className="tool-group-endpoint-value">
                                                <code className="detail-target-code" title={group.sse_message_endpoint}>
                                                  {group.sse_message_endpoint}
                                                </code>
                                                <CopyButton
                                                  ariaLabel="复制 SSE 消息接入点"
                                                  title="复制 SSE 消息接入点"
                                                  value={group.sse_message_endpoint}
                                                />
                                              </div>
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      <div className="tool-schema-section">
                                        <div className="tool-schema-header">
                                          <h4>包含的工具</h4>
                                        </div>
                                        {group.tools.length > 0 ? (
                                          <div className="schema-field-list">
                                            {group.tools.map((tool) => (
                                              <article className="schema-field-card" key={tool.canonical_name}>
                                                <div className="schema-field-head">
                                                  <code>{tool.canonical_name}</code>
                                                  <span className="schema-type-pill">
                                                    <code>{tool.server}</code>
                                                  </span>
                                                </div>
                                                <dl className="schema-field-meta">
                                                  {tool.description ? (
                                                    <div>
                                                      <dt>描述</dt>
                                                      <dd>{tool.description}</dd>
                                                    </div>
                                                  ) : null}
                                                </dl>
                                              </article>
                                            ))}
                                          </div>
                                        ) : (
                                          <p className="empty-inline">此工具组中没有工具。</p>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            ) : null}

            {section === "prompts" && data.prompts ? (
              <SectionCard
                title="提示词"
                subtitle="已发现的提示词模板"
                action={
                  <div className="toolbar-cluster">
                    <input
                      className="table-filter compact-filter"
                      onChange={(event) => setPromptFilter(event.target.value)}
                      placeholder="搜索提示词"
                      value={promptFilter}
                    />
                  </div>
                }
              >
                {data.prompts.empty_state && filteredPrompts.length === 0 ? (
                  <EmptyStateCard emptyState={data.prompts.empty_state} />
                ) : (
                  <div className="tools-table-wrap">
                    <table className="data-table compact-table prompts-table">
                      <thead>
                        <tr>
                          <th aria-hidden="true" className="expand-column"></th>
                          <th>提示词</th>
                          <th>规范名称</th>
                          <th>服务器</th>
                          <th>描述</th>
                          <th>状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredPrompts.map((prompt) => {
                          const muted = !prompt.enabled || !prompt.server_enabled;
                          const expanded = expandedPrompt === prompt.canonical_name;
                          const fields = parsePromptArgumentFields(prompt.arguments);
                          return (
                            <Fragment key={prompt.canonical_name}>
                              <tr
                                aria-expanded={expanded}
                                className={`${expanded ? "is-selected" : ""} ${muted ? "is-muted" : ""} tool-summary-row`}
                                onClick={() =>
                                  setExpandedPrompt(expanded ? null : prompt.canonical_name)
                                }
                              >
                                <td className="expand-column">
                                  <ChevronIcon expanded={expanded} />
                                </td>
                                <td>
                                  <div className="table-primary">{prompt.name}</div>
                                </td>
                                <td>
                                  <code className="identifier-code" title={prompt.canonical_name}>
                                    {prompt.canonical_name}
                                  </code>
                                </td>
                                <td>{prompt.server}</td>
                                <td>
                                  <div className="clamped-description" title={promptDescription(prompt)}>
                                    {promptDescription(prompt)}
                                  </div>
                                </td>
                                <td>
                                  <div className="tool-state-line">
                                    <StatusBadge
                                      text={prompt.enabled ? "已启用" : "已停用"}
                                      tone={prompt.enabled ? "good" : "muted"}
                                    />
                                    {!prompt.server_enabled ? (
                                      <StatusBadge text="服务器已停用" tone="warn" />
                                    ) : null}
                                  </div>
                                </td>
                                <td>
                                  <div
                                    className="row-actions"
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    <CopyButton
                                      ariaLabel="复制规范名称"
                                      title="复制规范名称"
                                      value={prompt.canonical_name}
                                    />
                                    <button
                                      className="secondary-action"
                                      disabled={isBusy(`prompt-toggle:${prompt.canonical_name}`)}
                                      onClick={() => void togglePromptEnabled(prompt)}
                                      type="button"
                                    >
                                      {isBusy(`prompt-toggle:${prompt.canonical_name}`)
                                        ? "保存中..."
                                        : prompt.enabled
                                          ? "停用"
                                          : "启用"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {expanded ? (
                                <tr className="tool-expanded-row">
                                  <td className="tool-expanded-cell" colSpan={7}>
                                    <div className="tool-detail-panel">
                                      <div className="tool-detail-header">
                                        <p className="panel-label">提示词详情</p>
                                      </div>

                                      <dl className="tool-detail-meta">
                                        <div className="tool-detail-description">
                                          <dt>描述</dt>
                                          <dd>{promptDescription(prompt)}</dd>
                                        </div>
                                      </dl>

                                      <div className="tool-schema-section">
                                        <div className="tool-schema-header">
                                          <h4>参数</h4>
                                        </div>
                                        {fields.length > 0 ? (
                                          <div className="schema-field-list">
                                            {fields.map((field) => (
                                              <article className="schema-field-card" key={field.path}>
                                                <div className="schema-field-head">
                                                  <code>{field.path}</code>
                                                  <span className="schema-type-pill">
                                                    <code>{field.type}</code>
                                                  </span>
                                                </div>
                                                <dl className="schema-field-meta">
                                                  <div>
                                                    <dt>必填</dt>
                                                    <dd>{field.required ? "是" : "否"}</dd>
                                                  </div>
                                                  {field.description ? (
                                                    <div>
                                                      <dt>描述</dt>
                                                      <dd>{field.description}</dd>
                                                    </div>
                                                  ) : null}
                                                  {field.enumValues?.length ? (
                                                    <div>
                                                      <dt>枚举</dt>
                                                      <dd>
                                                        <code>{field.enumValues.join(", ")}</code>
                                                      </dd>
                                                    </div>
                                                  ) : null}
                                                  {field.defaultValue ? (
                                                    <div>
                                                      <dt>默认值</dt>
                                                      <dd>
                                                        <code>{field.defaultValue}</code>
                                                      </dd>
                                                    </div>
                                                  ) : null}
                                                  {field.note ? (
                                                    <div>
                                                      <dt>备注</dt>
                                                      <dd>{field.note}</dd>
                                                    </div>
                                                  ) : null}
                                                </dl>
                                              </article>
                                            ))}
                                          </div>
                                        ) : (
                                          <p className="empty-inline">没有参数。</p>
                                        )}
                                      </div>

                                      <details className="raw-schema-disclosure">
                                        <summary>原始参数</summary>
                                        <div className="raw-schema-actions">
                                          <CopyButton
                                            ariaLabel="复制原始参数"
                                            title="复制原始参数"
                                            value={prettyPromptArguments(prompt.arguments)}
                                          />
                                        </div>
                                        <pre className="schema-code">
                                          <code>{prettyPromptArguments(prompt.arguments)}</code>
                                        </pre>
                                      </details>
                                    </div>
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            ) : null}

            {section === "resources" && data.resources ? (
              <SectionCard title="资源" subtitle="已发现的 MCP 资源">
                {data.resources.empty_state && data.resources.resources.length === 0 ? (
                  <EmptyStateCard emptyState={data.resources.empty_state} />
                ) : (
                  <table className="data-table compact-table resources-table">
                    <thead>
                      <tr>
                        <th>名称</th>
                        <th>URI</th>
                        <th>服务器</th>
                        <th>MIME</th>
                        <th>描述</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.resources.resources.map((resource) => (
                        <tr key={resource.uri}>
                          <td>{resource.name}</td>
                          <td>
                            <div className="inline-copy resource-uri-cell">
                              <code className="identifier-code" title={resource.uri}>
                                {resource.uri}
                              </code>
                              <CopyButton
                                ariaLabel="复制资源 URI"
                                title="复制资源 URI"
                                value={resource.uri}
                              />
                            </div>
                          </td>
                          <td>{resource.server}</td>
                          <td>
                            <code>{resource.mime_type || "未知"}</code>
                          </td>
                          <td>{resourceDescription(resource)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </SectionCard>
            ) : null}

            {section === "diagnostics" && diagnostics ? (
              <>
                <SectionCard title="系统信息" subtitle="运行时概览">
                  <div className="diagnostics-grid compact-diagnostics-grid">
                    <div className="diag-card compact-metric">
                      <span>版本</span>
                      <strong>{shortVersion(diagnostics.version)}</strong>
                    </div>
                    <div className="diag-card compact-metric">
                      <span>模式</span>
                      <strong>{diagnostics.mode}</strong>
                    </div>
                    <div className="diag-card compact-metric">
                      <span>数据库</span>
                      <strong>{diagnostics.database}</strong>
                    </div>
                  </div>
                </SectionCard>

                <SectionCard title="运行时详情" subtitle="系统信息">
                  <dl className="diagnostic-list compact-diagnostic-list">
                    <div>
                      <dt>完整版本</dt>
                      <dd>
                        <code>{diagnostics.version}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>全局 MCP 接入点</dt>
                      <dd>
                        <code>{diagnostics.primary_endpoint}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>已启用传输协议</dt>
                      <dd>
                        <code>{diagnostics.enabled_transports.join(", ")}</code>
                      </dd>
                    </div>
                  </dl>
                </SectionCard>
              </>
            ) : null}
          </div>
        ) : null}

        {toolGroupOpen ? (
          <div className="modal-backdrop" onClick={closeToolGroupModal} role="presentation">
            <section className="modal-panel" onClick={(event) => event.stopPropagation()}>
              <div className="modal-header">
                <div>
                  <p className="panel-label">工具组</p>
                  <h2>添加工具组</h2>
                </div>
                <button className="secondary-action" onClick={closeToolGroupModal} type="button">
                  关闭
                </button>
              </div>

              <div className="modal-form">
                <label className="form-field">
                  <span>工具组名称</span>
                  <input
                    className="table-filter form-input"
                    onChange={(event) => setToolGroupForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="coding"
                    value={toolGroupForm.name}
                  />
                </label>

                <label className="form-field">
                  <span>描述</span>
                  <input
                    className="table-filter form-input"
                    onChange={(event) =>
                      setToolGroupForm((current) => ({ ...current, description: event.target.value }))
                    }
                    placeholder="适合编程工作流的工具"
                    value={toolGroupForm.description}
                  />
                </label>

                <div className="tool-group-builder">
                  <div className="tool-group-selector panel">
                    <div className="tool-group-selector-header">
                      <strong>可用工具</strong>
                    </div>
                    {(data.tools?.tools.length ?? 0) > 0 ? (
                      <>
                        <div className="toolbar-cluster">
                          <input
                            className="table-filter compact-filter"
                            onChange={(event) => setToolGroupToolFilter(event.target.value)}
                            placeholder="搜索工具"
                            value={toolGroupToolFilter}
                          />
                          <select
                            className="table-filter compact-filter compact-select"
                            onChange={(event) => setToolGroupToolServerFilter(event.target.value)}
                            value={toolGroupToolServerFilter}
                          >
                            <option value="all">全部服务器</option>
                            {uniqueToolServers.map((server) => (
                              <option key={server} value={server}>
                                {server}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="tool-pick-list">
                          {availableToolGroupTools.map((tool) => {
                            const selected = toolGroupForm.selectedTools.includes(tool.canonical_name);
                            return (
                              <button
                                className={`tool-pick-item ${selected ? "is-selected" : ""}`}
                                key={tool.canonical_name}
                                onClick={() => toggleToolGroupSelection(tool.canonical_name)}
                                type="button"
                              >
                                <div className="table-primary">{tool.name}</div>
                                <code className="identifier-code" title={tool.canonical_name}>
                                  {tool.canonical_name}
                                </code>
                                <div className="table-secondary">{tool.server}</div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <p className="empty-inline">请先注册 MCP 服务器，工具才可加入工具组。</p>
                    )}
                  </div>

                  <div className="tool-group-selector panel">
                    <div className="tool-group-selector-header">
                      <strong>已选工具</strong>
                    </div>
                    {toolGroupForm.selectedTools.length > 0 ? (
                      <div className="selected-tool-list">
                        {toolGroupForm.selectedTools.map((toolName) => (
                          <button
                            className="selected-tool-chip"
                            key={toolName}
                            onClick={() => removeToolGroupSelection(toolName)}
                            type="button"
                          >
                            <code>{toolName}</code>
                            <span>移除</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="empty-inline">请至少选择一个工具。</p>
                    )}
                  </div>
                </div>

                {toolGroupError ? <p className="form-error">{toolGroupError}</p> : null}
              </div>

              <div className="modal-footer">
                <button className="secondary-action" onClick={closeToolGroupModal} type="button">
                  取消
                </button>
                <button
                  className="primary-action"
                  disabled={isBusy("tool-group-create")}
                  onClick={() => void submitToolGroup()}
                  type="button"
                >
                  {isBusy("tool-group-create") ? "保存中..." : "+ 添加工具组"}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {registerOpen ? (
          <div className="modal-backdrop" onClick={closeRegisterModal} role="presentation">
            <section aria-labelledby="server-modal-title" aria-modal="true" className="modal-panel" onClick={(event) => event.stopPropagation()} role="dialog">
              <div className="modal-header">
                <div>
                  <p className="panel-label">{editingServer ? "编辑服务器" : "添加服务器"}</p>
                  <h2 id="server-modal-title">{registerOAuth ? "完成 OAuth 授权" : editingServer ? "修改 MCP 服务器" : "注册 MCP 服务器"}</h2>
                </div>
                <button className="secondary-action" disabled={isBusy("register-server")} onClick={closeRegisterModal} type="button">
                  关闭
                </button>
              </div>

              {registerOAuth ? (
                <div className="modal-form oauth-step">
                  <p className="oauth-message">
                    此 MCP 服务器需要 OAuth 授权。请在浏览器中继续完成注册。
                  </p>
                  <div className="oauth-status-card">
                    <div>
                        <span className="oauth-status-label">状态</span>
                      <strong>
                        {registerOAuth.hasOpenedBrowser
                          ? "等待 OAuth 授权..."
                          : "需要授权"}
                      </strong>
                    </div>
                    {registerOAuth.authorization.expires_at ? (
                      <p className="oauth-status-meta">
                        将于 {new Date(registerOAuth.authorization.expires_at).toLocaleTimeString()} 过期
                      </p>
                    ) : null}
                  </div>
                  {registerOAuth.error ? <p className="form-error">{registerOAuth.error}</p> : null}
                </div>
              ) : (
                <>
                  <div className="modal-form">
                    {editingServer ? (
                      <p className="muted-copy">
                        名称和传输协议保持不变。已保存的参数、网址、令牌及键值不回显；未修改的内容会保留。
                        保存后会断开旧连接，下一次调用使用新配置。工具组关联和启用状态保留，工具列表不会自动重新发现。
                      </p>
                    ) : (
                      <>
                    <label className="form-field">
                      <span>粘贴 MCP 配置（JSON 或 TOML）</span>
                      <textarea
                        aria-describedby={mcpConfigError ? "mcp-config-import-error" : "mcp-config-import-hint"}
                        className="table-filter form-input form-textarea"
                        onChange={(event) => {
                          setMcpConfigText(event.target.value);
                          setMcpConfigError("");
                        }}
                        onPaste={handleMcpConfigPaste}
                        placeholder="粘贴 mcpServers JSON、OpenCode 配置或 Codex TOML，即可自动填写此表单。"
                        value={mcpConfigText}
                      />
                    </label>
                    {mcpConfigError ? (
                      <p className="form-error" id="mcp-config-import-error">
                        {mcpConfigError}
                      </p>
                    ) : (
                      <p className="muted-copy" id="mcp-config-import-hint">
                        粘贴可识别的配置后会自动填入下方表单。请检查信息，并逐个添加服务器。
                      </p>
                    )}
                    {importedServers.length > 1 ? (
                      <label className="form-field">
                        <span>已识别 {importedServers.length} 个服务器，请选择一个添加</span>
                        <select
                          className="table-filter form-input compact-select"
                          onChange={(event) => handleImportedServerSelect(Number(event.target.value))}
                          value={selectedImportedServer}
                        >
                          {importedServers.map((server, index) => (
                            <option key={`${server.name}-${index}`} value={index}>
                              {server.name}（{server.transport}）
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : importedServers.length === 1 ? (
                      <p className="muted-copy">已识别 {importedServers[0].name}；请检查下方信息后再添加。</p>
                    ) : null}
                      </>
                    )}
                    <label className="form-field">
                        <span>服务器名称</span>
                      <input
                        className="table-filter form-input"
                        onChange={(event) => updateRegisterField("name", event.target.value)}
                        disabled={Boolean(editingServer)}
                        placeholder={registerForm.transport === "streamable_http" ? "context7" : "filesystem"}
                        value={registerForm.name}
                      />
                    </label>

                    <label className="form-field">
                        <span>描述</span>
                      <input
                        className="table-filter form-input"
                        onChange={(event) => updateRegisterField("description", event.target.value)}
                        placeholder={
                          registerForm.transport === "streamable_http"
                            ? "Context7 MCP 服务器"
                            : "本地文件系统访问"
                        }
                        value={registerForm.description}
                      />
                    </label>

                    <div className="form-grid">
                      <label className="form-field">
                        <span>传输协议</span>
                        <select
                          className="table-filter form-input compact-select"
                          onChange={(event) =>
                            updateRegisterField(
                              "transport",
                              event.target.value as RegisterServerFormState["transport"],
                            )
                          }
                          value={registerForm.transport}
                          disabled={Boolean(editingServer)}
                        >
                          <option value="stdio">stdio</option>
                          <option value="streamable_http">streamable_http</option>
                          <option value="sse">sse</option>
                        </select>
                      </label>

                      <label className="form-field">
                        <span>连接生命周期</span>
                        <select
                          className="table-filter form-input compact-select"
                          onChange={(event) =>
                            updateRegisterField(
                              "session_mode",
                              event.target.value as RegisterServerFormState["session_mode"],
                            )
                          }
                          value={registerForm.session_mode}
                        >
                          <option value="stateless">调用时启动并关闭</option>
                          <option value="stateful">首次调用启动后保持连接</option>
                        </select>
                        <small className="muted-copy">
                          注册时会临时连接以发现功能。调用时启动模式每次使用后关闭连接；保持连接模式按需建立并复用连接，空闲超时或连接异常后会重建，并非随 MCPJungle 启动即常驻。
                        </small>
                      </label>
                    </div>

                    {registerForm.transport === "stdio" ? (
                      <>
                        <label className="form-field">
                          <span>启动命令</span>
                          <input
                            className="table-filter form-input"
                            onChange={(event) => updateRegisterField("command", event.target.value)}
                            placeholder="npx"
                            value={registerForm.command}
                          />
                        </label>

                        <div className="form-field">
                          <span>参数</span>
                          {editingServer ? (
                            <label className="form-check">
                              <input
                                checked={replaceArgs}
                                onChange={(event) => setReplaceArgs(event.target.checked)}
                                type="checkbox"
                              />
                              替换已保存的参数（{editingServer.config_summary.argument_count ?? 0} 项）；勾选后留空可清空
                            </label>
                          ) : null}
                          <textarea
                            aria-label="参数"
                            className="table-filter form-input form-textarea"
                            disabled={Boolean(editingServer) && !replaceArgs}
                            onChange={(event) => updateRegisterField("args_text", event.target.value)}
                            placeholder="-y&#10;@modelcontextprotocol/server-filesystem"
                            value={registerForm.args_text}
                          />
                        </div>

                        <div className="form-field">
                          <span>环境变量</span>
                          <div className="key-value-list">
                            {registerForm.env_rows.map((row, index) => (
                              <div className="key-value-row" key={`env-${index}`}>
                                <input
                                  aria-label={`环境变量名称 ${index + 1}`}
                                  className="table-filter form-input"
                                  onChange={(event) =>
                                    updateKeyValueRow("env_rows", index, "key", event.target.value)
                                  }
                                  placeholder="变量名"
                                  value={row.key}
                                />
                                <input
                                  aria-label={`环境变量 ${row.key || index + 1} 的值`}
                                  className="table-filter form-input"
                                  onChange={(event) =>
                                    updateKeyValueRow("env_rows", index, "value", event.target.value)
                                  }
                                  placeholder={editingServer?.config_summary.env_keys?.includes(row.key) ? "已保存，留空保留" : "值"}
                                  type={editingServer ? "password" : "text"}
                                  value={row.value}
                                />
                                <button
                                  aria-label={`移除环境变量 ${row.key || index + 1}`}
                                  className="secondary-action"
                                  onClick={() => removeKeyValueRow("env_rows", index)}
                                  type="button"
                                >
                                  移除
                                </button>
                              </div>
                            ))}
                          </div>
                          <button
                            className="secondary-action inline-action"
                            onClick={() => addKeyValueRow("env_rows")}
                            type="button"
                          >
                            添加环境变量
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <label className="form-field">
                          <span>{editingServer ? "目标网址（留空保留）" : "目标网址"}</span>
                          <input
                            className="table-filter form-input"
                            onChange={(event) => updateRegisterField("url", event.target.value)}
                            placeholder={
                              editingServer?.config_summary.target ?? (registerForm.transport === "streamable_http"
                                ? "https://mcp.context7.com/mcp"
                                : "http://127.0.0.1:8000/mcp")
                            }
                            value={registerForm.url}
                          />
                        </label>

                        <div className="form-field">
                          <span>Bearer 令牌</span>
                          <input
                            aria-label="Bearer 令牌"
                            className="table-filter form-input"
                            onChange={(event) => updateRegisterField("bearer_token", event.target.value)}
                            placeholder={editingServer ? "留空保留已保存的令牌" : "可选"}
                            disabled={Boolean(editingServer) && clearBearerToken}
                            type="password"
                            value={registerForm.bearer_token}
                          />
                          {editingServer ? (
                            <label className="form-check">
                              <input
                                checked={clearBearerToken}
                                onChange={(event) => setClearBearerToken(event.target.checked)}
                                type="checkbox"
                              />
                              清除已保存的 Bearer 令牌
                            </label>
                          ) : null}
                        </div>

                        {registerForm.transport === "streamable_http" ? (
                          <div className="form-field">
                            <span>请求头</span>
                            {editingServer ? (
                              <label className="form-check">
                                <input
                                  checked={clearAuthorizationHeader}
                                  onChange={(event) => setClearAuthorizationHeader(event.target.checked)}
                                  type="checkbox"
                                />
                                清除 Authorization 请求头（如已配置；此项优先于下方同名设置）
                              </label>
                            ) : null}
                            <div className="key-value-list">
                              {registerForm.header_rows.map((row, index) => (
                                <div className="key-value-row" key={`header-${index}`}>
                                  <input
                                    aria-label={`请求头名称 ${index + 1}`}
                                    className="table-filter form-input"
                                    onChange={(event) =>
                                      updateKeyValueRow("header_rows", index, "key", event.target.value)
                                    }
                                    placeholder="请求头名称"
                                    value={row.key}
                                  />
                                  <input
                                    aria-label={`请求头 ${row.key || index + 1} 的值`}
                                    className="table-filter form-input"
                                    onChange={(event) =>
                                      updateKeyValueRow("header_rows", index, "value", event.target.value)
                                    }
                                    placeholder={editingServer?.config_summary.header_keys?.some((key) => key.toLowerCase() === row.key.trim().toLowerCase()) ? "已保存，留空保留" : "值"}
                                    type={editingServer ? "password" : "text"}
                                    value={row.value}
                                  />
                                  <button
                                    aria-label={`移除请求头 ${row.key || index + 1}`}
                                    className="secondary-action"
                                    onClick={() => removeKeyValueRow("header_rows", index)}
                                    type="button"
                                  >
                                    移除
                                  </button>
                                </div>
                              ))}
                            </div>
                            <button
                              className="secondary-action inline-action"
                              onClick={() => addKeyValueRow("header_rows")}
                              type="button"
                            >
                              添加请求头
                            </button>
                          </div>
                        ) : null}
                      </>
                    )}

                    {registerError ? <p className="form-error" role="alert">{registerError}</p> : null}
                  </div>
                </>
              )}

              <div className="modal-footer">
                {registerOAuth ? (
                  <>
                    <button
                      className="secondary-action"
                      onClick={() => resetRegisterOAuthStep("请重新开始注册以重试 OAuth。")}
                      type="button"
                    >
                      重新开始
                    </button>
                    <button className="primary-action" onClick={startRegisterOAuth} type="button">
                      {registerOAuth.hasOpenedBrowser ? "再次打开 OAuth" : "继续 OAuth"}
                    </button>
                  </>
                ) : (
                  <>
                    <button className="secondary-action" disabled={isBusy("register-server")} onClick={closeRegisterModal} type="button">
                      取消
                    </button>
                    <button
                      className="primary-action"
                      disabled={isBusy("register-server")}
                      onClick={() => void submitRegisterServer()}
                      type="button"
                    >
                      {isBusy("register-server") ? "保存中..." : editingServer ? "保存修改" : "+ 添加服务器"}
                    </button>
                  </>
                )}
              </div>
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
