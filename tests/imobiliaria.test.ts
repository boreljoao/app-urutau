import { describe, expect, it } from "vitest";
import { comissao, divisaoAluguel, fichaWhatsapp, proximoCodigo, proximoReajuste, situacaoAluguel, valorAnunciado, vencimentoDoMes } from "@/lib/imobiliaria";

describe("dinheiro da imobiliária", () => {
  it("comissão de 6% e taxa de administração de 10%: taxa + repasse = aluguel", () => {
    expect(comissao(65_000_000, 6_000)).toBe(3_900_000);
    expect(divisaoAluguel(250_000, 10_000)).toEqual({ taxa: 25_000, repasse: 225_000 });
    const d = divisaoAluguel(333_333, 8_000);
    expect(d.taxa + d.repasse).toBe(333_333);
  });
});

describe("aluguel do mês", () => {
  it("vencimento e situação", () => {
    expect(vencimentoDoMes("2026-11", 5)).toBe("2026-11-05");
    expect(vencimentoDoMes("2026-02", 31)).toBe("2026-02-28");
    const nada = { recebidoEm: null, repassadoEm: null };
    expect(situacaoAluguel(nada, "2026-11-10", "2026-11-05")).toBe("a_vencer");
    expect(situacaoAluguel(nada, "2026-11-10", "2026-11-10")).toBe("vence_hoje");
    expect(situacaoAluguel(nada, "2026-11-10", "2026-11-12")).toBe("atrasado");
    expect(situacaoAluguel({ recebidoEm: "2026-11-09", repassadoEm: null }, "2026-11-10", "2026-11-12")).toBe("repassar");
    expect(situacaoAluguel({ recebidoEm: "2026-11-09", repassadoEm: "2026-11-11" }, "2026-11-10", "2026-11-12")).toBe("repassado");
  });

  it("reajuste no aniversário do contrato, se cair antes do fim", () => {
    expect(proximoReajuste("2025-03-15", "2028-03-15", "2026-11-22")).toBe("2027-03-15");
    expect(proximoReajuste("2025-03-15", "2027-01-01", "2026-11-22")).toBeNull();
  });
});

describe("anúncio", () => {
  const ap = {
    codigo: "AP-0007",
    titulo: "Apartamento vista mar em Itaipuaçu",
    tipo: "apartamento",
    finalidade: "venda" as const,
    bairro: "Itaipuaçu",
    cidade: "Maricá",
    areaM2: 86,
    quartos: 3,
    suites: 1,
    banheiros: 2,
    vagas: 1,
    precoVendaCentavos: 59_000_000,
    aluguelCentavos: null,
    condominioCentavos: 65_000,
    iptuCentavos: null,
    destaques: ["Vista mar", "Varanda gourmet"],
  };

  it("ficha para o WhatsApp sem endereço e sem linha em branco sobrando", () => {
    const f = fichaWhatsapp(ap, "Orla Imóveis").replace(/ /g, " ");
    expect(f).toContain("86 m² · 3 quartos (1 suíte) · 2 banheiros · 1 vaga");
    expect(f).toContain("Venda: R$ 590.000,00");
    expect(f).toContain("Ref. AP-0007 · Orla Imóveis");
    expect(f).not.toContain("Aluguel");
    expect(f).not.toMatch(/\n\n\n/);
  });

  it("valor do card e próximo código", () => {
    const sem = (t: string) => t.replace(/ /g, " ");
    expect(sem(valorAnunciado(ap))).toBe("R$ 590.000");
    expect(sem(valorAnunciado({ ...ap, finalidade: "aluguel", aluguelCentavos: 280_000 }))).toBe("R$ 2.800/mês");
    expect(proximoCodigo("apartamento", ["AP-0007", "CA-0010", "AP-0012"])).toBe("AP-0013");
    expect(proximoCodigo("casa", [])).toBe("CA-0001");
  });
});
