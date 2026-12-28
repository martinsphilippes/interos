"use client";

import * as React from "react";
import { MAX_TAG_LENGTH, OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, SUGGESTED_TAGS, hasTag, parseTags, type OfficeClient, type OfficeDepartment } from "@/domain/partners/office-clients";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { ClientPicker, type PickerClient } from "./client-picker";
import { useRun, type PortalAction } from "./use-run";

export interface GroupClient extends PickerClient {
  tags?: string[];
  owners?: OfficeClient["owners"];
}
export interface GroupPerson {
  id: string;
  name: string;
}
/** Com o que a janela abre: uma etiqueta já escolhida ou a parte de responsáveis. */
export type GroupPreset = { kind: "etiqueta"; tag?: string } | { kind: "responsavel" };

const NEW_TAG = "__nova__";

/**
 * Etiqueta ou responsável de vários clientes: abre com quem já está no grupo marcado; marcar põe e desmarcar tira. Só a
 * diferença vai para o servidor.
 */
export function ClientGroupsDialog({
  open,
  onOpenChange,
  officeId,
  clients,
  tags,
  people,
  preset,
  saveTag,
  saveOwners,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  officeId: string;
  clients: readonly GroupClient[];
  tags: readonly string[];
  people: readonly GroupPerson[];
  preset: GroupPreset;
  saveTag?: PortalAction<{ changed: number }>;
  saveOwners?: PortalAction<{ changed: number }>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        {open ? <GroupsForm officeId={officeId} clients={clients} tags={tags} people={people} preset={preset} saveTag={saveTag} saveOwners={saveOwners} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function GroupsForm({ officeId, clients, tags, people, preset, saveTag, saveOwners, onClose }: { officeId: string; clients: readonly GroupClient[]; tags: readonly string[]; people: readonly GroupPerson[]; preset: GroupPreset; saveTag?: PortalAction<{ changed: number }>; saveOwners?: PortalAction<{ changed: number }>; onClose: () => void }) {
  const known = parseTags([...tags, ...SUGGESTED_TAGS].join(","));
  const [kind, setKind] = React.useState<GroupPreset["kind"]>(preset.kind);
  const [tag, setTag] = React.useState((preset.kind === "etiqueta" && preset.tag) || known[0]);
  const [newTag, setNewTag] = React.useState("");
  const [department, setDepartment] = React.useState<OfficeDepartment>("fiscal");
  const [personId, setPersonId] = React.useState(people[0]?.id ?? "");
  const tagName = tag === NEW_TAG ? newTag.trim() : tag;
  const before = React.useMemo(
    () => new Set(clients.filter((c) => (kind === "etiqueta" ? hasTag(c, tag === NEW_TAG ? "" : tag) : c.owners?.[department] === personId)).map((c) => c.id)),
    [clients, kind, tag, department, personId],
  );
  // Trocar de grupo recomeça a escolha com quem já está nele.
  const group = kind === "etiqueta" ? `t:${tag}` : `p:${department}:${personId}`;
  const [choice, setChoice] = React.useState<{ group: string; ids: Set<string> } | null>(null);
  const selected = choice?.group === group ? choice.ids : before;
  const add = [...selected].filter((id) => !before.has(id));
  const drop = [...before].filter((id) => !selected.has(id));
  const names = new Map(people.map((p) => [p.id, p.name]));

  const { error, pending, run } = useRun(kind === "etiqueta" ? saveTag : saveOwners, onClose);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = ({ changed }: { changed: number }) => (changed === 1 ? "1 cliente atualizado" : `${changed} clientes atualizados`);
    run(kind === "etiqueta" ? { officeId, tag: tagName, add, drop } : { officeId, department, personId, add, drop }, saved);
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{kind === "etiqueta" ? "Etiquetar clientes" : "Quem cuida de cada cliente"}</DialogTitle>
        <DialogDescription>{kind === "etiqueta" ? "As etiquetas separam os clientes e dizem quem entra em cada rotina." : "A pessoa recebe as próximas tarefas do departamento nos clientes marcados. As que já começaram não mudam."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {saveTag && saveOwners ? (
          <SegmentedControl
            aria-label="O que definir"
            className="self-start"
            value={kind}
            onChange={setKind}
            options={[
              { value: "etiqueta", label: "Etiqueta" },
              { value: "responsavel", label: "Responsável" },
            ]}
          />
        ) : null}
        {kind === "etiqueta" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Etiqueta" htmlFor="cg-tag">
              <Select id="cg-tag" value={tag} onChange={(e) => setTag(e.target.value)} options={[...known.map((t) => ({ value: t, label: t })), { value: NEW_TAG, label: "Criar outra…" }]} />
            </FormField>
            {tag === NEW_TAG ? (
              <FormField label="Nome da nova etiqueta" htmlFor="cg-new" required>
                <Input id="cg-new" value={newTag} onChange={(e) => setNewTag(e.target.value.replace(/[,;|]/g, ""))} maxLength={MAX_TAG_LENGTH} required placeholder="Ex.: Grupo Silva" />
              </FormField>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Departamento" htmlFor="cg-department">
              <Select id="cg-department" value={department} onChange={(e) => setDepartment(e.target.value as OfficeDepartment)} options={OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))} />
            </FormField>
            <FormField label="Pessoa" htmlFor="cg-person">
              <Select id="cg-person" value={personId} onChange={(e) => setPersonId(e.target.value)} options={people.map((p) => ({ value: p.id, label: p.name }))} />
            </FormField>
          </div>
        )}
        <ClientPicker
          clients={clients}
          selected={selected}
          onChange={(ids) => setChoice({ group, ids })}
          hintOf={(c) => {
            const owner = kind === "responsavel" ? (c as GroupClient).owners?.[department] : undefined;
            return owner && owner !== personId ? `Hoje com ${names.get(owner) ?? "quem saiu do escritório"}` : undefined;
          }}
        />
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!(add.length + drop.length) || (kind === "etiqueta" ? !tagName : !personId)}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
