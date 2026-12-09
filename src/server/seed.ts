/**
 * Seed do piloto domicílio — dados de exemplo em PT-BR, sem dado real.
 *
 * 3 prestadores, 6 serviços (com unidade de cobrança) e 3 clientes de
 * exemplo. Sem pacotes, assinaturas, produtos ou qualquer módulo do
 * estúdio. O seed só insere quando a tabela está vazia no D1 inteiro
 * (piloto) ou quando o tenant novo não tem prestadores (seedTenant,
 * cadastro). Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, email, title (especialidade), color, comissao_percent] */
const PRESTADORES: ReadonlyArray<readonly [number, string, string, string, string, number]> = [
  [1, "Carlos Ribeiro", "", "Encanador e eletricista", "#12663D", 30],
  [2, "Marlene Costa", "", "Diarista", "#0D4F2F", 20],
  [3, "Jorge Almeida", "", "Montador, pintor e reparos", "#78440A", 30],
];

/** [id, name, description, duration, price, sob_orcamento, color, category, unit] */
const SERVICOS: ReadonlyArray<readonly [number, string, string, number, number, number, string, string, string]> = [
  [1, "Encanador", "Vazamento, torneira, descarga, registro e entupimento. Valor da visita.", 60, 120, 0, "#12663D", "hidraulica", "visita"],
  [2, "Eletricista", "Tomada, disjuntor, chuveiro e iluminação. Valor da visita.", 60, 120, 0, "#12663D", "eletrica", "visita"],
  [3, "Diarista", "Limpeza completa da casa, diária de 8 horas.", 480, 180, 0, "#0D4F2F", "limpeza", "diaria"],
  [4, "Montador de móveis", "Montagem e desmontagem de guarda-roupa, cama, rack e estante. Valor por móvel.", 90, 90, 0, "#78440A", "montagem", "movel"],
  [5, "Pintor", "Pintura de parede, teto, porta e acabamento. Valor sob orçamento depois da visita.", 60, 0, 1, "#78440A", "pintura", "orcamento"],
  [6, "Marido de aluguel", "Pequenos reparos: prateleira, cortina, fechadura, varal. Valor por hora.", 60, 80, 0, "#57534C", "reparos", "hora"],
];

/** [id, name, email, phone, endereco] */
const CLIENTES: ReadonlyArray<readonly [number, string, string, string, string]> = [
  [1, "Ana Souza", "", "81999112233", "Rua das Flores, 120, apto 302, Boa Viagem, Recife"],
  [2, "Bruno Almeida", "", "81988223344", "Av. Norte, 1450, Casa Amarela, Recife"],
  [3, "Carla Mendes", "", "81977334455", "Rua do Sol, 45, Olinda"],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('solicitacao_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('solicitacao_prefix', 'SOL')");
    await seedIfEmpty("prestadores", ["id", "name", "email", "title", "color", "comissao_percent"], PRESTADORES);
    await seedIfEmpty(
      "servicos",
      ["id", "name", "description", "duration", "price", "sob_orcamento", "color", "category", "unit"],
      SERVICOS,
    );
    await seedIfEmpty("clientes", ["id", "name", "email", "phone", "endereco"], CLIENTES);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos prestadores e serviços de
 * exemplo do piloto, com o tenant_id do novo tenant e ids próprios
 * (autoincremento). Clientes não: a empresa nova começa com a lista
 * vazia. Idempotente: se o tenant já tem prestadores, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM prestadores WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, color, comissao] of PRESTADORES) {
    await run(
      "INSERT INTO prestadores (tenant_id, name, email, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, color, comissao],
    );
  }
  for (const [, name, description, duration, price, sobOrcamento, color, category, unit] of SERVICOS) {
    await run(
      "INSERT INTO servicos (tenant_id, name, description, duration, price, sob_orcamento, color, category, unit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, sobOrcamento, color, category, unit],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
}

export async function listPrestadores(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM prestadores WHERE tenant_id = ? ORDER BY name", [tenant]);
}
