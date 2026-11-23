import { describe, expect, it } from "vitest";
import { type ContratoDaAgencia, type ItemDaAgencia, clientesPorServico, custoValeNoMes, margem, recorrenciaDoMes, situacaoCobranca, textoCobranca } from "@/lib/agencia";

const contrato = (x: Partial<ContratoDaAgencia> & Pick<ContratoDaAgencia, "id" | "clienteId">): ContratoDaAgencia => ({
  inicio: "2026-01-01",
  meses: null,
  descontoPcm: 0,
  descontoMeses: null,
  encerradoEm: null,
  status: "ativo",
  ...x,
});
const item = (x: Partial<ItemDaAgencia> & Pick<ItemDaAgencia, "id" | "contratoId" | "servico">): ItemDaAgencia => ({
  recorrencia: "mensal",
  valorCentavos: 100_000,
  custoCentavos: 0,
  inicio: null,
  ate: null,
  ...x,
});

describe("recorrenciaDoMes", () => {
  const contratos = [
    contrato({ id: "a", clienteId: "padaria" }),
    contrato({ id: "b", clienteId: "oficina", descontoPcm: 50_000, descontoMeses: 2, inicio: "2026-10-01" }),
    contrato({ id: "c", clienteId: "pet", status: "encerrado", encerradoEm: "2026-11-01" }),
    contrato({ id: "d", clienteId: "otica", meses: 12, inicio: "2025-12-01" }),
  ];
  const itens = [
    item({ id: "1", contratoId: "a", servico: "reels", valorCentavos: 150_000 }),
    item({ id: "2", contratoId: "a", servico: "site", recorrencia: "unico", valorCentavos: 300_000, inicio: "2026-11-01" }),
    item({ id: "3", contratoId: "b", servico: "trafego", valorCentavos: 200_000 }),
    item({ id: "4", contratoId: "c", servico: "reels", valorCentavos: 80_000 }),
    item({ id: "5", contratoId: "d", servico: "gestao", valorCentavos: 120_000 }),
  ];

  it("soma só os mensais, com desconto, e conta clientes ativos", () => {
    const r = recorrenciaDoMes(contratos, itens, "2026-11");
    // a 1.500 + b 1.000 (50% no 2º mês) + c 800 (encerrado em nov ainda conta) + d 1.200
    expect(r.mrr).toBe(150_000 + 100_000 + 80_000 + 120_000);
    expect(r.clientesAtivos).toBe(3);
    expect(r.ticketMedio).toBe(Math.round(r.mrr / 3));
    expect(r.cancelamentos).toBe(1);
    expect(r.churnPcm).toBe(25_000); // 1 saída de 4 clientes no começo do mês
    expect(r.vencendo).toEqual([{ contratoId: "d", clienteId: "otica", fim: "2026-11" }]);
  });

  it("no mês seguinte o desconto acabou e o encerrado saiu", () => {
    const r = recorrenciaDoMes(contratos, itens, "2026-12");
    expect(r.mrr).toBe(150_000 + 200_000);
    expect(r.mrrAnterior).toBe(150_000 + 100_000 + 80_000 + 120_000);
  });

  it("sem contratos não divide por zero", () => {
    expect(recorrenciaDoMes([], [], "2026-11")).toMatchObject({ mrr: 0, ticketMedio: 0, churnPcm: null });
  });
});

describe("clientesPorServico", () => {
  it("conta cada cliente uma vez por serviço e separa mensal de avulso", () => {
    const contratos = [contrato({ id: "a", clienteId: "padaria" }), contrato({ id: "b", clienteId: "oficina" }), contrato({ id: "x", clienteId: "velho", status: "cancelado", encerradoEm: "2026-05-01" })];
    const itens = [
      item({ id: "1", contratoId: "a", servico: "reels", valorCentavos: 150_000 }),
      item({ id: "2", contratoId: "b", servico: "reels", valorCentavos: 100_000 }),
      item({ id: "3", contratoId: "a", servico: "site", recorrencia: "unico", valorCentavos: 300_000, inicio: "2026-11-01" }),
      item({ id: "4", contratoId: "b", servico: "trafego", valorCentavos: 90_000, ate: "2026-10-01" }),
      item({ id: "5", contratoId: "x", servico: "post", valorCentavos: 50_000 }),
    ];
    expect(clientesPorServico(contratos, itens, "2026-11")).toEqual([
      { servico: "site", nome: "Site", clientes: 1, mensal: 0, avulso: 300_000 },
      { servico: "reels", nome: "Reels", clientes: 2, mensal: 250_000, avulso: 0 },
    ]);
  });
});

describe("margem e cobranças", () => {
  it("margem em pcm sobre o que entrou", () => {
    expect(margem(1_000_000, 300_000, 100_000)).toEqual({ valor: 600_000, pcm: 60_000 });
    expect(margem(0, 50_000, 0)).toEqual({ valor: -50_000, pcm: null });
  });
  it("situação da cobrança pela data de hoje", () => {
    expect(situacaoCobranca({ status: "a_receber", vencimento: "2026-11-10" }, "2026-11-23")).toBe("atrasada");
    expect(situacaoCobranca({ status: "a_receber", vencimento: "2026-11-23" }, "2026-11-23")).toBe("a_vencer");
    expect(situacaoCobranca({ status: "pago", vencimento: "2026-11-10" }, "2026-11-23")).toBe("paga");
    expect(situacaoCobranca({ status: "cancelada", vencimento: "2026-11-10" }, "2026-11-23")).toBe("cancelada");
  });
  it("texto de cobrança com a data do vencimento", () => {
    expect(textoCobranca("Padaria", "R$ 1.500,00", "2026-11-10")).toContain("venceu em 10/11");
  });
});

describe("custoValeNoMes", () => {
  it("mensal vale do início ao fim; único só no mês", () => {
    const mensal = { recorrencia: "mensal" as const, inicio: "2026-03-01", fim: "2026-06-01" };
    expect(custoValeNoMes(mensal, "2026-02")).toBe(false);
    expect(custoValeNoMes(mensal, "2026-03")).toBe(true);
    expect(custoValeNoMes(mensal, "2026-06")).toBe(true);
    expect(custoValeNoMes(mensal, "2026-07")).toBe(false);
    expect(custoValeNoMes({ ...mensal, fim: null }, "2030-01")).toBe(true);
    expect(custoValeNoMes({ recorrencia: "unico", inicio: "2026-03-01", fim: null }, "2026-04")).toBe(false);
  });
});
