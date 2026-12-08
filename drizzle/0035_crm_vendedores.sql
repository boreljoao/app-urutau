CREATE TABLE "vendedores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"usuario_id" uuid,
	"comissao_pcm" integer DEFAULT 0 NOT NULL,
	"meta_mes_centavos" bigint,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendedores_empresa_id_uq" UNIQUE("empresa_id","id"),
	CONSTRAINT "vendedores_comissao" CHECK ("vendedores"."comissao_pcm" between 0 and 100000),
	CONSTRAINT "vendedores_meta" CHECK ("vendedores"."meta_mes_centavos" is null or "vendedores"."meta_mes_centavos" > 0)
);
--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD COLUMN "vendedor_id" uuid;--> statement-breakpoint
ALTER TABLE "vendas" ADD COLUMN "vendedor_id" uuid;--> statement-breakpoint
ALTER TABLE "vendedores" ADD CONSTRAINT "vendedores_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendedores" ADD CONSTRAINT "vendedores_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_vendedor_fk" FOREIGN KEY ("empresa_id","vendedor_id") REFERENCES "public"."vendedores"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendas" ADD CONSTRAINT "vendas_vendedor_fk" FOREIGN KEY ("empresa_id","vendedor_id") REFERENCES "public"."vendedores"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendas_empresa_vendedor_idx" ON "vendas" USING btree ("empresa_id","vendedor_id","data");