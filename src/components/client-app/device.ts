/**
 * Este aparelho: se o app está instalado, como instalar e os avisos (Web Push). O navegador tem uma inscrição de avisos
 * só, dividida entre os apps de escritórios diferentes: desligar num deles tira a pessoa daquele escritório, sem mexer
 * na inscrição.
 */
import * as React from "react";
import { dropDeviceAction, leaveAppAction, saveDeviceAction } from "@/server/client-app/actions";
import { attempt } from "./attempt";

/** Pedido de instalação do Chrome e do Edge, guardado pelo script do layout (install-boot.ts). */
interface InstallPrompt extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}
declare global {
  interface Window {
    __instalar?: InstallPrompt;
  }
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** App instalado no iPhone: abrir ou baixar um arquivo ali deixa a pessoa sem botão de voltar. */
export const isIosApp = () => isIos() && isInstalled();
export const isTouch = () => matchMedia("(pointer: coarse)").matches;

export type InstallWay = "instalado" | "botao" | "iphone" | "menu";

const watchInstall = (changed: () => void) => {
  const events = ["pode-instalar", "appinstalled"];
  for (const e of events) window.addEventListener(e, changed);
  return () => {
    for (const e of events) window.removeEventListener(e, changed);
  };
};
/** Como este aparelho instala o app; null = ainda não se sabe (no servidor). */
export function useInstallWay(): InstallWay | null {
  return React.useSyncExternalStore<InstallWay | null>(
    watchInstall,
    () => (isInstalled() ? "instalado" : window.__instalar ? "botao" : isIos() ? "iphone" : "menu"),
    () => null,
  );
}

/** Abre a janela de instalação do navegador. O pedido só serve uma vez. */
export async function install(): Promise<boolean> {
  const event = window.__instalar;
  if (!event) return false;
  const { outcome } = await event.prompt();
  window.__instalar = undefined;
  window.dispatchEvent(new Event("pode-instalar"));
  return outcome === "accepted";
}

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------

/** `instale`: no iPhone, os avisos só existem com o app na tela de início. */
export type PushState = "ligado" | "desligado" | "bloqueado" | "instale" | "sem_suporte";

/** Dia, chave e endereço com que os avisos deste aparelho foram guardados no servidor. */
const stampKey = (slug: string) => `app:${slug}:avisos`;
const CHANGED = "avisos-mudaram";
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Sem armazenamento (modo privado): vale até fechar.
  }
};

function pushState(slug: string): PushState {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIos() && !isInstalled() ? "instale" : "sem_suporte";
  if (Notification.permission === "denied") return "bloqueado";
  return Notification.permission === "granted" && read(stampKey(slug)) ? "ligado" : "desligado";
}
const watchPush = (changed: () => void) => {
  window.addEventListener(CHANGED, changed);
  return () => window.removeEventListener(CHANGED, changed);
};
export function usePushState(slug: string): PushState | null {
  return React.useSyncExternalStore<PushState | null>(
    watchPush,
    () => pushState(slug),
    () => null,
  );
}

const bytesOf = (key: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => Boolean(a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]));

/** Inscreve o aparelho com a chave do servidor (de novo, se ela mudou) e guarda no servidor. */
async function subscribe(slug: string, key: string): Promise<void> {
  const registration = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
  await navigator.serviceWorker.ready;
  const wanted = bytesOf(key);
  let current = await registration.pushManager.getSubscription();
  if (current && !sameKey(current.options.applicationServerKey, wanted)) {
    await current.unsubscribe();
    current = null;
  }
  const subscription = current ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }));
  const keys = subscription.toJSON().keys ?? {};
  const stamp = `${new Date().toDateString()}|${key.slice(0, 12)}|${subscription.endpoint}`;
  // Uma vez por dia por aparelho: o servidor pode ter esquecido a inscrição.
  if (read(stampKey(slug)) === stamp) return;
  const saved = await saveDeviceAction(slug, { endpoint: subscription.endpoint, p256dh: keys.p256dh ?? "", auth: keys.auth ?? "", key });
  if (!saved.ok) throw new Error(saved.error);
  write(stampKey(slug), stamp);
  window.dispatchEvent(new Event(CHANGED));
}

/** Liga os avisos. Chamar a partir de um toque: o navegador só pergunta assim. Devolve o que impediu. */
export async function turnOnPush(slug: string, key: string): Promise<string | null> {
  try {
    const permission = await Notification.requestPermission();
    window.dispatchEvent(new Event(CHANGED));
    if (permission === "denied") return "Os avisos estão bloqueados neste aparelho. Libere nas configurações do navegador.";
    if (permission !== "granted") return null;
    await subscribe(slug, key);
    return null;
  } catch (error) {
    console.warn("[app] avisos não ligados", error);
    return "Não foi possível ligar os avisos agora. Tente de novo.";
  }
}

const endpointOf = (slug: string) => read(stampKey(slug))?.split("|")[2] || undefined;
const forgetPush = (slug: string) => {
  write(stampKey(slug), null);
  window.dispatchEvent(new Event(CHANGED));
};

/** Só ficam desligados quando o servidor confirma: antes disso, continuariam chegando. Devolve o que impediu. */
export async function turnOffPush(slug: string): Promise<string | null> {
  const endpoint = endpointOf(slug);
  const r = endpoint ? await attempt(dropDeviceAction(slug, endpoint)) : null;
  if (r && !r.ok) return r.error;
  forgetPush(slug);
  return null;
}

/** Sai do app, e os avisos param junto. Devolve o que impediu: dizer que saiu deixaria o acesso aberto no aparelho. */
export async function leaveApp(slug: string): Promise<string | null> {
  const r = await attempt(leaveAppAction(slug, undefined, endpointOf(slug)));
  if (!r.ok) return r.error;
  forgetPush(slug);
  return null;
}

/** Quem acabou de entrar pode não ser quem ligou os avisos aqui: ao abrir o app, eles passam para quem entrou. */
export function handOverPush(slug: string): void {
  const stamp = read(stampKey(slug));
  if (stamp) write(stampKey(slug), stamp.replace(/^[^|]*/, ""));
}

/** Ao abrir o app: mantém a inscrição de quem ligou os avisos (o navegador pode trocá-la sem avisar). */
export async function keepDevice(slug: string, key: string): Promise<void> {
  try {
    if (pushState(slug) === "ligado") await subscribe(slug, key);
  } catch (error) {
    console.warn("[app] avisos não renovados", error);
  }
}

// ---------------------------------------------------------------------------
// "Agora não"
// ---------------------------------------------------------------------------

const QUIET_DAYS = 30;
export const isQuiet = (slug: string, what: string): boolean => Number(read(`app:${slug}:depois:${what}`) ?? 0) > Date.now();
export const quiet = (slug: string, what: string): void => {
  write(`app:${slug}:depois:${what}`, String(Date.now() + QUIET_DAYS * 86_400_000));
  window.dispatchEvent(new Event(CHANGED));
};
/** Dispensou o cartão há pouco? null = ainda não se sabe. */
export function useQuiet(slug: string, what: string): boolean | null {
  return React.useSyncExternalStore<boolean | null>(
    watchPush,
    () => isQuiet(slug, what),
    () => null,
  );
}
