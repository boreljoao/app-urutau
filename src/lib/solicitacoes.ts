import { z } from "zod";
import type { PrioridadeSolicitacao, StatusSolicitacao, TipoSolicitacao } from "@/db/schema";

/**
 * Solicitações, ajuda e suporte: regras sem banco.
 * O cliente pede (nova aba, funcionalidade, melhoria, serviço, atendimento, problema); a equipe
 * Urutau avalia e executa. Pedir uma aba ou funcionalidade NUNCA muda o sistema do cliente sozinho.
 */

export const TIPOS_SOLICITACAO: { id: TipoSolicitacao; nome: string; desc: string }[] = [
  { id: "aba", nome: "Nova aba", desc: "Uma tela nova no painel, para algo que hoje fica de fora" },
  { id: "funcionalidade", nome: "Nova funcionalidade", desc: "Algo que o painel ainda não faz" },
  { id: "melhoria", nome: "Melhoria", desc: "Mudar ou deixar mais fácil o que já existe" },
  { id: "servico", nome: "Serviço", desc: "Contratar ou mudar um serviço da Urutau" },
  { id: "atendimento", nome: "Atendimento", desc: "Uma dúvida, um ajuste, uma conversa com a equipe" },
  { id: "problema", nome: "Algo não funciona", desc: "Erro, tela que não abre, número que não bate" },
];
export const NOME_TIPO = Object.fromEntries(TIPOS_SOLICITACAO.map((t) => [t.id, t.nome])) as Record<TipoSolicitacao, string>;

export const NOME_STATUS: Record<StatusSolicitacao, string> = {
  nova: "Recebida",
  em_analise: "Em análise",
  aguardando_cliente: "Esperando sua resposta",
  planejada: "Planejada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
  recusada: "Não vai ser feita",
};
/** Como a equipe vê o mesmo status na Central (do ponto de vista dela). */
export const NOME_STATUS_EQUIPE: Record<StatusSolicitacao, string> = { ...NOME_STATUS, nova: "Nova", aguardando_cliente: "Esperando o cliente", recusada: "Recusada" };
export const ORDEM_STATUS: StatusSolicitacao[] = ["nova", "em_analise", "aguardando_cliente", "planejada", "em_andamento", "concluida", "recusada"];
export const STATUS_ABERTOS: StatusSolicitacao[] = ["nova", "em_analise", "aguardando_cliente", "planejada", "em_andamento"];
export const estaAberta = (s: StatusSolicitacao) => STATUS_ABERTOS.includes(s);

export const NOME_PRIORIDADE: Record<PrioridadeSolicitacao, string> = { baixa: "Baixa", normal: "Normal", alta: "Alta" };

/**
 * O cliente respondeu: se a equipe estava esperando por ele, volta para análise; se o pedido
 * estava fechado, reabre. Nos outros casos o status não muda.
 */
export function statusDepoisDaRespostaDoCliente(s: StatusSolicitacao): StatusSolicitacao {
  if (s === "aguardando_cliente" || s === "concluida" || s === "recusada") return "em_analise";
  return s;
}

/** Texto da linha de histórico quando o status muda. */
export const textoMudancaStatus = (de: StatusSolicitacao, para: StatusSolicitacao) => `Status: ${NOME_STATUS_EQUIPE[de]} → ${NOME_STATUS_EQUIPE[para]}`;

// ─── Anexos ──────────────────────────────────────────────────────────────────

export const MAX_ANEXOS = 5;
export const MAX_TAMANHO_ANEXO = 15 * 1024 * 1024;
export const TIPOS_ANEXO = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/msword",
  "application/vnd.ms-excel",
  "video/mp4",
  "video/quicktime",
];

/** Pasta do Blob de cada empresa: o servidor só aceita anexo que esteja dentro dela. */
export const pastaDeAnexos = (empresaId: string) => `solicitacoes/${empresaId}/`;

/** Nome que dá para mostrar e baixar: sem barras, sem caracteres de controle, curto. */
export function nomeDeArquivoSeguro(nome: string): string {
  const limpo = nome
    .normalize("NFC")
    .replace(/[\\/\u0000-\u001f\u007f"<>|:*?]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return (limpo || "arquivo").slice(-120);
}

const esquemaAnexoBase = z.object({
  url: z.string().url().max(500),
  caminho: z.string().min(1).max(300),
  nome: z.string().min(1).max(300),
  tipo: z.string().max(120),
  tamanho: z.number().int().positive().max(MAX_TAMANHO_ANEXO),
});
export type AnexoEnviado = z.infer<typeof esquemaAnexoBase>;

/**
 * Confere um anexo que o navegador diz ter enviado: tem de estar no Blob da Vercel, na pasta da
 * própria empresa, com tipo e tamanho permitidos. Assim ninguém anexa arquivo de outra empresa
 * nem um endereço qualquer.
 */
export function validarAnexos(empresaId: string, lista: unknown): { anexos: AnexoEnviado[] } | { erro: string } {
  const r = z.array(esquemaAnexoBase).max(MAX_ANEXOS, `No máximo ${MAX_ANEXOS} arquivos por vez.`).safeParse(lista ?? []);
  if (!r.success) return { erro: r.error.issues[0]?.message ?? "Anexo inválido." };
  for (const a of r.data) {
    let u: URL;
    try {
      u = new URL(a.url);
    } catch {
      return { erro: "Anexo inválido." };
    }
    if (u.protocol !== "https:" || !u.hostname.endsWith(".blob.vercel-storage.com")) return { erro: "Anexo inválido." };
    if (!a.caminho.startsWith(pastaDeAnexos(empresaId)) || a.caminho.includes("..") || decodeURIComponent(u.pathname).slice(1) !== a.caminho) return { erro: "Anexo inválido." };
    if (!TIPOS_ANEXO.includes(a.tipo)) return { erro: `O tipo de "${nomeDeArquivoSeguro(a.nome)}" não é aceito.` };
  }
  return { anexos: r.data.map((a) => ({ ...a, nome: nomeDeArquivoSeguro(a.nome) })) };
}

// ─── Formulários ─────────────────────────────────────────────────────────────

export const esquemaNovaSolicitacao = z.object({
  tipo: z.enum(["aba", "funcionalidade", "melhoria", "servico", "atendimento", "problema"], { error: "Escolha o tipo do pedido" }),
  titulo: z.string().trim().min(4, "Escreva um título curto (pelo menos 4 letras)").max(120, "Título longo demais (até 120 caracteres)"),
  descricao: z.string().trim().min(10, "Conte um pouco mais do que você precisa").max(5000, "Texto longo demais (até 5.000 caracteres)"),
});

export const esquemaMensagem = z.object({
  texto: z.string().trim().min(1, "Escreva a mensagem").max(5000, "Mensagem longa demais (até 5.000 caracteres)"),
});

export const formatarTamanho = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
