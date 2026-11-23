import { describe, expect, it } from "vitest";
import { ehControleDoNext, hashCurto, mascarar, montarErro } from "@/lib/erros";

describe("montarErro", () => {
  it("ignora redirect e 404 do Next", () => {
    expect(ehControleDoNext({ digest: "NEXT_REDIRECT;replace;/entrar;307;" })).toBe(true);
    expect(ehControleDoNext({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(montarErro("painel", Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;push;/" }), "GET", {})).toBeNull();
    expect(ehControleDoNext(new Error("de verdade"))).toBe(false);
  });

  it("guarda só método, padrão da rota e mensagem mascarada", () => {
    const e = montarErro("painel", new TypeError("Falhou para joao@exemplo.com no 21999998888 em postgres://u:senha@host/db"), "POST", {
      routePath: "/[empresaId]/vendas",
      routeType: "action",
    })!;
    expect(e).toMatchObject({ app: "painel", metodo: "POST", rota: "/[empresaId]/vendas", tipo: "action" });
    expect(e.mensagem).toBe("TypeError: Falhou para [e-mail] no [número] em [endereço]");
    expect(e.mensagem).not.toContain("senha");
  });

  it("o mesmo erro na mesma tela tem a mesma assinatura, mesmo com números diferentes", () => {
    const a = montarErro("app", new Error("Venda 123 não encontrada"), "GET", { routePath: "/x" })!;
    const b = montarErro("app", new Error("Venda 456 não encontrada"), "GET", { routePath: "/x" })!;
    const c = montarErro("app", new Error("Venda 456 não encontrada"), "GET", { routePath: "/y" })!;
    expect(a.assinatura).toBe(b.assinatura);
    expect(a.assinatura).not.toBe(c.assinatura);
  });

  it("corta mensagens enormes e aceita valores que não são Error", () => {
    expect(montarErro("app", new Error("a".repeat(5000)), null, {})!.mensagem).toHaveLength(500);
    expect(montarErro("app", "texto solto", null, {})!.mensagem).toBe("texto solto");
    expect(hashCurto("abc")).toMatch(/^[0-9a-f]{8}$/);
    expect(mascarar("CPF 123.456.789-09")).toBe("CPF [número]");
  });
});
