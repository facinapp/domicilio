import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Cliente", telefone: "(81) 99999-8888",
  servico_id: 1, data: nextWorkday(), hora: "08:00",
  endereco: "Rua das Acácias, 250 — Boa Viagem, Recife",
  ...over,
});

test("API: seed do piloto carrega serviços, prestadores e clientes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 6);
  const enc = body.servicos.find((a: any) => a.name === "Encanador");
  assert.equal(enc.price, 120);
  assert.equal(enc.unit, "visita");
  const pintor = body.servicos.find((a: any) => a.name === "Pintor");
  assert.equal(pintor.price, 0);
  assert.equal(pintor.sob_orcamento, 1);
  const prest = await req("/api/public/prestadores");
  assert.equal(prest.body.prestadores.length, 3);
  assert.ok(prest.body.prestadores.some((p: any) => p.name === "Carlos Ribeiro"));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: pedido público cria SOL-N com endereço e status solicitado", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "SOL-1");
  assert.equal(body.solicitacao.status, "solicitado");
  assert.equal(body.total, 120);
  assert.equal(body.solicitacao.start_time, "08:00");
  assert.equal(body.solicitacao.end_time, "09:00");
  assert.ok(String(body.solicitacao.endereco_visita).includes("Acácias"));
  const meus = await req("/api/public/minhas-solicitacoes?telefone=(81) 99999-8888");
  assert.equal(meus.body.solicitacoes.length, 1);
  assert.equal(meus.body.solicitacoes[0].identifier, "SOL-1");
});

test("API: pedido rejeita telefone sem DDD, endereço incompleto e domingo fechado", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noEnd = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ endereco: "Rua X" }) });
  assert.equal(noEnd.res.status, 400);
  assert.ok(String(noEnd.body.error).toLowerCase().includes("endereço"));
  const domingo = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  const noSvc = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ servico_id: 99 }) });
  assert.equal(noSvc.res.status, 400);
});

test("API: fluxo de orçamento, aprovação, agenda e conclusão com comissão", async () => {
  const { req } = setup();
  const created = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO() });
  const id = created.body.solicitacao.id as number;
  const skip = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  assert.equal(skip.res.status, 400);
  const orc = await req(`/api/owner/solicitacoes/${id}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Troca de registro e vedação", valor: 150 }),
  });
  assert.equal(orc.res.status, 200);
  const orcBody = orc.body.solicitacao ?? orc.body.booking;
  assert.equal(orcBody.status, "orcamento_enviado");
  assert.equal(orcBody.total, 150);
  const aprova = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "aprovado" }),
  });
  assert.equal(aprova.res.status, 200);
  const aprovaBody = aprova.body.solicitacao ?? aprova.body.booking;
  assert.equal(aprovaBody.sinal_status, "isento");
  const agenda = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  assert.equal(agenda.res.status, 200);
  assert.equal((agenda.body.solicitacao ?? agenda.body.booking).status, "agendado");
  const exec = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_execucao" }),
  });
  assert.equal(exec.res.status, 200);
  const noPay = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido" }),
  });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(done.res.status, 200);
  const doneBody = done.body.solicitacao ?? done.body.booking;
  assert.equal(doneBody.status, "concluido");
  assert.equal(doneBody.comissao_valor, 45); // 30% de 150
  assert.equal(doneBody.forma_pagamento, "pix");
  const back = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado" }),
  });
  assert.equal(back.res.status, 400);
});

test("API: agenda sem duplicidade por prestador no mesmo horário", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const a = await req("/api/public/solicitacoes", {
    method: "POST",
    body: PEDIDO({ data: date, hora: "08:00", telefone: "(81) 99999-0001", prestador_id: 1 }),
  });
  assert.equal(a.res.status, 201);
  const idA = a.body.solicitacao.id as number;
  await req(`/api/owner/solicitacoes/${idA}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Visita técnica", valor: 120 }),
  });
  await req(`/api/owner/solicitacoes/${idA}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovado" }) });
  const ag = await req(`/api/owner/solicitacoes/${idA}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  assert.equal(ag.res.status, 200);
  const b = await req("/api/public/solicitacoes", {
    method: "POST",
    body: PEDIDO({ data: date, hora: "08:00", telefone: "(81) 99999-0002", prestador_id: 1, nome: "Outro" }),
  });
  assert.ok(b.res.status === 400 || b.res.status === 409);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/solicitacoes");
  assert.equal(mine.body.solicitacoes.length, 1);
  const other = await req("/api/owner/solicitacoes", undefined, { "x-facin-tenant": "outra-empresa" });
  assert.equal(other.body.solicitacoes.length, 0);
  const svc = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço da outra", duration: 30, price: 10 }),
  }, { "x-facin-tenant": "outra-empresa" });
  assert.equal(svc.res.status, 201);
  const mineSvc = await req("/api/public/servicos");
  assert.ok(!mineSvc.body.servicos.some((a: any) => a.name === "Serviço da outra"));
});

test("API: caixa do dia soma visitas concluídas por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ data: date }) });
  const id = created.body.solicitacao.id as number;
  await req(`/api/owner/solicitacoes/${id}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Visita técnica", valor: 120 }),
  });
  await req(`/api/owner/solicitacoes/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovado" }) });
  await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  await req(`/api/owner/solicitacoes/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "em_execucao" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 120);
  assert.equal(after.body.por_forma.pix, 120);
  assert.equal(after.body.comissao_por_prestador[0].comissao, 36);
  assert.equal(after.body.comissao_por_prestador[0].prestador_name, "Carlos Ribeiro");
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-domicilio");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: com AUD placeholder, /api/owner/* segue em modo piloto aberto", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
});

test("guarda: com Access configurado, /api/owner/* sem JWT é 401; rotas públicas seguem 200", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.servicos.length, 6);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: sem Access configurado, rotas do dono seguem em modo piloto aberto", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const clientes = await req("/api/owner/clientes");
  assert.equal(clientes.res.status, 200);
});
