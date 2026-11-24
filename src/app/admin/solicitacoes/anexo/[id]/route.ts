import { obterDb } from "@/db";
import { obterUsuarioAtual } from "@/lib/servidor/auth";
import { obterAnexo, respostaDoAnexo } from "@/lib/servidor/solicitacoes";

export const dynamic = "force-dynamic";

/** Anexo de uma solicitação, para a equipe Urutau (inclusive os de notas internas). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const usuario = await obterUsuarioAtual();
  if (!usuario?.superadmin || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("Não encontrado.", { status: 404 });
  const a = await obterAnexo(obterDb(), id);
  if (!a) return new Response("Não encontrado.", { status: 404 });
  return respostaDoAnexo(a);
}
