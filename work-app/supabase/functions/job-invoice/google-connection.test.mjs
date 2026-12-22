import test from "node:test";
import assert from "node:assert/strict";
import { googleConnection, GoogleConnectionError } from "./google-connection.js";
import { createInvoiceHandler } from "./handler.js";

const owner = "7a526b14-5852-422c-8dcf-14afbc726fb1";
const mailbox = "autokorvtostuk@gmail.com";
const callback = "https://app.autokorvtostuk.ee/api/invoice-assistant/google/callback";
const scopes = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"];
const input = { op: "fin_google_connect", code: "4/fake-authorization-code", verifier: "v".repeat(43) };
const token = { access_token: "fake-access-token", refresh_token: "fake-refresh-token", token_type: "Bearer", scope: scopes.join(" ") };
const root = "https://example.supabase.co";
const tokenUrl = "https://oauth2.googleapis.com/token";
const profileUrl = "https://openidconnect.googleapis.com/v1/userinfo";

function setup(options = {}) {
  const calls = [];
  const rpcCalls = [];
  const environment = { EK_GOOGLE_CLIENT_ID: "public-client-id.apps.googleusercontent.com", EK_GOOGLE_CLIENT_SECRET: "fake-client-secret", ...options.environment };
  const ctx = {
    env: name => environment[name],
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (options.rpcError) throw new Error("fake-refresh-token private vault detail");
      if (!Object.hasOwn(args, "p_refresh")) return options.storedToken === undefined ? "fake-stored-token" : options.storedToken;
      return options.storageResult === undefined ? "saved" : options.storageResult;
    },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url === tokenUrl) {
        if (options.tokenError) throw options.tokenError;
        return options.tokenResponse || Response.json({ ...token, ...options.token });
      }
      if (url === profileUrl) {
        if (options.profileError) throw options.profileError;
        return options.profileResponse || Response.json({ sub: "example-google-id", email: options.mailbox ?? mailbox, email_verified: true });
      }
      throw new Error("Unexpected destination");
    },
  };
  return { ctx, calls, rpcCalls };
}

function noSecrets(value) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of [token.access_token, token.refresh_token, "fake-stored-token", "fake-client-secret", input.code, input.verifier, "private upstream detail", "private vault detail"]) {
    assert.equal(serialized.includes(secret), false);
  }
}

test("Google config contains only the work-app callback, public client ID and account identity and send scopes", async () => {
  const x = setup();
  const result = await googleConnection({ op: "fin_google_config", redirect_uri: "https://attacker.example", mailbox: "other@example.com", scopes: ["drive"] }, x.ctx);
  assert.deepEqual(result, { client_id: "public-client-id.apps.googleusercontent.com", redirect_uri: callback, mailbox, scopes });
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.rpcCalls, []);
  noSecrets(result);
});

test("one OAuth exchange validates the fixed mailbox before saving only the independent invoice token", async () => {
  const x = setup();
  const result = await googleConnection({ ...input, mailbox: "attacker@example.com", redirect_uri: "https://attacker.example", client_id: "forged-client", refresh_token: "forged-refresh" }, x.ctx);
  assert.deepEqual(result, { connected: true, mailbox });
  assert.deepEqual(x.calls.map(c => c.url), [tokenUrl, profileUrl]);
  assert.equal(x.calls[0].init.method, "POST");
  assert.deepEqual(Object.fromEntries(x.calls[0].init.body), {
    client_id: "public-client-id.apps.googleusercontent.com", client_secret: "fake-client-secret", code: input.code,
    code_verifier: input.verifier, redirect_uri: callback, grant_type: "authorization_code",
  });
  assert.equal(x.calls[1].init.headers.Authorization, "Bearer fake-access-token");
  assert.deepEqual(x.rpcCalls, [{ name: "ek_invoice_google_token", args: { p_refresh: token.refresh_token } }]);
  assert.ok(x.calls.every(c => c.init.redirect === "error" && c.init.signal));
  noSecrets(result);
});

test("Google may return the canonical email scope in either token response", async () => {
  for (const scope of [scopes.join(" "), "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send openid"]) {
    const x = setup({ token: { scope } });
    assert.equal((await googleConnection(input, x.ctx)).connected, true);
    assert.equal(x.calls[0].init.body.has("scope"), false);
  }
});

test("missing refresh token, malformed token or insufficient actual scopes never overwrite stored authorization", async () => {
  for (const patch of [
    { access_token: "" }, { access_token: [token.access_token] }, { access_token: "bad\ntoken" },
    { refresh_token: undefined }, { refresh_token: "" }, { refresh_token: "bad token" }, { refresh_token: "x".repeat(8193) },
    ...["https://mail.google.com/", "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/drive"].map(extra => ({ scope: scopes.join(" ") + " " + extra })),
    { scope: "openid email" }, { token_type: "Other" }, { scope: undefined }, { scope: scopes[0] }, { scope: scopes[1] },
    { scope: "https://www.googleapis.com/auth/gmail.compose " + scopes[1] },
  ]) {
    const x = setup({ token: patch });
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.ok(error instanceof GoogleConnectionError);
      noSecrets({ error: error.message, ...error.details });
      return true;
    });
    assert.deepEqual(x.rpcCalls, []);
    assert.equal(x.calls.length, 1);
  }
});

test("login_hint is not trusted: a different or missing Gmail profile blocks persistence", async () => {
  for (const options of [{ mailbox: "other@example.com" },
      { profileResponse: Response.json({ sub: "example", email: mailbox, email_verified: false }) },
      { profileResponse: Response.json({ sub: "example", email: mailbox, email_verified: "true" }) },
      { profileResponse: Response.json({ email: mailbox, email_verified: true }) }, { profileResponse: Response.json({}) }, { profileResponse: Response.json({ emailAddress: [mailbox] }) }]) {
    const x = setup(options);
    await assert.rejects(googleConnection(input, x.ctx), error => error instanceof GoogleConnectionError && error.code === "google_identity");
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("malformed code and PKCE verifier fail before external requests or token storage", async () => {
  for (const patch of [
    { code: undefined }, { code: [input.code] }, { code: "" }, { code: "bad\r\ncode" }, { code: "x".repeat(2049) },
    { verifier: "short" }, { verifier: [input.verifier] }, { verifier: "x".repeat(129) }, { verifier: "x".repeat(42) + "õ" },
    { op: "google_connect" },
  ]) {
    const x = setup();
    await assert.rejects(googleConnection({ ...input, ...patch }, x.ctx), error => error instanceof GoogleConnectionError && error.status === 400);
    assert.deepEqual(x.calls, []);
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("missing server client configuration is explicit and cannot expose environment values", async () => {
  for (const environment of [{ EK_GOOGLE_CLIENT_ID: "" }, { EK_GOOGLE_CLIENT_SECRET: "" }]) {
    const x = setup({ environment });
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.equal(error.code, "google_configuration");
      noSecrets(error.message);
      return true;
    });
    assert.deepEqual(x.calls, []);
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("OAuth and profile rejection retain only bounded stage, HTTP status and allowlisted reason", async () => {
  for (const [options, stage, status, reason] of [
    [{ tokenResponse: Response.json({ error: "invalid_grant", error_description: "fake-refresh-token private upstream detail" }, { status: 400 }) }, "token", 400, "invalid_grant"],
    [{ profileResponse: Response.json({ error: { status: "PERMISSION_DENIED", message: "fake-access-token", errors: [{ reason: "insufficientPermissions", message: "private upstream detail" }] } }, { status: 403 }) }, "profile", 403, "insufficientPermissions"],
    [{ tokenResponse: Response.json({ error: "fake-client-secret", error_description: "private upstream detail" }, { status: 400 }) }, "token", 400, undefined],
  ]) {
    const x = setup(options);
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.equal(error.details.stage, stage);
      assert.equal(error.details.http_status, status);
      assert.equal(error.details.reason, reason);
      assert.ok(error.message.length <= 500);
      noSecrets({ message: error.message, ...error.details });
      return true;
    });
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("network or timeout failures are not retried and arbitrary exception data remains private", async () => {
  for (const [options, stage, failure] of [
    [{ tokenError: new Error("fake-client-secret private upstream detail") }, "token", "network"],
    [{ profileError: new DOMException("fake-access-token private upstream detail", "TimeoutError") }, "profile", "timeout"],
  ]) {
    const x = setup(options);
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.equal(error.details.stage, stage);
      assert.equal(error.details.failure, failure);
      noSecrets(error.message);
      return true;
    });
    assert.equal(x.calls.filter(c => c.url === tokenUrl).length, 1);
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("malformed and streaming oversized OAuth responses are bounded before any token persistence", async () => {
  const payload = new TextEncoder().encode(JSON.stringify({ error: "invalid_grant", error_description: "private upstream detail".repeat(5000) }));
  for (const tokenResponse of [new Response("not-json"), Response.json([]), Response.json(null), new Response(new ReadableStream({ start(c) { c.enqueue(payload); c.close(); } }), { status: 400 }), new Response("fake-client-secret", { headers: { "content-length": "65537" } })]) {
    const x = setup({ tokenResponse });
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.ok(["response_too_large", "invalid_response"].includes(error.details.failure));
      noSecrets(error.message);
      return true;
    });
    assert.deepEqual(x.rpcCalls, []);
  }
});

test("a failed or uncertain vault acknowledgement does not report connected or leak the new credential", async () => {
  for (const options of [{ rpcError: true }, { storageResult: token.refresh_token }, { storageResult: { saved: true } }]) {
    const x = setup(options);
    await assert.rejects(googleConnection(input, x.ctx), error => {
      assert.equal(error.code, "google_storage");
      assert.equal(error.details.stage, "storage");
      noSecrets(error.message);
      return true;
    });
    assert.equal(x.rpcCalls.length, 1);
    assert.equal(x.calls.filter(c => c.url === tokenUrl).length, 1);
  }
});

test("connection status reads only the independent credential and never sends email or configures tasks", async () => {
  const x = setup();
  assert.deepEqual(await googleConnection({ op: "fin_google_status" }, x.ctx), { ready: true });
  assert.deepEqual(x.rpcCalls, [{ name: "ek_invoice_google_token", args: {} }]);
  assert.deepEqual(x.calls.map(c => c.url), [tokenUrl, profileUrl]);
  assert.equal(x.calls[0].init.body.get("grant_type"), "refresh_token");
  const missing = setup({ storedToken: null });
  const result = await googleConnection({ op: "fin_google_status" }, missing.ctx);
  assert.equal(result.ready, false);
  assert.ok(result.error);
  assert.deepEqual(missing.calls, []);
  noSecrets(result);
});

function handlerSetup(options = {}) {
  const x = setup(options);
  const calls = [];
  const env = name => ({ SUPABASE_URL: root, SUPABASE_ANON_KEY: "fake-public-key", SUPABASE_SERVICE_ROLE_KEY: "fake-service-secret" })[name] ?? x.ctx.env(name);
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url === root + "/auth/v1/user") return Response.json(options.user ?? { id: owner, is_anonymous: false }, { status: options.authStatus ?? 200 });
    if (url === root + "/rest/v1/users?id=eq." + owner + "&select=active,role") return Response.json(options.profile ?? [{ active: true, role: "manager" }]);
    if (url === root + "/rest/v1/rpc/ek_invoice_google_token") return Response.json(await x.ctx.rpc("ek_invoice_google_token", JSON.parse(init.body)));
    return x.ctx.fetchImpl(url, init);
  };
  const handler = createInvoiceHandler({ env, fetchImpl, googleConnection: options.googleConnection ?? googleConnection, GoogleConnectionError,
    finance: options.finance ?? (async () => { throw new Error("Finance must not be invoked by Google setup"); }),
    assistant: async () => { throw new Error("Assistant tasks must not be invoked by Google setup"); },
  });
  return { ...x, allCalls: calls, handler };
}

const req = (body = input, headers = {}) => new Request(root + "/functions/v1/job-invoice", {
  method: "POST", headers: { authorization: "Bearer owner-session", "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});

test("all Google setup operations retain owner and active-manager authentication before OAuth or vault access", async () => {
  for (const op of ["fin_google_config", "fin_google_status", "fin_google_connect"]) {
    for (const options of [{ user: { id: "someone-else" } }, { user: { id: owner, is_anonymous: true } }, { profile: [{ active: false, role: "manager" }] }, { profile: [{ active: true, role: "worker" }] }, { authStatus: 401 }]) {
      const x = handlerSetup(options);
      const response = await x.handler(req({ ...input, op }));
      assert.ok([401, 403].includes(response.status));
      assert.deepEqual(x.calls, []);
      assert.deepEqual(x.rpcCalls, []);
    }
  }
});

test("authenticated connection exposes no credential and cannot be configured to use the former AI callback or vault", async () => {
  const x = handlerSetup();
  const response = await x.handler(req({ ...input, p_refresh: "forged-refresh", actor: "forged-owner", mailbox: "other@example.com" }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result, { connected: true, mailbox });
  noSecrets(result);
  assert.equal(JSON.stringify(result).includes("fake-service-secret"), false);
  const saved = x.allCalls.find(c => c.url.includes("/rpc/"));
  assert.equal(saved.url, root + "/rest/v1/rpc/ek_invoice_google_token");
  assert.equal(saved.init.headers.Authorization, "Bearer fake-service-secret");
  assert.equal(saved.init.redirect, "error");
  assert.ok(x.allCalls.every(c => !c.url.includes("ai-pealik") && !c.url.includes("ek_ai_")));
});

test("only the Google connect branch can write the fixed token RPC; no setup branch can call finance or legacy RPCs", async () => {
  for (const [op, name, args] of [
    ["fin_google_config", "ek_invoice_google_token", { p_refresh: "replacement-token" }],
    ["fin_google_status", "ek_invoice_google_token", { p_refresh: "replacement-token" }],
    ["fin_google_connect", "ek_invoice_google_token", { p_refresh: "replacement-token", p_mailbox: mailbox }],
    ["fin_google_connect", "ek_invoice_google_token", { p_refresh: "bad token" }],
    ["fin_google_connect", "ek_ai_google_mailbox", { p_mailbox: mailbox, p_refresh: "replacement-token" }],
    ["fin_google_connect", "ek_invoice_assistant", { p_op: "configure", p: { enabled: true } }],
    ["fin_google_connect", "ek_dispatch", { p_op: "claim" }],
  ]) {
    const x = handlerSetup({ googleConnection: async (_input, ctx) => ctx.rpc(name, args) });
    const response = await x.handler(req({ ...input, op }));
    assert.equal(response.status, 503);
    assert.deepEqual(x.rpcCalls, []);
    assert.ok(x.allCalls.every(c => !c.url.includes("/rpc/")));
    noSecrets(await response.text());
  }
  const x = handlerSetup({ finance: async (_input, ctx) => ctx.rpc("ek_invoice_google_token", { p_refresh: "replacement-token" }) });
  assert.equal((await x.handler(req({ op: "fin_capabilities" }))).status, 503);
  assert.deepEqual(x.rpcCalls, []);
});

test("Google setup rejects cross-origin requests and unknown provider exceptions remain private", async () => {
  const blocked = handlerSetup();
  assert.equal((await blocked.handler(req(input, { origin: "https://attacker.example" }))).status, 403);
  assert.deepEqual(blocked.allCalls, []);
  const x = handlerSetup({ googleConnection: async () => { throw new Error("fake-refresh-token fake-service-secret private upstream detail"); } });
  const response = await x.handler(req());
  assert.equal(response.status, 503);
  const body = await response.text();
  noSecrets(body);
  assert.equal(body.includes("fake-service-secret"), false);
});
