import { requireApiPermission } from "@/server/auth/session";
import { canSeeContractValues, contractAccessById } from "@/server/finance/access";
import { contractDocumentData, contractDocx, contractPdf } from "@/server/finance/contract-document";
import { isPriorContract } from "@/domain/contract-term";
import { fileDenied, fileProblem } from "@/server/files/http";

/**
 * Documento do contrato para assinatura: ?formato=pdf (gerado pelo INTEROS) ou ?formato=docx (modelo Word preenchido).
 * Mesmo acesso da página do documento (seção + escopo do contrato) e exige ver os valores (o arquivo vai ao cliente).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.contratos.documentos.ver");
  if (user instanceof Response) return fileDenied(request, user);
  const { id } = await params;
  const access = await contractAccessById(user, id);
  if (access === "missing") return fileProblem(request, 404, "Contrato não encontrado.");
  if (access === "denied") return fileProblem(request, 403, "Sem acesso a este contrato.");
  if (!canSeeContractValues(user)) return fileProblem(request, 403, "Baixar o documento exige ver os valores do contrato.");
  const data = await contractDocumentData(id);
  if (!data) return fileProblem(request, 404, "Contrato não encontrado.");
  if (isPriorContract(data.contract)) return fileProblem(request, 404, "Contrato anterior ao INTEROS: o documento assinado não foi gerado aqui.");
  const sp = new URL(request.url).searchParams;
  const format = sp.get("formato") === "docx" ? "docx" : "pdf";
  const file = format === "docx" ? await contractDocx(data) : await contractPdf(data);
  if (!file) return fileProblem(request, 404, "O modelo deste contrato não é um Word.");
  return new Response(new Uint8Array(file.buffer), {
    headers: {
      "content-type": format === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf",
      "content-disposition": `${sp.get("download") === "1" || format === "docx" ? "attachment" : "inline"}; filename="${file.fileName}"`,
      "cache-control": "private, no-store",
    },
  });
}
