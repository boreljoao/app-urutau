import { describe, expect, it } from "vitest";
import { diasEntre, somarDias } from "@/lib/datas";
import { type HistoricoCliente, RODAPE_SAIR, avaliarCliente, clientesParaChamar, mediana, mensagemSugerida, primeiroNome } from "@/lib/recuperacao";

const HOJE = "2026-11-16";
const base = (extra: Partial<HistoricoCliente>): HistoricoCliente => ({
  clienteId: "c1",
  nome: "MARIA souza",
  telefone: "5521900000101",
  dias: [],
  gastoCentavos: 30_000,
  naoContatar: false,
  proximoHorario: null,
  ultimoContato: null,
  ...extra,
});
// Comprou a cada 30 dias, n vezes, a última há `atras` dias.
const ritmo30 = (n: number, atras: number) => Array.from({ length: n }, (_, i) => somarDias(HOJE, -atras - 30 * (n - 1 - i)));

describe("datas e mediana", () => {
  it("diasEntre e mediana", () => {
    expect(diasEntre("2026-11-01", HOJE)).toBe(15);
    expect(diasEntre(HOJE, "2026-11-01")).toBe(-15);
    expect(diasEntre("2024-02-28", "2024-03-01")).toBe(2);
    expect(mediana([30, 10, 20])).toBe(20);
    expect(mediana([10, 20])).toBe(15);
  });
});

describe("quem chamar", () => {
  it("cliente frequente que passou bem do ritmo entra, com o porquê", () => {
    const c = avaliarCliente(base({ dias: ritmo30(5, 60) }), HOJE, "varejo");
    expect(c).toMatchObject({ motivo: "ritmo", ritmoDias: 30, diasDesde: 60, compras: 5 });
    expect(c?.porque).toBe("Costumava voltar a cada 30 dias; a última vez foi há 60 dias.");
  });

  it("dentro do ritmo (ou pouco atrasado) fica de fora", () => {
    expect(avaliarCliente(base({ dias: ritmo30(5, 20) }), HOJE, "varejo")).toBeNull();
    // 1,5 × 30 = 45: com 40 dias ainda não.
    expect(avaliarCliente(base({ dias: ritmo30(5, 40) }), HOJE, "varejo")).toBeNull();
  });

  it("uma ou duas compras: vale a janela do ramo", () => {
    expect(avaliarCliente(base({ dias: [somarDias(HOJE, -50)] }), HOJE, "varejo")).toBeNull();
    expect(avaliarCliente(base({ dias: [somarDias(HOJE, -61)] }), HOJE, "varejo")?.motivo).toBe("sumiu");
    expect(avaliarCliente(base({ dias: [somarDias(HOJE, -50)] }), HOJE, "consultorio")?.porque).toBe("Comprou uma vez; a última há 50 dias.");
  });

  it("respeita: não contatar, sem telefone, horário marcado, contato recente e sumido demais", () => {
    const dias = ritmo30(5, 60);
    expect(avaliarCliente(base({ dias, naoContatar: true }), HOJE, "varejo")).toBeNull();
    expect(avaliarCliente(base({ dias, telefone: null }), HOJE, "varejo")).toBeNull();
    expect(avaliarCliente(base({ dias, proximoHorario: somarDias(HOJE, 3) }), HOJE, "varejo")).toBeNull();
    expect(avaliarCliente(base({ dias, ultimoContato: somarDias(HOJE, -10) }), HOJE, "varejo")).toBeNull();
    expect(avaliarCliente(base({ dias, ultimoContato: somarDias(HOJE, -31) }), HOJE, "varejo")).not.toBeNull();
    expect(avaliarCliente(base({ dias: [somarDias(HOJE, -600)] }), HOJE, "varejo")).toBeNull();
  });

  it("frequente que parou vem antes de quem comprou uma vez; limite respeitado", () => {
    const lista = clientesParaChamar(
      [base({ clienteId: "uma", dias: [somarDias(HOJE, -70)], gastoCentavos: 10_000 }), base({ clienteId: "freq", dias: ritmo30(6, 60), gastoCentavos: 60_000 })],
      HOJE,
      "varejo",
    );
    expect(lista.map((c) => c.clienteId)).toEqual(["freq", "uma"]);
    expect(clientesParaChamar([base({ dias: ritmo30(6, 60) })], HOJE, "varejo", 0)).toEqual([]);
  });
});

describe("mensagem", () => {
  it("primeiro nome, empresa, convite do ramo e como parar", () => {
    expect(primeiroNome("  MARIA souza ")).toBe("Maria");
    const m = mensagemSugerida({ nome: "MARIA souza", empresa: "Loja Estação Moda", perfil: "varejo", remetente: "joana lima" });
    expect(m.startsWith("Oi, Maria! Aqui é Joana, da Loja Estação Moda.")).toBe(true);
    expect(m).toContain("novidades");
    expect(m.endsWith(RODAPE_SAIR)).toBe(true);
    // Sem travessão (soa como robô).
    expect(m).not.toMatch(/[—–]/);
  });
});
