/**
 * ConnectInter: o que a pessoa escreveu e não mandou, guardado na própria aba enquanto a página não está à vista. Volta
 * depois de recarregar: sessão vencida, versão nova, ou o celular que fechou a página para poupar memória. Some ao fechar a
 * aba ou ao sair do portal. Arquivo do computador o navegador não deixa guardar.
 */
import { isBlank, type Draft, type Outgoing } from "./chat-state";

/** De quem são os textos: ninguém mais os recebe de volta. */
export interface Writer {
  userId: string;
  officeId: string;
}

export interface Writing {
  /** Por conversa. */
  drafts: [string, Draft][];
  /** As que não foram, e as que ainda estavam saindo. */
  items: Outgoing[];
}

type Tab = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const PREFIX = "interos:conversas/";
const keyOf = ({ userId, officeId }: Writer): string => `${PREFIX}${userId}/${officeId}`;

/** Saiu do portal de propósito: nada mais fica nesta aba, até alguém entrar de novo. */
let left = false;

/** Com os cookies bloqueados, só de olhar o navegador já recusa: aí não se guarda nada. */
function inTab<T>(tab: Tab | undefined, run: (tab: Tab) => T): T | null {
  try {
    return run(tab ?? window.sessionStorage);
  } catch {
    return null;
  }
}

function forget(tab: Tab, keep = "") {
  const keys = Array.from({ length: tab.length }, (_, i) => tab.key(i) ?? "");
  for (const key of keys) if (key.startsWith(PREFIX) && !(keep && key.startsWith(keep))) tab.removeItem(key);
}

export function keepWriting(who: Writer, { drafts, items }: Writing, tab?: Tab): void {
  if (left) return;
  const kept: Writing = {
    drafts: drafts.map(([id, d]): [string, Draft] => [id, { ...d, files: d.files.filter((f) => "id" in f) }]).filter(([, d]) => !isBlank(d)),
    items: items.filter((o) => !o.file),
  };
  inTab(tab, (t) => (kept.drafts.length || kept.items.length ? t.setItem(keyOf(who), JSON.stringify(kept)) : t.removeItem(keyOf(who))));
}

/** Devolve e apaga. O que outra pessoa deixou nesta aba some; o de outro escritório da mesma pessoa espera a vez dele. */
export function takeWriting(who: Writer, tab?: Tab): Writing | null {
  left = false;
  return inTab(tab, (t) => {
    forget(t, `${PREFIX}${who.userId}/`);
    const text = t.getItem(keyOf(who));
    t.removeItem(keyOf(who));
    if (!text) return null;
    const { drafts, items } = JSON.parse(text) as Writing;
    return {
      drafts,
      // A que já tinha saído para o servidor pode ter ido: "Tentar de novo" leva o mesmo clique, e não repete.
      items: items.map((o): Outgoing => {
        if (o.state === "falhou") return o;
        const unsure = o.state === "saindo" || undefined;
        return { ...o, state: "falhou", progress: undefined, unsure, error: unsure ? "A página recarregou no meio do envio." : "A página recarregou antes do envio." };
      }),
    };
  });
}

/** Voltou a ficar à vista: vale o que está na tela. */
export const dropWriting = (who: Writer, tab?: Tab): void => void inTab(tab, (t) => t.removeItem(keyOf(who)));

export function leaveWriting(tab?: Tab): void {
  left = true;
  inTab(tab, (t) => forget(t));
}
