import test from "node:test";
import assert from "node:assert/strict";
import { setup, PEDIDO, nextWeekday, nextSunday, criarPedido } from "./test-helpers.ts";

test("API: health responde facin-domicilio", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.deepEqual(body, { ok: true, app: "facin-domicilio" });
});

test("API: seed do piloto carrega 3 prestadores e 6 serviços com os preços certos", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 6);
  const by = (n: string) => body.servicos.find((s: any) => s.name === n);
  assert.equal(by("Encanador").price, 120);
  assert.equal(by("Encanador").unit, "visita");
  assert.equal(by("Eletricista").price, 120);
  assert.equal(by("Diarista").price, 180);
  assert.equal(by("Diarista").unit, "diaria");
  assert.equal(by("Montador de móveis").price, 90);
  assert.equal(by("Montador de móveis").unit, "movel");
  assert.equal(by("Pintor").price, 0);
  assert.equal(by("Pintor").sob_orcamento, 1);
  assert.equal(by("Marido de aluguel").price, 80);
  assert.equal(by("Marido de aluguel").unit, "hora");
  const prest = await req("/api/public/prestadores");
  assert.equal(prest.body.prestadores.length, 3);
  assert.ok(prest.body.prestadores.every((p: any) => typeof p.title === "string" && p.title.length > 0));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.nome, "Domicílio Piloto");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: pedido público cria SOL-1-XXXXXXX solicitado com endereço e sem ocupar a agenda", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.match(body.identifier, /^SOL-1-[A-HJKMNP-Z2-9]{7}$/);
  assert.equal(body.status, "solicitado");
  assert.equal(body.total, 120);
  // A resposta pública nunca traz endereço, observações ou dados do cliente;
  // o endereço da visita fica com o dono.
  assert.equal(body.solicitacao.endereco_visita, undefined);
  assert.equal(body.solicitacao.observacoes, undefined);
  assert.equal(body.solicitacao.cliente_name, undefined);
  const detalhe = await req(`/api/owner/solicitacoes/${body.solicitacao.id}`);
  assert.equal(detalhe.body.endereco_visita, "Rua das Flores, 123, Boa Viagem, Recife");
  assert.equal(body.solicitacao.start_time, "09:00");
  assert.equal(body.solicitacao.end_time, "10:00");
  assert.equal(body.solicitacao.prestador_id, 0);
  const agenda = await req(`/api/owner/agenda?data=${nextWeekday()}`);
  assert.equal(agenda.body.visitas.length, 0);
  const segundo = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ telefone: "(81) 98888-7777" }) });
  assert.match(segundo.body.identifier, /^SOL-2-[A-HJKMNP-Z2-9]{7}$/);
});

test("API: pedido valida telefone com DDD, endereço completo, serviço, data e hora", async () => {
  const { req } = setup();
  const casos: Array<[Record<string, unknown>, RegExp]> = [
    [{ telefone: "99999-8888" }, /DDD/],
    [{ endereco: "Rua das Flores" }, /endereço completo/],
    [{ endereco: "" }, /endereço completo/],
    [{ servico_id: 0 }, /serviço/],
    [{ nome: "" }, /nome/],
    [{ data: "" }, /Data inválida/],
    [{ hora: "25:00" }, /Hora inválida/],
    [{ hora: "06:00" }, /fora do atendimento/],
    [{ data: nextSunday() }, /não atende/],
  ];
  for (const [over, re] of casos) {
    const { res, body } = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO(over) });
    assert.equal(res.status, 400, JSON.stringify(over));
    assert.match(body.error, re);
  }
});

test("API: pedido com prestador escolhido e serviço sob orçamento", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/solicitacoes", {
    method: "POST", body: PEDIDO({ servico_id: 5, prestador_id: 3, hora: "14:00" }),
  });
  assert.equal(res.status, 201);
  assert.equal(body.sob_orcamento, true);
  assert.equal(body.total, 0);
  assert.equal(body.solicitacao.prestador_id, 3);
  const naoExiste = await req("/api/public/solicitacoes", { method: "POST", body: PEDIDO({ prestador_id: 99 }) });
  assert.equal(naoExiste.res.status, 400);
});

test("API: cliente é reaproveitado pelo telefone; pedido público não troca nome nem endereço da ficha", async () => {
  const { req } = setup();
  const antes = (await req("/api/owner/clientes")).body.clientes.find((c: any) => c.phone === "81999112233");
  const sol = await criarPedido(req, { telefone: "81999112233", nome: "Outra Pessoa", endereco: "Av. Nova, 500, Casa Forte" });
  const clientes = await req("/api/owner/clientes");
  const anas = clientes.body.clientes.filter((c: any) => c.phone === "81999112233");
  assert.equal(anas.length, 1);
  assert.equal(anas[0].name, antes.name);
  assert.equal(anas[0].endereco, antes.endereco);
  // O endereço informado fica na solicitação, para o dono conferir.
  const detalhe = await req(`/api/owner/solicitacoes/${sol.id}`);
  assert.equal(detalhe.body.endereco_visita, "Av. Nova, 500, Casa Forte");
  // Só o telefone não lista nada; código e telefone juntos, sim.
  const soTelefone = await req("/api/public/minhas-solicitacoes?telefone=(81)%2099911-2233");
  assert.equal(soTelefone.res.status, 400);
  assert.equal(soTelefone.body.solicitacoes, undefined);
  const minhas = await req(`/api/public/minhas-solicitacoes?telefone=(81)%2099911-2233&codigo=${sol.identifier}`);
  assert.equal(minhas.body.solicitacoes.length, 1);
  assert.equal(minhas.body.solicitacoes[0].status, "solicitado");
  assert.equal(minhas.body.solicitacoes[0].endereco_visita, undefined);
});

test("API: disponibilidade lista horários e prestadores livres; domingo fechado", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const disp = await req(`/api/public/disponibilidade?servico_id=1&data=${data}`);
  assert.equal(disp.res.status, 200);
  const nove = disp.body.horarios.find((h: any) => h.hora === "09:00");
  assert.ok(nove);
  assert.equal(nove.fim, "10:00");
  assert.equal(nove.prestadores.length, 3);
  assert.ok(!disp.body.horarios.some((h: any) => h.hora === "18:00"));
  const domingo = await req(`/api/public/disponibilidade?servico_id=1&data=${nextSunday()}`);
  assert.equal(domingo.body.horarios.length, 0);
  const diarista = await req(`/api/public/disponibilidade?servico_id=3&data=${data}`);
  assert.equal(diarista.body.horarios.at(-1).hora, "10:00");
  const invalida = await req("/api/public/disponibilidade?servico_id=1&data=31/12/2027");
  assert.equal(invalida.res.status, 400);
});

test("API: painel cria pedido com origem painel e lista por status", async () => {
  const { req } = setup();
  const created = await req("/api/owner/solicitacoes", { method: "POST", body: PEDIDO({ servico_id: 6 }) });
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const detalhe = await req(`/api/owner/solicitacoes/${created.body.id}`);
  assert.equal(detalhe.body.origem, "painel");
  assert.equal(detalhe.body.status_label, "Pedido novo");
  const lista = await req("/api/owner/solicitacoes?status=solicitado");
  assert.equal(lista.body.solicitacoes.length, 1);
  const vazia = await req("/api/owner/solicitacoes?status=agendado");
  assert.equal(vazia.body.solicitacoes.length, 0);
  const naoAchou = await req("/api/owner/solicitacoes/999");
  assert.equal(naoAchou.res.status, 404);
});

test("API: cadastros de serviço e prestador pelo painel", async () => {
  const { req } = setup();
  const servico = await req("/api/owner/servicos", {
    method: "POST", body: JSON.stringify({ name: "Jardineiro", price: 0, duration: 120 }),
  });
  assert.equal(servico.res.status, 201);
  const lista = await req("/api/public/servicos");
  const jardineiro = lista.body.servicos.find((s: any) => s.name === "Jardineiro");
  assert.equal(jardineiro.sob_orcamento, 1);
  assert.equal(jardineiro.unit, "orcamento");
  const ruim = await req("/api/owner/servicos", { method: "POST", body: JSON.stringify({ name: "X", price: -5 }) });
  assert.equal(ruim.res.status, 400);
  const prest = await req("/api/owner/prestadores", {
    method: "POST", body: JSON.stringify({ name: "Rita Lima", title: "Jardineira", comissao_percent: 25 }),
  });
  assert.equal(prest.res.status, 201);
  const comissaoRuim = await req("/api/owner/prestadores", {
    method: "POST", body: JSON.stringify({ name: "Teste", comissao_percent: 150 }),
  });
  assert.equal(comissaoRuim.res.status, 400);
  const cliente = await req("/api/owner/clientes", { method: "POST", body: JSON.stringify({ name: "Zé", phone: "9999" }) });
  assert.equal(cliente.res.status, 400);
});

test("API: privacidade é HTML público com a frase de abertura", async () => {
  const { app, env } = setup();
  const res = await app.request("/privacidade", {}, env);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("domicilio.facin.app recebe pedidos de serviço a domicílio e organiza a agenda das visitas."));
  assert.ok(html.includes("facin.app"));
  assert.ok(!/aula|professor|estúdio/i.test(html));
});

test("escopo: sem pacotes, assinaturas, produtos nem módulos do estúdio", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { dirname, join } = await import("node:path");
  const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "schema.sql"), "utf-8");
  assert.ok(!/CREATE TABLE IF NOT EXISTS (pacotes|pacotes_alunos|assinaturas|assinatura_pagamentos|produtos|agendamento_produtos)\b/.test(schema));
  assert.ok(!/\bassinatura_nome\b|\bassinatura_ativo\b|\bassinante\b|\bcredito_origem\b|\blista_espera\b/.test(schema));
  const { req } = setup();
  for (const path of [
    "/api/owner/pacotes",
    "/api/owner/produtos",
    "/api/owner/assinaturas",
    "/api/owner/aulas",
    "/api/owner/alunos",
    "/api/owner/professores",
    "/api/public/pacotes",
    "/api/public/produtos",
  ]) {
    const { res } = await req(path);
    assert.ok(res.status === 404 || res.status === 401 || res.status === 405, `${path} não deveria existir (${res.status})`);
  }
  const cfg = await req("/api/settings");
  assert.equal(cfg.res.status, 200);
  assert.equal("assinatura_nome" in cfg.body, false);
  assert.equal("assinatura_ativo" in cfg.body, false);
  assert.equal("assinatura_preco" in cfg.body, false);
  assert.equal("assinatura_aulas_mes" in cfg.body, false);
});
