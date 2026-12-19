"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

process.env.SUPPRESS_NO_CONFIG_WARNING = process.env.SUPPRESS_NO_CONFIG_WARNING || "true";
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "error";

const { RoditClient } = require("..");

const OWN = "https://own.example.test";
const GATE = "https://gate.example.test";

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, token) => {
      if (token) data.set(key, token);
      else data.delete(key);
    },
  };
}

function makeClient(store) {
  const client = new RoditClient({ testMode: true, tokenStore: store });
  client.initialized = true;
  client.roditMetadata = {};
  client.apiendpoint = OWN;
  return client;
}

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("RoditClient.request session handling", () => {
  let prevFetch;
  let calls;

  beforeEach(() => {
    prevFetch = globalThis.fetch;
    calls = [];
  });

  afterEach(() => {
    globalThis.fetch = prevFetch;
  });

  it("adopts New-Token and persists it per base URL", async () => {
    const store = memoryStore({ [GATE]: "old.jwt" });
    const client = makeClient(store);
    globalThis.fetch = async (url, opts) => {
      calls.push({ url, auth: opts.headers.Authorization });
      return jsonResponse(200, { ok: true }, calls.length === 1 ? { "New-Token": "new.jwt" } : {});
    };

    await client.request("GET", "/v1/tip", null, { baseUrl: `${GATE}/` });
    await client.request("GET", "/v1/tip", null, { baseUrl: GATE });

    assert.equal(calls[0].url, `${GATE}/v1/tip`);
    assert.equal(calls[0].auth, "Bearer old.jwt");
    assert.equal(calls[1].auth, "Bearer new.jwt");
    assert.equal(store.data.get(GATE), "new.jwt");
  });

  it("reads a session persisted by another process", async () => {
    const store = memoryStore({ [GATE]: "shared.jwt" });
    const client = makeClient(store);
    globalThis.fetch = async (_url, opts) => {
      calls.push(opts.headers.Authorization);
      return jsonResponse(200, {});
    };
    await client.request("GET", "/v1/tip", null, { baseUrl: GATE });
    assert.deepEqual(calls, ["Bearer shared.jwt"]);
  });

  it("keeps Authorization when callers pass headers and strips SDK options from fetch", async () => {
    const client = makeClient(memoryStore({ [GATE]: "tok.jwt" }));
    let seen;
    globalThis.fetch = async (_url, opts) => {
      seen = opts;
      return jsonResponse(200, {});
    };
    await client.request("POST", "/v1/x", { a: 1 }, {
      baseUrl: GATE,
      autoRefresh: false,
      headers: { "X-Extra": "1" },
    });
    assert.equal(seen.headers.Authorization, "Bearer tok.jwt");
    assert.equal(seen.headers["X-Extra"], "1");
    assert.equal(seen.method, "POST");
    assert.equal(seen.baseUrl, undefined);
    assert.equal(seen.autoRefresh, undefined);
  });

  it("on 401 re-logs into the requested gate (not the own endpoint) and retries once", async () => {
    const store = memoryStore({ [GATE]: "dead.jwt" });
    const client = makeClient(store);
    const logins = [];
    client.login_server = async (opts = {}) => {
      logins.push(opts.apiEndpoint);
      await client._saveToken(opts.apiEndpoint, "fresh.jwt");
      return { success: true, jwt_token: "fresh.jwt" };
    };
    globalThis.fetch = async (url, opts) => {
      calls.push({ url, auth: opts.headers.Authorization });
      if (url.endsWith("/api/refresh")) return jsonResponse(401, {});
      if (opts.headers.Authorization === "Bearer dead.jwt") return jsonResponse(401, {});
      return jsonResponse(200, { ok: true });
    };

    const out = await client.request("GET", "/v1/tip", null, { baseUrl: GATE });

    assert.deepEqual(out, { ok: true });
    assert.deepEqual(logins, [GATE]);
    assert.equal(calls.at(-1).auth, "Bearer fresh.jwt");
    assert.equal(store.data.get(GATE), "fresh.jwt");
  });
});

describe("RoditClient.refreshToken", () => {
  let prevFetch;

  beforeEach(() => {
    prevFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = prevFetch;
  });

  it("uses the configured own endpoint for /api/refresh (no login)", async () => {
    const store = memoryStore({ [OWN]: "cur.jwt" });
    const client = makeClient(store);
    let loggedIn = false;
    client.login_server = async () => {
      loggedIn = true;
      return { jwt_token: "x" };
    };
    let refreshUrl;
    globalThis.fetch = async (url) => {
      refreshUrl = url;
      return jsonResponse(200, { token: "refreshed.jwt" });
    };

    const token = await client.refreshToken();

    assert.equal(refreshUrl, `${OWN}/api/refresh`);
    assert.equal(token, "refreshed.jwt");
    assert.equal(loggedIn, false);
    assert.equal(store.data.get(OWN), "refreshed.jwt");
    assert.equal(await client.getSessionToken(), "refreshed.jwt");
  });
});

describe("RoditClient.setTokenStore", () => {
  it("rejects stores without get/set", () => {
    const client = new RoditClient({ testMode: true });
    assert.throws(() => client.setTokenStore({ get() {} }), TypeError);
    client.setTokenStore(null);
    assert.equal(client.tokenStore, null);
  });
});
