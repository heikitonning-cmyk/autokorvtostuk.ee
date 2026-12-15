import { readiness } from "./assistant-mail.js";

const mailbox = "autokorvtostuk@gmail.com";
const redirectUri = "https://app.autokorvtostuk.ee/api/invoice-assistant/google/callback";
const scopeRoot = "https://www.googleapis.com/auth/";
const requestedScopes = Object.freeze([scopeRoot + "gmail.send", scopeRoot + "gmail.readonly"]);
const maxResponseBytes = 65536;
const credential = /^[\x21-\x7e]{4,8192}$/;
const messages = {
  google_configuration: "Tööäpi Google’i ühenduse klient on seadistamata.",
  google_input: "Google’i kinnituskood või turvakontroll puudub või on vigane. Alusta ühendamist tööäpist uuesti.",
  google_exchange: "Google’i ühendust ei saanud kinnitada. Alusta vajadusel ühendamist tööäpist uuesti.",
  google_scope: "Google ei andnud teavituste saatmiseks ja järelkontrolliks vajalikku Gmaili luba.",
  google_identity: "Vali Google’i kinnituses Autokorvtõstuki konto autokorvtostuk@gmail.com.",
  google_refresh: "Google ei väljastanud uut taustatöö volitust. Alusta ühendamist tööäpist uuesti.",
  google_storage: "Google’i ühenduse salvestamist ei saanud kinnitada. Kontrolli ühenduse olekut tööäpis.",
};
const stages = new Set(["configuration", "token", "profile", "storage"]);
const failures = new Set(["network", "timeout", "invalid_response", "response_too_large", "rpc"]);
const reasons = new Set([
  "invalid_grant", "invalid_client", "unauthorized_client", "invalid_scope", "insufficient_scope",
  "unsupported_grant_type", "redirect_uri_mismatch", "access_denied", "admin_policy_enforced",
  "authError", "insufficientPermissions", "accessNotConfigured", "forbidden", "notFound",
  "rateLimitExceeded", "quotaExceeded", "dailyLimitExceeded", "backendError",
  "UNAUTHENTICATED", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "INVALID_ARGUMENT",
]);

export class GoogleConnectionError extends Error {
  constructor(code, details = {}, status = 409) {
    const safeCode = Object.hasOwn(messages, code) ? code : "google_exchange";
    const safe = {
      ...(stages.has(details.stage) ? { stage: details.stage } : {}),
      ...(Number.isInteger(details.http_status) && details.http_status >= 100 && details.http_status <= 599 ? { http_status: details.http_status } : {}),
      ...(reasons.has(details.reason) ? { reason: details.reason } : {}),
      ...(failures.has(details.failure) ? { failure: details.failure } : {}),
    };
    const diagnostic = [safe.stage && "etapp " + safe.stage, safe.http_status && "HTTP " + safe.http_status, safe.reason, safe.failure].filter(Boolean).join("; ");
    super((messages[safeCode] + (diagnostic ? " Kontroll: " + diagnostic + "." : "")).slice(0, 500));
    this.name = "GoogleConnectionError";
    this.code = safeCode;
    this.details = safe;
    this.status = [400, 409, 503].includes(status) ? status : 503;
  }
}

function client(env) {
  const id = env("EK_GOOGLE_CLIENT_ID");
  const secret = env("EK_GOOGLE_CLIENT_SECRET");
  if (typeof id !== "string" || !id || id.length > 1024 || /\s/.test(id) || typeof secret !== "string" || !secret) {
    throw new GoogleConnectionError("google_configuration", { stage: "configuration" }, 503);
  }
  return { id, secret };
}

function safeReason(data) {
  return [
    typeof data?.error === "string" ? data.error : undefined,
    ...(Array.isArray(data?.error?.errors) ? data.error.errors.slice(0, 10).map(item => item?.reason) : []),
    data?.error?.status,
  ].find(value => typeof value === "string" && reasons.has(value));
}

const networkFailure = error => ["AbortError", "TimeoutError"].includes(error?.name) ? "timeout" : "network";

async function request(fetchImpl, url, init, stage) {
  let response;
  try { response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(12000) }); }
  catch (error) { throw new GoogleConnectionError("google_exchange", { stage, failure: networkFailure(error) }, 503); }
  const details = { stage, http_status: response.status };
  if (!response.body) throw new GoogleConnectionError("google_exchange", { ...details, failure: "invalid_response" }, 503);
  if (Number(response.headers.get("content-length")) > maxResponseBytes) {
    await response.body.cancel().catch(() => {});
    throw new GoogleConnectionError("google_exchange", { ...details, failure: "response_too_large" }, 503);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) {
        await reader.cancel().catch(() => {});
        throw new GoogleConnectionError("google_exchange", { ...details, failure: "response_too_large" }, 503);
      }
      try { raw += decoder.decode(value, { stream: true }); }
      catch { throw new GoogleConnectionError("google_exchange", { ...details, failure: "invalid_response" }, 503); }
    }
    try { raw += decoder.decode(); }
    catch { throw new GoogleConnectionError("google_exchange", { ...details, failure: "invalid_response" }, 503); }
  } catch (error) {
    if (error instanceof GoogleConnectionError) throw error;
    throw new GoogleConnectionError("google_exchange", { ...details, failure: networkFailure(error) }, 503);
  } finally { reader.releaseLock(); }
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new GoogleConnectionError("google_exchange", { ...details, failure: "invalid_response" }, 503); }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new GoogleConnectionError("google_exchange", { ...details, failure: "invalid_response" }, 503);
  }
  if (!response.ok) throw new GoogleConnectionError("google_exchange", { ...details, reason: safeReason(data) }, response.status >= 500 ? 503 : 409);
  return data;
}

// The owner-authenticated work-app callback validates its short-lived HttpOnly
// state/PKCE cookie and consumes it before this one-shot exchange. This module
// accepts no browser-provided account, client, scope, return URL or refresh token.
export async function googleConnection(input, { env, rpc, fetchImpl = fetch }) {
  if (input.op === "fin_google_config") {
    const { id } = client(env);
    return { client_id: id, redirect_uri: redirectUri, mailbox, scopes: [...requestedScopes] };
  }
  if (input.op === "fin_google_status") {
    const result = await readiness({ env, rpc, fetchImpl });
    return { ready: result.ready === true, ...(result.ready ? {} : { error: result.error }) };
  }
  if (input.op !== "fin_google_connect" || typeof input.code !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(input.code) ||
      typeof input.verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier)) {
    throw new GoogleConnectionError("google_input", {}, 400);
  }
  const { id, secret } = client(env);
  const token = await request(fetchImpl, "https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: id, client_secret: secret, code: input.code, code_verifier: input.verifier,
      redirect_uri: redirectUri, grant_type: "authorization_code" }),
  }, "token");
  if (typeof token.access_token !== "string" || !credential.test(token.access_token) ||
      (token.token_type !== undefined && String(token.token_type).toLowerCase() !== "bearer")) {
    throw new GoogleConnectionError("google_exchange", { stage: "token", failure: "invalid_response" });
  }
  if (typeof token.refresh_token !== "string" || !credential.test(token.refresh_token)) {
    throw new GoogleConnectionError("google_refresh", { stage: "token" });
  }
  const scopes = new Set(typeof token.scope === "string" && token.scope.length <= 8192 ? token.scope.split(/\s+/) : []);
  const full = scopes.has("https://mail.google.com/") || scopes.has(scopeRoot + "gmail.modify");
  if (!full && !requestedScopes.every(scope => scopes.has(scope))) {
    throw new GoogleConnectionError("google_scope", { stage: "token", reason: "insufficient_scope" });
  }
  const profile = await request(fetchImpl, "https://gmail.googleapis.com/gmail/v1/users/me/profile", {
    method: "GET", headers: { Authorization: "Bearer " + token.access_token },
  }, "profile");
  if (typeof profile.emailAddress !== "string" || profile.emailAddress.toLowerCase() !== mailbox) {
    throw new GoogleConnectionError("google_identity", { stage: "profile" });
  }
  let stored;
  try { stored = await rpc("ek_invoice_google_token", { p_refresh: token.refresh_token }); }
  catch { throw new GoogleConnectionError("google_storage", { stage: "storage", failure: "rpc" }, 503); }
  if (stored !== "saved") throw new GoogleConnectionError("google_storage", { stage: "storage", failure: "invalid_response" }, 503);
  return { connected: true, mailbox };
}
