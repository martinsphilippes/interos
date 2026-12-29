import { checkXmlKeysAction } from "@/server/accountant-portal/xml-actions";
import { XmlKeysCheckForm } from "@/components/portal-contador/xml-keys";
import type { ViewProps } from "./view";

/** Prova de que nada ficou para trás: a relação de chaves do Fisco contra as notas guardadas. */
export function ChavesView({ ctx }: ViewProps) {
  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted">Compare a relação de notas da Sefaz, ou do sistema do cliente, com o que está guardado aqui. O resultado mostra o que falta e o que foi cancelado. Nada é alterado.</p>
      <XmlKeysCheckForm officeId={ctx.office.id} check={checkXmlKeysAction} />
    </>
  );
}
