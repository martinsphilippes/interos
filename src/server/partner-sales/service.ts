import "server-only";
/**
 * Venda de pacotes do ERP pelo Portal do Contador (docs/portal-contador/03-especificacao.md, seção 7.9; D9-V1 a D9-V4).
 *
 * O escritório vende um pacote da Gestão de Produtos que está à venda e liberado para o portal, pelo preço da versão
 * vigente (desconto até o máximo do pacote), para um cliente da carteira ou para quem ainda não é cliente. A venda vira o
 * contrato de sempre (`createPartnerSaleContract`: aguardando contrato, assinatura do cliente, cobrança, liberação,
 * implantação), com o pacote, a versão e os módulos no item e o escritório no contrato — a comissão é só dele.
 */
import { getById, getManyByIds, list } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { COLLECTIONS, type Client, type Contract, type Product, type ProposalItem, type UserRef } from "@/domain/types";
import { versionAt, type PackageVersion, type ProductPackage } from "@/domain/products/commercial";
import { clientLinkId, type PartnerClientLink, type PartnerOffice } from "@/domain/partners/types";
import { linkAllows } from "@/domain/partners/links";
import { isSignerEmail } from "@/domain/contract-templates";
import { dateKey } from "@/lib/format";
import { createPartnerSaleContract } from "@/server/finance/service";
import { reconcileContractCommissions } from "@/server/commissions/engine";
import { cleanDocument, ensureClientByDocument, type NewClientInput } from "@/server/certificates/service";
import { linkClientFromPortalSale } from "@/server/partners/service";
import { getCommercialCatalog, quoteUnitsOf } from "@/server/products/catalog";
import { listCommercialModules, listProductPackages } from "@/server/products/service";

/** Recusa neutra (seção 7.9, regra 4): não diz se o documento é cliente da Intercert nem nada dele. */
export const PORTAL_ERP_SALE_REFUSAL =
  "Não é possível vender pelo portal para este cliente. Se ele já é atendido pela Intercert, peça a inclusão na sua carteira (Clientes › Cadastrar cliente).";

/** Formas de pagamento da venda pelo portal [PROPOSTA]: boleto ou PIX (a Intercert emite e dá a baixa). */
export type PortalErpPaymentMethod = "boleto" | "pix";

export interface PortalErpOffer {
  package: ProductPackage;
  version: PackageVersion;
  /** Produto do catálogo que leva o pacote no contrato. */
  product: Product;
  /** Nomes dos módulos (mesma ordem de `version.units`). */
  unitNames: string[];
}

/**
 * Pacotes à venda pelo portal na data: situação "à venda", venda pelo portal ligada, produto do contrato ativo (categoria
 * ERP) e versão vigente com valor. Os nomes dos módulos vêm da ficha comercial e, sem ela, do catálogo do ERP.
 */
export async function portalErpOffers(date: string = dateKey(new Date())): Promise<PortalErpOffer[]> {
  const packages = (await listProductPackages()).filter((p) => p.status === "a_venda" && p.partnerSale?.enabled && p.partnerSale.contractProductId);
  if (packages.length === 0) return [];
  const products = await getManyByIds<Product>(COLLECTIONS.products, packages.map((p) => p.partnerSale!.contractProductId!));
  const offers = packages.flatMap((pkg) => {
    const product = products.get(pkg.partnerSale!.contractProductId!);
    const version = versionAt(pkg.versions, date);
    if (!product || !product.active || product.category !== "erp" || !version || (version.monthly <= 0 && version.setup <= 0)) return [];
    return [{ pkg, product, version }];
  });
  if (offers.length === 0) return [];
  const [modules, catalog] = await Promise.all([listCommercialModules(), getCommercialCatalog()]);
  const records = new Map(modules.map((m) => [m.code, m]));
  const units = quoteUnitsOf(catalog.index);
  return offers
    .map(({ pkg, product, version }) => ({ package: pkg, version, product, unitNames: version.units.map((c) => records.get(c)?.name ?? units.get(c)?.name ?? c) }))
    .sort((a, b) => a.package.name.localeCompare(b.package.name, "pt-BR"));
}

/** O cliente está na carteira do escritório (vínculo ativo com o cadastro autorizado). */
async function officeHasClient(officeId: string, clientId: string): Promise<boolean> {
  const link = await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(officeId, clientId));
  return Boolean(link && link.officeId === officeId && link.clientId === clientId && linkAllows(link, "cadastro"));
}

export interface ErpSaleInput {
  /** Cliente da carteira; ou `newClient` (quem ainda não é cliente da Intercert). */
  clientId?: string;
  newClient?: NewClientInput;
  packageId: string;
  discountPct: number;
  /** Quem assina o contrato pelo cliente. */
  signer: { name: string; email: string };
  billingDay: number;
  termMonths: number;
  paymentMethod: PortalErpPaymentMethod;
  firstDueDate?: string;
  notes?: string;
}

export interface ErpSaleContext {
  office: Pick<PartnerOffice, "id" | "name" | "status">;
  /** A pessoa do escritório que registra a venda. */
  actor: UserRef;
}

/** Venda do pacote pelo escritório: cria o contrato (aguardando contrato) e devolve-o. */
export async function sellErpPackageFromPortal(input: ErpSaleInput, ctx: ErpSaleContext): Promise<Contract> {
  if (ctx.office.status !== "ativo") throw new BusinessError("O escritório não está ativo para vender pelo portal");
  const today = dateKey(new Date());
  const offer = (await portalErpOffers(today)).find((o) => o.package.id === input.packageId);
  if (!offer) throw new BusinessError("Este pacote não está à venda pelo portal");
  const maxDiscount = offer.package.partnerSale?.maxDiscountPct ?? 0;
  if (!(input.discountPct >= 0) || input.discountPct > maxDiscount) {
    throw new BusinessError(maxDiscount > 0 ? `Desconto máximo deste pacote: ${String(maxDiscount).replace(".", ",")}%` : "Este pacote não tem desconto pelo portal");
  }
  // O que o contrato vai recusar é conferido antes de criar um cliente novo (recusa não deixa cliente sem venda).
  if (!isSignerEmail(input.signer.email)) throw new BusinessError("Informe um e-mail válido de quem assina pelo cliente");
  if (input.signer.name.trim().length < 2) throw new BusinessError("Informe quem assina pelo cliente");
  if (!Number.isInteger(input.billingDay) || input.billingDay < 1 || input.billingDay > 28) throw new BusinessError("Dia de vencimento entre 1 e 28");
  if (!Number.isInteger(input.termMonths) || input.termMonths < 1 || input.termMonths > 60) throw new BusinessError("Prazo do contrato entre 1 e 60 meses");
  if (input.firstDueDate !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate) || input.firstDueDate < today)) throw new BusinessError("O 1º vencimento é hoje ou depois");

  let clientId: string;
  let newClient: NewClientInput | undefined;
  if (input.clientId) {
    if (!(await officeHasClient(ctx.office.id, input.clientId))) throw new BusinessError(PORTAL_ERP_SALE_REFUSAL);
    clientId = input.clientId;
  } else if (input.newClient) {
    const document = cleanDocument(input.newClient.document, "CPF ou CNPJ do cliente");
    const existing = (await list<Client>(COLLECTIONS.clients, { where: [["document", "==", document]] }))[0];
    if (existing) {
      // Já é cliente: só serve se estiver na carteira do escritório.
      if (!(await officeHasClient(ctx.office.id, existing.id))) throw new BusinessError(PORTAL_ERP_SALE_REFUSAL);
      clientId = existing.id;
    } else {
      newClient = { ...input.newClient, document };
      clientId = "";
    }
  } else {
    throw new BusinessError("Escolha o cliente da carteira ou cadastre um novo");
  }

  // Uma venda em andamento por cliente e pacote [PROPOSTA]: contrato do escritório não cancelado e ainda não liberado.
  if (clientId) {
    const open = (await list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", clientId]] })).find(
      (c) => c.clientId === clientId && Boolean(c.partnerOfficeId) && c.status !== "cancelado" && c.status !== "liberado" && c.items.some((i) => i.erp?.kind === "pacote" && i.erp.packageId === offer.package.id),
    );
    if (open) throw new BusinessError(`Já existe o contrato ${open.number} em andamento deste pacote para este cliente`);
  }
  if (newClient) {
    clientId = (await ensureClientByDocument(newClient, ctx.actor, `Portal do Contador · ${ctx.office.name}`, ["portal_contador"])).client.id;
  }

  const item: ProposalItem = {
    productId: offer.product.id,
    // Até 120 caracteres: o limite do nome do item no Financeiro (a edição dos itens recusaria um nome maior).
    productName: `${offer.product.name} — ${offer.package.name}`.slice(0, 120),
    quantity: 1,
    setupValue: offer.version.setup,
    monthlyValue: offer.version.monthly,
    hardwareValue: 0,
    discountPct: input.discountPct,
    erp: { kind: "pacote", packageId: offer.package.id, packageName: offer.package.name, packageVersion: offer.version.version, units: [...offer.version.units], unitNames: offer.unitNames },
  };
  const contract = await createPartnerSaleContract(
    {
      clientId,
      item,
      signer: input.signer,
      billingDay: input.billingDay,
      termMonths: input.termMonths,
      paymentMethod: input.paymentMethod,
      firstDueDate: input.firstDueDate,
      office: { id: ctx.office.id, name: ctx.office.name },
      sellerName: ctx.actor.name,
      notes: input.notes,
    },
    ctx.actor,
  );
  // Comissões do escritório pelas regras (previstas até o recebimento); falha aqui não desfaz a venda.
  try {
    await reconcileContractCommissions(contract.id, ctx.actor);
  } catch (error) {
    console.error(`[venda pelo portal] falha ao calcular as comissões do contrato ${contract.id}`, error);
  }
  if (newClient) {
    try {
      await linkClientFromPortalSale(
        { officeId: ctx.office.id, clientId, reference: `contrato ${contract.number}`, categories: ["cadastro", "licencas"], saleLabel: "Venda de sistema" },
        { kind: "parceiro", id: ctx.actor.id, name: ctx.actor.name },
      );
    } catch (error) {
      // A venda vale; o vínculo pode ser feito pela Intercert em Administração › Parceiros.
      console.error(`[venda pelo portal] contrato ${contract.number}: falha ao incluir o cliente na carteira do escritório ${ctx.office.id}`, error);
    }
  }
  return contract;
}
