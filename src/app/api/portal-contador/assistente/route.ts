import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { askAssistant } from "@/server/accountant-portal/assistant-http";

/** A resposta leva até 150 s; o resto é folga para ler o arquivo e gravar. */
export const maxDuration = 200;

/** Pergunta ao assistente: formulário com `dados` (JSON) e `arquivo`; a resposta sai em linhas JSON, conforme é escrita. */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.assistente.perguntar");
  return ctx instanceof Response ? ctx : askAssistant(ctx, request);
}
