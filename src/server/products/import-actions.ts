"use server";

/**
 * Server Actions da importação da planilha de cadastro de produtos (/admin/produtos › Importar planilha).
 *
 * Fluxo sem estado guardado no servidor: a prévia lê o arquivo, monta o plano (o que será criado, alterado ou fica
 * igual, com erros e avisos) e devolve a impressão digital dele; a gravação recebe o mesmo arquivo e a impressão
 * digital aprovada, monta o plano de novo com os dados de agora e só grava se for idêntico (senão pede outra prévia).
 * Assim nada do navegador é confiado: tudo é lido, validado e autorizado de novo no servidor.
 *
 * Autorização: `admin.produtos.importar` para usar a importação e, por registro, a mesma chave da tela da operação
 * (criar/alterar produto, ativar, perfil fiscal, roteiro de implantação, item de estoque, ficha e preço de módulo,
 * pacote): sem ela a prévia mostra o erro na linha e nada é gravado.
 */
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { can, failAction, requirePermission } from "@/server/auth/session";
import { BusinessError } from "@/server/auth/error-classes";
import type { ActionResult, CurrentUser } from "@/domain/types";
import { applyImportPlan } from "./import/apply";
import { buildImportPlan, planDigest, planHasErrors, toPreview } from "./import/plan";
import { loadImportState } from "./import/state";
import type { ImportPreview, ImportReport } from "./import/types";
import { MAX_IMPORT_FILE_BYTES, readImportWorkbook } from "./import/workbook";

async function fileOf(form: FormData): Promise<{ name: string; data: Buffer }> {
  const value = form.get("arquivo");
  if (!value || typeof value === "string" || value.size === 0) throw new BusinessError("Escolha a planilha preenchida (.xlsx).");
  if (value.size > MAX_IMPORT_FILE_BYTES) throw new BusinessError("Arquivo grande demais (máximo 1,5 MB). Apague imagens e abas extras e tente de novo.");
  const name = (value.name || "planilha.xlsx").replace(/[\u0000-\u001f\\/]/g, "").slice(-120);
  if (!/\.xlsx$/i.test(name)) throw new BusinessError("Envie a planilha em .xlsx (o modelo de cadastro de produtos).");
  return { name, data: Buffer.from(await value.arrayBuffer()) };
}

/** Lê a planilha e monta o plano com os dados de agora e as permissões de quem importa. */
async function planOf(form: FormData, user: CurrentUser) {
  const file = await fileOf(form);
  const workbook = await readImportWorkbook(file.data);
  const state = await loadImportState();
  const fileHash = createHash("sha256").update(file.data).digest("hex");
  const plan = buildImportPlan(workbook, state, { fileName: file.name, fileHash, can: (key) => can(user, key) });
  return { plan, state };
}

/** Prévia: o que será criado, alterado ou fica igual, com erros e avisos por aba, linha e coluna. Não grava nada. */
export async function previewProductImportAction(form: FormData): Promise<ActionResult<ImportPreview>> {
  try {
    const user = await requirePermission("admin.produtos.importar");
    const { plan } = await planOf(form, user);
    return { ok: true, data: toPreview(plan) };
  } catch (error) {
    return failAction(error, "Não foi possível ler a planilha", "produtos-importacao");
  }
}

/** Grava a importação aprovada na prévia (mesmo arquivo e mesmo plano; senão pede uma prévia nova). */
export async function applyProductImportAction(form: FormData): Promise<ActionResult<ImportReport>> {
  try {
    const user = await requirePermission("admin.produtos.importar");
    const approved = String(form.get("planHash") ?? "");
    if (!/^[0-9a-f]{64}$/.test(approved)) throw new BusinessError("Gere a prévia antes de importar.");
    const { plan, state } = await planOf(form, user);
    if (planHasErrors(plan)) throw new BusinessError("A planilha tem erros: corrija e gere a prévia de novo.");
    const hash = planDigest(plan);
    if (hash !== approved) throw new BusinessError("O cadastro mudou desde a prévia (alguém alterou um registro ou o dia virou). Gere a prévia de novo antes de importar.");
    const report = await applyImportPlan(plan, state, user, hash);
    revalidatePath("/admin");
    revalidatePath("/admin/produtos");
    revalidatePath("/estoque");
    revalidatePath("/implantacao/checklists");
    revalidatePath("/financeiro/faturamento");
    return { ok: true, data: report };
  } catch (error) {
    return failAction(error, "Não foi possível importar a planilha", "produtos-importacao");
  }
}
