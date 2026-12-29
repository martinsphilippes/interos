import { FileClock } from "lucide-react";
import { legacyNumbersLabel } from "@/domain/contract-term";
import { ScreenLink } from "@/components/auth/access-provider";
import { cn } from "@/lib/utils";

/**
 * Contrato assinado fora do INTEROS (`origin` "anterior"): esta nota fica no lugar das etapas, da assinatura e da
 * liberação, que não aconteceram aqui. O arquivo assinado se guarda na aba Documentos do cliente (envia arquivo).
 */
export function PriorContractNote({ clientId, legacyNumbers, className }: { clientId: string; legacyNumbers?: string[]; className?: string }) {
  const numbers = legacyNumbersLabel(legacyNumbers);
  return (
    <div className={cn("flex gap-3 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm", className)} data-testid="prior-contract-note">
      <FileClock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium">Contrato anterior ao INTEROS{numbers ? ` · ${numbers} no sistema antigo` : ""}</p>
        <p className="text-muted">
          Foi assinado fora do INTEROS: aqui não há documento nem assinaturas. Se tiver o arquivo assinado, anexe em{" "}
          <ScreenLink href={`/clientes/${clientId}?aba=documentos`} className="font-medium text-brand-fg hover:underline" fallback="Documentos">
            Documentos
          </ScreenLink>
          , na ficha do cliente.
        </p>
      </div>
    </div>
  );
}
