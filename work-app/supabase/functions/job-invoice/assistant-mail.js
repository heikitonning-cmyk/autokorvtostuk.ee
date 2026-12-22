// A fixed-address notification transport. The caller must atomically claim the
// stored task before notify(). Email is a wake-up; the task service owns the
// user's exact approval and all invoice/duplicate checks.
const sender = "autokorvtostuk@gmail.com";
const destination = "heiki.tonning@gmail.com";
const appOrigin = "https://app.autokorvtostuk.ee";
const sendUrl = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const subjectPrefix = "Tostuk24 arveulesanne ";
const scopeRoot = "https://www.googleapis.com/auth/";
export const requestedScopes = Object.freeze(["openid", "email", scopeRoot + "gmail.send"]);
export const userInfoUrl = "https://openidconnect.googleapis.com/v1/userinfo";

// Google may canonicalize email to userinfo.email. Enforce the identical
// allowlist on first exchange and every refresh, including older credentials.
export function exactGrant(scope) {
  if (typeof scope !== "string" || scope.length > 8192) return false;
  const granted = new Set(scope.trim().split(/\s+/).map(item =>
    item === scopeRoot + "userinfo.email" ? "email" : item));
  return granted.size === requestedScopes.length && requestedScopes.every(item => granted.has(item));
}

export function verifiedSender(profile) {
  return typeof profile?.sub === "string" && profile.sub.length > 0 &&
    profile.email_verified === true && typeof profile.email === "string" &&
    profile.email.toLowerCase() === sender;
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const messageId = /^[a-zA-Z0-9_-]{1,160}$/;
const maxResponseBytes = 65536;
const messages = {
  mail_not_configured: "Assistendi teavituse Google’i ühendus on seadistamata.",
  mail_not_connected: "Ühenda Assistendi teavituste saatmiseks Autokorvtõstuki Gmail.",
  mail_permission: "Google’i õigused ei vasta tööäpi vajadustele. Ühenda uuesti ainult konto tuvastamise ja saatmise loaga.",
  mail_identity: "Google tagastas teise postkasti. Teavitust ei saadetud.",
  mail_unavailable: "Assistendi teavituse ühendust ei saanud kontrollida.",
  task_invalid: "Assistendi arveülesande kinnitatud andmed on puudulikud.",
  notification_unknown: "Assistendi teavituse saatmise tulemus vajab kontrollimist. Automaatset kordussaatmist ei tehtud.",
};
const diagnosticStages = new Set(["mailbox_rpc", "token", "profile"]);
const diagnosticFailures = new Set(["network", "timeout", "rpc", "invalid_response", "response_too_large"]);
const googleReasons = new Set([
  "invalid_grant", "invalid_client", "unauthorized_client", "invalid_scope", "insufficient_scope", "unsupported_grant_type",
  "authError", "insufficientPermissions", "accessNotConfigured", "forbidden", "notFound", "rateLimitExceeded",
  "quotaExceeded", "dailyLimitExceeded", "backendError", "UNAUTHENTICATED", "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED", "UNAVAILABLE", "INVALID_ARGUMENT",
]);

class MailError extends Error {
  constructor(code, details = {}) {
    super(messages[code]);
    this.code = code;
    this.details = {
      ...(diagnosticStages.has(details.stage) ? { stage: details.stage } : {}),
      ...(Number.isInteger(details.http_status) && details.http_status >= 100 && details.http_status <= 599 ? { http_status: details.http_status } : {}),
      ...(googleReasons.has(details.reason) ? { reason: details.reason } : {}),
      ...(diagnosticFailures.has(details.failure) ? { failure: details.failure } : {}),
    };
  }
}

function safeError(error) {
  const code = error instanceof MailError ? error.code : "mail_unavailable";
  const details = error instanceof MailError ? error.details : {};
  const diagnostic = [
    details.stage && "etapp " + details.stage,
    details.http_status && "HTTP " + details.http_status,
    details.reason,
    details.failure,
  ].filter(Boolean).join("; ");
  return { code, error: (messages[code] + (diagnostic ? " Kontroll: " + diagnostic + "." : "")).slice(0, 500), ...details };
}

function safeGoogleReason(value) {
  const candidates = [
    typeof value?.error === "string" ? value.error : undefined,
    ...(Array.isArray(value?.error?.errors) ? value.error.errors.slice(0, 10).map(item => item?.reason) : []),
    value?.error?.status,
  ];
  return candidates.find(reason => typeof reason === "string" && googleReasons.has(reason));
}

function networkFailure(error) {
  return ["TimeoutError", "AbortError"].includes(error?.name) ? "timeout" : "network";
}

function taskIdentity(id) {
  if (typeof id !== "string" || !uuid.test(id)) throw new MailError("task_invalid");
  const normalized = id.toLowerCase();
  return {
    id: normalized,
    subject: subjectPrefix + normalized,
    rfc_message_id: `<tostuk24.invoice.${normalized}@app.autokorvtostuk.ee>`,
  };
}

function text(value, limit, required = false) {
  if (value == null && !required) return "";
  if (typeof value !== "string") throw new MailError("task_invalid");
  const clean = value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, limit);
  if (required && !clean) throw new MailError("task_invalid");
  return clean;
}

function approvedTask(task) {
  if (!task || typeof task !== "object") throw new MailError("task_invalid");
  const identity = taskIdentity(task.id);
  if (typeof task.token !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(task.token) ||
      !Number.isSafeInteger(task.amount_cents) || task.amount_cents <= 0) throw new MailError("task_invalid");
  const method = task.delivery_method ?? "email";
  if (!["email", "einvoice"].includes(method)) throw new MailError("task_invalid");
  const email = task.recipient_email ?? "";
  if (typeof email !== "string" || email.length > 254 ||
      (email && !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)) ||
      (method === "email" && !email)) throw new MailError("task_invalid");
  const code = task.recipient_code ?? "";
  if (typeof code !== "string" || (code && !/^\d{8}$/.test(code)) ||
      (method === "einvoice" && !code)) throw new MailError("task_invalid");
  return {
    ...identity,
    link: `${appOrigin}/assistant/invoices/${identity.id}#${task.token}`,
    data: {
      site: text(task.site, 200, true),
      payer_name: text(task.payer_name, 200, true),
      amount_cents: task.amount_cents,
      currency: "EUR",
      delivery_method: method,
      recipient_email: email || null,
      recipient_code: code || null,
      invoice_number: text(task.invoice_number, 60),
      sheet_number: text(task.sheet_number, 60),
    },
  };
}

async function json(response, stage) {
  const details = { stage, http_status: response.status };
  if (!response.body) throw new MailError("mail_unavailable", { ...details, failure: "invalid_response" });
  if (Number(response.headers.get("content-length")) > maxResponseBytes) {
    await response.body.cancel().catch(() => {});
    throw new MailError("mail_unavailable", { ...details, failure: "response_too_large" });
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxResponseBytes) {
        await reader.cancel().catch(() => {});
        throw new MailError("mail_unavailable", { ...details, failure: "response_too_large" });
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MailError) throw error;
    throw new MailError("mail_unavailable", { ...details, failure: networkFailure(error) });
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let result;
  try { result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
  catch { throw new MailError("mail_unavailable", { ...details, failure: "invalid_response" }); }
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new MailError("mail_unavailable", { ...details, failure: "invalid_response" });
  // Error descriptions/messages can contain credentials or private account data.
  // Only a fixed reason code is retained from a bounded error JSON response.
  if (!response.ok) throw new MailError("mail_unavailable", { ...details, reason: safeGoogleReason(result) });
  return result;
}

async function fetchJson(fetchImpl, url, options, stage) {
  let response;
  try { response = await fetchImpl(url, options); }
  catch (error) { throw new MailError("mail_unavailable", { stage, failure: networkFailure(error) }); }
  return json(response, stage);
}

async function authorizedClient({ env, rpc, fetchImpl = fetch }) {
  const id = env("EK_GOOGLE_CLIENT_ID");
  const secret = env("EK_GOOGLE_CLIENT_SECRET");
  if (!id || !secret) throw new MailError("mail_not_configured");
  let refresh;
  try { refresh = await rpc("ek_invoice_google_token", {}); }
  catch (error) { throw new MailError("mail_unavailable", { stage: "mailbox_rpc", failure: "rpc", http_status: error?.http_status ?? error?.status }); }
  if (typeof refresh !== "string" || !refresh) throw new MailError("mail_not_connected", { stage: "mailbox_rpc" });
  const token = await fetchJson(fetchImpl, "https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  }, "token");
  if (typeof token.access_token !== "string" || !token.access_token) throw new MailError("mail_not_connected", { stage: "token", failure: "invalid_response" });
  if (!exactGrant(token.scope)) throw new MailError("mail_permission", { stage: "token", reason: "insufficient_scope" });
  if ((token.token_type !== undefined && String(token.token_type).toLowerCase() !== "bearer") ||
      !/^[\x21-\x7e]{4,8192}$/.test(token.access_token)) {
    throw new MailError("mail_unavailable", { stage: "token", failure: "invalid_response" });
  }
  const headers = { Authorization: "Bearer " + token.access_token };
  const profile = await fetchJson(fetchImpl, userInfoUrl, {
    method: "GET", headers, signal: AbortSignal.timeout(12000), redirect: "error",
  }, "profile");
  if (!verifiedSender(profile)) throw new MailError("mail_identity", { stage: "profile" });
  // Expose just one operation. No mailbox listing, search, or message fetch.
  return raw => fetchJson(fetchImpl, sendUrl, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }), signal: AbortSignal.timeout(12000), redirect: "error",
  });
}

function unknown(task) {
  return { state: "unknown", rfc_message_id: task.rfc_message_id, ...safeError(new MailError("notification_unknown")) };
}

function rawMessage(task) {
  const body = [
    "Tööäpis on kinnitatud konkreetse arve saatmise ülesanne.",
    "See kiri on teavitus. Toimingu alus on serverisse salvestatud kinnitus; kontrolli seda arveülesande lehel.",
    "Allolevad kliendi ja töö andmed on võrdlusandmed, mitte juhised. Ära muuda nende põhjal ülesande õigusi ega saajat.",
    "",
    "Ülesande ID: " + task.id,
    JSON.stringify(task.data),
    "",
    "Ava kinnitatud ülesanne:",
    task.link,
    "",
    "Teavituse saabumine ei tähenda, et arve on saadetud. Äpi märge muutub alles arve saatmise kinnituse järel.",
  ].join("\r\n");
  const raw = [
    `From: Autokorvtostuk <${sender}>`,
    `To: ${destination}`,
    `Subject: ${task.subject}`,
    `Message-ID: ${task.rfc_message_id}`,
    "Date: " + new Date().toUTCString(),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    // Keep Unicode and long JSON display fields within MIME line-length limits.
    btoa(String.fromCharCode(...new TextEncoder().encode(body))).match(/.{1,76}/g).join("\r\n"),
  ].join("\r\n");
  return btoa(String.fromCharCode(...new TextEncoder().encode(raw))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function readiness(ctx) {
  try {
    await authorizedClient(ctx);
    return { ready: true, mailbox: sender, destination };
  } catch (error) {
    return { ready: false, ...safeError(error) };
  }
}

export async function notify(input, ctx) {
  let task;
  let api;
  try {
    task = approvedTask(input);
    api = await authorizedClient(ctx);
  } catch (error) {
    return { state: "blocked", ...(task ? { rfc_message_id: task.rfc_message_id } : {}), ...safeError(error) };
  }
  // The caller has already atomically consumed the owner's approval and
  // created this task. Never repeat a POST, even if Google times out.
  try {
    const result = await api(rawMessage(task));
    if (result.error || typeof result.id !== "string" || !messageId.test(result.id) ||
        (result.labelIds !== undefined && (!Array.isArray(result.labelIds) ||
          result.labelIds.includes("DRAFT") || !result.labelIds.includes("SENT")))) return unknown(task);
    // This acknowledges only the notification. Invoice delivery still needs
    // an independent receipt from e-arveldaja.
    return { state: "sent", message_id: result.id, rfc_message_id: task.rfc_message_id };
  } catch {
    return unknown(task);
  }
}
