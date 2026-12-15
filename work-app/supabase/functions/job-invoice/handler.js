const owner = "7a526b14-5852-422c-8dcf-14afbc726fb1";
const allowedOrigin = "https://app.autokorvtostuk.ee";
const operations = new Set(["fin_capabilities", "fin_preview", "fin_send", "fin_enqueue", "fin_assistant_status", "fin_assistant_capabilities"]);
const inputFields = ["op", "job_id", "destination", "confirm", "id", "rev", "token", "version", "sheet_id"];
const rpcOperations = {
  ek_dispatch: new Set(["view", "claim", "finish"]),
  ek_finance: new Set(["save", "prepare"]),
  ek_invoice_assistant: new Set(["settings", "status", "enqueue", "notified", "notify_failed"]),
};
const maxBodyBytes = 8192;

class InputError extends Error {
  constructor(status) {
    super("Invalid request body");
    this.status = status;
  }
}

async function readInput(req) {
  if (Number(req.headers.get("content-length")) > maxBodyBytes) throw new InputError(413);
  if (!req.body) throw new InputError(400);
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel().catch(() => {});
        throw new InputError(413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError(400);
    return Object.fromEntries(inputFields.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
  } finally {
    reader.releaseLock();
  }
}

// This endpoint uses the same owner-manager session as the work app. It has no
// AI, mailbox, scheduler or general accounting entrypoints.
export function createInvoiceHandler({ env, finance, FinanceError, assistant, AssistantError, fetchImpl = fetch }) {
  const request = async (url, options) => {
    const response = await fetchImpl(url, { ...options, redirect:'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error("Upstream request failed");
    return response.json();
  };

  return async req => {
    const origin = req.headers.get("origin");
    const headers = { "Cache-Control": "no-store", Vary: "Origin" };
    if (origin === allowedOrigin) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Headers"] = "authorization, apikey, x-client-info, content-type";
      headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    }
    const reply = (data, status = 200) => Response.json(data, { status, headers });
    if (origin && origin !== allowedOrigin) return reply({ error: "Ligipääs keelatud." }, 403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return reply({ error: "Lubamatu meetod." }, 405);

    const auth = req.headers.get("authorization");
    if (!/^Bearer \S+$/.test(auth || "")) return reply({ error: "Logi uuesti sisse." }, 401);

    let input;
    try {
      input = await readInput(req);
    } catch (error) {
      const status = error instanceof InputError ? error.status : 400;
      return reply({ error: status === 413 ? "Sisend on liiga pikk." : "Kontrolli sisendit." }, status);
    }
    if (!operations.has(input.op)) return reply({ error: "Lubamatu arveldustoiming." }, 400);
    if (["fin_send", "fin_enqueue"].includes(input.op) && input.confirm !== true) return reply({ error: "Kinnita konkreetne eelvaade." }, 400);

    const root = env("SUPABASE_URL");
    const anonKey = env("SUPABASE_ANON_KEY");
    let user;
    try {
      user = await request(root + "/auth/v1/user", {
        headers: { Authorization: auth, apikey: anonKey },
      });
    } catch {
      return reply({ error: "Logi uuesti sisse." }, 401);
    }
    if (user?.id !== owner || user.is_anonymous === true) return reply({ error: "Ligipääs keelatud." }, 403);

    try {
      const profile = await request(root + "/rest/v1/users?id=eq." + owner + "&select=active,role", {
        headers: { Authorization: auth, apikey: anonKey },
      });
      if (!Array.isArray(profile) || profile.length !== 1 || profile[0]?.active !== true || profile[0]?.role !== "manager") {
        return reply({ error: "Puudub juhataja õigus." }, 403);
      }
      const rpc = (name, args) => {
        const mailboxRead=name==="ek_ai_google_mailbox"&&args?.p_mailbox==="autokorvtostuk@gmail.com"&&Object.keys(args).length===1;
        if (!mailboxRead&&(!Object.hasOwn(rpcOperations, name) || !rpcOperations[name].has(args?.p_op))) throw new Error("RPC is not an invoice operation");
        const key = env("SUPABASE_SERVICE_ROLE_KEY");
        if (!key) throw new Error("Missing service configuration");
        return request(root + "/rest/v1/rpc/" + name, {
          method: "POST",
          headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
          body: JSON.stringify(args),
        });
      };
      const context={env,rpc,actor:user.id,aiReady:false,finance,FinanceError};
      if(input.op==="fin_enqueue"||input.op.startsWith("fin_assistant_")){
        if(!assistant)throw new Error("Assistant service missing");
        return reply(await assistant(input,context));
      }
      if(assistant&&["fin_preview","fin_send"].includes(input.op)){
        const current=await assistant({op:"fin_assistant_status",job_id:input.job_id},context);
        if(current.receipt||current.task&&["queued","running","unknown","completed"].includes(current.task.state))return reply(current);
      }
      return reply(await finance(input,context));
    } catch (error) {
      if ((FinanceError && error instanceof FinanceError || AssistantError && error instanceof AssistantError) && typeof error.message === "string") {
        return reply({ error: error.message.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 500) || "Kontrolli arve andmeid." }, 409);
      }
      return reply({ error: "Toimingut ei saanud kinnitada. Kontrolli enne uut katset arve olekut e-arveldajas." }, 503);
    }
  };
}
