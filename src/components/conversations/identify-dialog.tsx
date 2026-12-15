"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { UserCheck } from "lucide-react";
import { identityCandidatesAction, linkConversationIdentityAction } from "@/server/conversations/actions";
import type { IdentityCandidate } from "@/server/conversations/identity";
import type { ConversationDetail } from "@/server/conversations/queries";
import { formatPhone } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { CHANNEL_LABELS } from "./model";

type Choice = { kind: IdentityCandidate["kind"]; id: string } | { kind: "novo_lead" } | { kind: "nenhum" };

const KIND_LABEL: Record<IdentityCandidate["kind"], string> = { contato: "contato", cliente: "cliente", lead: "lead" };

/** Acima disto, a lista ganha um filtro por nome ou empresa. */
const FILTER_FROM = 6;

/**
 * «Quem é este número?»: sugestões pelo mesmo telefone/e-mail (inclusive o celular sem o 9) e pelo nome do perfil;
 * vincular a contato, cliente ou lead, criar lead novo ou deixar sem identificar. Número de mais de um cliente
 * (ex.: o contador de vários): todos aparecem, por empresa, e nada vem marcado — o atendente escolhe.
 */
export function IdentifyDialog({ detail, open, onOpenChange }: { detail: ConversationDetail; open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const c = detail.conversation;
  const [candidates, setCandidates] = React.useState<IdentityCandidate[] | null>(null);
  const [choice, setChoice] = React.useState<Choice | null>(null);
  const [name, setName] = React.useState(c.displayName ?? "");
  const [fixPhone, setFixPhone] = React.useState(true);
  const [filter, setFilter] = React.useState("");
  const [pending, startTransition] = React.useTransition();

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
      setFilter("");
      // Só vem marcado quando o número é de um cliente só: de vários, marcar o primeiro induziria ao erro.
      const exact = r.data.filter((x) => x.reason !== "nome parecido");
      setChoice(exact[0] && clientsOf(exact) <= 1 ? { kind: exact[0].kind, id: exact[0].id } : null);
    });
    return () => {
      alive = false;
    };
  }, [open, c.id]);

  const selected = choice && "id" in choice ? candidates?.find((x) => x.kind === choice.kind && x.id === choice.id) : undefined;
  const shared = candidates ? clientsOf(candidates.filter((x) => x.reason !== "nome parecido")) : 0;
  const term = normalize(filter);
  const shown = candidates?.filter((x) => !term || normalize(`${x.name} ${x.company ?? ""}`).includes(term));

  const submit = () =>
    startTransition(async () => {
      if (!choice) return;
      const r = await linkConversationIdentityAction({
        conversationId: c.id,
        kind: choice.kind,
        id: "id" in choice ? choice.id : undefined,
        name: choice.kind === "novo_lead" ? name : undefined,
        fixPhone: Boolean(selected?.phoneWithoutNine && fixPhone),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(choice.kind === "nenhum" ? "Conversa segue sem identificação" : choice.kind === "novo_lead" ? "Lead criado e vinculado" : "Contato identificado");
      onOpenChange(false);
      router.refresh();
    });

  const isChosen = (k: Choice["kind"], id?: string) => choice?.kind === k && (!id || ("id" in choice && choice.id === id));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Quem é {c.channel === "whatsapp" ? formatPhone(c.address.replace(/^\+?55/, "")) : c.channel === "email" ? c.address : `este contato do ${CHANNEL_LABELS[c.channel]}`}?</DialogTitle>
          <DialogDescription>As mensagens já trocadas passam para o histórico do cadastro escolhido.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          {candidates === null ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Spinner /> Procurando parecidos…
            </p>
          ) : shared > 1 ? (
            <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
              Este {c.channel === "email" ? "e-mail" : "número"} está no cadastro de <strong>{shared} clientes</strong>. Escolha de qual deles é esta conversa.
            </p>
          ) : candidates.length > 0 ? (
            <p className="text-sm text-muted">Encontramos parecidos:</p>
          ) : (
            <p className="text-sm text-muted">Nenhum cadastro com este {c.channel === "whatsapp" ? "telefone" : "e-mail"} ou nome.</p>
          )}
          {candidates && candidates.length > FILTER_FROM ? (
            <Input aria-label="Filtrar por nome ou empresa" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar por nome ou empresa" />
          ) : null}
          {shown && term && shown.length === 0 ? <p className="text-sm text-muted">Nenhum com «{filter.trim()}».</p> : null}
          {shown?.map((x) => (
            <label key={`${x.kind}_${x.id}`} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm", isChosen(x.kind, x.id) ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
              <input type="radio" name="identity" className="mt-1" checked={isChosen(x.kind, x.id)} onChange={() => setChoice({ kind: x.kind, id: x.id })} />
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
            <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm", isChosen("novo_lead") ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
              <input type="radio" name="identity" className="mt-1" checked={isChosen("novo_lead")} onChange={() => setChoice({ kind: "novo_lead" })} />
              <span className="min-w-0 flex-1">
                <span className="font-medium">Criar lead novo</span>
                <span className="block text-xs text-muted">origem {CHANNEL_LABELS[c.channel]}</span>
                {isChosen("novo_lead") ? <Input className="mt-2" aria-label="Nome do lead" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do contato" /> : null}
              </span>
            </label>
          ) : null}
          <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm", isChosen("nenhum") ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
            <input type="radio" name="identity" className="mt-1" checked={isChosen("nenhum")} onChange={() => setChoice({ kind: "nenhum" })} />
            <span>
              <span className="font-medium">Deixar sem identificar</span>
              <span className="block text-xs text-muted">a conversa continua; dá para vincular depois</span>
            </span>
          </label>
          {selected?.phoneWithoutNine ? <Checkbox checked={fixPhone} onCheckedChange={(v) => setFixPhone(v === true)} label="Atualizar o telefone do cadastro para o número com 9 dígitos" /> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={pending} disabled={!choice || (choice.kind === "novo_lead" && name.trim().length < 2)}>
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

/** Comparação sem acento e sem maiúsculas (filtro da lista). */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
