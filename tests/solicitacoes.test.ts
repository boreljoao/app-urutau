import { describe, expect, it } from "vitest";
import { MAX_ANEXOS, nomeDeArquivoSeguro, statusDepoisDaRespostaDoCliente, validarAnexos, esquemaNovaSolicitacao } from "@/lib/solicitacoes";

const EMP = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const anexo = (caminho: string, extra: Record<string, unknown> = {}) => ({
  url: `https://abc123.public.blob.vercel-storage.com/${caminho}`,
  caminho,
  nome: "print da tela.png",
  tipo: "image/png",
  tamanho: 200_000,
  ...extra,
});

describe("status depois da resposta do cliente", () => {
  it("volta para análise quando a equipe esperava ou o pedido estava fechado", () => {
    expect(statusDepoisDaRespostaDoCliente("aguardando_cliente")).toBe("em_analise");
    expect(statusDepoisDaRespostaDoCliente("concluida")).toBe("em_analise");
    expect(statusDepoisDaRespostaDoCliente("recusada")).toBe("em_analise");
    expect(statusDepoisDaRespostaDoCliente("em_andamento")).toBe("em_andamento");
    expect(statusDepoisDaRespostaDoCliente("nova")).toBe("nova");
  });
});

describe("validarAnexos", () => {
  it("aceita arquivo do Blob na pasta da própria empresa", () => {
    const r = validarAnexos(EMP, [anexo(`solicitacoes/${EMP}/print-a1b2.png`)]);
    expect(r).toEqual({ anexos: [expect.objectContaining({ nome: "print da tela.png" })] });
  });
  it("recusa pasta de outra empresa, outro servidor, tipo proibido e caminho trocado", () => {
    expect(validarAnexos(EMP, [anexo(`solicitacoes/${OUTRA}/x.png`)])).toHaveProperty("erro");
    expect(validarAnexos(EMP, [{ ...anexo(`solicitacoes/${EMP}/x.png`), url: `https://evil.example.com/solicitacoes/${EMP}/x.png` }])).toHaveProperty("erro");
    expect(validarAnexos(EMP, [anexo(`solicitacoes/${EMP}/x.exe`, { tipo: "application/x-msdownload" })])).toHaveProperty("erro");
    expect(validarAnexos(EMP, [{ ...anexo(`solicitacoes/${EMP}/a.png`), url: `https://abc.public.blob.vercel-storage.com/solicitacoes/${OUTRA}/a.png` }])).toHaveProperty("erro");
    expect(validarAnexos(EMP, [anexo(`solicitacoes/${EMP}/../${OUTRA}/a.png`)])).toHaveProperty("erro");
  });
  it("limita quantidade e tamanho", () => {
    const muitos = Array.from({ length: MAX_ANEXOS + 1 }, (_, i) => anexo(`solicitacoes/${EMP}/${i}.png`));
    expect(validarAnexos(EMP, muitos)).toHaveProperty("erro");
    expect(validarAnexos(EMP, [anexo(`solicitacoes/${EMP}/g.png`, { tamanho: 50 * 1024 * 1024 })])).toHaveProperty("erro");
    expect(validarAnexos(EMP, undefined)).toEqual({ anexos: [] });
  });
});

describe("formulário e nome de arquivo", () => {
  it("exige tipo, título e descrição", () => {
    expect(esquemaNovaSolicitacao.safeParse({ tipo: "aba", titulo: "Aba de metas", descricao: "Quero acompanhar a meta da equipe." }).success).toBe(true);
    expect(esquemaNovaSolicitacao.safeParse({ tipo: "hackear", titulo: "x", descricao: "y" }).success).toBe(false);
  });
  it("limpa barras e caracteres estranhos do nome", () => {
    expect(nomeDeArquivoSeguro("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(nomeDeArquivoSeguro('a"b<c>.pdf')).toBe("a_b_c_.pdf");
    expect(nomeDeArquivoSeguro("   ")).toBe("arquivo");
  });
});
