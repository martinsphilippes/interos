/**
 * Mantém a tela acesa enquanto um trabalho roda na página (o iPad apagaria a tela e o lote pararia no meio). O navegador
 * solta a tela quando a aba fica escondida: ao voltar, pede de novo. Sem suporte ou sem bateria, segue sem: nunca lança.
 * Devolve a função que solta a tela.
 */
export function keepScreenAwake(): () => void {
  let released = false;
  let lock: WakeLockSentinel | null = null;

  const ask = async () => {
    if (released || document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
    try {
      const got = await navigator.wakeLock.request("screen");
      // O trabalho pode ter acabado enquanto o navegador respondia.
      if (released) await got.release();
      else lock = got;
    } catch {
      /* sem permissão ou com pouca bateria: a tela segue o ajuste do aparelho */
    }
  };
  const onVisible = () => void ask();

  void ask();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    released = true;
    document.removeEventListener("visibilitychange", onVisible);
    void lock?.release().catch(() => undefined);
  };
}
