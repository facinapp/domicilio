import test from "node:test";
import assert from "node:assert/strict";
import { setup, nextWeekday, criarPedido, ateAgendado, post, patch } from "./test-helpers.ts";
import { canTransition, intervalosSobrepoem, calcularComissao, ALLOWED_TRANSITIONS } from "./lib/bookings.ts";

test("status: só o fluxo solicitado -> orçamento -> aprovado -> agendado -> execução -> concluído", () => {
  assert.equal(canTransition("solicitado", "orcamento_enviado"), true);
  assert.equal(canTransition("orcamento_enviado", "aprovado"), true);
  assert.equal(canTransition("aprovado", "agendado"), true);
  assert.equal(canTransition("agendado", "em_execucao"), true);
  assert.equal(canTransition("em_execucao", "concluido"), true);
  assert.equal(canTransition("solicitado", "agendado"), false);
  assert.equal(canTransition("solicitado", "aprovado"), false);
  assert.equal(canTransition("orcamento_enviado", "agendado"), false);
  assert.equal(canTransition("agendado", "concluido"), false);
  assert.equal(canTransition("concluido", "cancelado"), false);
  assert.equal(canTransition("cancelado", "solicitado"), false);
  assert.deepEqual(Object.keys(ALLOWED_TRANSITIONS).sort(), [
    "agendado", "aprovado", "cancelado", "concluido", "em_execucao", "orcamento_enviado", "solicitado",
  ]);
});

test("agenda: sobreposição de horários e comissão", () => {
  assert.equal(intervalosSobrepoem("09:00", "10:00", "09:30", "10:30"), true);
  assert.equal(intervalosSobrepoem("09:00", "10:00", "10:00", "11:00"), false);
  assert.equal(intervalosSobrepoem("08:00", "16:00", "12:00", "13:00"), true);
  assert.equal(calcularComissao(150, 30), 45);
  assert.equal(calcularComissao(99.99, 20), 20);
});

test("fluxo: orçamento com descrição e valor vira orcamento_enviado e entra na fila do WhatsApp", async () => {
  const { req } = setup();
  const sol = await criarPedido(req, { servico_id: 5 });
  const semValor = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Pintar sala", valor: 0 }));
  assert.equal(semValor.res.status, 400);
  const semDescricao = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "", valor: 800 }));
  assert.equal(semDescricao.res.status, 400);
  const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Pintura da sala, 2 demãos", valor: 850 }));
  assert.equal(orc.res.status, 200);
  assert.equal(orc.body.solicitacao.status, "orcamento_enviado");
  assert.equal(orc.body.solicitacao.total, 850);
  assert.equal(orc.body.solicitacao.orcamento_descricao, "Pintura da sala, 2 demãos");
  const fila = await req("/api/lembretes");
  const item = fila.body.fila.find((f: any) => f.tipo === "orcamento");
  assert.ok(item);
  assert.ok(item.mensagem.includes("Pintura da sala, 2 demãos"));
  assert.ok(item.mensagem.includes("R$ 850,00"));
  assert.ok(item.whatsapp_link.startsWith("https://wa.me/5581999998888"));
  // Revisar o orçamento troca a mensagem pendente, sem duplicar.
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Pintura da sala e corredor", valor: 1100 }));
  const fila2 = await req("/api/lembretes");
  const orcs = fila2.body.fila.filter((f: any) => f.tipo === "orcamento");
  assert.equal(orcs.length, 1);
  assert.ok(orcs[0].mensagem.includes("R$ 1.100,00"));
});

test("fluxo: orçamento também pelo PATCH de status", async () => {
  const { req } = setup();
  const sol = await criarPedido(req);
  const r = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({
    status: "orcamento_enviado", descricao: "Visita técnica e troca do registro", valor: 180,
  }));
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.solicitacao.status, "orcamento_enviado");
  assert.equal(r.body.solicitacao.total, 180);
});

test("fluxo: sem aprovação o pedido nunca vira visita", async () => {
  const { req } = setup();
  const sol = await criarPedido(req, { prestador_id: 1 });
  const direto = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(direto.res.status, 400);
  assert.match(direto.body.error, /aprovação/);
  const pulo = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "agendado", prestador_id: 1 }));
  assert.equal(pulo.res.status, 400);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de torneira", valor: 120 }));
  const aindaNao = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(aindaNao.res.status, 400);
  const aprovarCedo = await req(`/api/owner/solicitacoes/${(await criarPedido(req, { telefone: "81988887777" })).id}/status`, patch({ status: "aprovado" }));
  assert.equal(aprovarCedo.res.status, 400);
});

test("fluxo: aprovação pelo cliente (link público com o telefone)", async () => {
  const { req } = setup();
  const sol = await criarPedido(req);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de torneira", valor: 120 }));
  const errado = await req(`/api/public/solicitacoes/${sol.identifier}/aprovar`, post({ telefone: "81911112222" }));
  assert.equal(errado.res.status, 404);
  const ok = await req(`/api/public/solicitacoes/${sol.identifier}/aprovar`, post({ telefone: "(81) 99999-8888" }));
  assert.equal(ok.res.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, "aprovado");
  assert.equal(ok.body.sinal_status, "isento");
  const dup = await req(`/api/public/solicitacoes/${sol.identifier}/aprovar`, post({ telefone: "(81) 99999-8888" }));
  assert.equal(dup.res.status, 400);
});

test("fluxo completo: agendado -> em execução -> concluído com forma de pagamento", async () => {
  const { req } = setup();
  const sol = await ateAgendado(req, {}, 1, 150);
  const det = await req(`/api/owner/solicitacoes/${sol.id}`);
  assert.equal(det.body.status, "agendado");
  assert.equal(det.body.prestador_id, 1);
  const concluirCedo = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "concluido", forma_pagamento: "pix" }));
  assert.equal(concluirCedo.res.status, 400);
  const exec = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "em_execucao" }));
  assert.equal(exec.res.status, 200);
  assert.equal(exec.body.solicitacao.status, "em_execucao");
  const semForma = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "concluido" }));
  assert.equal(semForma.res.status, 400);
  assert.match(semForma.body.error, /forma de pagamento/);
  const fim = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "concluido", forma_pagamento: "pix" }));
  assert.equal(fim.res.status, 200);
  assert.equal(fim.body.solicitacao.status, "concluido");
  assert.equal(fim.body.solicitacao.comissao_valor, 45);
  const cancelar = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "cancelado" }));
  assert.equal(cancelar.res.status, 400);
  const invalido = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "inventado" }));
  assert.equal(invalido.res.status, 400);
});

test("agenda: mesmo prestador não pega duas visitas sobrepostas; outro prestador pode", async () => {
  const { req } = setup();
  const data = nextWeekday();
  await ateAgendado(req, { data, hora: "09:00" }, 1);
  // Pedido público já recusa o prestador ocupado.
  const publico = await req("/api/public/solicitacoes", {
    method: "POST",
    body: JSON.stringify({
      servico_id: 2, prestador_id: 1, nome: "João Lima", telefone: "81977776666",
      endereco: "Rua do Sol, 45, Centro", data, hora: "09:30",
    }),
  });
  assert.equal(publico.res.status, 409);
  assert.match(publico.body.error, /já tem visita das 09:00 às 10:00/);
  // Pedido sem prestador passa; na hora de marcar, o conflito barra.
  const outro = await criarPedido(req, { telefone: "81977776666", data, hora: "09:30" });
  await req(`/api/owner/solicitacoes/${outro.id}/orcamento`, post({ descricao: "Revisão elétrica", valor: 120 }));
  await req(`/api/owner/solicitacoes/${outro.id}/status`, patch({ status: "aprovado" }));
  const conflito = await req(`/api/owner/solicitacoes/${outro.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(conflito.res.status, 409);
  const semPrestador = await req(`/api/owner/solicitacoes/${outro.id}/agendar`, post({}));
  assert.equal(semPrestador.res.status, 400);
  const outroPrestador = await req(`/api/owner/solicitacoes/${outro.id}/agendar`, post({ prestador_id: 3 }));
  assert.equal(outroPrestador.res.status, 200);
  // Horário encostado (10:00) no mesmo prestador é permitido.
  await ateAgendado(req, { telefone: "81966665555", data, hora: "10:00" }, 1);
  const agenda = await req(`/api/owner/agenda?data=${data}&prestador_id=1`);
  assert.equal(agenda.body.visitas.length, 2);
  assert.deepEqual(agenda.body.visitas.map((v: any) => v.start_time), ["09:00", "10:00"]);
});

test("agenda: visita cancelada libera o horário do prestador", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const a = await ateAgendado(req, { data, hora: "14:00" }, 2);
  await req(`/api/owner/solicitacoes/${a.id}/status`, patch({ status: "cancelado" }));
  const b = await ateAgendado(req, { telefone: "81955554444", data, hora: "14:00" }, 2);
  const det = await req(`/api/owner/solicitacoes/${b.id}`);
  assert.equal(det.body.status, "agendado");
});

test("agenda do dia por prestador traz endereço e telefone", async () => {
  const { req } = setup();
  const data = nextWeekday();
  await ateAgendado(req, { data, hora: "08:00", endereco: "Rua Real, 77, Torre" }, 2);
  await ateAgendado(req, { data, hora: "11:00", telefone: "81944443333", nome: "Pedro Rocha" }, 3);
  const agenda = await req(`/api/owner/agenda?data=${data}`);
  assert.equal(agenda.res.status, 200);
  assert.equal(agenda.body.visitas.length, 2);
  const marlene = agenda.body.por_prestador.find((p: any) => p.id === 2);
  assert.equal(marlene.visitas.length, 1);
  assert.equal(marlene.visitas[0].endereco_visita, "Rua Real, 77, Torre");
  assert.equal(marlene.visitas[0].cliente_phone, "81999998888");
  const so3 = await req(`/api/owner/agenda?data=${data}&prestador_id=3`);
  assert.equal(so3.body.visitas.length, 1);
  assert.equal(so3.body.visitas[0].cliente_name, "Pedro Rocha");
});

test("remarcar visita agendada para outro horário livre", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const sol = await ateAgendado(req, { data, hora: "09:00" }, 1);
  const r = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ data: nextWeekday(1), hora: "15:00" }));
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.solicitacao.scheduled_date, nextWeekday(1));
  assert.equal(r.body.solicitacao.start_time, "15:00");
  assert.equal(r.body.solicitacao.end_time, "16:00");
});
