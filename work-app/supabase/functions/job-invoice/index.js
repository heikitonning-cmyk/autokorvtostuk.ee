import { finance, FinanceError } from "./finance.js";
import { createInvoiceHandler } from "./handler.js";

Deno.serve(createInvoiceHandler({
  env: name => Deno.env.get(name),
  finance,
  FinanceError,
}));
