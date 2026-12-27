import "server-only";
/** Portal do Contador — percurso das varreduras diárias (tarefas e relatórios) pelos escritórios. */
import type { PartnerOffice } from "@/domain/partners/types";

export interface OfficeRun {
  /** Escritórios em que houve o que fazer. */
  offices: number;
  failed: number;
  /** Ficaram para a próxima rodada: o tempo acabou. */
  pending: number;
}

/** Ao mesmo tempo: quase tudo é espera (banco e e-mail). Mais que isto passaria do limite de chamadas do provedor de e-mail. */
const WORKERS = 3;

/**
 * Passa pelos escritórios até o prazo. A falha de um não para os outros. Cada dia começa por um diferente: se o tempo
 * acabar, não são sempre os mesmos que esperam. `run` devolve false quando não havia o que fazer.
 */
export async function eachOffice(label: string, offices: readonly PartnerOffice[], now: Date, deadline: number | undefined, run: (office: PartnerOffice) => Promise<boolean | void>): Promise<OfficeRun> {
  const start = offices.length ? Math.floor(now.getTime() / 86_400_000) % offices.length : 0;
  const out: OfficeRun = { offices: 0, failed: 0, pending: 0 };
  const queue = [...offices.slice(start), ...offices.slice(0, start)];
  const work = async () => {
    for (let office = queue.shift(); office; office = queue.shift()) {
      if (deadline && Date.now() >= deadline) {
        out.pending++;
        continue;
      }
      try {
        if ((await run(office)) !== false) out.offices++;
      } catch (error) {
        console.error(`[${label}] o escritório ${office.id} falhou`, error);
        out.failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  return out;
}
