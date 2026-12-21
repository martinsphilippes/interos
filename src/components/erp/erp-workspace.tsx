"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { AlertTriangle, ArrowLeft, ChevronDown, Copy, History, LayoutGrid, PackageCheck, RefreshCw, TowerControl } from "lucide-react";
import { ERP_CONTROL_MODE_LABELS, ERP_DISPLAY_LABELS, ERP_DISPLAY_MODES, ERP_ITEM_STATE_LABELS, isOnState, type ErpControlMode, type ErpDisplayMode } from "@/domain/erp/license";
import type { ErpLicenseItemState } from "@/domain/erp/types";
import type { PackageDraftMerge, PackageOption } from "@/domain/erp/package-plan";
import { erpPriceSummary, erpPriceSummaryText, type ErpCommercialView } from "@/domain/erp/pricing";
import { formatCurrency } from "@/lib/format";
import type { ErpCompanyView } from "@/server/erp/company-view";
import type { ErpUsageView } from "@/server/erp/tower-view";
import { importErpCatalogAction, loadErpUsageAction, refreshErpStateAction, type ChangeOutcome } from "@/server/erp/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useErpDisplayDraft, useErpDraft, useErpDraftPackage } from "./erp-draft-store";
import { endOfDayIso, fmtDate, fmtDateTime, plural, startOfDayIso } from "./erp-format";
import { ErpModuleTree, useContracted, type DateActionKind } from "./erp-module-tree";
import { ErpAreaView, ErpPendingBar } from "./erp-area-view";
import { desiredOn, draftPriceChanges, rowsOfferLookup } from "./erp-offer";
import { ErpReviewDialog } from "./erp-review-dialog";
import { ErpPackagePanel } from "./erp-package-panel";
import { ErpItemDrawer } from "./erp-item-drawer";
import { ErpHistoryList, ErpOpenChangeCard, ErpProvisioningCard, type ErpChangeCaps } from "./erp-changes";
import { ErpTowerPanel } from "./erp-tower-panel";
import { ErpLicenseHistoryPanel } from "./erp-license-history";
import { ErpLinkPanel } from "./erp-link-panel";
import type { ProvisionDefaults } from "./erp-provision-dialog";

export interface ErpWorkspaceCaps extends ErpChangeCaps {
  history: boolean;
  tower: boolean;
  importCatalog: boolean;
  /** Tela do cadastro de pacotes comerciais; null = a pessoa não tem acesso a ela (o «Aplicar pacote» só diz onde fica). */
  packagesAdminHref: string | null;
}

export type ErpSubView = "modulos" | "torre" | "historico";

export interface ErpWorkspaceProps {
  clientId: string;
  clientName: string;
  view: ErpCompanyView;
  /** Preço de ligar cada item e o contrato (null = a pessoa não vê valores, ou a leitura falhou). */
  commercial?: ErpCommercialView | null;
  caps: ErpWorkspaceCaps;
  defaults: ProvisionDefaults;
  initialView?: ErpSubView;
}

const MODE_SHORT: Record<ErpControlMode, string> = { legacy: "Legado", shadow: "Observação", enforced: "Contrato aplicado" };

/** Verbo da alteração preparada, para a barra de baixo. */
const DRAFT_VERBS: Partial<Record<ErpLicenseItemState, string>> = {
  active: "Ligar",
  inactive: "Desligar",
  trial: "Testar",
  activation_scheduled: "Ligar na data",
  suspension_scheduled: "Desligar na data",
  suspended: "Suspender",
  read_only: "Somente leitura",
};

export function ErpWorkspace(props: ErpWorkspaceProps) {
  const { view, caps } = props;
  if (view.state === "nao_configurado") {
    return (
      <EmptyState
        title="Integração com o ERP Intercert não configurada"
        description={
          caps.importCatalog && view.integration.missing.length
            ? `Neste ambiente faltam as variáveis: ${view.integration.missing.join(", ")}. Veja Administração › Integrações.`
            : "Este ambiente ainda não está ligado ao ERP. Quando a integração for ativada, os módulos da empresa aparecem aqui."
        }
      />
    );
  }
  if (view.state === "sem_catalogo") return <MissingCatalog view={view} canImport={caps.importCatalog} />;
  if (view.state === "sem_vinculo") {
    return (
      <div className="flex flex-col gap-4">
        {view.provisioning ? <ErpProvisioningCard change={view.provisioning} caps={caps} /> : null}
        <ErpLinkPanel clientId={props.clientId} view={view} canProvision={caps.provision} defaults={props.defaults} />
      </div>
    );
  }
  return <Workspace {...props} />;
}

function MissingCatalog({ view, canImport }: { view: ErpCompanyView; canImport: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <EmptyState
      title="Catálogo de módulos do ERP ainda não importado"
      description={`${view.catalogError ?? "O INTEROS ainda não leu o catálogo do ERP."} Sem o catálogo não dá para mostrar nem alterar os módulos.`}
      action={
        canImport ? (
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const res = await importErpCatalogAction().catch(() => ({ ok: false as const, error: "A conexão caiu." }));
              setBusy(false);
              if (res.ok) toast.success(`Catálogo ${res.data.version} importado.`);
              else toast.error(res.error);
              router.refresh();
            }}
          >
            Importar catálogo agora
          </Button>
        ) : undefined
      }
    />
  );
}

function Workspace({ clientId, clientName, view, commercial = null, caps, initialView }: ErpWorkspaceProps) {
  const router = useRouter();
  const [sub, setSub] = React.useState<ErpSubView>(initialView && (initialView !== "torre" || caps.tower) && (initialView !== "historico" || caps.history) ? initialView : "modulos");
  const contracted = useContracted(view);
  const byCode = React.useMemo(() => new Map(view.items.map((i) => [i.code, i])), [view.items]);
  // o estado mostrado é confiável: licença registrada no INTEROS, ou a leitura do ERP respondeu (senão a lista pode vir
  // vazia só porque o ERP não respondeu, e a limpeza do rascunho apagaria o que foi preparado)
  const settled = !view.license.initial || Boolean(view.erp?.ok);
  const { draft, list, set, setMany, clear } = useErpDraft(clientId, contracted, settled);
  // «Aplicar pacote»: o pacote de onde a seleção partiu (motivo sugerido na revisão e origem gravada na alteração)
  const draftPackage = useErpDraftPackage(clientId, draft);
  const [packageOpen, setPackageOpen] = React.useState(false);
  const currentMode = (view.erp?.mode ?? null) as ErpControlMode | null;
  const [modeDraft, setModeDraft] = React.useState<ErpControlMode | null>(null);
  const pendingMode = modeDraft && modeDraft !== currentMode ? modeDraft : null;
  // exibição do que está desligado (fase A): padrão da empresa e escolha por unidade, sem aprovação
  const ownDisplays = React.useMemo(() => new Map(view.license.displays.map((d) => [d.code, d.display])), [view.license.displays]);
  const displayDraft = useErpDisplayDraft(clientId, { display: view.license.display, displays: ownDisplays }, settled);
  const companyDisplay = displayDraft.companyDefault ?? view.license.display;
  const unitDisplays = React.useMemo(() => {
    const out = new Map<string, { display: ErpDisplayMode | null; drafted: boolean }>();
    for (const [code, d] of ownDisplays) out.set(code, { display: d, drafted: false });
    for (const [code, d] of displayDraft.units) out.set(code, { display: d, drafted: true });
    return out;
  }, [ownDisplays, displayDraft.units]);
  const pending = list.length + (pendingMode ? 1 : 0) + displayDraft.count;
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [conflict, setConflict] = React.useState<string | null>(null);
  const [openItem, setOpenItem] = React.useState<string | null>(null);
  const [dateAction, setDateAction] = React.useState<{ code: string; kind: DateActionKind } | null>(null);
  const [usage, setUsage] = React.useState<{ loading: boolean; data: ErpUsageView | null }>({ loading: false, data: null });
  const [refreshing, setRefreshing] = React.useState(false);
  // Cartões por área (padrão) ou o catálogo completo (árvore técnica). Sem a tabela de áreas no catálogo, só a árvore.
  const hasAreas = Boolean(view.areas?.length);
  const [layout, setLayout] = React.useState<"areas" | "catalogo">("areas");
  const showAreas = hasAreas && layout === "areas";
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  const erpDown = Boolean(view.erp && !view.erp.ok);
  const locked = Boolean(view.openChange) || erpDown;
  const sendBlockedReason = view.openChange
    ? "Há uma alteração em andamento nesta empresa (acima). Você pode preparar a próxima; o envio fica liberado quando ela terminar."
    : erpDown
      ? "O ERP não respondeu agora: a edição fica travada até ele responder (o estado abaixo é o último confirmado)."
      : null;
  // Com alteração aberta, a pessoa ainda pode preparar (a seleção fica guardada); só o envio espera.
  const canEdit = caps.change && !erpDown;
  const reviewBlockedReason = !caps.change ? "Seu perfil não envia alterações ao ERP." : locked ? sendBlockedReason : null;
  // O pacote é aplicado sobre o contratado de agora e termina na revisão: com alteração em andamento (o contratado vai
  // mudar e a revisão não abre) ou sem a leitura do ERP, o botão fica indisponível, com o motivo escrito.
  const packageBlockedReason = view.openChange
    ? "há uma alteração em andamento nesta empresa (acima). Fica disponível quando ela terminar."
    : erpDown
      ? "o ERP não respondeu agora. Fica disponível quando a leitura voltar."
      : null;
  const nameOf = React.useCallback((code: string) => byCode.get(code)?.name ?? code, [byCode]);
  const pendingNames = [
    ...list.map((c) => `${DRAFT_VERBS[c.state] ?? "Alterar"} ${nameOf(c.code)}`),
    ...(pendingMode ? ["Controle no ERP"] : []),
    ...(displayDraft.count ? ["Exibição do que está desligado"] : []),
  ];
  // Soma do que vai ligar (escolhas e obrigatórias que entram junto), pelo preço de cada item; a revisão confere.
  const priceLine = React.useMemo(() => {
    if (!commercial || !list.length) return null;
    const changes = draftPriceChanges(list, contracted, rowsOfferLookup(byCode), desiredOn(contracted, draft));
    return erpPriceSummaryText(erpPriceSummary(changes, commercial.prices), Boolean(commercial.contract), (v) => formatCurrency(v)) || null;
  }, [commercial, list, contracted, byCode, draft]);
  const discardAll = () => {
    clear();
    displayDraft.clear();
    setModeDraft(null);
  };
  /** «Levar para a revisão» do painel do pacote: preenche a seleção da aba e abre a revisão de sempre (nada é enviado). */
  const applyPackage = (option: PackageOption, merge: PackageDraftMerge) => {
    setMany(merge.changes);
    draftPackage.set(merge.applied.length ? { id: option.id, name: option.name, version: option.version, codes: merge.applied } : null);
    setPackageOpen(false);
    // Só desfez o que estava preparado (o pacote já estava aplicado): não há o que revisar.
    const left = new Set(list.map((d) => d.code));
    for (const [code, change] of merge.changes) {
      if (change) left.add(code);
      else left.delete(code);
    }
    if (left.size || pendingMode || displayDraft.count) setReviewOpen(true);
    else toast.info("Nada a enviar: o pacote já está aplicado e a seleção preparada foi desfeita.");
  };

  const counts = React.useMemo(() => {
    const units = view.items.filter((i) => i.role === "unit");
    const on = units.filter((u) => isOnState(contracted.get(u.code)?.state ?? null));
    const activeNow = units.filter((u) => u.status?.operational.state === "ativo" || u.status?.operational.state === "em_encerramento");
    const configured = on.filter((u) => u.status?.operational.state === "ativo" && (!u.status.configuration || u.status.configuration.ready));
    return { units: units.length, contracted: on.length, configured: configured.length, active: activeNow.length };
  }, [view.items, contracted]);

  async function refresh() {
    setRefreshing(true);
    await refreshErpStateAction({ clientId }).catch(() => null);
    router.refresh();
    setRefreshing(false);
  }

  async function loadUsage() {
    setUsage({ loading: true, data: null });
    const res = await loadErpUsageAction({ clientId }).catch(() => ({ ok: false as const, error: "A conexão caiu." }));
    if (res.ok) setUsage({ loading: false, data: res.data });
    else setUsage({ loading: false, data: { from: "", to: "", totals: null, limits: null, byUnit: {}, error: res.error } });
  }

  function onDone(outcome: ChangeOutcome) {
    clear();
    displayDraft.clear();
    setModeDraft(null);
    setConflict(null);
    if (outcome.status === "aplicada") toast.success(`Aplicada pelo ERP (versão ${outcome.licenseVersion ?? "—"}).`);
    else if (outcome.status === "aguardando_aprovacao") toast.info("Enviada para aprovação.");
    else if (outcome.status === "falhou") toast.warning(outcome.nextAttemptAt ? "Registrada. O ERP ainda não confirmou: a sincronização continua sozinha." : "O ERP não aplicou, e não haverá nova tentativa automática. Veja o motivo no quadro da alteração.");
    else toast.error("O ERP recusou a alteração. Veja o histórico.");
    router.refresh();
  }

  const companyName = view.erp?.companyName ?? view.link?.erpCompanyName ?? clientName;
  const erpId = view.link?.erpCompanyId ?? "";

  return (
    <div className="flex flex-col gap-4">
      <header className="sticky top-14 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-canvas/95 px-4 py-3 shadow-card backdrop-blur md:top-topbar">
        <div className="min-w-0 flex-1">
          <p className="hidden text-xs text-muted sm:block">
            ERP Intercert{view.environmentLabel ? ` · ${view.environmentLabel}` : ""}
            {view.host ? ` · ${view.host}` : ""}
          </p>
          <p className="truncate text-base font-semibold">{companyName}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              ID ERP <span className="font-mono text-foreground">{erpId}</span>
              <button
                type="button"
                className="rounded p-0.5 hover:bg-surface-hover"
                aria-label="Copiar ID ERP"
                onClick={() => navigator.clipboard.writeText(erpId).then(() => toast.success("ID ERP copiado."), () => undefined)}
              >
                <Copy className="size-3.5" aria-hidden />
              </button>
            </span>
            {currentMode ? <span className="hidden sm:inline">Controle: {MODE_SHORT[currentMode]}</span> : null}
            <span className="hidden sm:inline" title="Versão da licença emitida pelo INTEROS e confirmada pelo ERP">
              {view.license.appliedVersion ? `Licença v${view.license.appliedVersion}` : "Licença ainda não registrada pelo INTEROS"}
              {view.license.issuedVersion > view.license.appliedVersion ? ` (emitida v${view.license.issuedVersion})` : ""}
              {view.erp?.appliedVersion && view.erp.appliedVersion !== view.license.appliedVersion ? ` · ERP na v${view.erp.appliedVersion}` : ""}
            </span>
            {view.erp?.readAt ? <span className="hidden sm:inline">lido {fmtDateTime(view.erp.readAt)}</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pending > 0 ? (
            <>
              <Badge variant="brand">
                {pending} alteraç{pending === 1 ? "ão preparada" : "ões preparadas"}
              </Badge>
              <Button variant="ghost" size="sm" onClick={discardAll}>
                Descartar
              </Button>
              <Button size="sm" onClick={() => setReviewOpen(true)} disabled={!caps.change || locked} title={sendBlockedReason ?? undefined}>
                Revisar e enviar
              </Button>
            </>
          ) : null}
          <Button variant="outline" size="sm" onClick={refresh} loading={refreshing} aria-label="Atualizar estado do ERP">
            <RefreshCw aria-hidden /> <span className="hidden sm:inline">Atualizar</span>
          </Button>
        </div>
      </header>

      {conflict ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-fg" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {conflict} {pending ? "Sua seleção pendente foi mantida: revise e envie de novo." : "Nada ficou pendente."}
          </span>
        </p>
      ) : null}
      {erpDown ? (
        <p className="flex items-start gap-2 rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-sm text-danger-fg" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Não foi possível ler esta empresa no ERP agora: {view.erp?.error?.message} Mostrando o último estado confirmado pelo INTEROS; alterações ficam travadas até a leitura voltar.
            {view.erp?.error?.requestId ? <span className="ml-1 font-mono text-xs">ref. {view.erp.error.requestId}</span> : null}
          </span>
        </p>
      ) : null}
      {view.license.initial && !erpDown ? (
        <p className="rounded-lg border border-info/35 bg-info-soft px-3 py-2 text-sm text-info-fg">
          O INTEROS ainda não registrou a licença desta empresa: o contratado abaixo é o que ela usa hoje no ERP. O primeiro envio registra esse retrato, sem desligar nada que não esteja na revisão.
        </p>
      ) : null}
      {view.erp?.companyStatus && view.erp.companyStatus !== "active" && view.erp.companyStatus !== "ativa" ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-fg">Situação da empresa no ERP: {view.erp.companyStatus}.</p>
      ) : null}
      {view.erp?.nextTransitionAt ? <p className="text-xs text-muted">Próxima mudança automática no ERP (teste, agendamento ou encerramento): {fmtDate(view.erp.nextTransitionAt)}.</p> : null}
      {view.catalog?.lastError ? <p className="text-xs text-warning-fg">Última conferência do catálogo falhou ({view.catalog.lastError}); usando a versão {view.catalog.version}.</p> : null}

      {view.openChange ? <ErpOpenChangeCard key={`${view.openChange.id}-${view.openChange.updatedAt}`} change={view.openChange} caps={caps} nameOf={nameOf} /> : null}
      {view.provisioning ? <ErpProvisioningCard change={view.provisioning} caps={caps} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl<ErpSubView>
          aria-label="Visão"
          value={sub}
          onChange={setSub}
          options={[
            { value: "modulos", label: "Módulos", icon: <LayoutGrid className="size-4" aria-hidden /> },
            ...(caps.tower ? [{ value: "torre" as const, label: "Torre de Controle", icon: <TowerControl className="size-4" aria-hidden /> }] : []),
            ...(caps.history ? [{ value: "historico" as const, label: "Histórico", icon: <History className="size-4" aria-hidden /> }] : []),
          ]}
        />
        {sub === "modulos" && caps.change ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPackageOpen(true)} disabled={Boolean(packageBlockedReason)} aria-describedby={packageBlockedReason ? "erp-pacote-motivo" : undefined}>
              <PackageCheck aria-hidden /> Aplicar pacote
            </Button>
            <Button variant="ghost" size="sm" aria-expanded={advancedOpen} aria-controls="erp-avancado" onClick={() => setAdvancedOpen((v) => !v)}>
              Configurações avançadas <ChevronDown className={cn("transition-transform", advancedOpen && "rotate-180")} aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>
      {sub === "modulos" && caps.change && packageBlockedReason ? (
        <p id="erp-pacote-motivo" className="-mt-2 text-xs text-muted sm:text-right">
          «Aplicar pacote» indisponível: {packageBlockedReason}
        </p>
      ) : null}
      {sub === "modulos" && caps.change && advancedOpen ? (
        <div id="erp-avancado" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
          <label className="flex items-center gap-2 text-xs text-muted" title="Como a empresa vê no ERP o que está desligado, quando a unidade não tem escolha própria">
            Quando desligado
            <Select
              value={displayDraft.companyDefault ?? ""}
              onChange={(e) => displayDraft.setCompanyDefault((e.target.value || null) as ErpDisplayMode | null)}
              disabled={!canEdit}
              size="sm"
              className="w-56"
              aria-label="Como a empresa vê no ERP o que está desligado (padrão da empresa)"
              options={[
                { value: "", label: `Manter: ${view.license.display ? ERP_DISPLAY_LABELS[view.license.display].toLowerCase() : "—"}${view.license.display && !view.license.displayFixed ? " (padrão do ERP)" : ""}` },
                ...ERP_DISPLAY_MODES.filter((m) => m !== view.license.display).map((m) => ({ value: m, label: ERP_DISPLAY_LABELS[m] })),
              ]}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted">
            Controle no ERP
            <Select
              value={modeDraft ?? ""}
              onChange={(e) => setModeDraft((e.target.value || null) as ErpControlMode | null)}
              disabled={!canEdit}
              size="sm"
              className="w-56"
              aria-label="Modo de controle da licença no ERP"
              options={[
                { value: "", label: `Manter (${currentMode ? MODE_SHORT[currentMode] : "—"})` },
                ...(["legacy", "shadow", "enforced"] as const).filter((m) => m !== currentMode).map((m) => ({ value: m, label: MODE_SHORT[m] })),
              ]}
            />
          </label>
        </div>
      ) : null}
      {pendingMode ? <p className="-mt-2 text-xs text-muted">Preparado: {ERP_CONTROL_MODE_LABELS[pendingMode]}.</p> : null}
      {displayDraft.companyDefault ? (
        <p className="-mt-2 text-xs text-muted">
          Preparado: o que estiver desligado passa a {ERP_DISPLAY_LABELS[displayDraft.companyDefault].toLowerCase()} (exceto as unidades com escolha própria). Não precisa de aprovação.
        </p>
      ) : null}
      {sub === "modulos" && view.license.displaySupported === false ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-fg" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            O ERP desta empresa ainda não aceita exibição por unidade: lá vale só o padrão da empresa.
            {view.license.displays.length ? " As escolhas por unidade registradas no INTEROS não estão valendo no ERP." : ""}
          </span>
        </p>
      ) : null}
      {sub === "modulos" && view.license.displayDivergences.length ? (
        <div className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-fg" role="status">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" aria-hidden /> A exibição no ERP está diferente da registrada no INTEROS
          </p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {view.license.displayDivergences.slice(0, 8).map((d) => (
              <li key={d}>{d}</li>
            ))}
            {view.license.displayDivergences.length > 8 ? <li>e mais {view.license.displayDivergences.length - 8}</li> : null}
          </ul>
          <p className="mt-1 text-xs">O próximo envio reaplica a do INTEROS.</p>
        </div>
      ) : null}

      {sub === "modulos" && showAreas ? (
        <>
          <ErpAreaView
            view={view}
            commercial={commercial}
            priceLine={priceLine}
            contracted={contracted}
            draft={draft}
            canChange={canEdit}
            lockedReason={erpDown ? sendBlockedReason : null}
            pending={pending}
            reviewBlockedReason={reviewBlockedReason}
            onDraft={set}
            onOpenItem={setOpenItem}
            onReview={() => setReviewOpen(true)}
          />
          <div>
            <Button variant="link" size="sm" onClick={() => setLayout("catalogo")}>
              Ver catálogo completo (avançado)
            </Button>
          </div>
        </>
      ) : null}
      {sub === "modulos" && !showAreas ? (
        <>
          {hasAreas ? (
            <div>
              <Button variant="ghost" size="sm" onClick={() => setLayout("areas")}>
                <ArrowLeft aria-hidden /> Voltar para as áreas
              </Button>
            </div>
          ) : (
            <p className="rounded-lg border border-info/35 bg-info-soft px-3 py-2 text-sm text-info-fg">
              A visão por área aparece quando o catálogo do ERP trouxer as áreas do menu (o INTEROS confere sozinho em poucos minutos). Enquanto isso, use o catálogo completo abaixo.
            </p>
          )}
          <p className="text-xs text-muted">
            {plural(counts.contracted, "contratada", "contratadas")} · {plural(counts.active, "ativa", "ativas")} no ERP · {plural(counts.configured, "configurada", "configuradas")} · catálogo {view.catalog?.version ?? "—"} ({view.catalog?.counts.modules ?? 0} módulos, {view.catalog?.counts.sellableUnits ?? 0} unidades vendáveis)
          </p>
          <ErpModuleTree
            view={view}
            canChange={caps.change}
            locked={erpDown}
            lockedReason={erpDown ? sendBlockedReason : null}
            draft={draft}
            onDraft={set}
            unitDisplays={unitDisplays}
            onRequestDate={(code, kind) => setDateAction({ code, kind })}
            onOpenItem={setOpenItem}
          />
        </>
      ) : null}
      {sub === "modulos" && pending > 0 ? <ErpPendingBar count={pending} names={pendingNames} priceLine={priceLine} blockedReason={reviewBlockedReason} onDiscard={discardAll} onReview={() => setReviewOpen(true)} /> : null}
      {sub === "torre" ? <ErpTowerPanel clientId={clientId} counts={counts} usage={usage} onLoadUsage={loadUsage} /> : null}
      {sub === "historico" ? (
        <div className="flex flex-col gap-4">
          {view.link ? <ErpLicenseHistoryPanel clientId={clientId} /> : null}
          <ErpHistoryList changes={view.history ?? []} nameOf={nameOf} />
        </div>
      ) : null}

      <ErpReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        clientId={clientId}
        draft={list}
        commercial={commercial}
        display={displayDraft.payload}
        controlMode={pendingMode}
        packageOrigin={draftPackage.origin}
        onDone={onDone}
        onConflict={(message) => {
          setConflict(message);
          router.refresh();
        }}
      />
      {caps.change ? (
        <ErpPackagePanel
          open={packageOpen}
          onOpenChange={setPackageOpen}
          packages={view.commercialPackages}
          byCode={byCode}
          draft={list}
          initialLicense={view.license.initial}
          packagesAdminHref={caps.packagesAdminHref}
          onApply={applyPackage}
        />
      ) : null}
      <ErpItemDrawer
        item={openItem ? (byCode.get(openItem) ?? null) : null}
        byCode={byCode}
        contracted={contracted}
        draft={draft}
        canChange={canEdit}
        usage={usage}
        onLoadUsage={loadUsage}
        onDraft={set}
        ownDisplay={openItem ? (ownDisplays.get(openItem) ?? null) : null}
        draftDisplay={openItem && displayDraft.units.has(openItem) ? (displayDraft.units.get(openItem) ?? null) : undefined}
        companyDisplay={companyDisplay}
        displayUnsupported={view.license.displaySupported === false}
        onDisplayDraft={displayDraft.setUnit}
        onOpenItem={setOpenItem}
        onClose={() => setOpenItem(null)}
      />
      {dateAction ? (
        <DateActionDialog
          code={dateAction.code}
          name={nameOf(dateAction.code)}
          kind={dateAction.kind}
          onClose={() => setDateAction(null)}
          onConfirm={(date) => {
            const { code, kind } = dateAction;
            set(code, kind === "trial" ? { code, state: "trial", until: endOfDayIso(date) } : { code, state: kind, effectiveAt: startOfDayIso(date) });
            setDateAction(null);
          }}
        />
      ) : null}
    </div>
  );
}

const DATE_COPY: Record<DateActionKind, { title: string; label: string; hint: string }> = {
  trial: { title: "Liberar teste", label: "Teste até", hint: "Fica ligado até o fim do dia escolhido; depois o ERP desliga sozinho, já na data." },
  activation_scheduled: { title: "Agendar ativação", label: "Ativar em", hint: "Continua desligado até a data; o ERP liga sozinho na data." },
  suspension_scheduled: { title: "Agendar desligamento", label: "Desligar em", hint: "Continua ligado até a data. Pendências em andamento seguem a regra do ERP (mostrada na revisão)." },
};

function DateActionDialog({ code, name, kind, onClose, onConfirm }: { code: string; name: string; kind: DateActionKind; onClose: () => void; onConfirm: (date: string) => void }) {
  const [date, setDate] = React.useState("");
  // Amanhã (data local do navegador): datas precisam ser futuras.
  const [min] = React.useState(() => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const copy = DATE_COPY[kind];
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            <span className="font-mono">{code}</span> {name} → {ERP_ITEM_STATE_LABELS[kind].toLowerCase()}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <FormField label={copy.label} htmlFor="erp-date" hint={copy.hint} required>
            <DateInput id="erp-date" value={date} min={min} onChange={(e) => setDate(e.target.value)} />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => onConfirm(date)} disabled={!date || date < min}>
            Preparar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
