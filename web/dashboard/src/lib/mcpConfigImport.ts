import { parse as parseToml } from "smol-toml";
import type { DashboardRegisterServerInput } from "./types";

type ConfigObject = Record<string, unknown>;

function isObject(value: unknown): value is ConfigObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringMap(
  value: unknown,
  field: string,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (
    !isObject(value) ||
    Object.values(value).some((item) => typeof item !== "string")
  ) {
    throw new Error(field + "的值必须全部为字符串。");
  }
  return Object.fromEntries(Object.entries(value)) as Record<string, string>;
}

function isServerConfig(value: unknown): value is ConfigObject {
  return (
    isObject(value) &&
    (typeof value.command === "string" ||
      Array.isArray(value.command) ||
      typeof value.url === "string" ||
      typeof value.transport === "string" ||
      typeof value.type === "string")
  );
}

function entriesOf(config: ConfigObject): Array<[string, ConfigObject]> {
  for (const key of ["mcpServers", "mcp_servers", "mcp"] as const) {
    const servers = config[key];
    if (isObject(servers)) {
      return Object.entries(servers).filter(
        (entry): entry is [string, ConfigObject] => isObject(entry[1]),
      );
    }
  }
  if (isServerConfig(config)) {
    const name = typeof config.name === "string" ? config.name : "mcp-server";
    return [[name, config]];
  }
  return Object.entries(config).filter(
    (entry): entry is [string, ConfigObject] => isServerConfig(entry[1]),
  );
}

function toRegisterInput(
  name: string,
  config: ConfigObject,
): DashboardRegisterServerInput {
  const supportedKinds = [
    "stdio", "local", "http", "streamable-http", "streamable_http", "remote", "sse",
  ];
  for (const field of ["transport", "type"] as const) {
    const value = config[field];
    if (
      value !== undefined &&
      (typeof value !== "string" || !supportedKinds.includes(value.toLowerCase()))
    ) {
      throw new Error("服务器“" + name + "”的 " + field + " 不受支持。");
    }
  }
  const kind = String(config.transport ?? config.type ?? "").toLowerCase();
  const isRemote =
    ["http", "streamable-http", "streamable_http", "remote", "sse"].includes(
      kind,
    ) ||
    (typeof config.url === "string" && !config.command);
  const description =
    typeof config.description === "string" ? config.description : "";
  const sessionMode =
    config.session_mode === "stateful" ? "stateful" : "stateless";
  const normalizedName =
    typeof config.name === "string" && config.name.trim()
      ? config.name.trim()
      : name.trim();
  if (!normalizedName) throw new Error("服务器名称不能为空。");

  if (isRemote) {
    if (typeof config.url !== "string" || !config.url.trim()) {
      throw new Error("服务器“" + normalizedName + "”缺少目标网址。");
    }
    const transport = kind === "sse" ? "sse" : "streamable_http";
    const headers = stringMap(config.headers ?? config.http_headers, "请求头");
    const input: DashboardRegisterServerInput = {
      name: normalizedName,
      transport,
      session_mode: sessionMode,
      description,
      url: config.url.trim(),
    };
    const bearerToken =
      typeof config.bearer_token === "string" ? config.bearer_token : "";
    if (bearerToken) input.bearer_token = bearerToken;
    if (headers && Object.keys(headers).length > 0) input.headers = headers;
    return input;
  }

  const commandValue = config.command;
  const commandParts = Array.isArray(commandValue) ? commandValue : [];
  const command = Array.isArray(commandValue) ? commandParts[0] : commandValue;
  if (typeof command !== "string" || !command.trim()) {
    throw new Error("服务器“" + normalizedName + "”缺少启动命令。");
  }
  const args = Array.isArray(commandValue)
    ? commandParts.slice(1)
    : config.args;
  if (
    args !== undefined &&
    (!Array.isArray(args) || args.some((arg) => typeof arg !== "string"))
  ) {
    throw new Error("服务器“" + normalizedName + "”的参数必须为字符串数组。");
  }
  const env = stringMap(config.env ?? config.environment, "环境变量");
  return {
    name: normalizedName,
    transport: "stdio",
    session_mode: sessionMode,
    description,
    command: command.trim(),
    args: (args ?? []) as string[],
    ...(env && Object.keys(env).length > 0 ? { env } : {}),
  };
}

/** Parse MCPJungle JSON, mcpServers/mcp_servers, OpenCode, and Codex TOML configs. */
export function parseMcpConfig(text: string): DashboardRegisterServerInput[] {
  const source = text.trim();
  if (!source) throw new Error("请先粘贴 MCP 配置。");

  let config: unknown;
  try {
    config = JSON.parse(source);
  } catch {
    try {
      config = parseToml(source);
    } catch {
      throw new Error("无法解析配置，请检查 JSON 或 TOML 格式。");
    }
  }
  if (!isObject(config))
    throw new Error("配置顶层必须为对象。");

  const entries = entriesOf(config);
  if (entries.length === 0)
    throw new Error("未找到 MCP 服务器配置。");
  return entries.map(([name, server]) => toRegisterInput(name, server));
}
