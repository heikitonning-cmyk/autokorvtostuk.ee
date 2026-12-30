import { finance, FinanceError } from "./finance.js";
import { createInvoiceHandler } from "./handler.js";
import { createAssistantOperations, AssistantError } from "./assistant.js";
import { googleConnection, GoogleConnectionError } from "./google-connection.js";

Deno.serve(createInvoiceHandler({
  env: name => Deno.env.get(name),
  finance,
  FinanceError,
  assistant:createAssistantOperations(),
  AssistantError,
  googleConnection,
  GoogleConnectionError,
}));
