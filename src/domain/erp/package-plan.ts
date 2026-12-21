/**
 * «Aplicar pacote» (aba Módulos ERP e criação da empresa no ERP): o que aplicar um pacote comercial faria numa empresa,
 * ANTES de qualquer envio. Módulo puro: roda no servidor (monta o plano que vai para a tela) e nos testes.
 *
 * Fonte única do pacote: o cadastro (Administração › Produtos › Pacotes). `units` da versão = o que o pacote liga;
 * `addons` = adicionais sugeridos, só oferecidos. Nada aqui substitui a revisão: o plano usa a regra de oferta
 * (`unitOffer`) e o planejador do lote (`planLicenseChanges`), os mesmos da aba, e a revisão confere tudo de novo.
 *
 * Regras:
 * 1. Liga agora: unidade do pacote desligada, do tipo da empresa, que o ERP vende e cujas dependências podem ligar. As
 *    dependências obrigatórias desligadas entram junto (como em qualquer pedido), marcadas com quem as exige.
 * 2. Já ligada: fica como está, inclusive em teste ou com desligamento agendado (a data continua valendo; a tela avisa).
 * 3. Aguardando o ERP: código que não é unidade no catálogo em uso, unidade que o ERP ainda não vende, ou que depende
 *    de uma que ele não liberou.
 * 4. Depende de você: o pacote não decide sozinho. Unidade suspensa, em somente leitura ou com ativação já agendada
 *    (alguém decidiu isso de propósito: o pacote não desfaz nem antecipa, nem por dependência) e grupo «basta um» sem
 *    nenhuma alternativa ligada (a escolha é de quem pede).
 * 5. Não se aplica: unidade de outro tipo de empresa.
 * 6. Adicional sugerido: nunca liga sozinho; a tela oferece, desmarcados, os que podem ligar.
 * 7. Fora do pacote: ligadas que não são do pacote, nem adicionais, nem dependência exigida por eles. Ficam como
 *    estão; desligar é escolha de quem aplica (e passa pela revisão, com cascata e aprovação como sempre).
 * Aplicar duas vezes não muda nada: depois de aplicado, «liga agora» fica vazio.
 */
import { packageAddons, versionAt, type CommercialSegment, type PackageVersion, type ProductPackage } from "@/domain/products/commercial";
import type { ProposalItem } from "@/domain/types";
import { catalogCompanyKind, offerBlockReason, offerLookupFromIndex, unitOffer, type ErpUnitOffer } from "./areas";
import { compareCodes, dependentsClosure, requiredClosure, type ErpCatalogIndex } from "./catalog";
import { contractErpUnits } from "./contract-items";
import { contractStateAt, isOffState, isOnAt, isOnState, planLicenseChanges, type ErpDraftChange, type ErpLicenseItem } from "./license";
import type { ErpLicenseItemState } from "./types";

// ---------------------------------------------------------------------------
// Pacotes aplicáveis
// ---------------------------------------------------------------------------

/**
 * O segmento do pacote (`varejo`, `escritorio_contabil`, `parceiro_rede`) serve para a empresa deste tipo? O tipo vem do
 * ERP (`retail`, `accounting`, `certification`) ou do vínculo (o nome em português): os dois são comparados na forma do
 * catálogo (`catalogCompanyKind`). Tipo desconhecido (ERP sem resposta e vínculo sem o tipo) aceita todos, como a aba,
 * que nesse caso mostra tudo.
 */
export function segmentFitsCompany(segment: string | null | undefined, companyKind: string | null | undefined): boolean {
  const kind = catalogCompanyKind(companyKind);
  if (!kind) return true;
  return catalogCompanyKind(segment) === kind;
}

export interface ApplicablePackage {
  pkg: ProductPackage;
  /** Versão que vale hoje. */
  version: PackageVersion;
}

/**
 * Pacotes que podem ser aplicados a uma empresa: situação «à venda», com versão valendo na data e do segmento
 * compatível com o tipo da empresa. Em ordem de nome.
 */
export function applicablePackages(packages: readonly ProductPackage[], today: string, companyKind: string | null | undefined): ApplicablePackage[] {
  const out: ApplicablePackage[] = [];
  for (const pkg of packages) {
    if (pkg.status !== "a_venda" || !segmentFitsCompany(pkg.segment, companyKind)) continue;
    const version = versionAt(pkg.versions, today);
    if (version) out.push({ pkg, version });
  }
  return out.sort((a, b) => a.pkg.name.localeCompare(b.pkg.name, "pt-BR"));
}

// ---------------------------------------------------------------------------
// Plano da aplicação
// ---------------------------------------------------------------------------

export interface PackagePlanTurnOn {
  code: string;
  /** `pacote`: unidade do pacote. `dependencia`: entra junto porque uma unidade do pacote a exige. */
  origin: "pacote" | "dependencia";
  /** Dependência: a unidade que a exige. */
  requiredBy: string | null;
}

export interface PackagePlanOn {
  code: string;
  /** Estado no contrato agora. `trial` e `suspension_scheduled` têm data, e ela continua valendo. */
  state: ErpLicenseItemState;
  /** Fim do teste (`trial`). */
  until: string | null;
  /** Data do desligamento agendado (`suspension_scheduled`). */
  effectiveAt: string | null;
}

export type PackageWaitReason = "nao_e_unidade" | "nao_liberada" | "dependencia_nao_liberada";

export interface PackagePlanWaiting {
  code: string;
  reason: PackageWaitReason;
  message: string;
}

export type PackageManualReason = "suspensa" | "somente_leitura" | "ativacao_agendada" | "depende_de_retida" | "falta_alternativa";

export interface PackagePlanManual {
  code: string;
  reason: PackageManualReason;
  message: string;
  /** Ativação agendada: a data. */
  date: string | null;
}

/**
 * - `pode_ligar`: a tela oferece (desmarcado);
 * - `com_o_pacote`: uma unidade do pacote o exige, então ele liga junto com o pacote (não é escolha);
 * - `ja_ligado`, `aguardando_erp`, `nao_se_aplica`, `depende_de_voce`: como nas unidades do pacote.
 */
export type PackageAddonStatus = "pode_ligar" | "com_o_pacote" | "ja_ligado" | "aguardando_erp" | "nao_se_aplica" | "depende_de_voce";

export interface PackagePlanAddon {
  code: string;
  status: PackageAddonStatus;
  /** `pode_ligar`: dependências obrigatórias que entram junto se ele for marcado (além do que o pacote já liga). */
  together: string[];
  /** Por que não pode ligar agora (ou quem o traz junto). */
  message: string | null;
}

export interface PackagePlanOutside {
  code: string;
  /** Unidades que desligariam junto (cascata), se esta fosse desligada sozinha depois de aplicado o pacote. */
  cascade: string[];
}

export interface PackagePlan {
  /** Liga agora: as unidades do pacote e as dependências que entram junto. */
  turnOn: PackagePlanTurnOn[];
  /** Unidades do pacote já ligadas. */
  alreadyOn: PackagePlanOn[];
  /** Unidades do pacote que o ERP ainda não deixa ligar. */
  waitingErp: PackagePlanWaiting[];
  /** Unidades do pacote que o pacote não decide sozinho. */
  manual: PackagePlanManual[];
  /** Unidades do pacote de outro tipo de empresa. */
  notApplicable: string[];
  /** Adicionais sugeridos (os que também estão em `units` não contam: o que está no pacote é do pacote). */
  addons: PackagePlanAddon[];
  /** Ligadas fora do pacote (mantidas por padrão). */
  outside: PackagePlanOutside[];
  /**
   * Ligadas que não são unidades do pacote, mas que ele exige (dependência obrigatória, em cadeia). Continuam ligadas e
   * não contam como «fora do pacote»: desligar uma delas derrubaria unidade do pacote.
   */
  neededOn: string[];
}

export interface PackagePlanInput {
  index: ErpCatalogIndex;
  /** Itens do contrato: o último retrato confirmado ou, antes dele, a base lida do ERP (vazio = empresa nova). */
  items: readonly ErpLicenseItem[];
  /** Tipo da empresa (o do ERP ou o do vínculo); null = desconhecido (tudo se aplica). */
  companyKind: string | null | undefined;
  /** Versão do pacote. Versão antiga, sem `addons`, vale como sem adicionais. */
  version: { units: readonly string[]; addons?: readonly string[] | null };
  now: Date;
}

const NOT_A_UNIT = "Não é uma unidade contratável no catálogo do ERP em uso.";

const HELD_TEXT: Record<"suspensa" | "somente_leitura" | "ativacao_agendada", string> = {
  suspensa: "Está suspenso: o pacote não religa sozinho.",
  somente_leitura: "Está em somente leitura: o pacote não religa sozinho.",
  ativacao_agendada: "Já tem ativação agendada: o pacote não antecipa a data.",
};

const HELD_AS_DEPENDENCY: Record<"suspensa" | "somente_leitura" | "ativacao_agendada", string> = {
  suspensa: "que está suspenso",
  somente_leitura: "que está em somente leitura",
  ativacao_agendada: "que tem ativação agendada",
};

const unique = (codes: readonly string[]): string[] => [...new Set(codes)].sort(compareCodes);

export function planPackageApplication(input: PackagePlanInput): PackagePlan {
  const { index, now } = input;
  const lookup = offerLookupFromIndex(index);
  const nameOf = (code: string) => index.byCode.get(code)?.name;
  const label = (code: string) => `${code} ${nameOf(code) ?? ""}`.trim();
  const current = new Map(input.items.map((i) => [i.code, i]));
  const on = (code: string) => isOnAt(current.get(code), now);
  const isUnit = (code: string) => index.byCode.get(code)?.unit === true;
  const kind = catalogCompanyKind(input.companyKind);
  const fits = (code: string) => {
    const kinds = index.byCode.get(code)?.kinds ?? null;
    return !kind || !kinds || kinds.includes(kind);
  };
  /** Estado que alguém escolheu de propósito: o pacote não desfaz (suspenso, só leitura) nem antecipa (agendado). */
  const heldReason = (code: string): "suspensa" | "somente_leitura" | "ativacao_agendada" | null => {
    const state = contractStateAt(current.get(code), now);
    return state === "suspended" ? "suspensa" : state === "read_only" ? "somente_leitura" : state === "activation_scheduled" ? "ativacao_agendada" : null;
  };
  const heldEntry = (code: string, reason: "suspensa" | "somente_leitura" | "ativacao_agendada"): PackagePlanManual => ({
    code,
    reason,
    message: HELD_TEXT[reason],
    date: reason === "ativacao_agendada" ? (current.get(code)?.effectiveAt ?? null) : null,
  });
  const alternativesText = (missing: readonly (readonly string[])[]) =>
    `Precisa de um destes ligado: ${missing.map((group) => group.map(label).join(" ou ")).join("; e de um destes: ")}. Ligue um deles na aba e aplique o pacote de novo.`;

  /**
   * O que impede a unidade de ligar agora, pela regra de oferta: null = pode ligar (com o que entra junto). A unidade
   * que traria junto uma dependência retida (suspensa, só leitura, agendada) também não liga: o pacote não mexe nela.
   */
  const verdictOf = (code: string, offer: ErpUnitOffer): { waiting: PackagePlanWaiting } | { manual: PackagePlanManual } | null => {
    if (offer.kind === "ligado") return null;
    if (offer.kind === "nao_liberado") return { waiting: { code, reason: "nao_liberada", message: offerBlockReason(offer, lookup, nameOf) ?? "Ainda não liberada no ERP." } };
    if (offer.kind === "precisa_antes") {
      if (offer.blocked) return { waiting: { code, reason: "dependencia_nao_liberada", message: offerBlockReason(offer, lookup, nameOf) ?? "Depende de um item ainda não liberado no ERP." } };
      return { manual: { code, reason: "falta_alternativa", message: alternativesText(offer.missing), date: null } };
    }
    for (const dep of offer.together) {
      const held = heldReason(dep);
      if (held) return { manual: { code, reason: "depende_de_retida", message: `Precisa de ${label(dep)}, ${HELD_AS_DEPENDENCY[held]}: o pacote não mexe nele.`, date: null } };
    }
    return null;
  };

  const units = unique(input.version.units);
  const unitSet = new Set(units);
  const addonCodes = unique(input.version.addons ?? []).filter((code) => !unitSet.has(code));

  const alreadyOn: PackagePlanOn[] = [];
  const waiting = new Map<string, PackagePlanWaiting>();
  const manual = new Map<string, PackagePlanManual>();
  const notApplicable = new Set<string>();
  const ok = new Set<string>();

  for (const code of units) {
    const item = current.get(code);
    if (on(code)) {
      alreadyOn.push({ code, state: contractStateAt(item, now) ?? "active", until: item?.until ?? null, effectiveAt: item?.effectiveAt ?? null });
      continue;
    }
    if (!isUnit(code)) {
      waiting.set(code, { code, reason: "nao_e_unidade", message: NOT_A_UNIT });
      continue;
    }
    if (!fits(code)) {
      notApplicable.add(code);
      continue;
    }
    const held = heldReason(code);
    if (held) {
      manual.set(code, heldEntry(code, held));
      continue;
    }
    ok.add(code);
  }

  // Ponto fixo: quem sai do conjunto (o ERP não liberou, falta escolher uma alternativa...) pode travar quem contava
  // com ele. Repete até ninguém mais sair.
  for (let changed = true; changed; ) {
    changed = false;
    for (const code of [...ok].sort(compareCodes)) {
      const verdict = verdictOf(code, unitOffer(code, lookup, (c) => c !== code && (on(c) || ok.has(c))));
      if (!verdict) continue;
      ok.delete(code);
      changed = true;
      if ("waiting" in verdict) waiting.set(code, verdict.waiting);
      else manual.set(code, verdict.manual);
    }
  }

  // O planejador do lote é quem diz o que de fato liga (com as dependências). A regra de oferta acima já tirou o que
  // ele recusaria; se ainda assim ele apontar um erro, quem o causa sai do conjunto (nunca se promete o que a revisão
  // recusaria).
  const draftOf = () => [...ok].sort(compareCodes).map((code): ErpDraftChange => ({ code, state: "active" }));
  let plan = planLicenseChanges(index, input.items, draftOf(), now);
  for (let guard = ok.size; plan.errors.length && guard > 0; guard -= 1) {
    let removed = false;
    for (const error of plan.errors) {
      const culprits = ok.has(error.code) ? [error.code] : [...ok].filter((code) => requiredClosure(index, [code]).all.includes(error.code));
      for (const code of culprits) {
        ok.delete(code);
        removed = true;
        if (error.reason === "falta_alternativa") manual.set(code, { code, reason: "falta_alternativa", message: error.message, date: null });
        else waiting.set(code, { code, reason: error.reason === "nao_e_unidade" ? "nao_e_unidade" : "dependencia_nao_liberada", message: error.message });
      }
    }
    if (!removed) {
      // Erro que não dá para atribuir a uma unidade: nada liga (a tela mostra o motivo em cada uma).
      for (const code of ok) waiting.set(code, { code, reason: "dependencia_nao_liberada", message: plan.errors[0].message });
      ok.clear();
    }
    plan = planLicenseChanges(index, input.items, draftOf(), now);
  }

  const turnOn: PackagePlanTurnOn[] = plan.changes
    .filter((change) => isOnState(change.to))
    .map((change) => ({ code: change.code, origin: change.origin === "dependencia" ? ("dependencia" as const) : ("pacote" as const), requiredBy: change.origin === "dependencia" ? (change.relatedTo ?? null) : null }));
  // O que liga não aparece em mais nenhuma lista (ex.: unidade de outro tipo que entra como dependência).
  for (const t of turnOn) {
    notApplicable.delete(t.code);
    waiting.delete(t.code);
    manual.delete(t.code);
  }

  // Estado depois de aplicado o pacote: o que já estava ligado mais o que ele liga.
  const onAfter = new Set<string>(turnOn.map((t) => t.code));
  for (const code of current.keys()) if (on(code)) onAfter.add(code);
  const broughtBy = new Map(turnOn.filter((t) => t.origin === "dependencia").map((t) => [t.code, t.requiredBy]));

  const addons = addonCodes.map((code): PackagePlanAddon => {
    const base = { code, together: [] as string[] };
    if (on(code)) return { ...base, status: "ja_ligado", message: null };
    if (onAfter.has(code)) {
      const by = broughtBy.get(code);
      return { ...base, status: "com_o_pacote", message: by ? `Liga junto com o pacote: ${label(by)} exige.` : "Liga junto com o pacote." };
    }
    if (!isUnit(code)) return { ...base, status: "aguardando_erp", message: NOT_A_UNIT };
    if (!fits(code)) return { ...base, status: "nao_se_aplica", message: null };
    const held = heldReason(code);
    if (held) return { ...base, status: "depende_de_voce", message: HELD_TEXT[held] };
    const offer = unitOffer(code, lookup, (c) => c !== code && onAfter.has(c));
    const verdict = verdictOf(code, offer);
    if (verdict && "waiting" in verdict) return { ...base, status: "aguardando_erp", message: verdict.waiting.message };
    if (verdict) return { ...base, status: "depende_de_voce", message: verdict.manual.message };
    return { code, status: "pode_ligar", together: offer.kind === "pode_ligar" ? offer.together : [], message: null };
  });

  // Fora do pacote: ligadas que o pacote, os adicionais e as dependências exigidas por eles não cobrem.
  const covered = new Set(requiredClosure(index, [...units, ...addonCodes]).all);
  const outside: PackagePlanOutside[] = [...current.keys()]
    .filter((code) => on(code) && !covered.has(code))
    .sort(compareCodes)
    .map((code) => ({ code, cascade: dependentsClosure(index, [code], onAfter).map((d) => d.code) }));

  return {
    turnOn,
    alreadyOn,
    waitingErp: [...waiting.values()].sort((a, b) => compareCodes(a.code, b.code)),
    manual: [...manual.values()].sort((a, b) => compareCodes(a.code, b.code)),
    notApplicable: [...notApplicable].sort(compareCodes),
    addons,
    outside,
    neededOn: requiredClosure(index, units).all.filter((code) => !unitSet.has(code) && on(code)),
  };
}

/**
 * Rascunho que a aplicação do pacote leva para a revisão: liga as unidades do pacote (as dependências entram pelo
 * planejador, na revisão), mais os adicionais marcados; desliga só o que foi marcado em «fora do pacote». Escolha que o
 * plano não oferece (adicional que não pode ligar, unidade que não está fora do pacote) é ignorada.
 */
export function packagePlanDraft(plan: Pick<PackagePlan, "turnOn" | "addons" | "outside">, choices: { addons?: readonly string[]; turnOff?: readonly string[] } = {}): ErpDraftChange[] {
  const out = new Map<string, ErpDraftChange>();
  for (const t of plan.turnOn) if (t.origin === "pacote") out.set(t.code, { code: t.code, state: "active" });
  const offered = new Set(plan.addons.filter((a) => a.status === "pode_ligar").map((a) => a.code));
  for (const code of choices.addons ?? []) if (offered.has(code)) out.set(code, { code, state: "active" });
  const outside = new Set(plan.outside.map((o) => o.code));
  for (const code of choices.turnOff ?? []) if (outside.has(code) && !out.has(code)) out.set(code, { code, state: "inactive" });
  return [...out.values()].sort((a, b) => compareCodes(a.code, b.code));
}

/** A alteração preparada desliga a unidade (agora ou na data)? */
const preparedOff = (change: ErpDraftChange) => isOffState(change.state) || change.state === "suspension_scheduled";
/** A alteração preparada liga a unidade (contratada, em teste ou na data)? */
const preparedOn = (change: ErpDraftChange) => change.state === "active" || change.state === "trial" || change.state === "activation_scheduled";

/**
 * O que a pessoa já tinha preparado na aba e o painel só mostra, sem caixa para marcar: adicional já preparado para
 * ligar e unidade fora do pacote já preparada para desligar. Essas alterações continuam na seleção como estão.
 */
export function packagePrepared(plan: Pick<PackagePlan, "addons" | "outside">, draft: readonly ErpDraftChange[]): { addons: string[]; turnOff: string[] } {
  const prepared = new Map(draft.map((d) => [d.code, d]));
  const has = (code: string, test: (change: ErpDraftChange) => boolean) => {
    const change = prepared.get(code);
    return Boolean(change && test(change));
  };
  return {
    addons: plan.addons.filter((a) => a.status === "pode_ligar" && has(a.code, preparedOn)).map((a) => a.code),
    turnOff: plan.outside.filter((o) => has(o.code, preparedOff)).map((o) => o.code),
  };
}

export interface PackageDraftMerge {
  /** O que gravar na seleção da aba: a alteração de cada unidade, ou null para desfazer a que estava preparada. */
  changes: Map<string, ErpDraftChange | null>;
  /** Unidades que o pacote pôs na seleção: as dele, os adicionais marcados e os desligamentos marcados. */
  applied: string[];
  /** Unidades do pacote (ou exigidas por ele) em que a alteração que estava preparada sai: nelas vale o pacote. */
  replaced: string[];
}

/**
 * Junta a aplicação do pacote à seleção que a pessoa já tinha preparado na aba («preenche o rascunho»). O que não é do
 * pacote continua como estava; nas unidades do pacote vale o pacote:
 * - unidade do pacote que liga agora: entra como contratada, mesmo que estivesse preparada de outro jeito (teste, data);
 * - unidade do pacote já ligada, ou dependência ligada que ele exige, preparada para desligar: o desligamento sai (o
 *   pacote a mantém);
 * - adicional marcado liga; «fora do pacote» marcado desliga. O que já estava preparado no mesmo sentido (o painel o
 *   mostra como «já preparado», sem caixa) não muda.
 * Sem seleção anterior, o resultado é o de `packagePlanDraft`.
 */
export function mergePackageDraft(input: {
  plan: Pick<PackagePlan, "turnOn" | "alreadyOn" | "addons" | "outside" | "neededOn">;
  choices?: { addons?: readonly string[]; turnOff?: readonly string[] };
  /** Seleção já preparada na aba. */
  draft: readonly ErpDraftChange[];
}): PackageDraftMerge {
  const { plan } = input;
  const prepared = new Map(input.draft.map((d) => [d.code, d]));
  const already = packagePrepared(plan, input.draft);
  const kept = new Set([...already.addons, ...already.turnOff]);
  const changes = new Map<string, ErpDraftChange | null>();
  const applied: string[] = [];
  const replaced: string[] = [];

  for (const change of packagePlanDraft(plan, input.choices)) {
    if (kept.has(change.code)) continue;
    const before = prepared.get(change.code);
    const fromPackage = plan.turnOn.some((t) => t.code === change.code && t.origin === "pacote");
    if (fromPackage && before && before.state !== change.state) replaced.push(change.code);
    if (!before || before.state !== change.state || before.until || before.effectiveAt) changes.set(change.code, change);
    applied.push(change.code);
  }
  for (const code of [...plan.alreadyOn.map((o) => o.code), ...plan.neededOn]) {
    const before = prepared.get(code);
    if (!before || !preparedOff(before) || changes.has(code)) continue;
    changes.set(code, null);
    replaced.push(code);
  }
  return { changes, applied: unique(applied), replaced: unique(replaced) };
}

// ---------------------------------------------------------------------------
// Cobrança (só a relação com o contrato: a regra de cobrança é a de sempre, em contract-sync)
// ---------------------------------------------------------------------------

/**
 * - `sem_contrato`: o cliente não tem contrato valendo (o que ligar fica sem cobrança);
 * - `no_contrato`: o contrato tem este pacote (o que ele vendeu já está pago);
 * - `fora_do_contrato`: o contrato não tem este pacote (o que tiver preço avulso vira aditivo; o resto, cortesia).
 */
export type PackageContractRelation = "sem_contrato" | "no_contrato" | "fora_do_contrato";

export interface PackageBilling {
  relation: PackageContractRelation;
  /** `no_contrato`: a versão do pacote que o contrato vendeu (pode ser anterior à vigente). */
  contractVersion: number | null;
  /**
   * Com contrato: unidades que a aplicação ligaria (pacote e dependências) e que o contrato ainda NÃO paga, nem pela
   * lista vendida do pacote, nem como módulo avulso. São as que a regra de cobrança trata como avulsas.
   */
  notInContract: string[];
}

/**
 * Relação entre o pacote e o contrato que recebe o que for ligado (`currentErpContract`). Só leitura e sem valores: o
 * que será cobrado continua decidido por `decideErpContractSync` quando o ERP aplica a alteração.
 */
export function packageBilling(contractItems: readonly Pick<ProposalItem, "erp">[] | null, packageId: string, plan: Pick<PackagePlan, "turnOn">): PackageBilling {
  if (!contractItems) return { relation: "sem_contrato", contractVersion: null, notInContract: [] };
  const paid = contractErpUnits(contractItems);
  const notInContract = plan.turnOn.map((t) => t.code).filter((code) => !paid.has(code));
  const sold = contractItems.find((item) => item.erp?.kind === "pacote" && item.erp.packageId === packageId)?.erp;
  if (sold?.kind === "pacote") return { relation: "no_contrato", contractVersion: sold.packageVersion, notInContract };
  return { relation: "fora_do_contrato", contractVersion: null, notInContract };
}

// ---------------------------------------------------------------------------
// O que vai para a tela
// ---------------------------------------------------------------------------

/**
 * Pacote aplicável como a tela o recebe: nome, descrição, versão, unidades, adicionais, o plano e, só para quem vê
 * valores, a relação com o contrato. NUNCA preço (mensalidade e implantação do pacote ficam na Gestão de Produtos e no
 * Financeiro, para quem tem a permissão de valores).
 */
export interface PackageOption {
  id: string;
  name: string;
  description: string | null;
  segment: CommercialSegment;
  version: number;
  units: string[];
  addons: string[];
  plan: PackagePlan;
  /**
   * Relação com o contrato do cliente. null = quem lê não vê valores (`financeiro.valores.ver`): a tela não sabe nem
   * diz se o cliente tem contrato ou que pacote o contrato tem, como o resto da aba.
   */
  billing: PackageBilling | null;
}

/**
 * Pacotes aplicáveis a uma empresa, cada um com o plano pronto. `companyKind` null (empresa ainda não criada no ERP, ou
 * tipo desconhecido) traz os pacotes de todos os segmentos, e cada plano usa o segmento do próprio pacote como o tipo
 * da empresa (é o tipo com que ela será criada).
 */
export function packageOptions(input: {
  index: ErpCatalogIndex;
  packages: readonly ProductPackage[];
  /** Hoje (AAAA-MM-DD, fuso da operação): decide a versão vigente. */
  today: string;
  companyKind: string | null | undefined;
  items: readonly ErpLicenseItem[];
  now: Date;
  /**
   * Contrato que recebe o que for ligado, SÓ quando quem lê vê valores (`contractItems` null = cliente sem contrato
   * valendo). null = quem lê não vê valores: a relação com o contrato não é calculada e nada dela vai para a tela.
   */
  billing: { contractItems: readonly Pick<ProposalItem, "erp">[] | null } | null;
}): PackageOption[] {
  return applicablePackages(input.packages, input.today, input.companyKind).map(({ pkg, version }) => {
    const addons = unique(packageAddons(version));
    const plan = planPackageApplication({ index: input.index, items: input.items, companyKind: catalogCompanyKind(input.companyKind) ?? pkg.segment, version: { units: version.units, addons }, now: input.now });
    return {
      id: pkg.id,
      name: pkg.name,
      description: pkg.description,
      segment: pkg.segment,
      version: version.version,
      units: unique(version.units),
      addons: addons.filter((code) => !version.units.includes(code)),
      plan,
      billing: input.billing ? packageBilling(input.billing.contractItems, pkg.id, plan) : null,
    };
  });
}
