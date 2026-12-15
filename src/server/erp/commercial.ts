import "server-only";
/**
 * Preço de ligar cada item do ERP para um cliente (etapa 2a da seção 22.1 de docs/central-de-produtos.md): preço avulso
 * vigente da Gestão de Produtos e o contrato que está valendo. Só leitura: o contrato e a cobrança não mudam aqui.
 *
 * Valores: os preços exigem «Visualizar valores» (`financeiro.valores.ver`); o número do contrato exige vê-lo
 * (tela e escopo do Financeiro) e a mensalidade do contrato exige também «Valores do contrato».
 */
import { COLLECTIONS, type Contract, type CurrentUser } from "@/domain/types";
import { currentErpContract, erpPrices, includedErpUnits, type ErpCommercialView } from "@/domain/erp/pricing";
import { dateKey, formatCurrency } from "@/lib/format";
import { list } from "@/server/db";
import { canSeeContractValues, canSeeFinanceValues, contractInScope } from "@/server/finance/access";
import { listCommercialModules } from "@/server/products/service";

/** null = a pessoa não vê valores (a tela não mostra preço nenhum). */
export async function getErpCommercialView(user: CurrentUser, clientId: string, now = new Date()): Promise<ErpCommercialView | null> {
  if (!canSeeFinanceValues(user)) return null;
  const [modules, contracts] = await Promise.all([listCommercialModules(), list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", clientId]] })]);
  const contract = currentErpContract(contracts);
  const prices = erpPrices({
    modules: new Map(modules.map((m) => [m.id, m])),
    included: contract ? includedErpUnits(contract.items) : new Map<string, string | null>(),
    date: dateKey(now),
    fmt: (value: number) => formatCurrency(value),
  });
  if (!contract) return { contract: null, prices };
  const visible = await contractInScope(user, contract);
  return {
    contract: {
      id: visible ? contract.id : null,
      number: visible ? contract.number : null,
      monthlyTotal: visible && canSeeContractValues(user) ? contract.monthlyTotal : null,
      packages: [...new Set(contract.items.flatMap((i) => (i.erp?.kind === "pacote" ? [i.erp.packageName] : [])))],
    },
    prices,
  };
}
