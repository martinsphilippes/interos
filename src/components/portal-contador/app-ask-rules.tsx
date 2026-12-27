"use client";

import * as React from "react";
import { Pause, Pencil, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { ASK_RECURRENCES, ASK_STARTERS, MAX_ASK_NOTE, MAX_ASK_TITLE, askRuleProblem, askShowsOn, emptyAskRule, type AskRecurrence, type AskRuleInput } from "@/domain/partners/client-app-asks";
import { isReachable } from "@/domain/partners/client-app-office";
import type { FolderOption } from "@/domain/partners/office-drive";
import { ROUTINE_RECURRENCE_LABELS, audienceLabel, audienceOf, brDate, competenceLabel, dueLabel, nextOccurrences } from "@/domain/partners/office-tasks";
import type { AskRuleSettings, AskRuleView, AskSync } from "@/server/accountant-portal/client-app-asks";
import { formatNumber } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { AudienceFields, DueFields, dueFor, enteringText, optionsOf } from "./rule-fields";
import { useRun, type PortalAction } from "./use-run";

export interface AskRuleActions {
  save: PortalAction<AskSync>;
  setActive: PortalAction<AskSync>;
  remove: PortalAction<AskSync>;
  addStarters: PortalAction<AskSync & { rules: number }>;
}

const clientsText = (n: number) => (n === 1 ? "1 cliente" : `${formatNumber(n)} clientes`);
/** ": 12 pedidos criados e 1 retirado" (só o que houve). */
function syncText({ created, updated, removed }: AskSync): string {
  const parts = [created ? `${created} ${created === 1 ? "pedido criado" : "pedidos criados"}` : "", updated ? `${updated} ${updated === 1 ? "atualizado" : "atualizados"}` : "", removed ? `${removed} ${removed === 1 ? "retirado" : "retirados"}` : ""].filter(Boolean);
  return parts.length ? `: ${parts.join(", ").replace(/, ([^,]*)$/, " e $1")}` : "";
}

/** Pedidos que se repetem: o sistema pede sozinho, todo mês, a cada cliente que tem acesso ao app. */
export function AskRules({ officeId, today, data, folders, actions }: { officeId: string; today: string; data: AskRuleSettings; folders: readonly FolderOption[]; actions: AskRuleActions }) {
  const [editing, setEditing] = React.useState<AskRuleView | "novo" | null>(null);
  const [doomed, setDoomed] = React.useState<AskRuleView | null>(null);
  const toggle = useRun(actions.setActive, () => undefined, toast.error);
  const erase = useRun(actions.remove, () => undefined, toast.error);
  return (
    <div className="flex flex-col gap-5">
      {data.starters.length ? <Starters key={data.starters.map((s) => s.key).join()} officeId={officeId} starters={data.starters} add={actions.addStarters} /> : null}
      <section aria-labelledby="ar-list">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="ar-list" className="text-base font-semibold text-foreground">
            Pedidos do escritório {data.rules.length ? `(${data.rules.length})` : ""}
          </h2>
          <Button onClick={() => setEditing("novo")}>
            <Plus /> Novo pedido
          </Button>
        </div>
        {data.rules.length ? (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
            {data.rules.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 p-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{r.title}</span>
                    {!r.active ? (
                      <Badge size="sm" variant="muted">
                        Pausado
                      </Badge>
                    ) : r.clientCount && !r.reached ? (
                      <Badge size="sm" variant="warning">
                        Ninguém no app
                      </Badge>
                    ) : null}
                  </p>
                  <p className="text-sm text-muted">
                    {dueLabel(r)} · {r.folderLabel}
                  </p>
                  <p className="text-sm text-muted first-letter:uppercase">
                    {audienceLabel(r.audience)}: {r.reached === r.clientCount ? clientsText(r.clientCount) : `${formatNumber(r.reached)} de ${clientsText(r.clientCount)} com acesso ao app`}
                    {r.active && r.next ? ` · próximo ${brDate(r.next)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(r)} aria-label={`Editar ${r.title}`}>
                    <Pencil /> Editar
                  </Button>
                  <Button size="sm" variant="ghost" disabled={toggle.pending} onClick={() => toggle.run({ officeId, id: r.id, active: !r.active }, (s) => `Pedido ${r.active ? "pausado" : "reativado"}${syncText(s)}`)} aria-label={`${r.active ? "Pausar" : "Reativar"} ${r.title}`}>
                    {r.active ? <Pause /> : <Play />} {r.active ? "Pausar" : "Reativar"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDoomed(r)} aria-label={`Excluir ${r.title}`}>
                    <Trash2 /> Excluir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Card>
            <EmptyState size="sm" icon={<Repeat />} title="Nenhum pedido se repete ainda" description="Adicione os prontos acima ou crie o seu. O sistema pede todo mês, lembra o cliente e mostra quem não mandou." />
          </Card>
        )}
      </section>
      <Drawer open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DrawerContent size="lg">{editing ? <AskRuleForm key={editing === "novo" ? "novo" : editing.id} officeId={officeId} today={today} rule={editing === "novo" ? undefined : editing} data={data} folders={folders} save={actions.save} onClose={() => setEditing(null)} /> : null}</DrawerContent>
      </Drawer>
      <ConfirmDialog
        open={Boolean(doomed)}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={`Excluir ${doomed?.title}?`}
        description="Os pedidos que ninguém respondeu e ainda não venceram saem do app. O que o cliente já mandou continua guardado. Se for só por um tempo, pause."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => erase.run({ officeId, id: doomed!.id }, (s) => `Pedido excluído${syncText(s)}`)}
      />
    </div>
  );
}

/** Pedidos prontos: vêm marcados os que têm cliente hoje. */
function Starters({ officeId, starters, add }: { officeId: string; starters: AskRuleSettings["starters"]; add: AskRuleActions["addStarters"] }) {
  const counts = new Map(starters.map((s) => [s.key, s.clients]));
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(() => new Set(starters.filter((s) => s.clients).map((s) => s.key)));
  const { error, pending, run } = useRun(add, () => undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pedidos prontos</CardTitle>
        <CardDescription>O que todo escritório pede. Depois de adicionar, você muda o texto, o prazo e quem recebe.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-x-6 md:gap-y-3 lg:grid-cols-2">
          {ASK_STARTERS.filter((s) => counts.has(s.key)).map((s) => (
            <Checkbox
              key={s.key}
              checked={chosen.has(s.key)}
              onCheckedChange={(on) =>
                setChosen((c) => {
                  const next = new Set(c);
                  next[on === true ? "add" : "delete"](s.key);
                  return next;
                })
              }
              label={s.title}
              description={
                <>
                  {dueLabel(s)} · {counts.get(s.key) ? `${s.audience}: ${clientsText(counts.get(s.key)!)}` : `Nenhum cliente hoje (${s.audience})`}
                  <span className="mt-0.5 block">{s.note}</span>
                </>
              }
            />
          ))}
        </div>
        <FormError message={error} />
        <Button className="self-start" loading={pending} disabled={!chosen.size} onClick={() => run({ officeId, keys: [...chosen] }, (r) => `${r.rules === 1 ? "1 pedido passa a se repetir" : `${r.rules} pedidos passam a se repetir`}${syncText(r)}`)}>
          {chosen.size > 1 ? `Adicionar ${chosen.size} pedidos` : chosen.size ? "Adicionar 1 pedido" : "Adicionar"}
        </Button>
      </CardContent>
    </Card>
  );
}

function AskRuleForm({ officeId, today, rule, data, folders, save, onClose }: { officeId: string; today: string; rule?: AskRuleView; data: AskRuleSettings; folders: readonly FolderOption[]; save: AskRuleActions["save"]; onClose: () => void }) {
  const [r, setR] = React.useState<AskRuleInput>(() => {
    if (!rule) return emptyAskRule();
    const { title, note, folder, recurrence, due, audience } = rule;
    return { title, note, folder, recurrence, due, audience };
  });
  const [touched, setTouched] = React.useState(false);
  const { error, pending, run } = useRun(save, onClose);
  const set = (patch: Partial<AskRuleInput>) => setR((x) => ({ ...x, ...patch }));
  const problem = askRuleProblem(r);
  const entering = audienceOf(r.audience, data.clients);
  const reached = entering.filter((c) => isReachable(c.access)).length;
  const next = problem && !r.title.trim() ? [] : nextOccurrences({ recurrence: r.recurrence, due: r.due, goalDays: 0 }, today, 3).map((o) => ({ ...o, shows: askShowsOn(o, r.recurrence) }));
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!problem) run({ officeId, id: rule?.id, rule: r }, (s) => `Pedido salvo${syncText(s)}`);
      }}
    >
      <DrawerHeader>
        <DrawerTitle>{rule ? "Editar o pedido" : "Pedido que se repete"}</DrawerTitle>
        <DrawerDescription>{rule ? "A mudança vale para os pedidos que ninguém respondeu." : "O sistema pede sozinho, perto do prazo, e lembra quem não mandou."}</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <FormField label="O que o cliente precisa mandar" htmlFor="ar-title" required className="sm:col-span-2">
            <Input id="ar-title" value={r.title} onChange={(e) => set({ title: e.target.value })} required minLength={3} maxLength={MAX_ASK_TITLE} placeholder="Ex.: Extrato do cartão da empresa" />
          </FormField>
          <FormField label="Detalhe" htmlFor="ar-note" hint="O cliente lê este texto." className="sm:col-span-2">
            <Textarea id="ar-note" value={r.note ?? ""} onChange={(e) => set({ note: e.target.value })} rows={3} maxLength={MAX_ASK_NOTE} />
          </FormField>
          <FormField label="Guardar em" htmlFor="ar-folder">
            <Select id="ar-folder" value={r.folder} onChange={(e) => set({ folder: e.target.value })} options={folders.map((f) => ({ value: f.key, label: f.label }))} />
          </FormField>
          <FormField label="Quando pedir" htmlFor="ar-recurrence">
            <Select id="ar-recurrence" value={r.recurrence} onChange={(e) => set({ recurrence: e.target.value as AskRecurrence, due: dueFor(e.target.value as AskRecurrence, r.due) })} options={optionsOf(ROUTINE_RECURRENCE_LABELS, ASK_RECURRENCES)} />
          </FormField>
        </section>
        <section className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-foreground">Prazo do cliente</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <DueFields recurrence={r.recurrence} due={r.due} onChange={(patch) => setR((x) => ({ ...x, due: { ...x.due, ...patch } }))} />
          </div>
          {next.length ? (
            <div className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm" aria-live="polite">
              <p className="font-medium text-foreground">Próximos pedidos</p>
              <ul className="mt-1 text-muted">
                {next.map((o) => (
                  <li key={o.competence}>
                    {competenceLabel(o.competence)}: {rule?.active === false ? "" : `o cliente recebe ${o.shows > today ? `em ${brDate(o.shows)}` : "hoje"} e manda `}até <span className="text-foreground">{brDate(o.dueDate)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
        <section className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-foreground">Quem recebe</h3>
          <AudienceFields audience={r.audience} onChange={(patch) => setR((x) => ({ ...x, audience: { ...x.audience, ...patch } }))} clients={data.clients} tags={data.tags} modes={["filtro", "clientes"]} />
          <p className="text-sm text-muted" aria-live="polite">
            {enteringText(entering)}
            {entering.length && reached < entering.length ? ` ${reached ? `Só ${reached === 1 ? "1 tem" : `${reached} têm`}` : "Nenhum tem"} acesso ao app hoje; os outros entram assim que tiverem.` : ""}
          </p>
        </section>
        <FormError message={error ?? (touched ? problem : null)} />
      </DrawerBody>
      <DrawerFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Salvar
        </Button>
      </DrawerFooter>
    </form>
  );
}
