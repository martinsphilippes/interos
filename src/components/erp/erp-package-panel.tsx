"use client";

import * as React from "react";
import Link from "next/link";
import { CircleDollarSign, Info, PackageOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ErpDraftChange } from "@/domain/erp/license";
import { mergePackageDraft, packagePrepared, type PackageDraftMerge, type PackageOption, type PackagePlanOn } from "@/domain/erp/package-plan";
import type { ErpItemRow } from "@/server/erp/company-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/empty-state";
import { fmtDate, NOT_RELEASED, plural } from "./erp-format";

/**
 * «Aplicar pacote» da aba Módulos ERP: escolhe um pacote comercial do cadastro (Administração › Produtos › Pacotes) e
 * mostra o que ele faz nesta empresa — o que liga agora, o que já está ligado, o que aguarda o ERP, os adicionais
 * sugeridos (desmarcados) e o que está ligado fora do pacote (mantido, com a opção de desligar). O plano vem pronto do
 * servidor (`packageOptions`, a mesma regra da revisão). O painel NÃO envia nada: «Levar para a revisão» só preenche a
 * seleção da aba e abre o «Revisar e enviar» de sempre.
 */
export interface ErpPackagePanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pacotes aplicáveis a esta empresa, com o plano de cada um (sem preço; `billing` só para quem vê valores). */
  packages: PackageOption[];
  byCode: ReadonlyMap<string, ErpItemRow>;
  /** Seleção já preparada na aba (o pacote entra junto com ela). */
  draft: ErpDraftChange[];
  /** O INTEROS ainda não registrou a licença desta empresa: o primeiro envio não ajusta o contrato sozinho. */
  initialLicense: boolean;
  /** Tela do cadastro de pacotes; null = a pessoa não tem acesso a ela (o painel só diz onde fica). */
  packagesAdminHref: string | null;
  /** Leva a escolha para a seleção da aba e abre a revisão. */
  onApply: (option: PackageOption, merge: PackageDraftMerge) => void;
}

/** Monta o conteúdo só quando abre: cada abertura começa do zero (nada marcado). */
export function ErpPackagePanel(props: ErpPackagePanelProps) {
  return (
    <Drawer open={props.open} onOpenChange={props.onOpenChange}>
      <DrawerContent size="lg">{props.open ? <PanelInner {...props} /> : null}</DrawerContent>
    </Drawer>
  );
}

function PanelInner({ onOpenChange, packages, byCode, draft, initialLicense, packagesAdminHref, onApply }: ErpPackagePanelProps) {
  // O pacote do contrato vem escolhido (só para quem vê valores: sem `billing`, o contrato não decide nada aqui); com
  // um pacote só, ele; com vários e nenhum no contrato, a pessoa escolhe.
  const [selectedId, setSelectedId] = React.useState<string | null>(() => (packages.find((p) => p.billing?.relation === "no_contrato") ?? (packages.length === 1 ? packages[0] : null))?.id ?? null);
  const [addons, setAddons] = React.useState<ReadonlySet<string>>(new Set());
  const [turnOff, setTurnOff] = React.useState<ReadonlySet<string>>(new Set());
  const option = packages.find((p) => p.id === selectedId) ?? null;
  const merge = React.useMemo(() => (option ? mergePackageDraft({ plan: option.plan, choices: { addons: [...addons], turnOff: [...turnOff] }, draft }) : null), [option, addons, turnOff, draft]);

  const choose = (id: string) => {
    setSelectedId(id);
    setAddons(new Set());
    setTurnOff(new Set());
  };
  const toggle = (set: ReadonlySet<string>, update: (next: ReadonlySet<string>) => void) => (code: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(code);
    else next.delete(code);
    update(next);
  };

  const turningOn = merge ? [...merge.changes.values()].filter((c) => c && c.state === "active").length : 0;
  const turningOff = merge ? [...merge.changes.values()].filter((c) => c && c.state === "inactive").length : 0;
  const dependencies = option ? option.plan.turnOn.filter((t) => t.origin === "dependencia").length : 0;

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>Aplicar pacote</DrawerTitle>
        <DrawerDescription>Liga de uma vez o que o pacote tem. Nada é enviado aqui: você confere tudo em «Revisar e enviar».</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-5">
        {packages.length === 0 ? (
          <EmptyState
            size="sm"
            icon={<PackageOpen />}
            title="Nenhum pacote para aplicar nesta empresa"
            description={
              <>
                Aparecem aqui os pacotes <strong>à venda</strong>, com versão valendo hoje e do segmento desta empresa. Eles são cadastrados em Administração › Produtos › Pacotes
                {packagesAdminHref ? "." : " (peça a quem cuida dos produtos)."}
              </>
            }
            action={
              packagesAdminHref ? (
                <Link href={packagesAdminHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Abrir os pacotes
                </Link>
              ) : undefined
            }
          />
        ) : (
          <fieldset>
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Pacote</legend>
            <div className="flex flex-col gap-2">
              {packages.map((p) => {
                const chosen = p.id === selectedId;
                return (
                  <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm", chosen ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
                    <input type="radio" name="erp-pacote" className="mt-1" checked={chosen} onChange={() => choose(p.id)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {p.name}
                        <Badge variant="muted" size="sm">
                          versão {p.version}
                        </Badge>
                        {p.billing?.relation === "no_contrato" ? (
                          <Badge variant="success" size="sm">
                            Pacote do contrato
                          </Badge>
                        ) : null}
                      </span>
                      {p.description ? <span className="block text-xs text-muted">{p.description}</span> : null}
                      <span className="block text-xs text-muted">
                        {plural(p.units.length, "módulo", "módulos")}
                        {p.addons.length ? ` · ${plural(p.addons.length, "adicional sugerido", "adicionais sugeridos")}` : ""}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        {option && merge ? (
          <PlanView
            option={option}
            merge={merge}
            byCode={byCode}
            draft={draft}
            initialLicense={initialLicense}
            addons={addons}
            turnOff={turnOff}
            onAddon={toggle(addons, setAddons)}
            onTurnOff={toggle(turnOff, setTurnOff)}
          />
        ) : packages.length > 1 ? (
          <p className="text-sm text-muted">Escolha um pacote para ver o que ele faz nesta empresa.</p>
        ) : null}
      </DrawerBody>
      <DrawerFooter>
        <div className="text-sm text-muted sm:mr-auto sm:self-center">
          {!option || !merge ? null : merge.changes.size === 0 ? (
            <p>Nada a levar para a revisão: o que este pacote pode ligar agora já está ligado.</p>
          ) : (
            <p>
              Vai para a revisão: {[turningOn ? `ligar ${turningOn}` : null, turningOff ? `desligar ${turningOff}` : null].filter(Boolean).join(" · ") || "ajuste da seleção preparada"}
              {dependencies ? ` (mais ${plural(dependencies, "dependência", "dependências")})` : ""}
            </p>
          )}
        </div>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Fechar
        </Button>
        <Button onClick={() => (option && merge ? onApply(option, merge) : undefined)} disabled={!option || !merge || merge.changes.size === 0}>
          Levar para a revisão
        </Button>
      </DrawerFooter>
    </>
  );
}

interface PlanViewProps {
  option: PackageOption;
  merge: PackageDraftMerge;
  byCode: ReadonlyMap<string, ErpItemRow>;
  draft: ErpDraftChange[];
  initialLicense: boolean;
  addons: ReadonlySet<string>;
  turnOff: ReadonlySet<string>;
  onAddon: (code: string, on: boolean) => void;
  onTurnOff: (code: string, on: boolean) => void;
}

function PlanView({ option, merge, byCode, draft, initialLicense, addons, turnOff, onAddon, onTurnOff }: PlanViewProps) {
  const { plan } = option;
  const nameOf = (code: string) => byCode.get(code)?.name ?? null;
  const label = (code: string) => nameOf(code) ?? code;
  const names = (codes: readonly string[]) => codes.map(label).join(", ");
  const prepared = packagePrepared(plan, draft);
  const fromPackage = plan.turnOn.filter((t) => t.origin === "pacote").length;
  const summary = [
    fromPackage ? `${plural(fromPackage, "liga", "ligam")} agora` : null,
    plan.alreadyOn.length ? `${plural(plan.alreadyOn.length, "já está ligado", "já estão ligados")}` : null,
    plan.waitingErp.length ? `${plural(plan.waitingErp.length, "aguarda", "aguardam")} o ERP` : null,
    plan.manual.length ? `${plural(plan.manual.length, "depende", "dependem")} de você` : null,
    plan.notApplicable.length ? `${plural(plan.notApplicable.length, "não se aplica", "não se aplicam")}` : null,
  ].filter(Boolean);

  return (
    <>
      <p className="text-sm">
        <strong>{option.name}</strong> tem {plural(option.units.length, "módulo", "módulos")}
        {summary.length ? `: ${summary.join(", ")}.` : "."}
      </p>

      <BillingNotice option={option} initialLicense={initialLicense} label={label} />

      {draft.length ? (
        <p className="flex items-start gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-muted">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Você já tem {plural(draft.length, "alteração preparada", "alterações preparadas")} nesta empresa: {draft.length === 1 ? "ela continua" : "elas continuam"} e o pacote entra junto.
            {merge.replaced.length ? ` Nos módulos deste pacote vale o pacote: sai o que estava preparado para ${names(merge.replaced)}.` : ""}
          </span>
        </p>
      ) : null}

      <Section title="Liga agora" count={plan.turnOn.length}>
        {plan.turnOn.map((t) => (
          <Row key={t.code} code={t.code} name={nameOf(t.code)} note={t.origin === "dependencia" ? `Entra junto: ${t.requiredBy ? label(t.requiredBy) : "o pacote"} precisa dele.` : null}>
            {t.origin === "dependencia" ? (
              <Badge variant="info" size="sm">
                dependência
              </Badge>
            ) : null}
          </Row>
        ))}
      </Section>

      <Section title="Já ligados" count={plan.alreadyOn.length}>
        {plan.alreadyOn.map((o) => (
          <Row key={o.code} code={o.code} name={nameOf(o.code)} note={datedNote(o)}>
            <Badge variant="success" size="sm">
              Ligado
            </Badge>
          </Row>
        ))}
      </Section>

      <Section title="Aguardando o ERP" count={plan.waitingErp.length} hint="O pacote não liga estes agora. Quando o ERP liberar, aplique o pacote de novo: só o que faltar entra.">
        {plan.waitingErp.map((w) => (
          <Row key={w.code} code={w.code} name={nameOf(w.code)} note={w.reason === "nao_liberada" ? (NOT_RELEASED[byCode.get(w.code)?.devStatus ?? ""] ?? w.message) : w.message} muted />
        ))}
      </Section>

      <Section title="Depende de você" count={plan.manual.length} hint="O pacote não decide estes sozinho.">
        {plan.manual.map((m) => (
          <Row key={m.code} code={m.code} name={nameOf(m.code)} note={m.date ? `${m.message} Data: ${fmtDate(m.date)}.` : m.message} />
        ))}
      </Section>

      <Section title="Não se aplica a esta empresa" count={plan.notApplicable.length} hint="São de outro tipo de empresa no ERP.">
        {plan.notApplicable.map((code) => (
          <Row key={code} code={code} name={nameOf(code)} note={null} muted />
        ))}
      </Section>

      <Section
        title="Adicionais sugeridos"
        count={plan.addons.length}
        hint={`Não fazem parte do pacote nem da mensalidade dele. Marque só o que o cliente contratou${!option.billing || option.billing.relation === "sem_contrato" ? "." : ": com preço avulso vira aditivo; sem preço liga como cortesia."}`}
      >
        {plan.addons.map((a) => {
          if (a.status === "pode_ligar" && !prepared.addons.includes(a.code)) {
            return (
              <li key={a.code} className="px-3 py-2">
                <Checkbox
                  checked={addons.has(a.code)}
                  onCheckedChange={(v) => onAddon(a.code, v === true)}
                  label={<UnitLabel code={a.code} name={nameOf(a.code)} />}
                  description={a.together.length ? `Liga junto: ${names(a.together)}.` : undefined}
                />
              </li>
            );
          }
          const status = a.status === "pode_ligar" ? "ja_preparado" : a.status;
          return (
            <Row key={a.code} code={a.code} name={nameOf(a.code)} note={a.status === "aguardando_erp" && a.message === "Ainda não liberada no ERP." ? (NOT_RELEASED[byCode.get(a.code)?.devStatus ?? ""] ?? a.message) : a.message} muted={a.status === "aguardando_erp" || a.status === "nao_se_aplica"}>
              <Badge variant={ADDON_BADGE[status].variant} size="sm">
                {ADDON_BADGE[status].label}
              </Badge>
            </Row>
          );
        })}
      </Section>

      <Section title="Ligados fora do pacote" count={plan.outside.length} hint="Continuam ligados. Marque só o que deve ser desligado junto: passa pela revisão e pode exigir aprovação.">
        {plan.outside.map((o) =>
          prepared.turnOff.includes(o.code) ? (
            <Row key={o.code} code={o.code} name={nameOf(o.code)} note={null}>
              <Badge variant="warning" size="sm">
                Já preparado: desligar
              </Badge>
            </Row>
          ) : (
            <li key={o.code} className="px-3 py-2">
              <Checkbox
                checked={turnOff.has(o.code)}
                onCheckedChange={(v) => onTurnOff(o.code, v === true)}
                label={
                  <>
                    Desligar <UnitLabel code={o.code} name={nameOf(o.code)} />
                  </>
                }
                description={o.cascade.length ? `Desliga junto, em cascata: ${names(o.cascade)}.` : undefined}
              />
            </li>
          ),
        )}
      </Section>
    </>
  );
}

const ADDON_BADGE: Record<"com_o_pacote" | "ja_ligado" | "aguardando_erp" | "nao_se_aplica" | "depende_de_voce" | "ja_preparado", { label: string; variant: "success" | "info" | "muted" | "warning" | "brand" }> = {
  com_o_pacote: { label: "Liga com o pacote", variant: "info" },
  ja_ligado: { label: "Já ligado", variant: "success" },
  aguardando_erp: { label: "Aguardando o ERP", variant: "muted" },
  nao_se_aplica: { label: "Não se aplica", variant: "muted" },
  depende_de_voce: { label: "Depende de você", variant: "warning" },
  ja_preparado: { label: "Já preparado na aba", variant: "brand" },
};

/** Unidade já ligada com data marcada: o pacote não mexe na data, e a pessoa precisa saber. */
function datedNote(on: PackagePlanOn): string | null {
  if (on.state === "trial") return `Em teste${on.until ? ` até ${fmtDate(on.until)}` : ""}: o pacote não muda o teste. Para ficar contratado, altere na aba.`;
  if (on.state === "suspension_scheduled") return `Desliga${on.effectiveAt ? ` em ${fmtDate(on.effectiveAt)}` : " na data agendada"}: o pacote não cancela o desligamento. Para manter ligado, altere na aba.`;
  return null;
}

/**
 * O que acontece com a cobrança, só em texto (os valores continuam na revisão e na aba, para quem tem a permissão). A
 * regra é a de sempre (o ajuste do contrato roda quando o ERP aplica a alteração); aqui só se avisa. Quem não vê
 * valores recebe um aviso neutro e fixo: a tela não diz se o cliente tem contrato nem que pacote o contrato tem.
 */
function BillingNotice({ option, initialLicense, label }: { option: PackageOption; initialLicense: boolean; label: (code: string) => string }) {
  if (!option.billing) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-muted" role="note" aria-label="Cobrança">
        <CircleDollarSign className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>A cobrança segue o contrato do cliente e as regras de sempre; os valores aparecem na revisão para quem tem acesso.</p>
      </div>
    );
  }
  const { relation, contractVersion, notInContract } = option.billing;
  const extra = notInContract.map(label).join(", ");
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", relation === "no_contrato" ? "border-info/35 bg-info-soft text-info-fg" : "border-warning/30 bg-warning-soft text-warning-fg")} role="note" aria-label="Cobrança">
      <CircleDollarSign className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex flex-col gap-1">
        {relation === "sem_contrato" ? <p>Cliente sem contrato: o que for ligado agora fica sem cobrança.</p> : null}
        {relation === "no_contrato" ? (
          <>
            <p>
              Incluído no pacote do contrato
              {contractVersion && contractVersion !== option.version ? ` (o contrato vendeu a versão ${contractVersion}; a vigente é a ${option.version})` : ""}.
            </p>
            {notInContract.length ? <p>Fora da lista vendida no contrato: {extra}. Com preço avulso vira aditivo; sem preço liga como cortesia.</p> : null}
          </>
        ) : null}
        {relation === "fora_do_contrato" ? (
          <p>O contrato deste cliente não tem este pacote: o que tiver preço avulso vira aditivo e o que não tiver liga como cortesia. Para cobrar a mensalidade do pacote, inclua o pacote no contrato.</p>
        ) : null}
        {initialLicense && relation !== "sem_contrato" ? (
          <p>Este será o primeiro envio desta empresa pelo INTEROS: nele o contrato não é ajustado sozinho. Se houver algo a cobrar, combine com o Financeiro.</p>
        ) : null}
      </div>
    </div>
  );
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
        {title} <span className="font-normal">({count})</span>
      </h3>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
      <ul className="mt-1 divide-y divide-border rounded-xl border border-border">{children}</ul>
    </section>
  );
}

function UnitLabel({ code, name }: { code: string; name: string | null }) {
  return (
    <>
      {name ?? code} {name ? <span className="font-mono text-[11px] font-normal text-muted">{code}</span> : null}
    </>
  );
}

function Row({ code, name, note, muted, children }: { code: string; name: string | null; note: string | null; muted?: boolean; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium", muted ? "text-muted" : "text-foreground")}>
          <UnitLabel code={code} name={name} />
        </p>
        {note ? <p className="text-xs text-muted">{note}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div> : null}
    </li>
  );
}
