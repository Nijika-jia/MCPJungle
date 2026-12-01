import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Exercise the real form helpers without loading React or a browser.
const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("App.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ["createEmptyPair", "createInitialRegisterForm", "rowsToMap", "splitArgs", "buildRegisterPayload", "createEditServerForm", "rowsToPatch", "buildUpdatePayload"];
const helpers = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
assert.equal(helpers.length, names.length);
const { outputText } = ts.transpileModule(helpers.map((node) => node.getText(ast)).join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
});
const { createInitialRegisterForm, buildRegisterPayload, createEditServerForm, buildUpdatePayload } = new Function(
  outputText + "\nreturn { createInitialRegisterForm, buildRegisterPayload, createEditServerForm, buildUpdatePayload };",
)();

const imported = {
  name: "args-check", transport: "stdio", command: "node",
  args: ["", "  padded  ", "multi\nline"], session_mode: "stateful",
};
const form = {
  ...createInitialRegisterForm(), ...imported,
  args_text: imported.args.join("\n"),
};
const payload = buildRegisterPayload(form, imported);
assert.deepEqual(payload.args, imported.args);
assert.notEqual(payload.args, imported.args);
assert.equal(payload.session_mode, "stateful");
assert.deepEqual(buildRegisterPayload({ ...form, args_text: "-y\nchanged" }, imported).args, ["-y", "changed"]);
assert.deepEqual(buildRegisterPayload({ ...form, args_text: "-y\nmanual" }).args, ["-y", "manual"]);

const savedStdio = {
  name: "existing", transport: "stdio", enabled: false,
  config_summary: { command: "node", argument_count: 3, env_keys: ["TOKEN", "OLD"], session_mode: "stateful", description: "original" },
};
const editStdio = createEditServerForm(savedStdio);
assert.equal(editStdio.args_text, "");
assert.deepEqual(buildUpdatePayload(editStdio, savedStdio, false, false), {
  description: "original", session_mode: "stateful", command: "node", env: {},
});
const changedStdio = buildUpdatePayload({
  ...editStdio, env_rows: [{ key: "TOKEN", value: "" }, { key: "NEW", value: "replacement" }],
}, savedStdio, true, false);
assert.deepEqual(changedStdio.args, []);
assert.deepEqual(changedStdio.env, { OLD: null, NEW: "replacement" });

const savedHTTP = { name: "remote", transport: "streamable_http", config_summary: {
  target: "https://example.invalid/mcp", session_mode: "stateless", header_keys: ["Authorization"],
} };
const editHTTP = createEditServerForm(savedHTTP);
assert.equal(editHTTP.url, "");
assert.deepEqual(buildUpdatePayload(editHTTP, savedHTTP, false, false), {
  description: "", session_mode: "stateless", headers: {},
});
assert.deepEqual(buildUpdatePayload({
  ...editHTTP, url: "https://new.invalid/mcp?key=new", bearer_token: "new-token", header_rows: [],
}, savedHTTP, false, false), {
  description: "", session_mode: "stateless", url: "https://new.invalid/mcp?key=new",
  bearer_token: "new-token", headers: { Authorization: null },
});
assert.equal(buildUpdatePayload(editHTTP, savedHTTP, false, true).bearer_token, "");
assert.deepEqual(buildUpdatePayload({
  ...editHTTP, header_rows: [{ key: "authorization", value: "" }],
}, savedHTTP, false, false).headers, {});
const savedCustomHeader = { ...savedHTTP, config_summary: { ...savedHTTP.config_summary, header_keys: ["X-Api-Key"] } };
assert.deepEqual(buildUpdatePayload({
  ...editHTTP, header_rows: [{ key: "x-api-key", value: "" }],
}, savedCustomHeader, false, false).headers, {});
assert.deepEqual(buildUpdatePayload({
  ...editHTTP, header_rows: [{ key: "authorization", value: "must-be-cleared" }],
}, savedHTTP, false, false, true).headers, { Authorization: null });
assert.deepEqual(buildUpdatePayload({
  ...editStdio, env_rows: [{ key: "token", value: "new" }, { key: "OLD", value: "" }],
}, savedStdio, false, false).env, { TOKEN: null, token: "new" });
console.log("Register form payload checks passed.");
