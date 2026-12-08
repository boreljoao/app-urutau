/** Agência contra um Postgres real: os números do painel saem da Central, sem digitar de novo. */
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { clientesUrutau, cobrancas, contratoItens, contratos, custosUrutau, empresas, ganhos, usuarios } from "@/db/schema";
import {
  clientesAgencia,
  cobrancasAgencia,
  contratosAgencia,
  custosAgencia,
  ehEmpresaDaUrutau,
  empresaDaUrutau,
  impostoAgencia,
  ligarEmpresaDaUrutau,
  painelAgencia,
} from "@/lib/servidor/agencia";
import { gerarCobrancas, recorrencia, registrarPagamento } from "@/lib/servidor/receita";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");
const HOJE = "2026-11-23";
const MES = "2026-11";
const ids: Record<string, string> = {};

async function pagar(contratoId: string, competencia: string, em: string) {
  const [c] = await db.select().from(cobrancas).where(and(eq(cobrancas.contratoId, contratoId), eq(cobrancas.competencia, competencia)));
  await registrarPagamento(db, c.id, em);
}

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  const [ana] = await db.insert(usuarios).values({ nome: "Ana", email: "ana@urutau.dev", senhaHash: "x" }).returning({ id: usuarios.id });
  const [padaria, oficina] = await db.insert(clientesUrutau).values([{ nome: "Padaria Sol", telefone: "5521999990001" }, { nome: "Oficina Lua", telefone: "5521999990002" }]).returning({ id: clientesUrutau.id });
  const antes = new Date("2026-08-20T12:00:00Z");
  const [kp, ko] = await db
    .insert(contratos)
    .values([
      { clienteId: padaria.id, inicio: "2026-09-01", diaVencimento: 10, criadoEm: antes },
      { clienteId: oficina.id, inicio: "2026-10-01", diaVencimento: 10, criadoEm: antes },
    ])
    .returning({ id: contratos.id });
  await db.insert(contratoItens).values([
    { contratoId: kp.id, servico: "reels", recorrencia: "mensal", valorCentavos: 150_000, custoCentavos: 20_000, executorId: ana.id, executorPcm: 35_000 },
    { contratoId: kp.id, servico: "site", tipo: "projeto", recorrencia: "unico", valorCentavos: 300_000 },
    { contratoId: ko.id, servico: "trafego", recorrencia: "mensal", valorCentavos: 200_000 },
  ]);
  await db.insert(custosUrutau).values([
    { descricao: "Ferramentas", categoria: "ferramenta", valorCentavos: 10_000, recorrencia: "mensal", inicio: "2026-01-01" },
    { descricao: "Edição de vídeo", categoria: "freelancer", valorCentavos: 50_000, recorrencia: "unico", inicio: "2026-11-01", clienteId: padaria.id },
    { descricao: "Apagado", categoria: "outro", valorCentavos: 99_000, recorrencia: "mensal", inicio: "2026-01-01", excluidoEm: new Date() },
  ]);
  await gerarCobrancas(db, MES);
  await pagar(kp.id, "2026-09-01", "2026-09-12");
  await pagar(kp.id, "2026-10-01", "2026-10-10");
  await pagar(kp.id, "2026-11-01", "2026-11-11");
  Object.assign(ids, { padaria: padaria.id, oficina: oficina.id, kp: kp.id, ko: ko.id });
});
afterAll(() => cliente.end());

describe("empresa da Urutau", () => {
  it("só a empresa ligada lê a Central", async () => {
    const [urutau, outra] = await db
      .insert(empresas)
      .values([
        { nome: "Urutau", atividade: "servicos", regime: "simples", perfil: "agencia", cidade: "Maricá" },
        { nome: "Outra agência", atividade: "servicos", regime: "simples", perfil: "agencia" },
      ])
      .returning();
    expect(await empresaDaUrutau(db)).toBeNull();
    await ligarEmpresaDaUrutau(db, urutau.id);
    await ligarEmpresaDaUrutau(db, urutau.id);
    expect(await ehEmpresaDaUrutau(db, urutau.id)).toBe(true);
    expect(await ehEmpresaDaUrutau(db, outra.id)).toBe(false);
    ids.urutau = urutau.id;
  });
});

describe("painelAgencia", () => {
  it("mostra recorrência, cobranças, custos e margem do mês", async () => {
    const p = await painelAgencia(db, MES, HOJE);
    expect(p.recorrencia.mrr).toBe(350_000);
    expect(p.recorrencia.clientesAtivos).toBe(2);
    // A Central e o painel usam a mesma regra.
    expect(p.recorrencia.mrr).toBe((await recorrencia(db, MES)).mrr);
    expect(p.faturado).toBe(350_000);
    expect(p.recebido).toBe(150_000);
    // 35% dos reels de novembro, pagos em novembro: igual ao que a Central gravou em ganhos.
    expect(p.comissoes).toBe(52_500);
    expect((await db.select().from(ganhos)).reduce((s, g) => s + g.valorCentavos, 0)).toBe(3 * 52_500);
    expect(p.custos).toMatchObject({ empresa: 60_000, servicos: 20_000, total: 80_000 });
    expect(p.custos.porCategoria).toEqual([
      ["freelancer", 50_000],
      ["ferramenta", 10_000],
    ]);
    expect(p.margem).toEqual({ valor: 150_000 - 80_000 - 52_500, pcm: Math.round(((150_000 - 80_000 - 52_500) * 100_000) / 150_000) });
    expect(p.cobrancasMes).toEqual({ total: 350_000, pagas: { n: 1, valor: 150_000 }, aVencer: { n: 0, valor: 0 }, atrasadas: { n: 1, valor: 200_000 } });
    expect(p.atrasadas.map((a) => [a.cliente, a.competencia])).toEqual([
      ["Oficina Lua", "2026-10-01"],
      ["Oficina Lua", "2026-11-01"],
    ]);
    expect(p.servicos.map((s) => [s.servico, s.clientes, s.mensal])).toEqual([
      ["trafego", 1, 200_000],
      ["reels", 1, 150_000],
    ]);
    expect(p.serie).toHaveLength(12);
    expect(p.serie.at(-1)).toMatchObject({ mes: MES, faturado: 350_000, recebido: 150_000 });
    expect(p.serie.find((m) => m.mes === "2026-09")).toMatchObject({ faturado: 450_000, recebido: 450_000 });
  });
});

describe("listas", () => {
  it("clientes com serviços do mês e atraso", async () => {
    const lista = await clientesAgencia(db, MES, HOJE);
    const oficina = lista.find((c) => c.nome === "Oficina Lua")!;
    const padaria = lista.find((c) => c.nome === "Padaria Sol")!;
    expect(oficina).toMatchObject({ ativo: true, mensalidade: 200_000, emAtraso: 400_000, cobrancasAtrasadas: 2, servicos: ["Tráfego pago"] });
    // O site foi cobrado em setembro: em novembro não é serviço do mês.
    expect(padaria).toMatchObject({ mensalidade: 150_000, emAtraso: 0, servicos: ["Reels"], desde: "2026-09-01" });
  });

  it("cobranças do mês e atrasadas de antes", async () => {
    const lista = await cobrancasAgencia(db, MES, HOJE);
    expect(lista.map((c) => [c.cliente, c.competencia, c.situacao, c.doMes])).toEqual([
      ["Oficina Lua", "2026-10-01", "atrasada", false],
      ["Oficina Lua", "2026-11-01", "atrasada", true],
      ["Padaria Sol", "2026-11-01", "paga", true],
    ]);
  });

  it("contratos sem comissões e custos do mês", async () => {
    const ks = await contratosAgencia(db, MES);
    expect(ks).toHaveLength(2);
    expect(ks.find((k) => k.cliente === "Padaria Sol")!.itens.map((i) => i.servico).sort()).toEqual(["Reels", "Site"]);
    expect(JSON.stringify(ks)).not.toContain("executor");
    expect(JSON.stringify(ks)).not.toMatch(/Pcm"?:\s*[1-9]|trouxePcm|ganho/);
    const padaria = ks.find((k) => k.cliente === "Padaria Sol")!;
    expect(padaria.itens.map((i) => [i.servico, i.tipo]).sort()).toEqual([["Reels", "mensalidade"], ["Site", "projeto"]]);
    expect(padaria.restante).toBeNull(); // sem prazo: não há "quanto falta"
    const cs = await custosAgencia(db, MES);
    expect(cs.lista.map((c) => c.descricao).sort()).toEqual(["Edição de vídeo", "Ferramentas"]);
    expect(cs.lista.find((c) => c.descricao === "Edição de vídeo")!.cliente).toBe("Padaria Sol");
    expect(cs).toMatchObject({ empresa: 60_000, servicos: 20_000, comissoes: 52_500 });
  });
});

describe("impostoAgencia", () => {
  it("calcula o Simples pelo faturado da Central", async () => {
    const [urutau] = await db.select().from(empresas).where(eq(empresas.id, ids.urutau));
    const { imposto, faturado } = await impostoAgencia(db, urutau, MES);
    expect(faturado).toBe(350_000);
    expect(imposto.regime).toBe("simples");
    if (imposto.regime !== "simples") return;
    // RBT12 = setembro (4.500) + outubro (3.500) = 8.000: primeira faixa do Anexo III (6%).
    expect(imposto.simples.rbt12.valor).toBe(800_000);
    expect(imposto.simples.parcelas[0]).toMatchObject({ natureza: "servico", anexo: "III", receita: 350_000 });
    expect(imposto.total).toBe(21_000);
  });
});

describe("promoção e contratação na cobrança gerada", () => {
  it("cobra a luva uma vez, a promoção nos primeiros meses e depois o valor cheio", async () => {
    const [cli] = await db.insert(clientesUrutau).values({ nome: "Ótica Promo" }).returning({ id: clientesUrutau.id });
    const [k] = await db.insert(contratos).values({ clienteId: cli.id, inicio: "2026-09-01", meses: 12, diaVencimento: 10, criadoEm: new Date("2026-08-20T12:00:00Z") }).returning({ id: contratos.id });
    await db.insert(contratoItens).values([
      { contratoId: k.id, servico: "trafego", tipo: "mensalidade", recorrencia: "mensal", valorCentavos: 200_000, valorPromocionalCentavos: 120_000, mesesPromocao: 2 },
      { contratoId: k.id, servico: "sistema", tipo: "manutencao", recorrencia: "mensal", valorCentavos: 30_000 },
      { contratoId: k.id, servico: "site", tipo: "contratacao", recorrencia: "unico", valorCentavos: 100_000 },
    ]);
    await gerarCobrancas(db, MES, k.id);
    const lista = await db.select().from(cobrancas).where(eq(cobrancas.contratoId, k.id));
    const porMes = Object.fromEntries(lista.map((c) => [c.competencia, c.valorCentavos]));
    expect(porMes).toEqual({ "2026-09-01": 120_000 + 30_000 + 100_000, "2026-10-01": 120_000 + 30_000, "2026-11-01": 200_000 + 30_000 });
    // O banco não aceita promoção em valor único nem tipo que não combina com a recorrência.
    await expect(db.insert(contratoItens).values({ contratoId: k.id, servico: "site", tipo: "projeto", recorrencia: "unico", valorCentavos: 1, valorPromocionalCentavos: 1, mesesPromocao: 1 })).rejects.toThrow();
    await expect(db.insert(contratoItens).values({ contratoId: k.id, servico: "site", tipo: "manutencao", recorrencia: "unico", valorCentavos: 1 })).rejects.toThrow();
  });
});
