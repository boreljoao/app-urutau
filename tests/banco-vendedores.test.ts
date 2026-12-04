/** CRM contra um Postgres real: vendedores, vendedor no funil e na venda, meta, comissão e tempo para fechar. */
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { criarPadroesDaEmpresa } from "@/db/padroes";
import { clientes, empresaUsuarios, empresas, fontesReceita, usuarios, vendas } from "@/db/schema";
import { hoje, mesDe } from "@/lib/datas";
import { fecharNegocio, moverNegocio, salvarNegocio } from "@/lib/servidor/imobiliaria";
import { desempenhoVendedores, listarVendedores, salvarVendedor, vendedorDaEmpresa, vendedorDoUsuario } from "@/lib/servidor/vendedores";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");
const HOJE = hoje();
const MES = mesDe(HOJE);

let loja: typeof empresas.$inferSelect;
let outra: typeof empresas.$inferSelect;
let dono: { id: string };
let biaLogin: { id: string };
let estranho: { id: string };
const ids: Record<string, string> = {};

const negocio = (extra: Partial<Parameters<typeof salvarNegocio>[4]> = {}) => ({
  clienteId: ids.cli,
  imovelId: null,
  tipo: "compra" as const,
  valorCentavos: 200_000,
  origem: "Instagram",
  corretor: "",
  vendedorId: null,
  procura: "Scooter elétrica 1000W",
  proximoPasso: "",
  proximoEm: null,
  ...extra,
});

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  [loja, outra] = await db
    .insert(empresas)
    .values([
      { nome: "Loja Volt", atividade: "comercio", regime: "simples", anexoComercio: "I", perfil: "varejo" },
      { nome: "Outra", atividade: "comercio", regime: "simples", anexoComercio: "I", perfil: "varejo" },
    ])
    .returning();
  await db.transaction((tx) => criarPadroesDaEmpresa(tx, loja.id, loja.atividade, "varejo"));
  await db.transaction((tx) => criarPadroesDaEmpresa(tx, outra.id, outra.atividade, "varejo"));
  [dono, biaLogin, estranho] = await db
    .insert(usuarios)
    .values([
      { nome: "Dono", email: "dono@volt.dev", senhaHash: "x" },
      { nome: "Bia", email: "bia@volt.dev", senhaHash: "x" },
      { nome: "Estranho", email: "x@outra.dev", senhaHash: "x" },
    ])
    .returning({ id: usuarios.id });
  await db.insert(empresaUsuarios).values([
    { empresaId: loja.id, usuarioId: dono.id, papel: "dono" },
    { empresaId: loja.id, usuarioId: biaLogin.id, papel: "colaborador" },
    { empresaId: outra.id, usuarioId: estranho.id, papel: "dono" },
  ]);
  const [c] = await db.insert(clientes).values({ empresaId: loja.id, nome: "Marcos", telefone: "5521900000301" }).returning();
  ids.cli = c.id;
  const [f] = await db.select({ id: fontesReceita.id }).from(fontesReceita).where(eq(fontesReceita.empresaId, loja.id)).limit(1);
  ids.fonte = f.id;
});

afterAll(async () => {
  await cliente.end();
});

describe("vendedores", () => {
  it("cadastra, liga ao login da empresa e recusa login de fora ou repetido", async () => {
    ids.bia = await salvarVendedor(db, loja.id, dono.id, null, { nome: "Bia", usuarioId: biaLogin.id, comissaoPcm: 5_000, metaMesCentavos: 1_000_000, ativo: true });
    ids.caio = await salvarVendedor(db, loja.id, dono.id, null, { nome: "Caio", usuarioId: null, comissaoPcm: 3_000, metaMesCentavos: null, ativo: true });
    await expect(salvarVendedor(db, loja.id, dono.id, null, { nome: "Zé", usuarioId: estranho.id, comissaoPcm: 0, metaMesCentavos: null, ativo: true })).rejects.toThrow("não é desta empresa");
    await expect(salvarVendedor(db, loja.id, dono.id, null, { nome: "Bia 2", usuarioId: biaLogin.id, comissaoPcm: 0, metaMesCentavos: null, ativo: true })).rejects.toThrow("já é de Bia");
    expect((await listarVendedores(db, loja.id)).map((v) => v.nome)).toEqual(["Bia", "Caio"]);
    expect(await vendedorDoUsuario(db, loja.id, biaLogin.id)).toBe(ids.bia);
    expect(await vendedorDaEmpresa(db, outra.id, ids.bia)).toBe(false);
  });

  it("o banco não aceita venda com vendedor de outra empresa", async () => {
    const [fo] = await db.select({ id: fontesReceita.id }).from(fontesReceita).where(eq(fontesReceita.empresaId, outra.id)).limit(1);
    await expect(
      db.insert(vendas).values({ empresaId: outra.id, data: HOJE, valorCentavos: 100, fonteReceitaId: fo.id, formaPagamento: "pix", status: "recebido", dataRecebimento: HOJE, vendedorId: ids.bia }),
    ).rejects.toThrow();
  });
});

describe("funil fora da imobiliária", () => {
  it("negócio recusa vendedor de outra empresa; fechar lança o valor cheio com o vendedor, uma vez", async () => {
    await expect(salvarNegocio(db, outra.id, estranho.id, null, negocio({ clienteId: ids.cli }))).rejects.toThrow("Cliente");
    const [co] = await db.insert(clientes).values({ empresaId: outra.id, nome: "Cliente da outra" }).returning();
    await expect(salvarNegocio(db, outra.id, estranho.id, null, negocio({ clienteId: co.id, vendedorId: ids.bia }))).rejects.toThrow("Vendedor");
    ids.neg = await salvarNegocio(db, loja.id, dono.id, null, negocio({ vendedorId: ids.bia }));
    const dados = { valorCentavos: 200_000, comissaoPcm: 0, data: HOJE, recebido: true, modo: "venda" as const };
    const rs = await Promise.allSettled([1, 2].map(() => fecharNegocio(db, loja.id, dono.id, ids.neg, dados)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lancadas = await db.select().from(vendas).where(and(eq(vendas.empresaId, loja.id), eq(vendas.clienteId, ids.cli)));
    expect(lancadas).toHaveLength(1);
    expect(lancadas[0]).toMatchObject({ valorCentavos: 200_000, vendedorId: ids.bia, status: "recebido", descricao: "Scooter elétrica 1000W" });
  });

  it("perdido conta na conversão do vendedor", async () => {
    ids.perdido = await salvarNegocio(db, loja.id, dono.id, null, negocio({ vendedorId: ids.caio }));
    await moverNegocio(db, loja.id, dono.id, ids.perdido, "perdido", "Achou mais barato");
    await salvarNegocio(db, loja.id, dono.id, null, negocio({ vendedorId: ids.caio, proximoPasso: "Ligar" }));
  });
});

describe("desempenho do mês", () => {
  it("vendido, comissão, quanto falta para a meta, conversão e tempo para fechar", async () => {
    await db.insert(vendas).values([
      { empresaId: loja.id, data: HOJE, valorCentavos: 300_000, fonteReceitaId: ids.fonte, formaPagamento: "pix", status: "recebido", dataRecebimento: HOJE, vendedorId: ids.bia },
      { empresaId: loja.id, data: HOJE, valorCentavos: 50_000, fonteReceitaId: ids.fonte, formaPagamento: "pix", status: "recebido", dataRecebimento: HOJE },
    ]);
    const d = await desempenhoVendedores(db, loja.id, MES, HOJE);
    expect(d.map((x) => x.nome)).toEqual(["Bia", "Caio", "Sem vendedor"]);
    const [bia, caio, sem] = d;
    expect(bia).toMatchObject({ vendidoCentavos: 500_000, vendas: 2, comissaoCentavos: 25_000, metaCentavos: 1_000_000, faltaCentavos: 500_000, metaPct: 50, fechadosMes: 1, conversaoPct: 100, diasParaFechar: 0, fechados90d: 1 });
    expect(bia.porDiaCentavos).toBeGreaterThan(0);
    expect(caio).toMatchObject({ vendidoCentavos: 0, perdidosMes: 1, negociosAbertos: 1, conversaoPct: 0, metaCentavos: null, faltaCentavos: null });
    expect(sem).toMatchObject({ vendedorId: null, vendidoCentavos: 50_000, comissaoCentavos: 0 });
    // Mês passado: sem "por dia" (o mês acabou) e sem vendas.
    const [a, m] = MES.split("-").map(Number);
    const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    const passado = await desempenhoVendedores(db, loja.id, anterior, HOJE);
    expect(passado.find((x) => x.nome === "Bia")).toMatchObject({ vendidoCentavos: 0, porDiaCentavos: null });
    expect(await desempenhoVendedores(db, outra.id, MES, HOJE)).toEqual([]);
  });
});
