"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Eye } from "lucide-react";
import type { AppClientOption } from "@/server/accountant-portal/client-app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { openTab } from "./app-parts";
import { ClientSelect } from "./client-select";
import type { PortalAction } from "./use-run";

export type PreviewAction = PortalAction<{ url: string }>;

/** Abre o app em outra aba, como o cliente (ou uma pessoa dele) vê. */
export function usePreview(officeId: string, preview: PreviewAction | undefined) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const open = async (clientId: string, personId?: string) => {
    if (!preview) return;
    setPending(true);
    try {
      await openTab(
        async () => {
          const r = await preview({ officeId, clientId, personId });
          if (r.ok) return r.data.url;
          toast.error(r.error);
          return null;
        },
        // Navegador que não deixa abrir aba: vai nesta mesma. "Sair da prévia" traz de volta.
        (url) => router.push(url),
      );
    } catch {
      toast.error("Não foi possível abrir o app. Confira a internet e tente de novo.");
    } finally {
      setPending(false);
    }
  };
  return { pending, open };
}

/** Com um cliente filtrado na tela, abre direto; sem ele, pergunta qual. */
export function PreviewButton({ officeId, clients, clientId, preview }: { officeId: string; clients: readonly AppClientOption[]; clientId?: string; preview: PreviewAction }) {
  const { pending, open } = usePreview(officeId, preview);
  const [asking, setAsking] = React.useState(false);
  const [chosen, setChosen] = React.useState("");
  const active = React.useMemo(() => clients.filter((c) => !c.inactive), [clients]);
  return (
    <>
      <Button variant="outline" loading={pending && !asking} disabled={!active.length} onClick={() => (clientId ? void open(clientId) : setAsking(true))}>
        <Eye /> Ver o app
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ver como o cliente</DialogTitle>
            <DialogDescription>O app abre em outra aba, com tudo o que o cliente vê. Lá nada pode ser alterado.</DialogDescription>
          </DialogHeader>
          <DialogBody className="py-3">
            <ClientSelect clients={active} value={chosen} onChange={setChosen} label="Cliente" placeholder="Escolha o cliente" />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>
              Cancelar
            </Button>
            <Button loading={pending} disabled={!chosen} onClick={() => void open(chosen).then(() => setAsking(false))}>
              Abrir o app
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
