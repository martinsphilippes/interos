import { requireApiPermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import { canSeeFinanceValues, contractAccessById } from "@/server/finance/access";
import { carnePdf } from "@/server/finance/carne";

/**
 * PDF do carnê (?carne=<id>): capa e boletos a pagar, 3 por folha, gerado na hora. Mesmo acesso do PDF do boleto (seção
 * "Boleto / PIX da cobrança" + escopo do contrato) e exige ver os valores.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.cobrancas.boleto.ver");
  if (user instanceof Response) return user;
  if (!canSeeFinanceValues(user)) return Response.json({ ok: false, error: "O carnê mostra os valores: exige «Visualizar valores»." }, { status: 403 });
  const { id } = await params;
  const access = await contractAccessById(user, id, "financeiro.cobrancas");
  if (access === "missing") return Response.json({ ok: false, error: "Contrato não encontrado." }, { status: 404 });
  if (access === "denied") return Response.json({ ok: false, error: "Sem acesso a este contrato." }, { status: 403 });
  const query = new URL(request.url).searchParams;
  try {
    const file = await carnePdf(id, query.get("carne") ?? "");
    return new Response(new Uint8Array(file.buffer), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${query.get("download") === "1" ? "attachment" : "inline"}; filename="${file.fileName}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof BusinessError) return Response.json({ ok: false, error: error.message }, { status: 409 });
    throw error;
  }
}
