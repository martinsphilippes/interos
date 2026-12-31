import { requireApiPermission } from "@/server/auth/session";
import { getActiveClientDocumentFile } from "@/server/clients/documents";
import { getById } from "@/server/db";
import { storedFileHeaders } from "@/server/files/http";
import { streamFile } from "@/server/files/store";
import { canSeeContractValues, contractAccessById } from "@/server/finance/access";
import { contractSignedFileId, getSignedFile, storeContractSignedFile } from "@/server/finance/signature-webhook";
import { COLLECTIONS, type Contract, type SignedFile } from "@/domain/types";
import { fileDenied, fileProblem } from "@/server/files/http";

/** O arquivo anexado vai em stream (até 50 MB): em conexão lenta passa de 1 minuto. */
export const maxDuration = 300;

/**
 * Arquivo assinado do contrato: o anexado em «Já assinado fora» ou o PDF (devolvido pela Clicksign e guardado no INTEROS). Se ainda não foi guardado, busca na
 * Clicksign na hora e guarda. Mesmo acesso do documento do contrato (seção + escopo + ver os valores).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.contratos.documentos.ver");
  if (user instanceof Response) return fileDenied(request, user);
  const { id } = await params;
  const access = await contractAccessById(user, id);
  if (access === "missing") return fileProblem(request, 404, "Contrato não encontrado.");
  if (access === "denied") return fileProblem(request, 403, "Sem acesso a este contrato.");
  if (!canSeeContractValues(user)) return fileProblem(request, 403, "Baixar o documento exige ver os valores do contrato.");
  const contract = await getById<Contract>(COLLECTIONS.contracts, id);
  if (!contract) return fileProblem(request, 404, "Contrato não encontrado.");
  if (contract.signedOutside) {
    const attached = await getActiveClientDocumentFile(contract.clientId, contract.signedOutside.fileId);
    if (!attached) return fileProblem(request, 404, "O arquivo assinado não está mais disponível.");
    return new Response(streamFile(attached), { headers: storedFileHeaders(attached, new URL(request.url).searchParams.get("download") === "1") });
  }
  let file = await getSignedFile(contractSignedFileId(contract));
  if (!file && contract.signatureProvider === "clicksign" && contract.signedAt) {
    if (await storeContractSignedFile(contract)) file = await getSignedFile(contractSignedFileId(contract));
  }
  if (!file) return fileProblem(request, 404, "O PDF assinado ainda não está disponível. Tente de novo em alguns minutos.");
  return signedFileResponse(file, new URL(request.url).searchParams.get("download") === "1");
}

function signedFileResponse(file: SignedFile, download: boolean): Response {
  return new Response(new Uint8Array(Buffer.from(file.contentBase64, "base64")), {
    headers: {
      "content-type": file.mimeType || "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "cache-control": "private, no-store",
    },
  });
}
