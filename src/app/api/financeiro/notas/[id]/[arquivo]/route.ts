import { can, PermissionError, requireApiPermission } from "@/server/auth/session";
import { isUserFacingError } from "@/server/auth/errors";
import { assertBillingAccess } from "@/server/finance/access";
import { getInvoice, getInvoiceFile } from "@/server/finance/invoices";
import { fileDenied, fileProblem } from "@/server/files/http";

/** PDF ou XML da nota fiscal (guardado no INTEROS). Mesmo escopo da cobrança da nota. `?download=1` baixa. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; arquivo: string }> }) {
  const user = await requireApiPermission("financeiro.faturamento.arquivos.baixar");
  if (user instanceof Response) return fileDenied(request, user);
  // O documento traz o valor da nota: mesma regra de ver valores das telas.
  if (!can(user, "financeiro.valores.ver")) return fileProblem(request, 403, "Baixar a nota exige ver os valores.");
  const { id, arquivo } = await params;
  if (arquivo !== "pdf" && arquivo !== "xml") return fileProblem(request, 404, "Arquivo inválido.");
  try {
    const invoice = await getInvoice(id);
    if (!invoice) return fileProblem(request, 404, "Nota não encontrada.");
    await assertBillingAccess(user, invoice.billingId, "financeiro.faturamento");
    const file = await getInvoiceFile(invoice, arquivo);
    if (!file)
      return fileProblem(request, 404, `Esta nota não tem ${arquivo.toUpperCase()} anexado.`);
    const download = new URL(request.url).searchParams.get("download") === "1" || arquivo === "xml";
    return new Response(new Uint8Array(Buffer.from(file.contentBase64, "base64")), {
      headers: {
        "content-type": file.mimeType,
        "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (isUserFacingError(error)) return Response.json({ ok: false, error: error.message }, { status: error instanceof PermissionError ? 403 : 404 });
    throw error;
  }
}
