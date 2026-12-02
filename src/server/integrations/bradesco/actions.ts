"use server";
/**
 * Server Actions do Bradesco em Administração › Integrações (docs/integracao-bradesco.md, parte 1): enviar e remover o
 * certificado digital e salvar a chave Pix. Padrão: requirePermission → leitura/validação → serviço. A resposta nunca
 * traz a chave privada nem a senha, só os dados públicos.
 */
import { revalidatePath } from "next/cache";
import { failAction, requirePermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import type { ActionResult, CurrentUser, UserRef } from "@/domain/types";
import type { PixKeyType } from "@/domain/banking";
import { MAX_CERTIFICATE_BYTES, type CertificateUpload } from "./certificate";
import { removeBradescoCertificate, saveBradescoCertificate, saveBradescoPixKey } from "./store";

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
    const certificate = await fileOf(form, "certificado");
    if (!certificate) throw new BusinessError("Escolha o arquivo do certificado (.pfx)");
    const key = await fileOf(form, "chave");
    const password = String(form.get("senha") ?? "");
    const isPfx = /\.(pfx|p12)$/i.test(certificate.name) || !key;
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
