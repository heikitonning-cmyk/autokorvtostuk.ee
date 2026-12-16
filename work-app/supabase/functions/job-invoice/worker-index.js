import {finance,FinanceError} from './finance.js';
import {createAssistantWorker} from './worker-handler.js';
Deno.serve(createAssistantWorker({env:name=>Deno.env.get(name),finance,FinanceError}));
