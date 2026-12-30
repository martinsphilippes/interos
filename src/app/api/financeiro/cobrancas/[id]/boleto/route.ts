import { requireApiPermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import { getById } from "@/server/db";
import { COLLECTIONS, type Billing } from "@/domain/types";
import { canSeeFinanceValues, clientInBillingScope, contractAccessById } from "@/server/finance/access";
import { billingBoletoPdf } from "@/server/finance/boleto-pdf";

/**
 * PDF do boleto emitido pelo INTEROS no Bradesco (2b-2d-1): gerado na hora a partir da cobrança (nunca guardado), só
 * da cobrança em aberto com o boleto do banco conferido de novo. Mesmo acesso do boleto na tela (seção "Boleto / PIX da
 * cobrança" + escopo do contrato) e exige ver os valores (o boleto mostra o valor). ?download=1 baixa o arquivo.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.cobrancas.boleto.ver");
  if (user instanceof Response) return user;
  if (!canSeeFinanceValues(user)) return Response.json({ ok: false, error: "O boleto mostra o valor da cobrança: exige «Visualizar valores»." }, { status: 403 });
  const { id } = await params;
  const billing = await getById<Billing>(COLLECTIONS.billing, id);
  if (!billing) return Response.json({ ok: false, error: "Cobrança não encontrada." }, { status: 404 });
  const access = billing.contractId ? await contractAccessById(user, billing.contractId, "financeiro.cobrancas") : (await clientInBillingScope(user, billing.clientId)) ? "ok" : "denied";
  if (access === "missing") return Response.json({ ok: false, error: "Contrato da cobrança não encontrado." }, { status: 404 });
  if (access === "denied") return Response.json({ ok: false, error: "Sem acesso a esta cobrança." }, { status: 403 });
  try {
    const file = await billingBoletoPdf(billing);
    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(new Uint8Array(file.buffer), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${download ? "attachment" : "inline"}; filename="${file.fileName}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof BusinessError) return Response.json({ ok: false, error: error.message }, { status: 409 });
    throw error;
  }
}
