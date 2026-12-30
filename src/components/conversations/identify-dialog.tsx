"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search, UserCheck } from "lucide-react";
import { identityCandidatesAction, linkConversationIdentityAction, searchConversationTargetsAction } from "@/server/conversations/actions";
import type { IdentityCandidate } from "@/server/conversations/identity";
import type { ConversationDetail } from "@/server/conversations/queries";
import type { ConversationTarget } from "@/server/conversations/schemas";
import { addressLabel, isPhoneOrEmail } from "@/domain/channels";
import { digitsOnly } from "@/domain/phone";
import { formatPhone } from "@/lib/format";
import { matchesOption } from "@/lib/option-search";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { CHANNEL_LABELS } from "./model";

type Choice = IdentityCandidate | { kind: "novo_lead" } | { kind: "nenhum" };

const KIND_LABEL: Record<IdentityCandidate["kind"], string> = { contato: "contato", cliente: "cliente", lead: "lead" };

/** Acima disto, a lista ganha um filtro por nome ou empresa. */
const FILTER_FROM = 6;

/**
 * «Quem é este número?»: sugestões pelo mesmo telefone/e-mail (inclusive o celular sem o 9) e pelo nome do perfil;
 * vincular a contato, cliente ou lead, criar lead novo ou deixar sem identificar. Número de mais de um cliente
 * (ex.: o contador de vários): todos aparecem, por empresa, e nada vem marcado — o atendente escolhe.
 * Sem telefone nem e-mail (Instagram, WhatsApp de quem não mostra o número…), o nome do perfil é a única pista: o campo
 * de busca procura no cadastro inteiro, e o lead novo pede o telefone ou o e-mail que a pessoa informar.
 */
export function IdentifyDialog({ detail, open, onOpenChange }: { detail: ConversationDetail; open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const c = detail.conversation;
  const [candidates, setCandidates] = React.useState<IdentityCandidate[] | null>(null);
  const [choice, setChoice] = React.useState<Choice | null>(null);
  const [name, setName] = React.useState(c.displayName ?? "");
  const [reach, setReach] = React.useState("");
  const [fixPhone, setFixPhone] = React.useState(true);
  const [filter, setFilter] = React.useState("");
  const [found, setFound] = React.useState<{ term: string; items: IdentityCandidate[] } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const searchable = !isPhoneOrEmail(c.channel, c.address);
  const term = filter.trim();

  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    identityCandidatesAction({ conversationId: c.id }).then((r) => {
      if (!alive) return;
      if (!r.ok) {
        toast.error(r.error);
        setCandidates([]);
        return;
      }
      setCandidates(r.data);
      // Só vem marcado quando o número é de um cliente só: de vários, marcar o primeiro induziria ao erro.
      const exact = r.data.filter((x) => x.reason !== "nome parecido");
      if (exact[0] && clientsOf(exact) <= 1) setChoice((chosen) => chosen ?? exact[0]);
    });
    return () => {
      alive = false;
    };
  }, [open, c.id]);

  React.useEffect(() => {
    if (!open || !searchable || term.length < 2) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const r = await searchConversationTargetsAction({ q: term });
      if (!alive) return;
      if (!r.ok) toast.error(r.error);
      setFound({ term, items: r.ok ? r.data.map(asCandidate) : [] });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, searchable, term]);

  const selected = choice && "id" in choice ? choice : undefined;
  const shared = candidates ? clientsOf(candidates.filter((x) => x.reason !== "nome parecido")) : 0;
  const searching = searchable && term.length >= 2 && found?.term !== term;
  const suggested = (candidates ?? []).filter((x) => matchesOption(`${x.name} ${x.company ?? ""}`, term));
  const matches = [...suggested, ...(searchable && term.length >= 2 ? (found?.items ?? []) : []).filter((x) => !suggested.some((s) => isSame(s, x)))];
  // Quem está marcado continua à vista, mesmo que o texto digitado depois não combine: é nele que a conversa será ligada.
  const shown = selected && !matches.some((x) => isSame(x, selected)) ? [selected, ...matches] : matches;
  const reachable = !detail.leadNeedsReach || reach.includes("@") || digitsOnly(reach).length >= 10;
  const loading = candidates === null || searching;
  /** O que a lista mostra, ou o que falta para ela aparecer. O número de vários clientes já tem o aviso dele. */
  const describeList = (): string | null => {
    if (candidates === null) return "Procurando parecidos…";
    if (searching) return "Procurando no cadastro…";
    if (searchable && term.length === 1) return "Continue digitando…";
    if (term) return matches.length > 0 ? "Cadastros encontrados:" : `Nenhum cadastro com «${term}».`;
    if (shared > 1) return null;
    return candidates.length > 0 ? "Cadastros parecidos:" : `Nenhum cadastro com ${searchable ? "nome parecido" : `este ${c.channel === "whatsapp" ? "telefone" : "e-mail"} ou nome`}.`;
  };
  const listStatus = describeList();

  const changeOpen = (next: boolean) => {
    if (!next) {
      setFilter("");
      setChoice(null);
    }
    onOpenChange(next);
  };

  const chooseNewLead = () => {
    setChoice({ kind: "novo_lead" });
    // Procurou pelo telefone ou e-mail que a pessoa passou e não achou: é ele que vai no lead.
    if (!reach && (term.includes("@") || digitsOnly(term).length >= 10)) setReach(term);
  };

  const submit = () =>
    startTransition(async () => {
      if (!choice) return;
      const r = await linkConversationIdentityAction({
        conversationId: c.id,
        kind: choice.kind,
        id: "id" in choice ? choice.id : undefined,
        name: choice.kind === "novo_lead" ? name : undefined,
        reach: choice.kind === "novo_lead" && detail.leadNeedsReach ? reach : undefined,
        fixPhone: Boolean(selected?.phoneWithoutNine && fixPhone),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(choice.kind === "nenhum" ? "Conversa segue sem identificação" : choice.kind === "novo_lead" ? "Lead criado e vinculado" : "Contato identificado");
      changeOpen(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Quem é {isPhoneOrEmail(c.channel, c.address) ? addressLabel(c) : c.username ? `@${c.username}` : `este contato do ${CHANNEL_LABELS[c.channel]}`}?</DialogTitle>
          <DialogDescription>As mensagens já trocadas passam para o histórico do cadastro escolhido.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          {shared > 1 ? (
            <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
              Este {c.channel === "email" ? "e-mail" : "número"} está no cadastro de <strong>{shared} clientes</strong>. Escolha de qual deles é esta conversa.
            </p>
          ) : null}
          {searchable ? (
            <Input leadingIcon={<Search />} aria-label="Procurar no cadastro" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Procurar por nome, telefone ou e-mail" maxLength={80} />
          ) : candidates && candidates.length > FILTER_FROM ? (
            <Input aria-label="Filtrar por nome ou empresa" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar por nome ou empresa" />
          ) : null}
          {listStatus ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {listStatus}
            </p>
          ) : null}
          {shown.map((x) => (
            <label key={`${x.kind}_${x.id}`} className={optionClass(Boolean(selected && isSame(x, selected)))}>
              <input type="radio" name="identity" className="mt-1" checked={Boolean(selected && isSame(x, selected))} onChange={() => setChoice(x)} />
              <span className="min-w-0">
                {shared > 1 && x.company ? (
                  // Número de vários clientes: a empresa é o que diferencia (o nome do contato costuma ser o mesmo).
                  <>
                    <span className="font-medium">{x.company}</span>
                    <span className="text-muted">
                      {" "}
                      · {KIND_LABEL[x.kind]} {x.name}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-medium">{x.name}</span>
                    <span className="text-muted">
                      {" "}
                      · {KIND_LABEL[x.kind]}
                      {x.company ? ` de ${x.company}` : ""}
                    </span>
                  </>
                )}
                <span className="block text-xs text-muted">
                  {x.reason}
                  {x.phoneWithoutNine ? " (cadastrado sem o 9)" : ""}
                </span>
              </span>
            </label>
          ))}
          {detail.capabilities.createLead ? (
            <label className={optionClass(choice?.kind === "novo_lead")}>
              <input type="radio" name="identity" className="mt-1" checked={choice?.kind === "novo_lead"} onChange={chooseNewLead} />
              <span className="min-w-0 flex-1">
                <span className="font-medium">Criar lead novo</span>
                <span className="block text-xs text-muted">origem {CHANNEL_LABELS[c.channel]}</span>
                {choice?.kind === "novo_lead" ? <Input className="mt-2" aria-label="Nome do lead" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do contato" /> : null}
                {choice?.kind === "novo_lead" && detail.leadNeedsReach ? (
                  <>
                    <Input className="mt-2" aria-label="Telefone ou e-mail do lead" value={reach} onChange={(e) => setReach(e.target.value)} placeholder="Telefone com DDD ou e-mail" maxLength={120} />
                    <span className="mt-1 block text-xs text-muted">O {CHANNEL_LABELS[c.channel]} não informa nenhum dos dois: peça na conversa.</span>
                  </>
                ) : null}
              </span>
            </label>
          ) : null}
          <label className={optionClass(choice?.kind === "nenhum")}>
            <input type="radio" name="identity" className="mt-1" checked={choice?.kind === "nenhum"} onChange={() => setChoice({ kind: "nenhum" })} />
            <span>
              <span className="font-medium">Deixar sem identificar</span>
              <span className="block text-xs text-muted">a conversa continua; dá para vincular depois</span>
            </span>
          </label>
          {selected?.phoneWithoutNine ? <Checkbox checked={fixPhone} onCheckedChange={(v) => setFixPhone(v === true)} label="Atualizar o telefone do cadastro para o número com 9 dígitos" /> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => changeOpen(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={pending} disabled={!choice || (choice.kind === "novo_lead" && (name.trim().length < 2 || !reachable))}>
            <UserCheck /> Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Quantos clientes diferentes há entre os candidatos (lead sem cliente não conta). */
function clientsOf(list: IdentityCandidate[]): number {
  return new Set(list.flatMap((x) => (x.clientId ? [x.clientId] : []))).size;
}

/** Quem veio da busca, na forma das sugestões: em vez do motivo, o que identifica o cadastro. */
function asCandidate(t: ConversationTarget): IdentityCandidate {
  return { kind: t.kind, id: t.id, clientId: t.clientId, name: t.name, company: t.company, reason: [t.whatsapp && formatPhone(t.whatsapp), t.email].filter(Boolean).join(" · ") || "sem telefone ou e-mail" };
}

function isSame(a: IdentityCandidate, b: IdentityCandidate): boolean {
  return a.kind === b.kind && a.id === b.id;
}

function optionClass(chosen: boolean): string {
  return cn("flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm", chosen ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover");
}
