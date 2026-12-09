/**
 * Ajudantes dos testes (`node --test`): app com SQLite em memória, datas
 * futuras em dia útil e o fluxo do pedido até a visita marcada.
 */
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

export function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de semana (seg–sex) a partir de amanhã: atendimento 08:00–18:00. */
export function nextWeekday(skip = 0): string {
  const d = new Date();
  let found = -1;
  while (found < skip) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() >= 1 && d.getDay() <= 5) found++;
  }
  return isoOf(d);
}

export function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoOf(new Date(y, m - 1, d + days));
}

export type Req = (path: string, init?: RequestInit, headers?: Record<string, string>) =>
  Promise<{ res: Response; body: Record<string, any> }>;

export function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req: Req = async (path, init, headers) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req, sqlite };
}

export const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  servico_id: 1,
  prestador_id: 0,
  nome: "Maria Teste",
  telefone: "(81) 99999-8888",
  endereco: "Rua das Flores, 123, Boa Viagem, Recife",
  data: nextWeekday(),
  hora: "09:00",
  observacoes: "Pia da cozinha vazando",
  ...over,
});

export const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
export const patch = (body: unknown) => ({ method: "PATCH", body: JSON.stringify(body) });

/** Cria o pedido público e devolve o id interno. */
export async function criarPedido(req: Req, over: Record<string, unknown> = {}, qs = ""): Promise<{ id: number; identifier: string }> {
  const { res, body } = await req(`/api/public/solicitacoes${qs}`, { method: "POST", body: PEDIDO(over) });
  assert.equal(res.status, 201, JSON.stringify(body));
  return { id: body.solicitacao.id as number, identifier: body.identifier as string };
}

/** Pedido -> orçamento -> aprovado -> agendado (com o prestador informado). */
export async function ateAgendado(
  req: Req, over: Record<string, unknown> = {}, prestadorId = 1, valor = 150, qs = "",
): Promise<{ id: number; identifier: string }> {
  const sol = await criarPedido(req, over, qs);
  const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento${qs}`, post({ descricao: "Troca do sifão e vedação", valor }));
  assert.equal(orc.res.status, 200, JSON.stringify(orc.body));
  const apr = await req(`/api/owner/solicitacoes/${sol.id}/status${qs}`, patch({ status: "aprovado" }));
  assert.equal(apr.res.status, 200, JSON.stringify(apr.body));
  const ag = await req(`/api/owner/solicitacoes/${sol.id}/agendar${qs}`, post({ prestador_id: prestadorId }));
  assert.equal(ag.res.status, 200, JSON.stringify(ag.body));
  return sol;
}
