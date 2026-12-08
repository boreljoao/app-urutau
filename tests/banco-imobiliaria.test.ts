/** Imobiliária contra um Postgres real: carteira, funil, fechamento, contratos, aluguel e repasse. */
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { criarPadroesDaEmpresa } from "@/db/padroes";
import { clientes, empresas, imoveis, usuarios, vendas } from "@/db/schema";
import { hoje } from "@/lib/datas";
import {
  type DadosImovel,
  ErroImobiliaria,
  alugueisDoMes,
  encerrarContrato,
  fecharNegocio,
  listarImoveis,
  listarNegocios,
  moverNegocio,
  painelImobiliaria,
  receberAluguel,
  repassarAluguel,
  salvarContrato,
  salvarImovel,
  salvarNegocio,
} from "@/lib/servidor/imobiliaria";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");
const HOJE = hoje();

let imob: typeof empresas.$inferSelect;
let outra: typeof empresas.$inferSelect;
let eu: { id: string };
const ids: Record<string, string> = {};

const imovel = (extra: Partial<DadosImovel> = {}): DadosImovel => ({
  codigo: "AP-0001",
  titulo: "Apartamento 3 quartos",
  tipo: "apartamento",
  finalidade: "venda",
  bairro: "Itaipuaçu",
  cidade: "Maricá",
  endereco: "",
  areaM2: 90,
  quartos: 3,
  suites: 1,
  banheiros: 2,
  vagas: 1,
  precoVendaCentavos: 60_000_000,
  aluguelCentavos: null,
  condominioCentavos: null,
  iptuCentavos: null,
  destaques: [],
  fotos: [],
  descricao: "",
  proprietarioId: null,
  corretor: "Ana",
  comissaoPcm: 6_000,
  exclusivo: false,
  captadoEm: HOJE,
  ...extra,
});

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  [imob, outra] = await db
    .insert(empresas)
    .values([
      { nome: "Orla Imóveis", atividade: "servicos", regime: "simples", anexoServicos: "III", perfil: "imobiliaria" },
      { nome: "Outra", atividade: "servicos", regime: "simples", anexoServicos: "III", perfil: "imobiliaria" },
    ])
    .returning();
  await db.transaction((tx) => criarPadroesDaEmpresa(tx, imob.id, imob.atividade, "imobiliaria"));
  [eu] = await db.insert(usuarios).values({ nome: "Ana", email: "ana@imob.dev", senhaHash: "x" }).returning({ id: usuarios.id });
  const cs = await db
    .insert(clientes)
    .values([
      { empresaId: imob.id, nome: "Proprietário Paulo" },
      { empresaId: imob.id, nome: "Comprador Carla", telefone: "5521900000201" },
      { empresaId: imob.id, nome: "Inquilino Ivo", telefone: "5521900000202" },
    ])
    .returning();
  [ids.prop, ids.carla, ids.ivo] = cs.map((c) => c.id);
});

afterAll(async () => {
  await cliente.end();
});

describe("carteira", () => {
  it("cadastra, recusa código repetido e proprietário de outra empresa", async () => {
    ids.ap = await salvarImovel(db, imob.id, eu.id, null, imovel({ proprietarioId: ids.prop }));
    await expect(salvarImovel(db, imob.id, eu.id, null, imovel())).rejects.toThrow("AP-0001");
    await expect(salvarImovel(db, outra.id, eu.id, null, imovel({ proprietarioId: ids.prop }))).rejects.toThrow(ErroImobiliaria);
    ids.casa = await salvarImovel(db, imob.id, eu.id, null, imovel({ codigo: "CA-0001", tipo: "casa", finalidade: "aluguel", precoVendaCentavos: null, aluguelCentavos: 300_000 }));
    expect((await listarImoveis(db, imob.id, { finalidade: "aluguel" })).map((i) => i.codigo)).toEqual(["CA-0001"]);
    expect(await listarImoveis(db, outra.id)).toEqual([]);
  });
});

describe("funil", () => {
  it("perdido exige motivo; fechar lança a comissão uma vez e marca o imóvel", async () => {
    ids.neg = await salvarNegocio(db, imob.id, eu.id, null, { clienteId: ids.carla, imovelId: ids.ap, tipo: "compra", valorCentavos: 58_000_000, origem: "Portal", corretor: "Ana", vendedorId: null, procura: "", proximoPasso: "Visita sábado", proximoEm: HOJE });
    await expect(moverNegocio(db, imob.id, eu.id, ids.neg, "perdido", "")).rejects.toThrow("motivo");
    await moverNegocio(db, imob.id, eu.id, ids.neg, "proposta");
    const dados = { valorCentavos: 58_000_000, comissaoPcm: 6_000, data: HOJE, recebido: false };
    const rs = await Promise.allSettled([1, 2, 3].map(() => fecharNegocio(db, imob.id, eu.id, ids.neg, dados)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const comissoes = await db.select().from(vendas).where(and(eq(vendas.empresaId, imob.id), eq(vendas.clienteId, ids.carla)));
    expect(comissoes).toHaveLength(1);
    expect(comissoes[0]).toMatchObject({ valorCentavos: 3_480_000, status: "a_receber" });
    expect((await db.select().from(imoveis).where(eq(imoveis.id, ids.ap)))[0].status).toBe("vendido");
    await expect(moverNegocio(db, imob.id, eu.id, ids.neg, "lead")).rejects.toThrow("já fechado");
    expect((await listarNegocios(db, imob.id, HOJE))[0]).toMatchObject({ etapa: "fechado", cliente: "Comprador Carla", imovelCodigo: "AP-0001" });
  });
});

describe("locação", () => {
  it("contrato aluga o imóvel e não deixa dois contratos no mesmo imóvel", async () => {
    const d = { imovelId: ids.casa, inquilinoId: ids.ivo, proprietarioId: ids.prop, inicio: "2026-01-10", fim: "2028-01-10", aluguelCentavos: 300_000, taxaAdmPcm: 10_000, diaVencimento: 10, indice: "IGP-M", garantia: "Caução" };
    await expect(salvarContrato(db, imob.id, eu.id, { ...d, fim: "2025-01-01" })).rejects.toThrow("depois do início");
    ids.contrato = await salvarContrato(db, imob.id, eu.id, d);
    await expect(salvarContrato(db, imob.id, eu.id, d)).rejects.toThrow("já tem um contrato");
    expect((await db.select().from(imoveis).where(eq(imoveis.id, ids.casa)))[0].status).toBe("alugado");
  });

  it("aluguel do mês: uma linha por contrato, recebe uma vez (taxa vira receita) e só repassa depois", async () => {
    const comp = HOJE.slice(0, 7);
    const [a] = await alugueisDoMes(db, imob.id, comp);
    expect(await alugueisDoMes(db, imob.id, comp)).toHaveLength(1);
    expect(a.aluguel).toMatchObject({ aluguelCentavos: 300_000, taxaAdmCentavos: 30_000 });
    await expect(repassarAluguel(db, imob.id, eu.id, a.aluguel.id, HOJE)).rejects.toThrow("Receba");
    const rs = await Promise.allSettled([1, 2].map(() => receberAluguel(db, imob.id, eu.id, a.aluguel.id, HOJE)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const taxas = await db.select().from(vendas).where(and(eq(vendas.empresaId, imob.id), eq(vendas.clienteId, ids.ivo)));
    expect(taxas.map((v) => v.valorCentavos)).toEqual([30_000]);
    await repassarAluguel(db, imob.id, eu.id, a.aluguel.id, HOJE);
    await expect(repassarAluguel(db, imob.id, eu.id, a.aluguel.id, HOJE)).rejects.toThrow();
    await expect(receberAluguel(db, outra.id, eu.id, a.aluguel.id, HOJE)).rejects.toThrow("não encontrado");
  });

  it("painel e encerramento", async () => {
    const p = await painelImobiliaria(db, imob.id, HOJE);
    expect(p.carteira).toMatchObject({ alugados: 1, disponiveis: 0 });
    expect(p.porEtapa.fechado?.n).toBe(1);
    await encerrarContrato(db, imob.id, eu.id, ids.contrato, HOJE);
    expect((await db.select().from(imoveis).where(eq(imoveis.id, ids.casa)))[0].status).toBe("disponivel");
    expect((await painelImobiliaria(db, imob.id, HOJE)).carteira.disponiveis).toBe(1);
  });
});
