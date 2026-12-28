"use client";

import * as React from "react";
import Link from "next/link";
import { Pause, Pencil, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { NO_REGIME, OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, hasTag } from "@/domain/partners/office-clients";
import { audienceLabel, audienceOf, brDate, dueLabel } from "@/domain/partners/office-tasks";
import { ROUTINE_STARTERS, STARTERS_CHECKED_AT, STARTER_BY_KEY } from "@/domain/partners/routine-starters";
import type { RoutineSettings, RoutineView, TaskSync } from "@/server/accountant-portal/tasks";
import { formatNumber } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { ClientGroupsDialog, type GroupPreset } from "./client-groups";
import { RoutineForm, syncText } from "./routine-form";
import { useRun, type PortalAction } from "./use-run";

export interface RoutineActions {
  save: PortalAction<TaskSync>;
  setActive: PortalAction<TaskSync>;
  remove: PortalAction<TaskSync>;
  addStarters: PortalAction<TaskSync & { routines: number }>;
  setOwners: PortalAction<{ changed: number }>;
  tagClients?: PortalAction<{ changed: number }>;
}

const clientsText = (n: number) => (n === 1 ? "1 cliente" : `${formatNumber(n)} clientes`);

/** Configuração do TaskInter: preparar os clientes, adicionar rotinas prontas e manter as rotinas do escritório. */
export function RoutinesView({ officeId, data, actions }: { officeId: string; data: RoutineSettings; actions: RoutineActions }) {
  const [editing, setEditing] = React.useState<RoutineView | "nova" | null>(null);
  const [toggling, setToggling] = React.useState<RoutineView | null>(null);
  const [removing, setRemoving] = React.useState<RoutineView | null>(null);
  const [group, setGroup] = React.useState<GroupPreset | null>(null);
  const [showStarters, setShowStarters] = React.useState(data.routines.length === 0);

  return (
    <div className="flex flex-col gap-5">
      <Setup data={data} onGroup={setGroup} canTag={Boolean(actions.tagClients)} />
      {data.missingStarters.length ? (
        showStarters ? (
          // A lista muda depois de etiquetar clientes: recomeça a marcação com quem passou a ter cliente.
          <Starters key={data.missingStarters.join() + data.clients.map((c) => c.tags?.length ?? 0).join("")} officeId={officeId} data={data} add={actions.addStarters} onDone={() => setShowStarters(false)} />
        ) : (
          <Button variant="outline" className="self-start" onClick={() => setShowStarters(true)}>
            <Plus /> Ver rotinas prontas ({data.missingStarters.length})
          </Button>
        )
      ) : null}

      <section aria-labelledby="rt-list">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="rt-list" className="text-base font-semibold text-foreground">
            Rotinas do escritório {data.routines.length ? `(${data.routines.length})` : ""}
          </h2>
          <Button onClick={() => setEditing("nova")}>
            <Plus /> Nova rotina
          </Button>
        </div>
        {data.routines.length === 0 ? (
          <Card>
            <EmptyState size="sm" icon={<Repeat />} title="Nenhuma rotina ainda" description="Adicione as prontas acima ou crie a sua. ISS e ICMS mudam por cidade e estado: crie com o prazo da sua." />
          </Card>
        ) : (
          OFFICE_DEPARTMENTS.filter((d) => data.routines.some((r) => r.department === d)).map((d) => (
            <div key={d} className="mb-4">
              <h3 className="mb-1.5 text-sm font-medium text-muted">{OFFICE_DEPARTMENT_LABELS[d]}</h3>
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
                {data.routines
                  .filter((r) => r.department === d)
                  .map((r) => (
                    <li key={r.id} className="flex flex-col gap-3 p-3 md:flex-row md:items-center">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{r.name}</span>
                          {!r.active ? (
                            <Badge size="sm" variant="muted">
                              Pausada
                            </Badge>
                          ) : null}
                          {r.active && r.recurrence !== "sob_demanda" && r.audience.mode !== "escritorio" && !r.clientCount ? (
                            <Badge size="sm" variant="warning">
                              Nenhum cliente
                            </Badge>
                          ) : null}
                        </p>
                        <p className="text-sm text-muted">{dueLabel(r)}</p>
                        <p className="text-sm text-muted first-letter:uppercase">
                          {r.recurrence === "sob_demanda" ? `${r.steps.length} etapas, iniciado em Nova tarefa` : r.audience.mode === "escritorio" ? "O próprio escritório" : `${audienceLabel(r.audience)}: ${clientsText(r.clientCount)}`}
                          {r.active && r.next ? ` · próximo ${brDate(r.next.dueDate)}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditing(r)} aria-label={`Editar ${r.name}`}>
                          <Pencil /> Editar
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setToggling(r)} aria-label={`${r.active ? "Pausar" : "Reativar"} ${r.name}`}>
                          {r.active ? <Pause /> : <Play />} {r.active ? "Pausar" : "Reativar"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(r)} aria-label={`Excluir ${r.name}`}>
                          <Trash2 /> Excluir
                        </Button>
                      </div>
                    </li>
                  ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <Drawer open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DrawerContent size="lg">
          {editing ? (
            <RoutineForm key={editing === "nova" ? "nova" : editing.id} officeId={officeId} today={data.today} routine={editing === "nova" ? undefined : editing} clients={data.clients} tags={data.tags} people={data.people} save={actions.save} onClose={() => setEditing(null)} />
          ) : null}
        </DrawerContent>
      </Drawer>
      <Dialog open={Boolean(toggling)} onOpenChange={(o) => !o && setToggling(null)}>
        <DialogContent size="sm">
          {toggling ? (
            <Confirm
              title={toggling.active ? `Pausar ${toggling.name}?` : `Reativar ${toggling.name}?`}
              description={toggling.active ? "As tarefas futuras que ninguém começou saem da agenda. Você reativa quando quiser." : "As próximas tarefas voltam para a agenda."}
              confirm={toggling.active ? "Pausar" : "Reativar"}
              action={actions.setActive}
              payload={{ officeId, id: toggling.id, active: !toggling.active }}
              success={(r) => `Rotina ${toggling.active ? "pausada" : "reativada"}${syncText(r)}`}
              onClose={() => setToggling(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent size="sm">
          {removing ? (
            <Confirm
              title={`Excluir ${removing.name}?`}
              description="A rotina e as tarefas que ninguém começou são apagadas. As que já foram feitas continuam no histórico. Se for só por um tempo, pause."
              confirm="Excluir"
              destructive
              action={actions.remove}
              payload={{ officeId, id: removing.id }}
              success={(r) => `Rotina excluída${syncText(r)}`}
              onClose={() => setRemoving(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ClientGroupsDialog open={Boolean(group)} onOpenChange={(o) => !o && setGroup(null)} officeId={officeId} clients={data.clients} tags={data.tags} people={data.people} preset={group ?? { kind: "etiqueta" }} saveTag={group?.kind === "etiqueta" ? actions.tagClients : undefined} saveOwners={group?.kind === "responsavel" ? actions.setOwners : undefined} />
    </div>
  );
}

function Confirm({ title, description, confirm, destructive, action, payload, success, onClose }: { title: string; description: string; confirm: string; destructive?: boolean; action: PortalAction<TaskSync>; payload: Record<string, unknown>; success: (r: TaskSync) => string; onClose: () => void }) {
  const { error, pending, run } = useRun(action, onClose);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button variant={destructive ? "destructive" : "primary"} loading={pending} onClick={() => run(payload, success)}>
          {confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

/** O que as rotinas precisam saber dos clientes: regime, folha, retenções e quem cuida. */
function Setup({ data, onGroup, canTag }: { data: RoutineSettings; onGroup: (g: GroupPreset) => void; canTag: boolean }) {
  const noRegime = data.clients.filter((c) => !c.taxRegime).length;
  const noOwner = data.clients.filter((c) => !Object.keys(c.owners ?? {}).length).length;
  const tagged = (tag: string) => data.clients.filter((c) => hasTag(c, tag)).length;
  const tagButton = (tag: string) =>
    canTag ? (
      <Button size="sm" variant="outline" onClick={() => onGroup({ kind: "etiqueta", tag })}>
        Marcar
      </Button>
    ) : null;
  const items = [
    {
      label: "Regime tributário",
      text: noRegime ? `${clientsText(noRegime)} sem regime` : "Todos informados",
      ok: !noRegime,
      action: noRegime ? (
        <Button asChild size="sm" variant="outline">
          <Link href={`/portal-contador/meus-clientes?regime=${NO_REGIME}`}>Ver quais</Link>
        </Button>
      ) : null,
    },
    { label: "Quem tem folha", text: tagged("Tem folha") ? clientsText(tagged("Tem folha")) : "Nenhum cliente marcado", ok: tagged("Tem folha") > 0, action: tagButton("Tem folha") },
    { label: "Quem tem retenções (Reinf)", text: tagged("Tem retenções") ? clientsText(tagged("Tem retenções")) : "Nenhum cliente marcado", ok: tagged("Tem retenções") > 0, action: tagButton("Tem retenções") },
    {
      label: "Quem cuida de cada cliente",
      text: noOwner ? `${clientsText(noOwner)} sem responsável` : "Todos com responsável",
      ok: !noOwner,
      action: (
        <Button size="sm" variant="outline" onClick={() => onGroup({ kind: "responsavel" })}>
          Definir
        </Button>
      ),
    },
  ];
  if (!data.clients.length) {
    return (
      <Card>
        <EmptyState
          size="sm"
          title="Primeiro, os seus clientes"
          description="As rotinas criam as tarefas de cada cliente do escritório."
          action={
            <Button asChild>
              <Link href="/portal-contador/meus-clientes">Trazer os clientes</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Prepare os clientes</CardTitle>
        <CardDescription>É o que decide quem entra em cada rotina e quem recebe a tarefa.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.label} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{i.label}</p>
                <p className={`text-sm ${i.ok ? "text-muted" : "text-warning-fg"}`}>{i.text}</p>
              </div>
              {i.action}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Rotinas prontas: vêm marcadas as que têm cliente hoje e os modelos de processo. */
function Starters({ officeId, data, add, onDone }: { officeId: string; data: RoutineSettings; add: RoutineActions["addStarters"]; onDone: () => void }) {
  const missing = ROUTINE_STARTERS.filter((s) => data.missingStarters.includes(s.key));
  const countOf = (key: string) => audienceOf(STARTER_BY_KEY.get(key)!.audience, data.clients).length;
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(() => new Set(missing.filter((s) => s.recurrence === "sob_demanda" || s.audience.mode === "escritorio" || countOf(s.key) > 0).map((s) => s.key)));
  const [assigneeId, setAssigneeId] = React.useState("");
  const { error, pending, run } = useRun(add, onDone);
  const groups = [
    ...OFFICE_DEPARTMENTS.map((d) => ({ title: OFFICE_DEPARTMENT_LABELS[d], items: missing.filter((s) => s.department === d && s.recurrence !== "sob_demanda") })),
    { title: "Processos que você inicia quando precisar", items: missing.filter((s) => s.recurrence === "sob_demanda") },
  ].filter((g) => g.items.length);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rotinas prontas</CardTitle>
        <CardDescription>Prazos federais conferidos em {STARTERS_CHECKED_AT}. Confira se valem para os seus clientes: depois de adicionar, você muda o que quiser.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {groups.map((g) => (
          <fieldset key={g.title}>
            <legend className="mb-2 text-sm font-medium text-muted">{g.title}</legend>
            <div className="grid gap-x-6 lg:grid-cols-2 md:gap-y-3">
              {g.items.map((s) => {
                const count = countOf(s.key);
                const who = s.recurrence === "sob_demanda" ? `${s.steps.length} etapas` : s.audience.mode === "escritorio" ? "O próprio escritório" : count ? clientsText(count) : `Nenhum cliente hoje (${audienceLabel(s.audience)})`;
                return (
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
                    label={s.name}
                    description={
                      <>
                        {dueLabel(s)} · {who}
                        <span className="mt-0.5 block">{s.reference}</span>
                      </>
                    }
                  />
                );
              })}
            </div>
          </fieldset>
        ))}
        <FormField label="Responsável de quem ainda não tem" htmlFor="rs-person" className="sm:max-w-sm" hint="Você pode definir depois quem cuida de cada cliente.">
          <Select id="rs-person" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} options={[{ value: "", label: "Ninguém por enquanto" }, ...data.people.map((p) => ({ value: p.id, label: p.name }))]} />
        </FormField>
        <FormError message={error} />
        <div className="flex flex-wrap gap-2">
          <Button loading={pending} disabled={!chosen.size} onClick={() => run({ officeId, keys: [...chosen], assigneeId }, (r) => `${r.routines === 1 ? "1 rotina adicionada" : `${r.routines} rotinas adicionadas`}${syncText(r)}`)}>
            {chosen.size === 1 ? "Adicionar 1 rotina" : `Adicionar ${chosen.size} rotinas`}
          </Button>
          {data.routines.length ? (
            <Button variant="ghost" onClick={onDone}>
              Fechar
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
