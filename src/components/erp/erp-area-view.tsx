"use client";

import * as React from "react";
import { Check, Lock, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { areaCounts, areaSections, isOfferAvailable, unitOffer, type ErpAreaSection, type ErpOfferLookup, type ErpUnitOffer } from "@/domain/erp/areas";
import { isOffState, isOnState, type ErpDraftChange, type ErpLicenseItem } from "@/domain/erp/license";
import { erpPriceText, priceOf, type ErpCommercialView, type ErpUnitPrice } from "@/domain/erp/pricing";
import { formatCurrency } from "@/lib/format";
import type { ErpCompanyView, ErpItemRow } from "@/server/erp/company-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { fmtDate } from "./erp-format";
import { contractedOn, desiredOn, rowsOfferLookup } from "./erp-offer";

/**
 * Visão por área da aba Módulos ERP: um cartão por área do ERP (a mesma tabela que o ERP usa para mostrar ou esconder o
 * menu da empresa) e, ao tocar, um painel com o que está ligado, o que pode ligar agora, o que precisa de outro item
 * antes e o que o ERP ainda não liberou. Escolher só prepara o rascunho: o envio é a revisão de sempre.
 */
export interface ErpAreaViewProps {
  view: ErpCompanyView;
  /** Preço de ligar e o contrato (null = a pessoa não vê valores: nada de preço na tela). */
  commercial: ErpCommercialView | null;
  /** Soma do que foi preparado («+R$ 49,90 por mês · 1 sem preço (cortesia)»); null sem preço ou sem escolha. */
  priceLine: string | null;
  contracted: ReadonlyMap<string, ErpLicenseItem>;
  draft: ReadonlyMap<string, ErpDraftChange>;
  /** Pode preparar alterações (permissão e ERP respondendo). */
  canChange: boolean;
  /** Por que não dá para preparar agora (ERP sem resposta); null quando dá. */
  lockedReason: string | null;
  /** Alterações preparadas (unidades, exibição e modo). */
  pending: number;
  /** Por que o envio está travado agora; null quando dá para revisar e enviar. */
  reviewBlockedReason: string | null;
  onDraft: (code: string, change: ErpDraftChange | null) => void;
  onOpenItem: (code: string) => void;
  onReview: () => void;
}

/** Por que o ERP ainda não liberou, em palavras simples (a situação técnica completa fica nos detalhes). */
const NOT_RELEASED: Record<string, string> = {
  EXT: "Aguardando a homologação no ERP.",
  DEV: "Em desenvolvimento no ERP.",
  PLAN: "Planejado no ERP.",
  NAO: "Ainda não existe no ERP.",
  DESC: "Descontinuado no ERP.",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function ErpAreaView({ view, commercial, priceLine, contracted, draft, canChange, lockedReason, pending, reviewBlockedReason, onDraft, onOpenItem, onReview }: ErpAreaViewProps) {
  const byCode = React.useMemo(() => new Map(view.items.map((i) => [i.code, i])), [view.items]);
  const lookup = React.useMemo(() => rowsOfferLookup(byCode), [byCode]);
  const isContracted = React.useMemo(() => contractedOn(contracted), [contracted]);
  const isDesired = React.useMemo(() => desiredOn(contracted, draft), [contracted, draft]);
  const moduleNames = React.useMemo(() => new Map(view.modules.map((m) => [m.code, m.name])), [view.modules]);
  const sections = React.useMemo(
    () =>
      areaSections({
        areas: view.areas ?? [],
        units: view.items.filter((i) => i.role === "unit").map((i) => ({ code: i.code, module: i.module, kinds: i.kinds })),
        companyKind: view.erp?.kind ?? view.link?.erpKind ?? null,
        isContracted,
        moduleName: (code) => moduleNames.get(code) ?? null,
      }),
    [view.areas, view.items, view.erp?.kind, view.link?.erpKind, isContracted, moduleNames],
  );
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  const open = sections.find((s) => s.key === openKey) ?? null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="erp-areas-title">
      <div>
        <h2 id="erp-areas-title" className="text-base font-semibold">
          O que esta empresa tem no ERP
        </h2>
        <p className="text-xs text-muted">Cada cartão é uma área do menu do ERP. Área «Não contratada» fica bloqueada para a empresa lá.</p>
        {commercial ? <ContractLine commercial={commercial} /> : null}
      </div>
      {lockedReason ? (
        <p className="flex items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-muted">
          <Lock className="size-4 shrink-0" aria-hidden />
          {lockedReason}
        </p>
      ) : null}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Áreas do ERP">
        {sections.map((section) => (
          <AreaCard
            key={section.key}
            section={section}
            counts={areaCounts(section, lookup, isContracted)}
            chosen={section.units.filter((code) => draft.has(code)).length}
            onOpen={() => setOpenKey(section.key)}
          />
        ))}
      </ul>
      <AreaPanel
        section={open}
        byCode={byCode}
        lookup={lookup}
        contracted={contracted}
        draft={draft}
        isContracted={isContracted}
        isDesired={isDesired}
        canChange={canChange}
        prices={commercial?.prices ?? null}
        priceLine={priceLine}
        pending={pending}
        reviewBlockedReason={reviewBlockedReason}
        onDraft={onDraft}
        onClose={() => setOpenKey(null)}
        onOpenItem={(code) => {
          setOpenKey(null);
          onOpenItem(code);
        }}
        onReview={() => {
          setOpenKey(null);
          onReview();
        }}
      />
    </section>
  );
}

function AreaCard({ section, counts, chosen, onOpen }: { section: ErpAreaSection; counts: ReturnType<typeof areaCounts>; chosen: number; onOpen: () => void }) {
  const on = counts.on > 0;
  const status = on ? "Ligado" : section.origin === "outros" ? "Nenhum ligado" : "Não contratado";
  const action = on ? "Ver e alterar" : counts.canAdd ? "Adicionar" : "Ver itens";
  const parts = [
    on ? plural(counts.on, "ligado", "ligados") : null,
    counts.canAdd ? `${counts.canAdd} para adicionar` : on ? null : "nada para adicionar agora",
    counts.unavailable ? `${counts.unavailable} ainda não ${counts.unavailable === 1 ? "liberado" : "liberados"} pelo ERP` : null,
  ].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex h-full w-full flex-col gap-2 rounded-xl border bg-surface p-4 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
          chosen ? "border-brand/60" : "border-border",
        )}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="text-base font-semibold text-foreground">{section.title}</span>
          <Badge variant={on ? "success" : "muted"} size="sm">
            {status}
          </Badge>
        </span>
        {section.description ? <span className="text-xs text-muted">{section.description}</span> : null}
        <span className="text-sm text-muted">{parts.join(" · ")}</span>
        <span className="mt-auto flex items-center justify-between gap-2 pt-1">
          {chosen ? (
            <Badge variant="brand" size="sm">
              {plural(chosen, "alteração preparada", "alterações preparadas")}
            </Badge>
          ) : (
            <span />
          )}
          <span
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium",
              !on && counts.canAdd ? "bg-brand text-white" : "border border-border-strong text-foreground",
            )}
            aria-hidden
          >
            {!on && counts.canAdd ? <Plus className="size-4" /> : null}
            {action}
          </span>
        </span>
      </button>
    </li>
  );
}

interface PanelProps {
  section: ErpAreaSection | null;
  byCode: ReadonlyMap<string, ErpItemRow>;
  lookup: ErpOfferLookup;
  contracted: ReadonlyMap<string, ErpLicenseItem>;
  draft: ReadonlyMap<string, ErpDraftChange>;
  isContracted: (code: string) => boolean;
  isDesired: (code: string) => boolean;
  canChange: boolean;
  /** Preço de cada unidade (null = sem preço na tela). */
  prices: ErpCommercialView["prices"] | null;
  priceLine: string | null;
  pending: number;
  reviewBlockedReason: string | null;
  onDraft: (code: string, change: ErpDraftChange | null) => void;
  onClose: () => void;
  onOpenItem: (code: string) => void;
  onReview: () => void;
}

interface PanelRow {
  row: ErpItemRow;
  drafted: ErpDraftChange | null;
  offer: ErpUnitOffer;
}

/** Agrupa as unidades da área para o painel (com o rascunho: o que foi escolhido libera quem dependia dele). */
function panelGroups(section: ErpAreaSection, p: Pick<PanelProps, "byCode" | "lookup" | "draft" | "isContracted" | "isDesired">) {
  const groups = { ligados: [] as PanelRow[], podeLigar: [] as PanelRow[], precisa: [] as PanelRow[], naoLiberado: [] as PanelRow[] };
  for (const code of section.units) {
    const row = p.byCode.get(code);
    if (!row) continue;
    const drafted = p.draft.get(code) ?? null;
    if (p.isContracted(code)) {
      groups.ligados.push({ row, drafted, offer: { kind: "ligado" } });
      continue;
    }
    if (drafted && (isOnState(drafted.state) || drafted.state === "activation_scheduled")) {
      // Escolhido: continua em «Pode ligar agora», com o que entra junto.
      groups.podeLigar.push({ row, drafted, offer: unitOffer(code, p.lookup, (c) => c !== code && p.isDesired(c)) });
      continue;
    }
    const offer = unitOffer(code, p.lookup, p.isDesired);
    if (offer.kind === "pode_ligar") groups.podeLigar.push({ row, drafted, offer });
    else if (offer.kind === "precisa_antes") groups.precisa.push({ row, drafted, offer });
    else groups.naoLiberado.push({ row, drafted, offer });
  }
  return groups;
}

function AreaPanel(props: PanelProps) {
  const { section, onClose } = props;
  return (
    <Drawer open={Boolean(section)} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DrawerContent size="md" dismissOnOutsideClick>
        {section ? <PanelContent {...props} section={section} /> : null}
      </DrawerContent>
    </Drawer>
  );
}

function PanelContent({ section, byCode, lookup, contracted, draft, isContracted, isDesired, canChange, prices, priceLine, pending, reviewBlockedReason, onDraft, onClose, onOpenItem, onReview }: PanelProps & { section: ErpAreaSection }) {
  const groups = panelGroups(section, { byCode, lookup, draft, isContracted, isDesired });
  const nameOf = (code: string) => byCode.get(code)?.name ?? code;
  const listNames = (codes: readonly string[]) => {
    const names = codes.map(nameOf);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} ou ${names[names.length - 1]}` : (names[0] ?? "");
  };
  const turnOn = (code: string) => onDraft(code, { code, state: "active" });
  const priceFor = (code: string) => (prices ? priceOf(prices, code) : null);
  const empty = !groups.ligados.length && !groups.podeLigar.length && !groups.precisa.length && !groups.naoLiberado.length;

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{section.title}</DrawerTitle>
        <DrawerDescription>{section.description ?? "Itens desta área no ERP desta empresa."}</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-5">
        {!canChange ? <p className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-muted">Só consulta: seu perfil não altera os módulos desta empresa, ou o ERP não respondeu agora.</p> : null}
        {empty ? <p className="text-sm text-muted">Nenhum item desta área se aplica a esta empresa.</p> : null}

        <Group title="Ligados" count={groups.ligados.length}>
          {groups.ligados.map(({ row, drafted }) => {
            const item = contracted.get(row.code) ?? null;
            const turningOff = drafted && (isOffState(drafted.state) || drafted.state === "suspension_scheduled");
            return (
              <PanelItem key={row.code} row={row} onDetails={() => onOpenItem(row.code)} note={stateNote(item)}>
                {drafted ? (
                  <>
                    <Badge variant={turningOff ? "warning" : "brand"} size="sm">
                      {turningOff ? "Vai desligar" : "Alterado"}
                    </Badge>
                    {canChange ? (
                      <Button variant="ghost" size="sm" onClick={() => onDraft(row.code, null)}>
                        Desfazer
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Badge variant="success" size="sm">
                      Ligado
                    </Badge>
                    {canChange ? (
                      <Button variant="ghost" size="sm" onClick={() => onDraft(row.code, { code: row.code, state: "inactive" })}>
                        Desligar
                      </Button>
                    ) : null}
                  </>
                )}
              </PanelItem>
            );
          })}
        </Group>

        <Group title="Pode ligar agora" count={groups.podeLigar.length}>
          {groups.podeLigar.map(({ row, drafted, offer }) => (
            <PanelItem
              key={row.code}
              row={row}
              price={priceFor(row.code)}
              onDetails={() => onOpenItem(row.code)}
              note={offer.kind === "pode_ligar" && offer.together.length ? `Liga junto: ${offer.together.map(nameOf).join(", ")}${prices ? ` (${offer.together.map((c) => erpPriceText(priceOf(prices, c))).join("; ")})` : ""}.` : null}
            >
              {drafted ? (
                <>
                  <Badge variant="brand" size="sm">
                    <Check aria-hidden /> Escolhido
                  </Badge>
                  {canChange ? (
                    <Button variant="ghost" size="sm" onClick={() => onDraft(row.code, null)}>
                      Desfazer
                    </Button>
                  ) : null}
                </>
              ) : canChange ? (
                <Button size="lg" onClick={() => turnOn(row.code)} aria-label={`Ligar ${row.name}`}>
                  <Plus aria-hidden /> Ligar
                </Button>
              ) : null}
            </PanelItem>
          ))}
        </Group>

        <Group title="Precisa de outro item antes" count={groups.precisa.length}>
          {groups.precisa.map(({ row, offer }) => {
            if (offer.kind !== "precisa_antes") return null;
            // Alternativas que dá para ligar agora (do primeiro grupo que falta): um toque liga as duas.
            const options = offer.blocked ? [] : (offer.missing.find((group) => group.some((c) => isOfferAvailable(unitOffer(c, lookup, isDesired)))) ?? []).filter((c) => isOfferAvailable(unitOffer(c, lookup, isDesired)));
            return (
              <PanelItem
                key={row.code}
                row={row}
                price={offer.blocked ? null : priceFor(row.code)}
                onDetails={() => onOpenItem(row.code)}
                note={
                  offer.blocked
                    ? `Precisa de ${offer.missing.map(listNames).join(" e de ")}, que o ERP ainda não liberou.`
                    : `Precisa de um destes ligado: ${offer.missing.map(listNames).join("; e de um destes: ")}.`
                }
              >
                {canChange && options.length ? (
                  <span className="flex flex-wrap justify-end gap-1.5">
                    {options.map((option) => (
                      <Button
                        key={option}
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          turnOn(option);
                          turnOn(row.code);
                        }}
                      >
                        <Plus aria-hidden /> Ligar com {nameOf(option)}
                      </Button>
                    ))}
                  </span>
                ) : null}
              </PanelItem>
            );
          })}
        </Group>

        <Group title="Ainda não liberado pelo ERP" count={groups.naoLiberado.length}>
          {groups.naoLiberado.map(({ row }) => (
            <PanelItem key={row.code} row={row} onDetails={() => onOpenItem(row.code)} note={NOT_RELEASED[row.devStatus] ?? `O ERP ainda não liberou (${row.devStatusLabel.toLowerCase()}).`} muted />
          ))}
        </Group>
      </DrawerBody>
      <DrawerFooter>
        <div className="text-sm text-muted sm:mr-auto sm:self-center">
          <p>{pending ? plural(pending, "alteração preparada", "alterações preparadas") : "Nada escolhido ainda."}</p>
          {pending && priceLine ? <p className="text-xs font-medium text-foreground">{priceLine}</p> : null}
        </div>
        <Button variant="outline" onClick={onClose}>
          Fechar
        </Button>
        {pending ? (
          <Button onClick={onReview} disabled={Boolean(reviewBlockedReason)} title={reviewBlockedReason ?? undefined}>
            Revisar e enviar
          </Button>
        ) : null}
      </DrawerFooter>
    </>
  );
}

/** Situação do contratado que vale mencionar (teste, desligamento agendado, suspenso...). */
function stateNote(item: ErpLicenseItem | null): string | null {
  if (!item) return null;
  if (item.state === "trial") return item.until ? `Em teste até ${fmtDate(item.until)}.` : "Em teste.";
  if (item.state === "suspension_scheduled") return item.effectiveAt ? `Desliga em ${fmtDate(item.effectiveAt)}.` : "Desligamento agendado.";
  return null;
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
        {title} <span className="font-normal">({count})</span>
      </h3>
      <ul className="divide-y divide-border rounded-xl border border-border">{children}</ul>
    </div>
  );
}

const PRICE_TONE: Record<ErpUnitPrice["kind"], string> = { cobrado: "text-foreground", incluido: "text-success-fg", sem_preco: "text-warning-fg" };

function PanelItem({ row, note, price, muted, onDetails, children }: { row: ErpItemRow; note: string | null; price?: ErpUnitPrice | null; muted?: boolean; onDetails: () => void; children?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:gap-3">
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium", muted ? "text-muted" : "text-foreground")}>
          {row.name} <span className="font-mono text-[11px] font-normal text-muted">{row.code}</span>
        </p>
        {row.description ? <p className="line-clamp-2 text-xs text-muted">{row.description}</p> : null}
        {price ? <p className={cn("mt-0.5 text-sm font-medium", PRICE_TONE[price.kind])}>{erpPriceText(price)}</p> : null}
        {note ? <p className="mt-0.5 text-xs text-foreground/80">{note}</p> : null}
        <button type="button" onClick={onDetails} className="mt-0.5 text-xs text-brand-fg underline-offset-4 hover:underline">
          Detalhes
        </button>
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div> : null}
    </li>
  );
}

/** Contrato que recebe o que for ligado (ou o aviso de cliente sem contrato). */
function ContractLine({ commercial }: { commercial: ErpCommercialView }) {
  const contract = commercial.contract;
  if (!contract) {
    return <p className="mt-1 text-xs font-medium text-warning-fg">Cliente sem contrato: o que for ligado agora fica sem cobrança.</p>;
  }
  const parts = [
    contract.number ? `Contrato ${contract.number}` : "Contrato vigente",
    contract.monthlyTotal !== null ? `mensalidade ${formatCurrency(contract.monthlyTotal)}` : null,
    contract.packages.length ? `${contract.packages.length === 1 ? "pacote" : "pacotes"} ${contract.packages.join(", ")}` : null,
  ].filter(Boolean);
  return <p className="mt-1 text-xs text-muted">{parts.join(" · ")}</p>;
}

/** Barra fixa embaixo: o que foi preparado e o caminho para enviar (a revisão de sempre). */
export function ErpPendingBar({ count, names, priceLine, blockedReason, onDiscard, onReview }: { count: number; names: string[]; priceLine?: string | null; blockedReason: string | null; onDiscard: () => void; onReview: () => void }) {
  return (
    <div
      className="sticky bottom-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom)+8px)] z-10 flex flex-wrap items-center gap-2 rounded-xl border border-brand/40 bg-surface/95 px-4 py-3 shadow-card backdrop-blur md:bottom-3"
      role="region"
      aria-label="Alterações preparadas"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{plural(count, "alteração preparada", "alterações preparadas")}</p>
        {names.length ? <p className="truncate text-xs text-muted">{names.join(" · ")}</p> : null}
        {priceLine ? <p className="text-xs font-medium text-foreground">{priceLine}</p> : null}
        {blockedReason ? <p className="text-xs text-warning-fg">{blockedReason}</p> : null}
      </div>
      <Button variant="ghost" size="sm" onClick={onDiscard}>
        Descartar
      </Button>
      <Button size="lg" onClick={onReview} disabled={Boolean(blockedReason)}>
        Revisar e enviar
      </Button>
    </div>
  );
}
