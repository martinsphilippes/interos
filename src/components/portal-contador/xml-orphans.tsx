"use client";

/** XMLInter: notas em que ninguém é cliente do escritório (seção 8.8), reunidas em quem mais aparece nelas. */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Trash2, UserPlus } from "lucide-react";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { competenceLabel } from "@/domain/partners/office-tasks";
import type { XmlOrphanGroup, XmlOrphanParty } from "@/domain/partners/xml-views";
import type { XmlRegistration, XmlTurn } from "@/server/accountant-portal/xml-actions";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { inTurns, useRun, type PortalAction } from "./use-run";

const nameOf = ({ name, document }: XmlOrphanParty) => name || formatAnyDocument(document);
const notesOf = (n: number) => (n === 1 ? "1 nota" : `${formatNumber(n)} notas`);

/** "12 notas: 10 emitidas, 2 recebidas · 09/2026 a 11/2026" */
function factsOf({ document, name, notes, issued, months }: XmlOrphanGroup): string {
  const plural = notes === 1 ? "" : "s";
  const received = notes - issued;
  const sides = issued === notes ? ` emitida${plural}` : issued ? `: ${formatNumber(issued)} ${issued === 1 ? "emitida" : "emitidas"}, ${formatNumber(received)} ${received === 1 ? "recebida" : "recebidas"}` : ` recebida${plural}`;
  const [first, last] = [months[0], months.at(-1)!].map(competenceLabel);
  return [name && formatAnyDocument(document), `${notesOf(notes)}${sides}`, first === last ? first : `${first} a ${last}`].filter(Boolean).join(" · ");
}

function registered({ created, notes }: XmlRegistration): string | null {
  if (created) return `${created === 1 ? "Cliente cadastrado" : `${formatNumber(created)} clientes cadastrados`}, com ${notesOf(notes)}`;
  return notes ? `Já era cliente: agora com mais ${notesOf(notes)}` : null;
}

export interface XmlOrphanListProps {
  officeId: string;
  groups: readonly XmlOrphanGroup[];
  /** Para quem cadastra clientes. */
  register?: PortalAction<XmlRegistration>;
  /** Só para o responsável. */
  remove?: PortalAction<XmlTurn>;
}

export function XmlOrphanList({ officeId, groups, register, remove }: XmlOrphanListProps) {
  const router = useRouter();
  const rows = groups.map((g) => ({ ...g, id: g.document }));
  const marked = useMarked(rows);
  /** Quem é o cliente, quando a nota tem mais de um candidato. */
  const [picks, setPicks] = React.useState<Readonly<Record<string, string>>>({});
  const [removing, setRemoving] = React.useState<XmlOrphanGroup | null>(null);
  const done = ({ failed }: XmlRegistration) => {
    if (failed) toast.error(failed === 1 ? "1 ficou de fora: o CNPJ ou CPF não é válido" : `${formatNumber(failed)} ficaram de fora: o CNPJ ou CPF não é válido`);
    marked.clear();
  };
  const adding = useRun(register && inTurns(register), done, toast.error);
  const chosen = (g: XmlOrphanGroup): XmlOrphanParty => g.others.find((o) => o.document === picks[g.document]) ?? g;
  const add = (list: readonly XmlOrphanGroup[]) => {
    const clients = list.map(chosen).map((p) => ({ document: p.document, name: nameOf(p) }));
    adding.run({ officeId, clients }, registered);
  };
  const confirm = async () => {
    const result = await inTurns(remove!)({ officeId, document: removing!.document });
    if (!result.ok) return void toast.error(result.error);
    toast.success(result.data.notes === 1 ? "1 nota excluída" : `${notesOf(result.data.notes)} excluídas`);
    router.refresh();
  };
  return (
    <>
      {register ? <MarkAll marked={marked} total={rows.length} label={`Marcar os ${rows.length}`} /> : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((g) => (
          <li key={g.id} className="flex gap-3 p-3">
            {register ? <Checkbox className="mt-0.5" checked={marked.has(g.id)} aria-label={`Marcar ${nameOf(g)}`} onCheckedChange={(on) => marked.toggle(g.id, on === true)} /> : null}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <div className="min-w-0 flex-1 basis-64">
                <p className="break-words font-medium text-foreground">{nameOf(g)}</p>
                <p className="text-muted">{factsOf(g)}</p>
                {register && g.others.length ? (
                  <label className="mt-2 flex flex-col gap-1 sm:max-w-md">
                    <span className="text-xs text-muted">Quem é o cliente nestas notas?</span>
                    <Select
                      value={chosen(g).document}
                      onChange={(e) => setPicks((p) => ({ ...p, [g.document]: e.target.value }))}
                      options={[g, ...g.others].map((p) => ({ value: p.document, label: `${nameOf(p)} (${notesOf(p.notes)})` }))}
                    />
                  </label>
                ) : null}
              </div>
              {register || remove ? (
                <div className="flex gap-2">
                  {remove ? (
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(g)} aria-label={`Excluir as notas de ${nameOf(g)}`}>
                      <Trash2 /> Excluir
                    </Button>
                  ) : null}
                  {register ? (
                    <Button size="sm" variant="outline" disabled={adding.pending} onClick={() => add([g])} aria-label={`Cadastrar ${nameOf(chosen(g))}`}>
                      <UserPlus /> Cadastrar
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <BulkBar label="Marcados" count={marked.selected.length} onClear={marked.clear}>
        <Button size="sm" loading={adding.pending} onClick={() => add(marked.selected)}>
          <UserPlus /> Cadastrar {formatNumber(marked.selected.length)}
        </Button>
      </BulkBar>
      <RemoveDialog group={removing} onClose={() => setRemoving(null)} onConfirm={confirm} />
    </>
  );
}

function RemoveDialog({ group, onClose, onConfirm }: { group: XmlOrphanGroup | null; onClose: () => void; onConfirm: () => Promise<void> }) {
  return (
    <ConfirmDialog
      open={Boolean(group)}
      onOpenChange={(open) => !open && onClose()}
      destructive
      title={group ? `Excluir as notas de ${nameOf(group)}?` : ""}
      description="Saem todas as notas sem cliente em que ele ou uma filial dele aparece. Para trazer de volta, é preciso importar os XML de novo."
      confirmLabel="Excluir"
      onConfirm={onConfirm}
    />
  );
}
