CREATE TYPE "public"."resultado_contato" AS ENUM('enviado', 'respondeu', 'agendou', 'comprou', 'sem_interesse');--> statement-breakpoint
CREATE TABLE "contatos_clientes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"motivo" text DEFAULT '' NOT NULL,
	"porque" text DEFAULT '' NOT NULL,
	"mensagem" text DEFAULT '' NOT NULL,
	"resultado" "resultado_contato" DEFAULT 'enviado' NOT NULL,
	"venda_id" uuid,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"resultado_em" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "nao_contatar_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contatos_clientes" ADD CONSTRAINT "contatos_clientes_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contatos_clientes" ADD CONSTRAINT "contatos_clientes_venda_id_vendas_id_fk" FOREIGN KEY ("venda_id") REFERENCES "public"."vendas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contatos_clientes" ADD CONSTRAINT "contatos_clientes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contatos_clientes" ADD CONSTRAINT "contatos_cliente_fk" FOREIGN KEY ("empresa_id","cliente_id") REFERENCES "public"."clientes"("empresa_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contatos_empresa_idx" ON "contatos_clientes" USING btree ("empresa_id","criado_em");--> statement-breakpoint
CREATE INDEX "contatos_cliente_idx" ON "contatos_clientes" USING btree ("empresa_id","cliente_id","criado_em");--> statement-breakpoint
CREATE UNIQUE INDEX "contatos_venda_uq" ON "contatos_clientes" USING btree ("venda_id") WHERE "contatos_clientes"."venda_id" is not null;