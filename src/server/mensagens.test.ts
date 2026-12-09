import test from "node:test";
import assert from "node:assert/strict";
import { setup, post } from "./test-helpers.ts";
import {
  orcamentoMessage, sinalMessage, confirmacaoVisitaMessage, lembreteVisitaMessage, retornoMessage,
  waMeLink, renderMensagem, normalizePhoneWaMe, primeiroNome,
} from "../shared/mensagens.ts";

const VISITA = {
  shopName: "Casa em Dia Reparos",
  clientName: "Ana Souza",
  serviceName: "Encanador",
  prestadorName: "Carlos Ribeiro",
  date: "2027-01-15",
  startTime: "09:00",
  endereco: "Rua das Flores, 123, Boa Viagem",
};

const SEM_ESTUDIO = /aula|professor|aluno|estúdio|turma/i;

test("mensagens: orçamento traz pedido, descrição e valor em R$", () => {
  const m = orcamentoMessage({
    shopName: "Casa em Dia Reparos", clientName: "Ana Souza", serviceName: "Pintor",
    identifier: "SOL-7", descricao: "Pintura da sala, 2 demãos", valor: 850,
  });
  assert.ok(m.startsWith("Oi, Ana, tudo bem? Aqui é da Casa em Dia Reparos."));
  assert.ok(m.includes("SOL-7"));
  assert.ok(m.includes("Pintura da sala, 2 demãos"));
  assert.ok(m.includes("R$ 850,00"));
  assert.ok(m.includes("aprovado"));
  assert.ok(!SEM_ESTUDIO.test(m));
});

test("mensagens: confirmação e lembrete da visita com data DD/MM/AAAA e endereço", () => {
  const c = confirmacaoVisitaMessage(VISITA);
  assert.ok(c.includes("Visita confirmada"));
  assert.ok(c.includes("15/01/2027 às 09:00"));
  assert.ok(c.includes("Carlos Ribeiro"));
  assert.ok(c.includes("Rua das Flores, 123"));
  const l = lembreteVisitaMessage(VISITA);
  assert.ok(l.includes("Lembrete da visita de Encanador"));
  assert.ok(l.includes("15/01/2027"));
  assert.ok(l.includes("Rua das Flores, 123"));
  for (const m of [c, l]) assert.ok(!SEM_ESTUDIO.test(m));
});

test("mensagens: sinal com Pix e retorno em meses", () => {
  const s = sinalMessage({ shopName: "Casa em Dia", clientName: "Bruno Almeida", identifier: "SOL-2", valor: 60, pix: "000201PIX" });
  assert.ok(s.includes("R$ 60,00"));
  assert.ok(s.includes("000201PIX"));
  const r = retornoMessage({ shopName: "Casa em Dia", clientName: "Carla Mendes", diasSemVisita: 95 });
  assert.ok(r.startsWith("Oi, Carla."));
  assert.ok(r.includes("faz 3 meses do último serviço na sua casa"));
  const r2 = retornoMessage({ shopName: "Casa em Dia", clientName: "Carla", diasSemVisita: 20 });
  assert.ok(r2.includes("faz 20 dias"));
  assert.ok(!SEM_ESTUDIO.test(s + r + r2));
});

test("mensagens: wa.me com 55, {nome} e primeiro nome", () => {
  assert.equal(normalizePhoneWaMe("(81) 99999-8888"), "5581999998888");
  assert.ok(waMeLink("81999998888", "Oi Ana").startsWith("https://wa.me/5581999998888?text="));
  assert.ok(waMeLink("81999998888", "Oi Ana").includes(encodeURIComponent("Oi Ana")));
  assert.equal(renderMensagem("Oi, {nome}.", "Ana Souza"), "Oi, Ana.");
  assert.equal(primeiroNome("  Bruno  Almeida "), "Bruno");
});

test("mensagens: aviso manual gera um envio por cliente, com {nome} e link pronto", async () => {
  const { req } = setup();
  const vazio = await req("/api/mensagens");
  assert.equal(vazio.body.mensagens.length, 0);
  const created = await req("/api/mensagens", post({ titulo: "Feriado", mensagem: "Oi, {nome}. Na segunda não teremos visitas." }));
  assert.equal(created.res.status, 201);
  assert.equal(created.body.envios, 3);
  const detail = await req(`/api/mensagens/${created.body.id}`);
  const ana = detail.body.envios.find((e: any) => e.cliente_name === "Ana Souza");
  assert.ok(ana.mensagem.startsWith("Oi, Ana."));
  assert.ok(ana.whatsapp_link.startsWith("https://wa.me/5581999112233"));
  const marcado = await req(`/api/mensagens/${created.body.id}/envios/${ana.id}/enviado`, { method: "POST" });
  assert.equal(marcado.res.status, 200);
  const lista = await req("/api/mensagens");
  assert.equal(lista.body.mensagens[0].enviados, 1);
  const so1 = await req("/api/mensagens", post({ titulo: "Só Ana", mensagem: "Oi, {nome}.", cliente_id: ana.cliente_id }));
  assert.equal(so1.body.envios, 1);
  const del = await req(`/api/mensagens/${created.body.id}`, { method: "DELETE" });
  assert.equal(del.res.status, 200);
  const lista2 = await req("/api/mensagens");
  assert.equal(lista2.body.mensagens.length, 1);
});

test("mensagens: título e texto obrigatórios; 404 para mensagem inexistente", async () => {
  const { req } = setup();
  assert.equal((await req("/api/mensagens", post({ mensagem: "Oi" }))).res.status, 400);
  assert.equal((await req("/api/mensagens", post({ titulo: "Oi" }))).res.status, 400);
  assert.equal((await req("/api/mensagens/999")).res.status, 404);
});
