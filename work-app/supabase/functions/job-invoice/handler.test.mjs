import test from "node:test";
import assert from "node:assert/strict";
import { createInvoiceHandler } from "./handler.js";

const owner = "7a526b14-5852-422c-8dcf-14afbc726fb1";
const job = "c19671be-e8b3-4535-ba73-fb2f4c75a7a8";
const root = "https://example.supabase.co";
const origin = "https://app.autokorvtostuk.ee";
const endpoint = `${root}/functions/v1/job-invoice`;
class FinanceError extends Error {}

function setup({ user = { id: owner, is_anonymous: false }, profile = [{ active: true, role: "manager" }], finance, authStatus = 200, rpcResult = { fact: { job_id: job } } } = {}) {
  const calls = [];
  const operations = [];
  const env = key => ({
    SUPABASE_URL: root,
    SUPABASE_ANON_KEY: "public-key",
    SUPABASE_SERVICE_ROLE_KEY: "server-secret",
  })[key];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url === `${root}/auth/v1/user`) return Response.json(user, { status: authStatus });
    if (url === `${root}/rest/v1/users?id=eq.${owner}&select=active,role`) return Response.json(profile);
    if (url.startsWith(`${root}/rest/v1/rpc/`)) return Response.json(rpcResult);
    throw new Error("Unexpected destination: " + url);
  };
  const handler = createInvoiceHandler({
    env,
    fetchImpl,
    FinanceError,
    finance: async (input, context) => {
      operations.push(input.op);
      return finance ? finance(input, context) : { send: true };
    },
  });
  return { handler, calls, operations };
}

function request(input = { op: "fin_capabilities" }, headers = {}) {
  return new Request(endpoint, {
    method: "POST",
    headers: { authorization: "Bearer user-session", "content-type": "application/json", ...headers },
    body: typeof input === "string" ? input : JSON.stringify(input),
  });
}

test("an unauthenticated request cannot reach the invoice operation or service credentials", async () => {
  const x = setup();
  const response = await x.handler(new Request(endpoint, { method: "POST", body: '{"op":"fin_send"}' }));
  assert.equal(response.status, 401);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.operations, []);
});

test("an invalid session is rejected before profile access or invoicing", async () => {
  const x = setup({ user: { message: "invalid" }, authStatus: 401 });
  const response = await x.handler(request());
  assert.equal(response.status, 401);
  assert.equal(x.calls.length, 1);
  assert.deepEqual(x.operations, []);
});

test("only the existing owner with an active manager profile can invoke invoices", async () => {
  for (const options of [
    { user: { id: "00000000-0000-4000-8000-000000000001", is_anonymous: false } },
    { user: { id: owner, is_anonymous: true } },
    { profile: [{ active: false, role: "manager" }] },
    { profile: [{ active: true, role: "worker" }] },
    { profile: [] },
  ]) {
    const x = setup(options);
    const response = await x.handler(request());
    assert.equal(response.status, 403);
    assert.deepEqual(x.operations, []);
    assert.ok(x.calls.every(c => !c.url.includes("/rpc/")));
  }
});

test("the endpoint rejects AI, bookkeeping and worker operations", async () => {
  for (const op of ["fin_ai", "fin_commit", "fin_rik_refresh", "google_batch", "worker", "constructor"]) {
    const x = setup();
    const response = await x.handler(request({ op, job_id: job }));
    assert.equal(response.status, 400);
    assert.deepEqual(x.operations, []);
    assert.ok(x.calls.every(c => !c.url.includes("/rpc/")));
  }
});

test("sending still requires an explicit confirmation and retains the exact approval fields", async () => {
  const approval = {
    op: "fin_send", job_id: job, confirm: true,
    id: "1d145cf9-cb1c-4a69-999c-23770f111a87", rev: 4,
    token: "11111111-2222-4333-8444-555555555555", version: 3,
    sheet_id: "a5954179-dc80-401d-bdf4-794609b13bea",
  };
  for (const confirm of [undefined, false, "true"]) {
    const blocked = setup();
    assert.equal((await blocked.handler(request({ ...approval, confirm }))).status, 400);
    assert.deepEqual(blocked.operations, []);
  }
  const x = setup({ finance: async input => ({ approval: input }) });
  const response = await x.handler(request(approval));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).approval, approval);
});

test("the authenticated actor and server RPC credentials cannot be supplied by the browser", async () => {
  const destination = { method: "email", email: "invoice@example.com", code: "12345678" };
  const x = setup({ finance: async (input, context) => {
    const result = await context.rpc("ek_dispatch", { p_op: "view", p: { job_id: job, actor: context.actor } });
    return { input, actor: context.actor, fact: result.fact };
  } });
  const response = await x.handler(request({ op: "fin_preview", job_id: job, destination, actor: "forged-owner", ai: true, rpc: "ek_ai_manager" }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.actor, owner);
  assert.deepEqual(body.input, { op: "fin_preview", job_id: job, destination });
  assert.deepEqual(body.fact, { job_id: job });
  const rpcCall = x.calls.at(-1);
  assert.equal(rpcCall.url, `${root}/rest/v1/rpc/ek_dispatch`);
  assert.equal(rpcCall.options.headers.Authorization, "Bearer server-secret");
  assert.equal(JSON.parse(rpcCall.options.body).p.actor, owner);
  assert.equal(x.calls[0].options.headers.Authorization, "Bearer user-session");
  assert.equal(x.calls[1].options.headers.Authorization, "Bearer user-session");
  assert.ok(!JSON.stringify(body).includes("server-secret"));
});

test("the invoice service cannot call unrelated RPCs", async () => {
  const x = setup({ finance: async (_input, context) => context.rpc("ek_ai_manager", { p_op: "next" }) });
  const response = await x.handler(request());
  assert.equal(response.status, 503);
  assert.ok(x.calls.every(c => !c.url.includes("/rpc/")));
  assert.ok(!(await response.text()).includes("server-secret"));
});

test("malformed and oversized input is rejected without running finance", async () => {
  for (const input of ["not-json", "null", "[]", '{"op":null}']) {
    const x = setup();
    assert.equal((await x.handler(request(input))).status, 400);
    assert.deepEqual(x.operations, []);
  }
  const x = setup();
  const response = await x.handler(request({ op: "fin_capabilities", note: "õ".repeat(5000) }));
  assert.equal(response.status, 413);
  assert.deepEqual(x.operations, []);
});

test("cross-origin requests and unexpected HTTP methods cannot run finance", async () => {
  const x = setup();
  assert.equal((await x.handler(request(undefined, { origin: "https://unrelated.example" }))).status, 403);
  assert.equal((await x.handler(new Request(endpoint, { method: "GET" }))).status, 405);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.operations, []);
  const preflight = await x.handler(new Request(endpoint, { method: "OPTIONS", headers: { origin } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.deepEqual(x.calls, []);
});

test("known finance failures are readable, but unexpected exception details remain private", async () => {
  const known = setup({ finance: async () => { throw new FinanceError("Kontrolli arve saaja e-posti."); } });
  const expected = await known.handler(request());
  assert.equal(expected.status, 409);
  assert.deepEqual(await expected.json(), { error: "Kontrolli arve saaja e-posti." });
  const unknown = setup({ finance: async () => { throw new Error("server-secret http://private.example"); } });
  const response = await unknown.handler(request());
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes("server-secret"));
});

test("successful replies are not cached and expose only the invoice result", async () => {
  const x = setup();
  const response = await x.handler(request(undefined, { origin }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.deepEqual(await response.json(), { send: true });
});
