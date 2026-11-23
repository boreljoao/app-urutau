import { describe, expect, it } from "vitest";
import { financiamentoMaximo, prazoPossivel, simular, taxaMensal } from "@/lib/financiamento";

const R = (reais: number) => reais * 100;

describe("financiamento", () => {
  it("taxa mensal equivalente", () => {
    expect(taxaMensal(12)).toBeCloseTo(0.0094888, 6);
    expect(Math.pow(1 + taxaMensal(12), 12)).toBeCloseTo(1.12, 10);
  });

  it("SAC e Price de R$ 400 mil em 30 anos a 12% ao ano", () => {
    const s = simular({ valorImovel: R(500_000), entrada: R(100_000), fgts: 0, prazoMeses: 360, taxaAno: 12 })!;
    expect(s.financiado).toBe(R(400_000));
    expect(s.cota).toBeCloseTo(0.8);
    // Price: parcela fixa ≈ R$ 3.926
    expect(s.price.primeira).toBeGreaterThan(R(3_920));
    expect(s.price.primeira).toBeLessThan(R(3_930));
    expect(s.price.ultima).toBe(s.price.primeira);
    // SAC: 1.111,11 de amortização + 3.795,53 de juros no primeiro mês
    expect(s.sac.primeira).toBeGreaterThan(R(4_900));
    expect(s.sac.primeira).toBeLessThan(R(4_910));
    expect(s.sac.ultima).toBeLessThan(R(1_125));
    // SAC paga menos juros no total
    expect(s.sac.totalJuros).toBeLessThan(s.price.totalJuros);
    expect(s.sac.totalPago).toBe(s.financiado + s.sac.totalJuros);
    // Renda mínima: parcela / 30%
    expect(s.sac.rendaMinima).toBe(Math.ceil(s.sac.primeira / 0.3));
    // Seguros e tarifa entram só na parcela "com seguros"
    expect(s.sac.primeiraComSeguros).toBeGreaterThan(s.sac.primeira);
    expect(s.avisos).toEqual([]);
  });

  it("FGTS e entrada abatem; sem nada a financiar não simula", () => {
    expect(simular({ valorImovel: R(300_000), entrada: R(200_000), fgts: R(100_000), prazoMeses: 360, taxaAno: 11 })).toBeNull();
    expect(simular({ valorImovel: R(300_000), entrada: R(60_000), fgts: R(40_000), prazoMeses: 360, taxaAno: 11 })!.financiado).toBe(R(200_000));
  });

  it("avisa cota acima de 80%, prazo pela idade e renda que não cabe", () => {
    const s = simular({ valorImovel: R(500_000), entrada: R(50_000), fgts: 0, prazoMeses: 420, taxaAno: 12, renda: R(8_000), idade: 60 })!;
    expect(s.prazoMeses).toBe(246);
    expect(s.avisos.some((a) => a.includes("90%"))).toBe(true);
    expect(s.avisos.some((a) => a.includes("idade"))).toBe(true);
    expect(s.avisos.some((a) => a.includes("30% da renda"))).toBe(true);
  });

  it("prazo limitado a 35 anos", () => {
    expect(prazoPossivel(500)).toBe(420);
    expect(prazoPossivel(360, 30)).toBe(360);
  });

  it("financiamento máximo pela renda bate com a parcela de 30%", () => {
    const max = financiamentoMaximo(R(10_000), 12, 360);
    const s = simular({ valorImovel: max, entrada: 0, fgts: 0, prazoMeses: 360, taxaAno: 12 })!;
    expect(Math.abs(s.price.primeira - R(3_000))).toBeLessThanOrEqual(1);
  });
});
