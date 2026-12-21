import "server-only";
/**
 * Origem «pacote comercial» de uma alteração de módulos ou da criação de uma empresa no ERP. A tela informa só o id e a
 * versão do pacote usado; o nome vem do cadastro (Administração › Produtos › Pacotes), nunca do navegador. É só
 * referência para o histórico: não vai ao ERP nem entra na regra de cobrança. Se o pacote não for encontrado, a
 * alteração segue sem a origem (um rótulo do histórico não impede um envio).
 */
import type { ErpPackageOrigin } from "@/domain/erp/types";
import type { ProductPackage } from "@/domain/products/commercial";
import { COLLECTIONS } from "@/domain/types";
import { getById } from "@/server/db";

export async function resolvePackageOrigin(ref: { id: string; version: number } | null | undefined): Promise<ErpPackageOrigin | null> {
  if (!ref) return null;
  try {
    const pkg = await getById<ProductPackage & { organizationId: string }>(COLLECTIONS.productPackages, ref.id);
    const version = (pkg?.versions ?? []).find((v) => v.version === ref.version && !v.cancelledAt);
    return pkg && version ? { id: pkg.id, name: pkg.name, version: version.version } : null;
  } catch (error) {
    console.error("[erp] origem do pacote não resolvida; a alteração segue sem ela", error);
    return null;
  }
}
