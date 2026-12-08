import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { VALIDADE_TOKEN_SENHA_MS, gerarTokenSenha, hashTokenSenha } from "@/lib/servidor/token-senha";

describe("token de recuperação de senha", () => {
  it("gera um token cru de 64 hex (32 bytes)", () => {
    const { cru } = gerarTokenSenha();
    expect(cru).toMatch(/^[0-9a-f]{64}$/);
  });

  it("dois tokens são diferentes", () => {
    expect(gerarTokenSenha().cru).not.toBe(gerarTokenSenha().cru);
  });

  it("nunca devolve o cru igual ao hash; o hash é o sha-256 do cru", () => {
    const { cru, hash } = gerarTokenSenha();
    expect(hash).not.toBe(cru);
    expect(hash).toBe(createHash("sha256").update(cru).digest("hex"));
  });

  it("hashTokenSenha é determinístico e bate com o hash gerado", () => {
    const { cru, hash } = gerarTokenSenha();
    expect(hashTokenSenha(cru)).toBe(hash);
    expect(hashTokenSenha(cru)).toBe(hashTokenSenha(cru));
  });

  it("a validade é de 1 hora", () => {
    expect(VALIDADE_TOKEN_SENHA_MS).toBe(60 * 60 * 1000);
  });
});
