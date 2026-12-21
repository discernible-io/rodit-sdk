"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "../..");
const ABI_PATH = path.join(REPO_ROOT, "api-docs", "abi-contract.json");
const METHOD_NAME_RE = /method_name\s*:\s*["']([A-Za-z0-9_]+)["']/g;

function loadAbiMethodNames() {
  const abi = JSON.parse(fs.readFileSync(ABI_PATH, "utf8"));
  return new Set((abi.body.functions || []).map((fn) => fn.name).filter(Boolean));
}

function walkJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "test") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

describe("NEAR method_name allowlist against api-docs/abi-contract.json", () => {
  it("every rodit-auth-fe method_name exists on the Passport contract ABI", () => {
    const allowed = loadAbiMethodNames();
    const unknown = [];
    for (const file of walkJsFiles(path.join(REPO_ROOT, "rodit-auth-fe"))) {
      const text = fs.readFileSync(file, "utf8");
      METHOD_NAME_RE.lastIndex = 0;
      let match;
      while ((match = METHOD_NAME_RE.exec(text))) {
        if (!allowed.has(match[1])) {
          unknown.push(`${match[1]} in ${path.relative(REPO_ROOT, file)}`);
        }
      }
    }
    assert.deepEqual(unknown, []);
  });
});
