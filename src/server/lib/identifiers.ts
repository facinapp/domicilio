/**
 * Identificadores de solicitação — `SOL-N-XXXXXXX` (ex.: SOL-123-K7Q2MXA).
 *
 * O número continua sequencial (o dono fala "o pedido 123"), mas o código
 * ganha um final aleatório de 7 caracteres (alfabeto de 31, sem 0/O e 1/I/L:
 * cerca de 34 bits). Com o número sozinho, quem sabia o telefone de alguém e
 * tinha um pedido próprio achava o pedido do vizinho em poucas tentativas.
 * A rota pública só aceita o formato novo (`codigoPublicoValido`); os
 * códigos antigos (`SOL-N`) continuam no painel do dono.
 *
 * O número vem de um contador ÚNICO do D1 (`_meta.solicitacao_counter`),
 * incrementado numa instrução só (UPDATE ... RETURNING), sem corrida entre
 * dois pedidos. Antes era SELECT e depois gravação: dois pedidos ao mesmo
 * tempo pegavam o mesmo número e um deles falhava com erro 500.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado, para nunca repetir um identificador emitido antes. O prefixo
 * vive em `_meta` (solicitacao_prefix).
 */
import { get, run } from "../db.ts";

let alinhado = false;

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('solicitacao_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM solicitacoes",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'solicitacao_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const TAMANHO_SUFIXO = 7;

/** Final aleatório do código (crypto.getRandomValues, sem viés de módulo). */
export function sufixoAleatorio(tamanho = TAMANHO_SUFIXO): string {
  let out = "";
  const limite = 256 - (256 % ALFABETO.length);
  while (out.length < tamanho) {
    const bytes = new Uint8Array(tamanho * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < limite && out.length < tamanho) out += ALFABETO[b % ALFABETO.length];
    }
  }
  return out;
}

const CODIGO_NOVO = new RegExp(`^[A-Z]{1,10}-\\d+-[${ALFABETO}]{${TAMANHO_SUFIXO}}$`);

/** Código no formato novo (com final aleatório): o único que a rota pública aceita. */
export function codigoPublicoValido(codigo: string): boolean {
  return CODIGO_NOVO.test(codigo);
}

/** Próximo identificador de solicitação (único no D1 inteiro). */
export async function nextSolicitacaoIdentifier(): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'solicitacao_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de solicitações indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'solicitacao_prefix'");
  return `${prefix?.value || "SOL"}-${next}-${sufixoAleatorio()}`;
}
