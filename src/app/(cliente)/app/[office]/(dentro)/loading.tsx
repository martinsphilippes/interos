/** Aparece na hora do toque, enquanto a tela chega. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label="Carregando">
      <div className="h-8 w-2/3 animate-pulse rounded-lg bg-surface-hover" />
      <div className="h-28 animate-pulse rounded-2xl bg-surface-hover" />
      <div className="h-20 animate-pulse rounded-2xl bg-surface-hover" />
      <div className="h-20 animate-pulse rounded-2xl bg-surface-hover" />
    </div>
  );
}
