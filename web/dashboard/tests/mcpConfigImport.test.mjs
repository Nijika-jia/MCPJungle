import assert from "node:assert/strict";
import { parseMcpConfig } from "../src/lib/mcpConfigImport.ts";

const standard = parseMcpConfig(
  JSON.stringify({
    mcpServers: {
      filesystem: {
        command: "npx",
        args: ["-y", "server-filesystem"],
        env: { ROOT: "/tmp" },
      },
      remote: {
        type: "http",
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer secret" },
      },
    },
  }),
);
assert.equal(standard.length, 2);
assert.deepEqual(standard[0], {
  name: "filesystem",
  transport: "stdio",
  session_mode: "stateless",
  description: "",
  command: "npx",
  args: ["-y", "server-filesystem"],
  env: { ROOT: "/tmp" },
});
assert.equal(standard[1].transport, "streamable_http");
assert.deepEqual(standard[1].headers, { Authorization: "Bearer secret" });

const openCode = parseMcpConfig(
  JSON.stringify({
    mcp: {
      local: {
        type: "local",
        command: ["uvx", "package"],
        environment: { TOKEN: "value" },
      },
    },
  }),
);
assert.equal(openCode[0].command, "uvx");
assert.deepEqual(openCode[0].args, ["package"]);
assert.deepEqual(openCode[0].env, { TOKEN: "value" });

const codex = parseMcpConfig(
  `[mcp_servers.clock]\ncommand = "uvx"\nargs = ["clock-server"]\n[mcp_servers.clock.env]\nTZ = "UTC"`,
);
assert.equal(codex[0].name, "clock");
assert.equal(codex[0].command, "uvx");
assert.deepEqual(codex[0].env, { TZ: "UTC" });

assert.throws(
  () => parseMcpConfig("not a config"),
  /无法解析配置，请检查 JSON 或 TOML 格式/,
);
for (const field of ["transport", "type"]) {
  assert.throws(
    () => parseMcpConfig(JSON.stringify({
      name: "unsupported",
      [field]: "websocket",
      url: "https://example.com/mcp",
    })),
    /不受支持/,
  );
}
console.log("MCP config import parser checks passed.");
