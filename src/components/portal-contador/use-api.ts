"use client";

import * as React from "react";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";

/** Lê uma rota a cada endereço novo. Enquanto a resposta não chega, `data` é a anterior e `late` é verdadeiro. */
export function useApi<T>(url: string | null, fallback: string): { data?: T; problem?: string; late: boolean } {
  const [got, setGot] = React.useState<{ url: string; data?: T; problem?: string }>();
  React.useEffect(() => {
    if (!url) return;
    const turn = new AbortController();
    request(url, {}, (r) => readJson<T>(r), turn.signal).then(
      (data) => setGot({ url, data }),
      (error) => {
        if (!turn.signal.aborted) setGot((was) => ({ url, data: was?.data, problem: error instanceof TransferError ? error.message : fallback }));
      },
    );
    return () => turn.abort();
  }, [url, fallback]);
  const late = got?.url !== url;
  return { data: got?.data, problem: late ? undefined : got?.problem, late };
}
