/** Por que o botão do WhatsApp está inativo, nas janelas em que o botão ao lado envia pelo aparelho da pessoa. */
export function WhatsappStopNote({ stop }: { stop: string }) {
  return (
    <p role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
      {stop} O outro botão abre o WhatsApp com o texto pronto.
    </p>
  );
}
