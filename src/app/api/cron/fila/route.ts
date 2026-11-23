import { obterDb } from "@/db";
import { cronAutorizado } from "@/lib/servidor/cron";
import { enviarLembretesAgenda } from "@/lib/servidor/lembretes-agenda";
import { MANIPULADORES, processarTarefas } from "@/lib/servidor/tarefas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A cada 15 minutos, das 6h às 21h45 (Brasília): a fila (respostas do WhatsApp que falharam e voltam a
 * tentar) e os lembretes da agenda. Fora desse horário nada roda, para o banco (Neon) poder desligar:
 * de 5 em 5 minutos ele nunca dormia e gastava cerca de 180 horas de processamento por mês.
 */
export async function GET(req: Request) {
  if (!cronAutorizado(req)) return new Response("Não autorizado", { status: 401 });
  const db = obterDb();
  const fila = await processarTarefas(db, MANIPULADORES, 30);
  const lembretes = await enviarLembretesAgenda(db).catch((e) => {
    console.error("lembretes da agenda", e);
    return { erro: true };
  });
  return Response.json({ fila, lembretes });
}
