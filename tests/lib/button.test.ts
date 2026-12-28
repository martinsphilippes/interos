import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { Button, type ButtonProps } from "@/components/ui/button";

/** O elemento que o botão devolve, sem montar a tela. */
const render = (props: ButtonProps) => (Button as unknown as { render: (p: ButtonProps, ref: null) => ReactElement }).render(props, null);

describe("Button", () => {
  it("botão comum e botão que envia são elementos diferentes: o clique que abre o formulário não o envia", () => {
    // Sem a chave, "Dispensar" da tarefa virava o "Dispensar a tarefa" (submit) no meio do clique e dispensava sem perguntar.
    expect(isValidElement(render({}))).toBe(true);
    expect([render({}).key, render({ type: "button" }).key, render({ type: "submit" }).key]).toEqual(["button", "button", "submit"]);
  });
});
