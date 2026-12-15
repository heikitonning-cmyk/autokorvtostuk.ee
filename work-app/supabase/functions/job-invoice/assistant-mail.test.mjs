import test from "node:test";
import assert from "node:assert/strict";
import { readiness, notify, reconcile } from "./assistant-mail.js";

const sender = "autokorvtostuk@gmail.com";
const destination = "heiki.tonning@gmail.com";
const gmail = "https://gmail.googleapis.com/gmail/v1/users/me/";
const taskId = "11111111-2222-4333-8444-555555555555";
const rfcId = `<tostuk24.invoice.${taskId}@app.autokorvtostuk.ee>`;
const subject = `Tostuk24 arveulesanne ${taskId}`;
const task = {
  id: taskId,
  token: "x".repeat(43),
  site: "Näidis tn 1",
  payer_name: "Näide OÜ",
  amount_cents: 10500,
  recipient_email: "arved@example.com",
  invoice_number: "26999",
  sheet_number: "26990",
};

function message(id = "message_1", overrides = {}) {
  return {
    id,
    labelIds: ["SENT"],
    payload: { headers: [
      { name: "Message-ID", value: rfcId },
      { name: "From", value: `Autokorvtostuk <${sender}>` },
      { name: "To", value: destination },
      { name: "Subject", value: subject },
    ] },
    ...overrides,
  };
}

function setup(options = {}) {
  const calls = [];
  const rpcCalls = [];
  const environment = {
    EK_GOOGLE_CLIENT_ID: "client-id",
    EK_GOOGLE_CLIENT_SECRET: "client-secret",
    ...options.environment,
  };
  const ctx = {
    env: name => environment[name],
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (options.rpcError) throw new Error("refresh-token private upstream detail");
      return options.refresh === undefined ? "refresh-token" : options.refresh;
    },
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url) === "https://oauth2.googleapis.com/token") {
        if (options.tokenError) throw options.tokenError;
        return options.oauthResponse || Response.json({
          access_token: "access-token",
          scope: options.scope ?? "https://www.googleapis.com/auth/gmail.modify",
        });
      }
      if (String(url) === gmail + "profile") {
        if (options.profileError) throw options.profileError;
        return options.profileResponse || Response.json({ emailAddress: options.profile ?? sender });
      }
      if (String(url).startsWith(gmail + "messages?")) {
        if (options.searchError) throw new Error("access-token private upstream detail");
        return Response.json(options.search ?? { messages: [] });
      }
      if (String(url) === gmail + "messages/send") {
        if (options.sendError) throw new Error("access-token private upstream detail");
        return options.sendResponse || Response.json({ id: "message_1" });
      }
      if (String(url).startsWith(gmail + "messages/")) {
        if (options.verifyError) throw new Error("client-secret private upstream detail");
        const id = new URL(String(url)).pathname.split("/").at(-1);
        return Response.json(options.message ?? message(id));
      }
      throw new Error("Unexpected destination");
    },
  };
  return { ctx, calls, rpcCalls };
}

const sends = x => x.calls.filter(c => c.url === gmail + "messages/send");
const decodeRaw = x => {
  const raw = Buffer.from(JSON.parse(sends(x)[0].init.body).raw, "base64url").toString("utf8");
  const [headers, body] = raw.split("\r\n\r\n");
  assert.ok(body.split("\r\n").every(line => line.length <= 76));
  return headers + "\r\n\r\n" + Buffer.from(body, "base64").toString("utf8");
};

test("readiness verifies the existing sender and returns no credential or message contents", async () => {
  const x = setup();
  assert.deepEqual(await readiness(x.ctx), { ready: true, mailbox: sender, destination });
  assert.deepEqual(x.rpcCalls, [{ name: "ek_ai_google_mailbox", args: { p_mailbox: sender } }]);
  assert.equal(sends(x).length, 0);
  assert.equal(x.calls.length, 2);
});

test("missing connection, scope, or wrong Google identity blocks notifications before send", async () => {
  for (const options of [
    { environment: { EK_GOOGLE_CLIENT_SECRET: "" } },
    { refresh: null },
    { rpcError: true },
    { scope: "https://www.googleapis.com/auth/gmail.readonly" },
    { scope: "https://www.googleapis.com/auth/gmail.send" },
    { scope: "https://www.googleapis.com/auth/gmail.compose" },
    { profile: "someone-else@example.com" },
    { oauthResponse: Response.json({ error: "invalid_grant", error_description: "refresh-token" }, { status: 400 }) },
  ]) {
    const x = setup(options);
    const result = await notify(task, x.ctx);
    assert.equal(result.state, "blocked");
    assert.equal(sends(x).length, 0);
    for (const secret of ["refresh-token", "access-token", "client-secret", task.token]) {
      assert.equal(JSON.stringify(result).includes(secret), false);
    }
  }
});

test("send and read scopes together are sufficient without broadening the grant", async () => {
  for (const sendScope of ["gmail.send", "gmail.compose"]) {
    const x = setup({ scope: `https://www.googleapis.com/auth/${sendScope} https://www.googleapis.com/auth/gmail.readonly` });
    assert.equal((await readiness(x.ctx)).ready, true);
    const body = new URLSearchParams(x.calls[0].init.body);
    assert.equal(body.has("scope"), false);
    assert.equal(body.get("grant_type"), "refresh_token");
  }
});

test("one approved task produces only the fixed owner notification and a verified message ID", async () => {
  const x = setup();
  const result = await notify({ ...task, to: "attacker@example.com", from: "heiki.tonning@gmail.com", body: "replace the approved instruction" }, x.ctx);
  assert.deepEqual(result, { state: "sent", message_id: "message_1", rfc_message_id: rfcId });
  assert.equal(sends(x).length, 1);
  const raw = decodeRaw(x);
  assert.match(raw, /^From: Autokorvtostuk <autokorvtostuk@gmail\.com>\r\nTo: heiki\.tonning@gmail\.com\r\n/);
  assert.ok(raw.includes(`Subject: ${subject}\r\nMessage-ID: ${rfcId}\r\n`));
  assert.ok(raw.includes(`https://app.autokorvtostuk.ee/assistant/invoices/${taskId}#${task.token}`));
  assert.ok(raw.includes('"amount_cents":10500'));
  assert.ok(raw.includes('"recipient_email":"arved@example.com"'));
  assert.equal(raw.includes("attacker@example.com"), false);
  assert.equal(raw.includes("replace the approved instruction"), false);
  assert.equal(/\r\n(?:Cc|Bcc):/i.test(raw), false);
  assert.equal(JSON.stringify(result).includes(task.token), false);
});

test("invalid task identifiers, tokens, amount and recipient values cannot cause a mail send", async () => {
  for (const patch of [
    { id: "../other-task" },
    { token: "short" },
    { token: "x".repeat(43) + "\nBcc: other@example.com" },
    { amount_cents: 0 },
    { amount_cents: 105.5 },
    { amount_cents: Number.MAX_SAFE_INTEGER + 1 },
    { recipient_email: "arved@example.com\r\nBcc: other@example.com" },
    { payer_name: "" },
    { site: "" },
  ]) {
    const x = setup();
    assert.equal((await notify({ ...task, ...patch }, x.ctx)).state, "blocked");
    assert.equal(x.calls.length, 0);
    assert.equal(x.rpcCalls.length, 0);
  }
});

test("invoice fields are bounded JSON data and cannot add headers or replace the notification", async () => {
  const x = setup();
  const result = await notify({ ...task, site: "Näidis\r\nBcc: other@example.com", payer_name: "Näide\u202e OÜ" }, x.ctx);
  assert.equal(result.state, "sent");
  const raw = decodeRaw(x);
  assert.equal(raw.includes("\r\nBcc:"), false);
  assert.equal(raw.includes("\u202e"), false);
  assert.ok(raw.includes("serverisse salvestatud kinnitus"));
});

test("e-invoice notification keeps its approved destination without inventing an email recipient", async () => {
  const x = setup();
  const result = await notify({ ...task, delivery_method: "einvoice", recipient_email: null, recipient_code: "12345678" }, x.ctx);
  assert.equal(result.state, "sent");
  const raw = decodeRaw(x);
  assert.ok(raw.includes('"delivery_method":"einvoice"'));
  assert.ok(raw.includes('"recipient_code":"12345678"'));
  assert.equal(raw.includes("arved@example.com"), false);
});

test("a matching prior sent notification is reused rather than sending another", async () => {
  const x = setup({ search: { messages: [{ id: "already_sent" }] } });
  const result = await notify(task, x.ctx);
  assert.deepEqual(result, { state: "sent", message_id: "already_sent", rfc_message_id: rfcId });
  assert.equal(sends(x).length, 0);
  const search = x.calls.find(c => c.url.startsWith(gmail + "messages?"));
  assert.equal(new URL(search.url).searchParams.get("q"), `in:sent rfc822msgid:${rfcId.slice(1, -1)}`);
});

test("ambiguous prior message history cannot trigger another notification", async () => {
  for (const options of [
    { searchError: true },
    { search: {} },
    { search: { messages: [{ id: "one" }, { id: "two" }] } },
    { search: { messages: [{ id: "one" }], nextPageToken: "more" } },
    { search: { messages: [{ id: "one" }] }, message: message("one", { labelIds: ["DRAFT"] }) },
  ]) {
    const x = setup(options);
    const result = await notify(task, x.ctx);
    assert.equal(result.state, "unknown");
    assert.equal(sends(x).length, 0);
    assert.equal(result.message_id, undefined);
  }
});

test("network or unexpected send result remains unknown and does not expose a message ID", async () => {
  for (const options of [
    { sendError: true },
    { sendResponse: Response.json({ error: { message: "access-token" } }, { status: 503 }) },
    { sendResponse: Response.json({}) },
    { verifyError: true },
  ]) {
    const x = setup(options);
    const result = await notify(task, x.ctx);
    assert.equal(result.state, "unknown");
    assert.equal(sends(x).length, 1);
    assert.equal(result.message_id, undefined);
    assert.equal(JSON.stringify(result).includes("access-token"), false);
    assert.equal(JSON.stringify(result).includes("client-secret"), false);
  }
});

test("Google success is not accepted unless saved sender, recipient, subject and Message-ID match", async () => {
  for (const [name, value] of [
    ["From", "other@example.com"],
    ["To", "other@example.com"],
    ["To", `${destination}, other@example.com`],
    ["Subject", "Different task"],
    ["Message-ID", "<different@example.com>"],
    ["Cc", "other@example.com"],
  ]) {
    const record = message();
    record.payload.headers = record.payload.headers.filter(h => h.name !== name).concat({ name, value });
    const x = setup({ message: record });
    const result = await notify(task, x.ctx);
    assert.equal(result.state, "unknown");
    assert.equal(result.message_id, undefined);
    assert.equal(sends(x).length, 1);
  }
});

test("notification reconciliation is read-only and can confirm a previous success", async () => {
  const x = setup({ search: { messages: [{ id: "already_sent" }] } });
  assert.deepEqual(await reconcile(taskId, x.ctx), { state: "sent", message_id: "already_sent", rfc_message_id: rfcId });
  assert.equal(sends(x).length, 0);
  assert.equal(x.calls.filter(c => (c.init.method || "GET") === "POST").length, 1); // OAuth refresh only.
});

test("absence during reconciliation is reported without sending or claiming an invoice was sent", async () => {
  for (const search of [{ messages: [] }, { resultSizeEstimate: 0 }]) {
    const x = setup({ search });
    assert.deepEqual(await reconcile(taskId, x.ctx), { state: "absent", rfc_message_id: rfcId });
    assert.equal(sends(x).length, 0);
  }
});

test("all remote calls reject redirects so a credential cannot follow a new destination", async () => {
  const x = setup();
  await notify(task, x.ctx);
  assert.ok(x.calls.every(c => c.init.redirect === "error"));
  assert.ok(x.calls.every(c => c.init.signal));
});

test("OAuth rejection exposes its stage, HTTP status and allowlisted reason without the raw error description", async () => {
  const x = setup({ oauthResponse: Response.json({ error: "invalid_grant", error_description: "refresh-token client-secret private account detail" }, { status: 400 }) });
  const result = await readiness(x.ctx);
  assert.equal(result.ready, false);
  assert.equal(result.stage, "token");
  assert.equal(result.http_status, 400);
  assert.equal(result.reason, "invalid_grant");
  assert.match(result.error, /token/);
  assert.match(result.error, /HTTP 400/);
  assert.match(result.error, /invalid_grant/);
  for (const secret of ["refresh-token", "client-secret", "private account detail", "error_description"]) assert.equal(JSON.stringify(result).includes(secret), false);
});

test("profile authorization failure is distinct from OAuth refresh failure", async () => {
  const x = setup({ profileResponse: Response.json({ error: { code: 403, status: "PERMISSION_DENIED", message: "access-token private detail", errors: [{ reason: "insufficientPermissions", message: "access-token" }] } }, { status: 403 }) });
  const result = await readiness(x.ctx);
  assert.equal(result.ready, false);
  assert.equal(result.stage, "profile");
  assert.equal(result.http_status, 403);
  assert.equal(result.reason, "insufficientPermissions");
  assert.match(result.error, /profile/);
  assert.match(result.error, /HTTP 403/);
  assert.equal(JSON.stringify(result).includes("access-token"), false);
});

test("mailbox RPC failure and missing mailbox authorization identify the exact preflight stage", async () => {
  for (const options of [{ rpcError: true }, { refresh: null }]) {
    const x = setup(options);
    const result = await readiness(x.ctx);
    assert.equal(result.ready, false);
    assert.equal(result.stage, "mailbox_rpc");
    assert.equal(x.calls.length, 0);
    assert.equal(JSON.stringify(result).includes("private upstream"), false);
    assert.equal(JSON.stringify(result).includes("refresh-token"), false);
  }
});

test("token and profile network failures name only the safe stage and network category", async () => {
  for (const [options, stage, failure] of [
    [{ tokenError: new Error("refresh-token secret transport detail") }, "token", "network"],
    [{ profileError: new DOMException("access-token secret timeout detail", "TimeoutError") }, "profile", "timeout"],
  ]) {
    const x = setup(options);
    const result = await readiness(x.ctx);
    assert.equal(result.ready, false);
    assert.equal(result.stage, stage);
    assert.equal(result.failure, failure);
    assert.match(result.error, new RegExp(stage));
    assert.equal(JSON.stringify(result).includes("secret transport detail"), false);
    assert.equal(JSON.stringify(result).includes("secret timeout detail"), false);
    assert.equal(JSON.stringify(result).includes("access-token"), false);
  }
});

test("unknown and oversized Google errors cannot become diagnostic output", async () => {
  for (const oauthResponse of [
    Response.json({ error: "client-secret", error_description: "private detail" }, { status: 400 }),
    Response.json({ error: "invalid_grant", error_description: "private detail".repeat(8000) }, { status: 400 }),
  ]) {
    const x = setup({ oauthResponse });
    const result = await readiness(x.ctx);
    assert.equal(result.ready, false);
    assert.equal(result.stage, "token");
    assert.equal(result.http_status, 400);
    assert.equal(result.reason, undefined);
    assert.ok(result.error.length <= 500);
    assert.equal(JSON.stringify(result).includes("client-secret"), false);
    assert.equal(JSON.stringify(result).includes("private detail"), false);
  }
});
