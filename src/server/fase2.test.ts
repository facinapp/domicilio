import test from "node:test";
import assert from "node:assert/strict";
import { setup, nextWeekday, addDays, criarPedido, ateAgendado, post, patch } from "./test-helpers.ts";
import { validatePixPayload } from "./core/pix.ts";

const PIX_ENV = {
  FACIN_PIX_CHAVE: "chave-de-teste@exemplo.invalid",
  FACIN_PIX_NOME: "Domicilio Piloto",
  FACIN_PIX_CIDADE: "Recife",
};

test("sinal: sem chave Pix o sinal fica isento e a visita pode ser marcada", async () => {
  const { req } = setup();
  await req("/api/settings", { method: "PUT", body: JSON.stringify({ sinal_tipo: "percentual", sinal_valor: 30 }) });
  const sol = await criarPedido(req);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de resistência", valor: 200 }));
  const apr = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "aprovado" }));
  assert.equal(apr.body.solicitacao.sinal_status, "isento");
  assert.equal(apr.body.solicitacao.sinal_pix, "");
  const ag = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(ag.res.status, 200);
});

test("sinal: com Pix, fica pendente, bloqueia a visita e é confirmado à mão", async () => {
  const { req } = setup(PIX_ENV);
  await req("/api/settings", { method: "PUT", body: JSON.stringify({ sinal_tipo: "percentual", sinal_valor: 30 }) });
  const sol = await criarPedido(req);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de resistência", valor: 200 }));
  const apr = await req(`/api/public/solicitacoes/${sol.identifier}/aprovar`, post({ telefone: "81999998888" }));
  assert.equal(apr.res.status, 200);
  assert.equal(apr.body.sinal_status, "pendente");
  assert.equal(apr.body.sinal_valor, 60);
  assert.ok(validatePixPayload(apr.body.pix_payload));
  assert.ok(apr.body.pix_payload.includes("540560.00"));
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "sinal" && f.mensagem.includes("R$ 60,00")));
  const resumo = await req(`/api/owner/resumo?data=${nextWeekday()}`);
  assert.equal(resumo.body.pendentes.sinal_pendente, 1);
  const bloqueado = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(bloqueado.res.status, 400);
  assert.match(bloqueado.body.error, /sinal/);
  const conf = await req(`/api/owner/solicitacoes/${sol.id}/sinal-confirmado`, { method: "POST" });
  assert.equal(conf.res.status, 200);
  assert.equal(conf.body.solicitacao.sinal_status, "confirmado");
  const dup = await req(`/api/owner/solicitacoes/${sol.id}/sinal-confirmado`, { method: "POST" });
  assert.equal(dup.res.status, 400);
  const ag = await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  assert.equal(ag.res.status, 200);
  const caixa = await req(`/api/owner/caixa?data=${nextWeekday()}`);
  assert.equal(caixa.body.sinais, 60);
});

test("sinal fixo: valor fixo, nunca acima do total", async () => {
  const { req } = setup(PIX_ENV);
  await req("/api/settings", { method: "PUT", body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 50 }) });
  const sol = await criarPedido(req);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de lâmpadas", valor: 40 }));
  const apr = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "aprovado" }));
  assert.ok(apr.body.solicitacao.sinal_valor <= 40);
});

test("caixa: por forma de pagamento e comissão por prestador", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const concluir = async (id: number, forma: string) => {
    await req(`/api/owner/solicitacoes/${id}/status`, patch({ status: "em_execucao" }));
    const r = await req(`/api/owner/solicitacoes/${id}/status`, patch({ status: "concluido", forma_pagamento: forma }));
    assert.equal(r.res.status, 200, JSON.stringify(r.body));
  };
  const a = await ateAgendado(req, { data, hora: "08:00" }, 1, 150);
  const b = await ateAgendado(req, { data, hora: "10:00", telefone: "81911112222" }, 1, 100);
  const c = await ateAgendado(req, { data, hora: "08:00", telefone: "81922223333", servico_id: 3 }, 2, 180);
  await concluir(a.id, "pix");
  await concluir(b.id, "dinheiro");
  await concluir(c.id, "pix");
  const caixa = await req(`/api/owner/caixa?data=${data}`);
  assert.equal(caixa.res.status, 200);
  assert.equal(caixa.body.total, 430);
  assert.equal(caixa.body.servicos, 3);
  assert.deepEqual(caixa.body.por_forma, { pix: 330, dinheiro: 100 });
  const carlos = caixa.body.comissao_por_prestador.find((p: any) => p.prestador_id === 1);
  assert.equal(carlos.comissao, 75);
  assert.equal(carlos.servicos, 2);
  assert.equal(carlos.faturado, 250);
  const marlene = caixa.body.comissao_por_prestador.find((p: any) => p.prestador_id === 2);
  assert.equal(marlene.comissao, 36);
  assert.equal(caixa.body.comissao_total, 111);
  assert.equal(caixa.body.liquido, 319);
  const resumo = await req(`/api/owner/resumo?data=${data}`);
  assert.equal(resumo.body.receita, 430);
  assert.equal(resumo.body.visitas.length, 3);
});

test("settings: lê, salva e valida; área de atendimento e horários", async () => {
  const { req } = setup();
  const s = await req("/api/settings");
  assert.equal(s.res.status, 200);
  assert.equal(s.body.retorno_dias, 90);
  assert.equal(s.body.intervalo_min, 60);
  assert.deepEqual(s.body.lembrete_janelas, [1440, 120]);
  assert.equal(s.body.horarios["0"]?.aberto ?? false, false);
  const ok = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Casa em Dia Reparos", area_atendimento: "Recife e Olinda", retorno_dias: 60, intervalo_min: 30 }),
  });
  assert.equal(ok.res.status, 200, JSON.stringify(ok.body));
  const s2 = await req("/api/settings");
  assert.equal(s2.body.area_atendimento, "Recife e Olinda");
  assert.equal(s2.body.retorno_dias, 60);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.nome, "Casa em Dia Reparos");
  assert.equal(loja.body.area_atendimento, "Recife e Olinda");
  for (const bad of [{ intervalo_min: 5 }, { retorno_dias: 0 }, { sinal_tipo: "outro" }, { sinal_tipo: "percentual", sinal_valor: 150 }, { lembrete_janelas: "x" }]) {
    const r = await req("/api/settings", { method: "PUT", body: JSON.stringify(bad) });
    assert.equal(r.res.status, 400, JSON.stringify(bad));
  }
});

test("folgas: prestador de folga não pega visita naquele dia da semana", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const [y, m, d] = data.split("-").map(Number);
  const dia = new Date(y, m - 1, d).getDay();
  const f = await req("/api/settings/folgas", post({ prestador_id: 1, dia_semana: dia }));
  assert.equal(f.res.status, 201);
  const lista = await req("/api/settings/folgas");
  assert.equal(lista.body.folgas.length, 1);
  const r = await req("/api/public/solicitacoes", { method: "POST", body: JSON.stringify({
    servico_id: 1, prestador_id: 1, nome: "Maria Teste", telefone: "81999998888",
    endereco: "Rua das Flores, 123, Boa Viagem", data, hora: "09:00",
  }) });
  assert.equal(r.res.status, 400);
  assert.match(r.body.error, /não atende/);
  const disp = await req(`/api/public/disponibilidade?servico_id=1&data=${data}`);
  assert.ok(disp.body.horarios.every((h: any) => !h.prestadores.some((p: any) => p.id === 1)));
  const ruim = await req("/api/settings/folgas", post({ prestador_id: 1, dia_semana: 9 }));
  assert.equal(ruim.res.status, 400);
});

test("lembretes: visita marcada gera confirmação e um lembrete por janela, sem duplicar", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const sol = await ateAgendado(req, { data, hora: "10:00" }, 1);
  const fila = await req("/api/lembretes");
  const doPedido = fila.body.fila.filter((f: any) => f.solicitacao_id === sol.id);
  assert.equal(doPedido.filter((f: any) => f.tipo === "confirmacao").length, 1);
  const lembretes = doPedido.filter((f: any) => f.tipo === "lembrete");
  assert.deepEqual(lembretes.map((l: any) => l.janela_min).sort((a: number, b: number) => a - b), [120, 1440]);
  assert.ok(lembretes[0].mensagem.includes("Rua das Flores, 123"));
  assert.ok(!/aula|professor/i.test(lembretes[0].mensagem));
  const regen = await req("/api/lembretes/gerar", post({ solicitacao_id: sol.id }));
  assert.equal(regen.res.status, 200);
  assert.equal(regen.body.total, doPedido.length);
  const conf = doPedido.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.find((f: any) => f.id === conf.id).status, "enviado");
  const det = await req(`/api/owner/solicitacoes/${sol.id}`);
  assert.equal(det.body.status, "agendado");
  const naoExiste = await req("/api/lembretes/9999/enviado", { method: "POST" });
  assert.equal(naoExiste.res.status, 404);
});

test("lembretes: cancelar a visita cancela a fila pendente", async () => {
  const { req } = setup();
  const sol = await ateAgendado(req, {}, 1);
  await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "cancelado" }));
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.filter((f: any) => f.solicitacao_id === sol.id && f.status === "pendente").length, 0);
});

test("opt-out: cliente que não quer WhatsApp não entra na fila nem nas mensagens", async () => {
  const { req } = setup();
  const sol = await criarPedido(req);
  const det = await req(`/api/owner/solicitacoes/${sol.id}`);
  const optOut = await req(`/api/owner/clientes/${det.body.cliente_id}/opt-out`, post({ nao_receber_whatsapp: true }));
  assert.equal(optOut.res.status, 200);
  await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca de torneira", valor: 120 }));
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.filter((f: any) => f.solicitacao_id === sol.id).length, 0);
  const msg = await req("/api/mensagens", post({ titulo: "Aviso", mensagem: "Oi, {nome}." }));
  assert.equal(msg.body.envios, 3);
  const volta = await req(`/api/owner/clientes/${det.body.cliente_id}/opt-out`, post({ nao_receber_whatsapp: false }));
  assert.equal(volta.res.status, 200);
  const naoAchou = await req("/api/owner/clientes/999/opt-out", post({ nao_receber_whatsapp: true }));
  assert.equal(naoAchou.res.status, 404);
});

test("cliente voltando: lista quem não chama há mais que retorno_dias", async () => {
  const { req } = setup();
  const data = nextWeekday();
  const sol = await ateAgendado(req, { data }, 1);
  await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "em_execucao" }));
  await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "concluido", forma_pagamento: "pix" }));
  const cedo = await req(`/api/retencao/retorno?hoje=${addDays(data, 10)}`);
  assert.equal(cedo.body.lista.length, 0);
  const tarde = await req(`/api/retencao/retorno?hoje=${addDays(data, 120)}`);
  assert.equal(tarde.body.lista.length, 1);
  assert.equal(tarde.body.lista[0].dias_sem_visita, 120);
  assert.ok(tarde.body.lista[0].mensagem.includes("faz 4 meses do último serviço"));
  assert.ok(tarde.body.lista[0].whatsapp_link.startsWith("https://wa.me/5581999998888"));
});
