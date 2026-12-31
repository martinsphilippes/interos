import { requireApiPermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import { canSeeFinanceValues, contractAccessById } from "@/server/finance/access";
import { carnePdf } from "@/server/finance/carne";
import { fileDenied, fileProblem } from "@/server/files/http";

/**
 * PDF do carnê (?carne=<id>): capa e boletos a pagar, 3 por folha, gerado na hora. Mesmo acesso do PDF do boleto (seção
 * "Boleto / PIX da cobrança" + escopo do contrato) e exige ver os valores.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.cobrancas.boleto.ver");
  if (user instanceof Response) return fileDenied(request, user);
  if (!canSeeFinanceValues(user)) return fileProblem(request, 403, "O carnê mostra os valores: exige «Visualizar valores».");
  const { id } = await params;
  const access = await contractAccessById(user, id, "financeiro.cobrancas");
  if (access === "missing") return fileProblem(request, 404, "Contrato não encontrado.");
  if (access === "denied") return fileProblem(request, 403, "Sem acesso a este contrato.");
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
    if (error instanceof BusinessError) return fileProblem(request, 409, error.message);
    throw error;
  }
}
