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

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeEmpresa: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_empresa: nomeEmpresa }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@casacerta.com", "senha123", "Casa Certa Serviços");
  assert.equal(tenant, "casa-certa-servicos");
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(servicos.body.servicos.length, 6);
  const piloto = await req("/api/public/servicos");
  assert.equal(piloto.body.servicos.length, 6);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@casacerta.com", senha: "outra123", nome_empresa: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@casacerta.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "casa-certa-servicos");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@casacerta.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@casacerta.com", "senha123", "Casa Certa Serviços");
  const servicosTenant = await req(`/api/public/servicos?tenant=${tenant}`);
  const servicoId = (servicosTenant.body.servicos.find((a: any) => a.name === "Encanador") as any).id as number;
  const booked = await req(`/api/public/solicitacoes?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-1111", servico_id: servicoId,
      data: nextWorkday(), hora: "08:00",
      endereco: "Rua Nova, 10 — Recife",
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "casa-certa" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "casa-certa");
  const meus = await req("/api/public/minhas-solicitacoes?telefone=(81) 99999-1111&tenant=casa-certa");
  assert.equal(meus.body.solicitacoes.length, 1);
  assert.equal(meus.body.solicitacoes[0].identifier, "SOL-1");
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "casa-certa" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@casacerta.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "casa-certa");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "casa-certa" });
  assert.equal(bad.res.status, 400);
});

test("fase3: sinal fixo sem Pix configurado fica isento; fila de orçamento é gerada", async () => {
  const { req } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 30 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/solicitacoes", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sinal", telefone: "(81) 99999-4444", servico_id: 1,
      data: date, hora: "08:00", endereco: "Rua do Sinal, 1 — Recife",
    }),
  });
  assert.equal(booked.res.status, 201);
  const id = booked.body.solicitacao.id as number;
  const orc = await req(`/api/owner/solicitacoes/${id}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Visita técnica", valor: 120 }),
  });
  assert.equal(orc.res.status, 200);
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "orcamento"));
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  const aprova = await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "aprovado" }),
  });
  assert.equal(aprova.res.status, 200);
  const aprovaBody = aprova.body.solicitacao ?? aprova.body.booking;
  assert.equal(aprovaBody.sinal_valor, 30);
  assert.equal(aprovaBody.sinal_status, "isento");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const booked = await req("/api/public/solicitacoes", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sumido", telefone: "(81) 99999-5555", servico_id: 1,
      data: nextWorkday(), hora: "08:00", endereco: "Rua Longe, 5 — Recife",
    }),
  });
  const clienteId = booked.body.solicitacao.cliente_id as number;
  const bookingId = booked.body.solicitacao.id as number;
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  await req(`/api/owner/solicitacoes/${bookingId}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Visita técnica", valor: 120 }),
  });
  await req(`/api/owner/solicitacoes/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovado" }) });
  await req(`/api/owner/solicitacoes/${bookingId}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ solicitacao_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  await req(`/api/owner/solicitacoes/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "em_execucao" }) });
  await req(`/api/owner/solicitacoes/${bookingId}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@casacerta.com", "senha123", "Casa Certa Serviços");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.body.servicos.length, 6);
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, true);
  assert.equal(authCfg.body.pin, true);
});

test("fase3: lembretes de visita após agendar; marcar enviado não quebra", async () => {
  const { req } = setup();
  const booked = await req("/api/public/solicitacoes", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Lembrete", telefone: "(81) 99999-6666", servico_id: 1,
      data: nextWorkday(), hora: "09:00", endereco: "Rua Lembrete, 7 — Recife",
    }),
  });
  const id = booked.body.solicitacao.id as number;
  await req(`/api/owner/solicitacoes/${id}/orcamento`, {
    method: "POST", body: JSON.stringify({ descricao: "Visita técnica", valor: 120 }),
  });
  await req(`/api/owner/solicitacoes/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovado" }) });
  await req(`/api/owner/solicitacoes/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "agendado", prestador_id: 1 }),
  });
  const fila = await req("/api/lembretes");
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const lem = fila.body.fila.filter((f: any) => f.tipo === "lembrete");
  assert.ok(conf);
  assert.equal(lem.length, 2);
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
});
