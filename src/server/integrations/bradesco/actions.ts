"use server";
/**
 * Server Actions do Bradesco em Administração › Integrações (docs/integracao-bradesco.md, partes 1, 2a e 2b): enviar,
 * gerar (homologação) e remover o certificado digital, salvar a chave Pix, testar a conexão (token com mTLS), salvar
 * os dados do contrato de cobrança, emitir o boleto de teste e testar a consulta, a lista de pagos e a baixa
 * (homologação).
 * Padrão: requirePermission → leitura/validação → serviço. A resposta nunca traz a chave privada, a senha nem o token.
 */
import { revalidatePath } from "next/cache";
import { failAction, requirePermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import type { ActionResult, CurrentUser, UserRef } from "@/domain/types";
import type { BankConnectionTest, PixKeyType } from "@/domain/banking";
import type { BankIssueTest } from "@/domain/bradesco-cobranca";
import type { BankTitlesTest } from "@/domain/bradesco-titulos";
import { certificateFromText, isPublicCertificateOnly, MAX_CERTIFICATE_BYTES, PUBLIC_ONLY_MESSAGE, type CertificateUpload } from "./certificate";
import {
  generateBradescoHomologCertificate,
  issueBradescoTestBoleto,
  removeBradescoCertificate,
  saveBradescoCertificate,
  saveBradescoCollectionSettings,
  saveBradescoPixKey,
  testBradescoConnection,
  testBradescoTitleApis,
  type CollectionSettingsInput,
} from "./store";

const actor = (u: CurrentUser): UserRef => ({ id: u.id, name: u.name });
const PAGE = "/admin/integracoes";

/** Arquivo do formulário (até o limite), ou null quando não veio. */
async function fileOf(form: FormData, field: string): Promise<{ name: string; data: Buffer } | null> {
  const value = form.get(field);
  if (!value || typeof value === "string" || value.size === 0) return null;
  if (value.size > MAX_CERTIFICATE_BYTES) throw new BusinessError(`Arquivo grande demais (máximo ${MAX_CERTIFICATE_BYTES / 1024} KB)`);
  return { name: value.name, data: Buffer.from(await value.arrayBuffer()) };
}

/**
 * Envia o certificado: `certificado` (.pfx/.p12) + `senha`, ou `certificado` (.crt/.cer/.pem) + `chave` (.key) e,
 * se a chave tiver senha, `senha`.
 */
export async function uploadBradescoCertificateAction(form: FormData): Promise<ActionResult<{ subject: string; validTo: string }>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-configurar");
    const password = String(form.get("senha") ?? "");
    // Certificado colado como texto (.pfx em base64 ou PEM): quando o seletor de arquivos do aparelho não abre.
    const text = form.get("certificadoTexto");
    if (typeof text === "string" && text.trim()) {
      const info = await saveBradescoCertificate(certificateFromText(text, password), actor(user));
      revalidatePath(PAGE);
      return { ok: true, data: { subject: info.subject, validTo: info.validTo } };
    }
    const certificate = await fileOf(form, "certificado");
    if (!certificate) throw new BusinessError("Escolha o arquivo do certificado (.pfx)");
    const key = await fileOf(form, "chave");
    const isPfx = /\.(pfx|p12)$/i.test(certificate.name) || !key;
    // Só a parte pública (.cer/.crt/.pem) sem a chave: explica antes de pedir senha.
    if (!key && isPublicCertificateOnly(certificate.data)) throw new BusinessError(PUBLIC_ONLY_MESSAGE);
    if (isPfx && !password) throw new BusinessError("Informe a senha do certificado");
    const upload: CertificateUpload = isPfx ? { kind: "pfx", data: certificate.data, password } : { kind: "pem", cert: certificate.data, key: key!.data, ...(password ? { password } : {}) };
    const info = await saveBradescoCertificate(upload, actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: { subject: info.subject, validTo: info.validTo } };
  } catch (error) {
    return failAction(error, "Não foi possível gravar o certificado", "bradesco");
  }
}

export async function removeBradescoCertificateAction(): Promise<ActionResult> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-configurar");
    await removeBradescoCertificate(actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: undefined };
  } catch (error) {
    return failAction(error, "Não foi possível remover o certificado", "bradesco");
  }
}

export async function saveBradescoPixKeyAction(input: { value: string }): Promise<ActionResult<{ value: string; type: PixKeyType }>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-configurar");
    const value = typeof input?.value === "string" ? input.value.slice(0, 120) : "";
    const pixKey = await saveBradescoPixKey(value, actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: { value: pixKey.value, type: pixKey.type } };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a chave Pix", "bradesco");
  }
}

/** Gera um certificado autoassinado para a homologação (razão social + CNPJ no nome, validade em meses). */
export async function generateBradescoHomologCertificateAction(input: { legalName: string; cnpj: string; months: number }): Promise<ActionResult<{ subject: string; validTo: string }>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-configurar");
    const info = await generateBradescoHomologCertificate(
      { legalName: typeof input?.legalName === "string" ? input.legalName.slice(0, 200) : "", cnpj: typeof input?.cnpj === "string" ? input.cnpj.slice(0, 30) : "", months: Number(input?.months) },
      actor(user),
    );
    revalidatePath(PAGE);
    return { ok: true, data: { subject: info.subject, validTo: info.validTo } };
  } catch (error) {
    return failAction(error, "Não foi possível gerar o certificado", "bradesco");
  }
}

/** «Testar conexão»: pede o token de cada API ao Bradesco com o certificado gravado (só leitura no banco). */
export async function testBradescoConnectionAction(): Promise<ActionResult<BankConnectionTest>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-testar");
    const test = await testBradescoConnection(actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: test };
  } catch (error) {
    return failAction(error, "Não foi possível testar a conexão com o Bradesco", "bradesco");
  }
}

/** Dados do contrato de cobrança (agência, conta, carteira e regras do boleto), com o Bradesco em produção. */
export async function saveBradescoCollectionSettingsAction(input: CollectionSettingsInput): Promise<ActionResult<{ saved: true }>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-configurar");
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    await saveBradescoCollectionSettings(
      {
        beneficiaryDocument: text(input?.beneficiaryDocument, 30),
        beneficiaryName: text(input?.beneficiaryName, 300),
        beneficiaryAddress: text(input?.beneficiaryAddress, 400),
        agency: text(input?.agency, 10),
        account: text(input?.account, 15),
        wallet: Number(input?.wallet),
        species: Number(input?.species),
        finePct: Number(input?.finePct),
        interestMonthPct: Number(input?.interestMonthPct),
        chargesFromDays: Number(input?.chargesFromDays),
        writeOffDays: Number(input?.writeOffDays),
        emissionLeadDays: input?.emissionLeadDays === undefined ? undefined : Number(input.emissionLeadDays),
      },
      actor(user),
    );
    revalidatePath(PAGE);
    return { ok: true, data: { saved: true } };
  } catch (error) {
    return failAction(error, "Não foi possível salvar os dados da cobrança", "bradesco");
  }
}

/** «Emitir boleto de teste»: registra um boleto com QR Code no sandbox do Bradesco (só em homologação). */
export async function issueBradescoTestBoletoAction(): Promise<ActionResult<BankIssueTest>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-testar");
    const result = await issueBradescoTestBoleto(actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível emitir o boleto de teste", "bradesco");
  }
}

/** «Testar consulta, lista e baixa»: exemplos do Bradesco no sandbox para as operações depois do registro (só em homologação). */
export async function testBradescoTitleApisAction(): Promise<ActionResult<BankTitlesTest>> {
  try {
    const user = await requirePermission("admin.integracoes.bradesco-testar");
    const result = await testBradescoTitleApis(actor(user));
    revalidatePath(PAGE);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível testar a consulta, a lista e a baixa", "bradesco");
  }
}
