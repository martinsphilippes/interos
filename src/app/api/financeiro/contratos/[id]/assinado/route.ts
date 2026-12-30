import { requireApiPermission } from "@/server/auth/session";
import { getActiveClientDocumentFile } from "@/server/clients/documents";
import { getById } from "@/server/db";
import { storedFileHeaders } from "@/server/files/http";
import { streamFile } from "@/server/files/store";
import { canSeeContractValues, contractAccessById } from "@/server/finance/access";
import { contractSignedFileId, getSignedFile, storeContractSignedFile } from "@/server/finance/signature-webhook";
import { COLLECTIONS, type Contract, type SignedFile } from "@/domain/types";

/** O arquivo anexado vai em stream (até 50 MB): em conexão lenta passa de 1 minuto. */
export const maxDuration = 300;

/**
 * Arquivo assinado do contrato: o anexado em «Já assinado fora» ou o PDF (devolvido pela Clicksign e guardado no INTEROS). Se ainda não foi guardado, busca na
 * Clicksign na hora e guarda. Mesmo acesso do documento do contrato (seção + escopo + ver os valores).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("financeiro.contratos.documentos.ver");
  if (user instanceof Response) return user;
  const { id } = await params;
  const access = await contractAccessById(user, id);
  if (access === "missing") return Response.json({ ok: false, error: "Contrato não encontrado." }, { status: 404 });
  if (access === "denied") return Response.json({ ok: false, error: "Sem acesso a este contrato." }, { status: 403 });
  if (!canSeeContractValues(user)) return Response.json({ ok: false, error: "Baixar o documento exige ver os valores do contrato." }, { status: 403 });
  const contract = await getById<Contract>(COLLECTIONS.contracts, id);
  if (!contract) return Response.json({ ok: false, error: "Contrato não encontrado." }, { status: 404 });
  if (contract.signedOutside) {
    const attached = await getActiveClientDocumentFile(contract.clientId, contract.signedOutside.fileId);
    if (!attached) return Response.json({ ok: false, error: "O arquivo assinado não está mais disponível." }, { status: 404 });
    return new Response(streamFile(attached), { headers: storedFileHeaders(attached, new URL(request.url).searchParams.get("download") === "1") });
  }
  let file = await getSignedFile(contractSignedFileId(contract));
  if (!file && contract.signatureProvider === "clicksign" && contract.signedAt) {
    if (await storeContractSignedFile(contract)) file = await getSignedFile(contractSignedFileId(contract));
  }
  if (!file) return Response.json({ ok: false, error: "O PDF assinado ainda não está disponível. Tente de novo em alguns minutos." }, { status: 404 });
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
