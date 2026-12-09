/**
 * Identificadores de solicitação — `SOL-N` (SOL-1, SOL-2, ...).
 *
 * O contador vive em `_meta` (solicitacao_counter) e é incrementado por
 * solicitação criada; o prefixo vive em `_meta` (solicitacao_prefix).
 */
import { get, run } from "../db.ts";

/** Próximo identificador de solicitação. */
export async function nextSolicitacaoIdentifier(): Promise<string> {
  const row = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = 'solicitacao_prefix'",
  );
  const prefix = row?.value || "SOL";
  const counter = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = 'solicitacao_counter'",
  );
  const next = (Number(counter?.value ?? 0) || 0) + 1;
  await run(
    "INSERT INTO _meta (key, value) VALUES ('solicitacao_counter', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [String(next)],
  );
  return `${prefix}-${next}`;
}
