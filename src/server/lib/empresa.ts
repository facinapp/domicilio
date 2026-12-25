/**
 * Empresa existe? Endereço (slug) em uso?
 *
 * Uma empresa antiga, criada pelo setup de PIN antes do cadastro por e-mail,
 * pode ter `owner_auth`, clientes e pedidos sem ter linha em `tenants`. Por
 * isso "em uso" nunca olha só `tenants`: olha todas as tabelas com
 * `tenant_id`. A única linha que não conta é a de `tenant_plano` grátis, que
 * a vitrine pública criava sozinha para qualquer `?tenant=` (hoje a rota
 * pública responde 404 antes, mas linhas antigas podem ter ficado).
 *
 * Endereço antigo de quem trocou fica em `slugs_antigos` para sempre: conta
 * como "em uso" no cadastro e na troca, e a rota pública responde 404 nele
 * (com o endereço novo). Antes ficava livre na hora, e quem pegasse recebia
 * os clientes dos links antigos e a conta do thelinkpays (que é o slug).
 */
import { get, run } from "../db.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

/**
 * Tabelas com tenant_id que acompanham a troca de slug: TODAS, inclusive
 * plano, uso do mês e configurações (senão o plano e o teto do mês ficavam
 * no endereço antigo).
 */
export const TABELAS_TENANT = [
  "prestadores", "folgas_prestador", "servicos", "clientes", "solicitacoes",
  "lembretes_fila", "mensagens_agendadas", "mensagem_envios", "configuracoes",
  "owner_auth", "tenant_contas", "tenant_plano", "uso_mensal", "uso_registro",
] as const;

/** A empresa existe: o piloto `default`, ou uma linha em `tenants`. */
export async function empresaExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  return !!row;
}

/**
 * O endereço está em uso por alguém: `default`, linha em `tenants`, ou
 * qualquer linha com esse tenant_id em qualquer tabela do tenant (menos a
 * linha solta de plano grátis). Em uso: o cadastro escolhe outro endereço
 * e a troca de endereço responde 409, sem apagar nada.
 */
export async function slugEmUso(slug: string): Promise<boolean> {
  if (slug === DEFAULT_TENANT) return true;
  if (await empresaExiste(slug)) return true;
  // Sem .catch aqui também: sem a tabela, falha em vez de achar livre.
  if (await get<{ n: number }>("SELECT 1 AS n FROM slugs_antigos WHERE slug = ?", [slug])) return true;
  for (const tabela of TABELAS_TENANT) {
    const filtro = tabela === "tenant_plano" ? " AND plano <> 'gratis'" : "";
    // Sem o .catch: se uma tabela não existir, melhor falhar do que achar livre.
    const row = await get<{ n: number }>(`SELECT 1 AS n FROM ${tabela} WHERE tenant_id = ?${filtro} LIMIT 1`, [slug]);
    if (row) return true;
  }
  return false;
}

/** Apaga só a linha solta de plano grátis de um endereço livre (antes de ocupá-lo). */
export async function limparLinhaSolta(slug: string): Promise<void> {
  await run("DELETE FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis'", [slug]);
}

/** Endereço antigo de uma empresa que trocou: devolve o endereço atual dela (ou null). */
export async function enderecoNovo(slug: string): Promise<string | null> {
  const row = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM slugs_antigos WHERE slug = ?", [slug],
  ).catch(() => null);
  return row?.tenant_id ?? null;
}
