CREATE TYPE "public"."tipo_item_contrato" AS ENUM('mensalidade', 'manutencao', 'contratacao', 'projeto');--> statement-breakpoint
ALTER TABLE "contrato_itens" ADD COLUMN "tipo" "tipo_item_contrato" DEFAULT 'mensalidade' NOT NULL;--> statement-breakpoint
ALTER TABLE "contrato_itens" ADD COLUMN "valor_promocional_centavos" bigint;--> statement-breakpoint
ALTER TABLE "contrato_itens" ADD COLUMN "meses_promocao" integer;--> statement-breakpoint
-- Itens que já existem: os únicos viram "projeto" antes da trava entre tipo e recorrência.
UPDATE "contrato_itens" SET "tipo" = 'projeto' WHERE "recorrencia" = 'unico';--> statement-breakpoint
ALTER TABLE "contrato_itens" ADD CONSTRAINT "contrato_itens_tipo" CHECK (("contrato_itens"."tipo" in ('mensalidade', 'manutencao')) = ("contrato_itens"."recorrencia" = 'mensal'));--> statement-breakpoint
ALTER TABLE "contrato_itens" ADD CONSTRAINT "contrato_itens_promocao" CHECK (("contrato_itens"."valor_promocional_centavos" is null and "contrato_itens"."meses_promocao" is null) or ("contrato_itens"."recorrencia" = 'mensal' and "contrato_itens"."valor_promocional_centavos" >= 0 and "contrato_itens"."meses_promocao" between 1 and 120));--> statement-breakpoint
-- Comissão de quem executa: 15% em todos os serviços (decidido em 24/11/2026). Só vale para contratos
-- novos: cada item guarda o percentual do dia em que foi fechado.
UPDATE "regras_comissao" SET "executor_pcm" = 15000;
