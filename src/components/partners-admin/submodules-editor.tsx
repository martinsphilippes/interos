"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BASE_SUBMODULE, PORTAL_SUBMODULES, dependentsOf, type PortalSubmoduleKey } from "@/domain/partners/submodules";
import { updatePartnerSubmodulesAction } from "@/server/partners/admin-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormError } from "@/components/ui/form-error";
import { toast } from "@/components/ui/toast";

/**
 * Submódulos contratados pelo escritório. Ligar um submódulo liga também o que ele exige; desligar derruba quem depende
 * dele (o servidor confere de novo). Desligar esconde do menu e nega o acesso, sem apagar registro nenhum.
 */
export function SubmodulesEditor({ officeId, current, canEdit }: { officeId: string; current: PortalSubmoduleKey[]; canEdit: boolean }) {
  const router = useRouter();
  const [selected, setSelected] = React.useState<Set<PortalSubmoduleKey>>(() => new Set(current));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const dirty = selected.size !== current.length || current.some((k) => !selected.has(k));

  const toggle = (key: PortalSubmoduleKey, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) {
        const add = (k: PortalSubmoduleKey) => {
          next.add(k);
          for (const d of PORTAL_SUBMODULES.find((s) => s.key === k)?.dependsOn ?? []) add(d);
        };
        add(key);
      } else {
        next.delete(key);
        for (const d of dependentsOf(key)) next.delete(d);
      }
      next.add(BASE_SUBMODULE);
      return next;
    });
  };

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = await updatePartnerSubmodulesAction({ id: officeId, submodules: [...selected] });
      if (!result.ok) return setError(result.error);
      toast.success("Submódulos salvos");
      router.refresh();
    });
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {PORTAL_SUBMODULES.map((s) => {
            const base = s.key === BASE_SUBMODULE;
            const deps = s.dependsOn.filter((d) => d !== BASE_SUBMODULE);
            return (
              <li key={s.key} className="flex flex-col gap-1 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Checkbox
                    checked={selected.has(s.key)}
                    disabled={!canEdit || base || pending}
                    onCheckedChange={(v) => toggle(s.key, v === true)}
                    label={<span className="font-medium text-foreground">{s.label}</span>}
                  />
                  {base ? <Badge size="sm" variant="muted">Sempre ligado</Badge> : null}
                  <Badge size="sm" variant={s.stage === "disponivel" ? "success" : "info"}>
                    {s.stage === "disponivel" ? "Disponível" : "Em construção"}
                  </Badge>
                </div>
                <p className="pl-6 text-sm text-muted">{s.description}</p>
                {deps.length ? <p className="pl-6 text-xs text-muted">Exige: {deps.map((d) => PORTAL_SUBMODULES.find((x) => x.key === d)?.label ?? d).join(", ")}</p> : null}
                {s.externalDependency ? <p className="pl-6 text-xs text-warning-fg">Depende de fora: {s.externalDependency}</p> : null}
              </li>
            );
          })}
        </ul>
        <FormError message={error} />
        {canEdit ? (
          <div className="flex justify-end">
            <Button onClick={save} disabled={!dirty} loading={pending}>
              Salvar submódulos
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">Seu perfil não pode alterar os submódulos.</p>
        )}
      </CardContent>
    </Card>
  );
}
