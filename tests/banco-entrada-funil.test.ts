/**
 * Entrada automática no funil contra um Postgres real: contato do site e primeira mensagem do
 * WhatsApp viram negócio na primeira etapa, sem duplicar quando a pessoa volta.
 */
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { criarPadroesDaEmpresa } from "@/db/padroes";
import { agentesWhatsapp, clientes, empresas, negociosImoveis, postsInstagram } from "@/db/schema";
import type { MensagemRecebida } from "@/lib/atendimento";
import { receberMensagem } from "@/lib/servidor/atendimento";
import { origemDosNegocios, resumoInstagram, resumoWhatsapp } from "@/lib/servidor/canais";
import { abrirNegocioDeEntrada, anotarProcuraDoWhatsapp, contatoDoSiteNoFunil } from "@/lib/servidor/entrada-funil";
import { cifrar } from "@/lib/servidor/segredos";

process.env.CHAVE_SEGREDOS = "chave-de-teste-com-mais-de-16-caracteres";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");

let agencia: typeof empresas.$inferSelect;
let n = 0;

const chegou = (texto: string, de: string): MensagemRecebida => ({
  phoneNumberId: "PN-AGENCIA",
  waId: de,
  nome: "Rita Lopes",
  waMessageId: `wamid.funil${++n}`,
  em: new Date(),
  texto,
  tipo: "text",
});

const negociosDe = (clienteId: string) =>
  db.select().from(negociosImoveis).where(and(eq(negociosImoveis.empresaId, agencia.id), eq(negociosImoveis.clienteId, clienteId)));

const site = {
  tipo: "contato" as const,
  nome: "Marcos",
  negocio: "Padaria Sol",
  telefone: "5521977776666",
  email: null,
  mensagem: "Quero um site e tráfego pago.",
  dores: [],
  tamanho: null,
  pagina: "/",
};

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  [agencia] = await db.insert(empresas).values({ nome: "Urutau", atividade: "servicos", regime: "simples", perfil: "agencia" }).returning();
  await db.transaction((tx) => criarPadroesDaEmpresa(tx, agencia.id, agencia.atividade, "agencia"));
  await db.insert(agentesWhatsapp).values({ empresaId: agencia.id, nome: "Ura", conhecimento: "", modo: "aprovacao", phoneNumberId: "PN-AGENCIA", tokenCifrado: cifrar("t") });
});

afterAll(async () => {
  await cliente.end();
});

describe("site vitrine", () => {
  it("sem SITE_EMPRESA_ID, ou sem telefone e e-mail, não entra", async () => {
    expect(await contatoDoSiteNoFunil(db, undefined, site)).toBeNull();
    expect(await contatoDoSiteNoFunil(db, agencia.id, { ...site, telefone: null })).toBeNull();
    expect(await contatoDoSiteNoFunil(db, "00000000-0000-0000-0000-000000000000", site)).toBeNull();
  });

  it("contato vira cliente e negócio na primeira etapa, com o que ele pediu", async () => {
    const r = await contatoDoSiteNoFunil(db, agencia.id, site);
    expect(r?.novo).toBe(true);
    const [c] = await db.select().from(clientes).where(and(eq(clientes.empresaId, agencia.id), eq(clientes.telefone, site.telefone)));
    expect(c.nome).toBe("Marcos (Padaria Sol)");
    expect(c.origem).toBe("site");
    const [neg] = await negociosDe(c.id);
    expect(neg).toMatchObject({ etapa: "lead", origem: "Site", proximoPasso: "Responder o primeiro contato" });
    expect(neg.procura).toContain("Quero um site");
  });

  it("quem volta pelo site não ganha um segundo negócio", async () => {
    const r = await contatoDoSiteNoFunil(db, agencia.id, { ...site, tipo: "diagnostico", dores: ["Sem tempo"] });
    expect(r?.novo).toBe(false);
    const [c] = await db.select().from(clientes).where(eq(clientes.telefone, site.telefone));
    expect(await negociosDe(c.id)).toHaveLength(1);
  });

  it("acha pelo e-mail sem diferenciar maiúsculas; diagnóstico guarda as dores", async () => {
    const d = { ...site, tipo: "diagnostico" as const, telefone: null, email: "ana@loja.dev", dores: ["Caixa bagunçado", "Pouco cliente"], tamanho: "2 a 5" };
    expect((await contatoDoSiteNoFunil(db, agencia.id, d))?.novo).toBe(true);
    const [c] = await db.select().from(clientes).where(eq(clientes.email, "ana@loja.dev"));
    const [neg] = await negociosDe(c.id);
    expect(neg.origem).toBe("Diagnóstico do site");
    expect(neg.procura).toContain("Caixa bagunçado · Pouco cliente");
    expect((await contatoDoSiteNoFunil(db, agencia.id, { ...d, email: "ana@loja.dev" }))?.novo).toBe(false);
  });

  it("depois de fechado ou perdido, um contato novo abre outro negócio", async () => {
    const [c] = await db.select().from(clientes).where(eq(clientes.telefone, site.telefone));
    await db.update(negociosImoveis).set({ etapa: "perdido", motivoPerda: "Sem verba" }).where(eq(negociosImoveis.clienteId, c.id));
    expect((await contatoDoSiteNoFunil(db, agencia.id, site))?.novo).toBe(true);
    expect(await negociosDe(c.id)).toHaveLength(2);
  });
});

describe("WhatsApp", () => {
  it("primeira mensagem de um número novo abre negócio; as seguintes não", async () => {
    await receberMensagem(db, chegou("Oi, quanto custa o painel?", "5521955554444"));
    await receberMensagem(db, chegou("Tem plano mensal?", "5521955554444"));
    const [c] = await db.select().from(clientes).where(eq(clientes.telefone, "5521955554444"));
    const lista = await negociosDe(c.id);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ etapa: "lead", origem: "WhatsApp", procura: "Oi, quanto custa o painel?" });
  });

  it("cliente que já existia não ganha negócio só por mandar mensagem", async () => {
    const [velho] = await db.insert(clientes).values({ empresaId: agencia.id, nome: "Cliente antigo", telefone: "5521933332222" }).returning();
    await receberMensagem(db, chegou("Bom dia!", "5521933332222"));
    expect(await negociosDe(velho.id)).toHaveLength(0);
  });

  it("o resumo do atendente vira o 'procura' enquanto ninguém mexeu à mão", async () => {
    const [c] = await db.select().from(clientes).where(eq(clientes.telefone, "5521955554444"));
    await anotarProcuraDoWhatsapp(db, agencia.id, c.id, "Quer o painel com WhatsApp para a loja.");
    expect((await negociosDe(c.id))[0].procura).toBe("Quer o painel com WhatsApp para a loja.");
    // Passou da etapa de atendimento: o resumo não sobrescreve mais.
    await db.update(negociosImoveis).set({ etapa: "proposta" }).where(eq(negociosImoveis.clienteId, c.id));
    await anotarProcuraDoWhatsapp(db, agencia.id, c.id, "Outra coisa");
    expect((await negociosDe(c.id))[0].procura).toBe("Quer o painel com WhatsApp para a loja.");
  });

  it("duas entradas ao mesmo tempo abrem um negócio só", async () => {
    const [c] = await db.insert(clientes).values({ empresaId: agencia.id, nome: "Pressa", telefone: "5521911110000" }).returning();
    const rs = await Promise.all(Array.from({ length: 5 }, () => abrirNegocioDeEntrada(db, { empresaId: agencia.id, clienteId: c.id, origem: "WhatsApp", procura: "oi" })));
    expect(rs.filter((r) => r.novo)).toHaveLength(1);
    expect(await negociosDe(c.id)).toHaveLength(1);
  });
});

describe("canais para o assistente", () => {
  it("WhatsApp: conversas do período, intenções e quem espera a equipe", async () => {
    const r = await resumoWhatsapp(db, agencia.id, 30);
    expect(r.conectado).toBe(true);
    expect(r.falaramNoPeriodo).toBeGreaterThanOrEqual(2);
    expect(r.mensagensDeClientes).toBeGreaterThanOrEqual(3);
    expect(r.porIntencao[0].intencao).toBe("Ainda não anotada");
    expect(r.conversasRecentes[0]).not.toHaveProperty("telefone");
  });

  it("Instagram: sem Buffer aparece desligado e soma as métricas dos publicados", async () => {
    await db.insert(postsInstagram).values([
      { empresaId: agencia.id, tema: "Bastidores", situacao: "publicado", publicadoEm: new Date(), formato: "reel", metricas: { visualizacoes: 900, alcance: 700, curtidas: 80, comentarios: 5, salvos: 9, compartilhamentos: 3 } },
      { empresaId: agencia.id, tema: "Dica", situacao: "publicado", publicadoEm: new Date(), formato: "post", metricas: { visualizacoes: 100, alcance: 90, curtidas: 10, comentarios: 1, salvos: 0, compartilhamentos: 0 } },
    ]);
    const r = await resumoInstagram(db, agencia.id, 90);
    expect(r.ligado).toBe(false);
    expect(r.publicadosNoPeriodo).toBe(2);
    expect(r.totais.visualizacoes).toBe(1000);
    expect(r.melhores[0].tema).toBe("Bastidores");
  });

  it("origem dos negócios: conta por canal e calcula a conversão", async () => {
    const [c] = await db.select().from(clientes).where(eq(clientes.telefone, site.telefone));
    await db.update(negociosImoveis).set({ etapa: "fechado", valorCentavos: 150_000, fechadoEm: "2026-12-10" }).where(and(eq(negociosImoveis.clienteId, c.id), eq(negociosImoveis.etapa, "lead")));
    const r = await origemDosNegocios(db, agencia.id, 90);
    const doSite = r.origens.find((o) => o.origem === "Site")!;
    expect(doSite).toMatchObject({ criados: 2, fechados: 1, perdidos: 1, valorFechado: 150_000, conversaoPcm: 50_000 });
    expect(r.origens.find((o) => o.origem === "WhatsApp")?.criados).toBe(2);
    const outra = await origemDosNegocios(db, "00000000-0000-0000-0000-000000000000", 90);
    expect(outra.origens).toHaveLength(0);
  });
});
