import test from "node:test";
import assert from "node:assert/strict";
import { setup, criarPedido, post, patch, nextWeekday } from "./test-helpers.ts";
import { contarOrcamento, estadoPlano, mesSaoPaulo } from "./lib/plg.ts";
import { PLG } from "./lib/plg-config.ts";

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("mês em America/Sao_Paulo: a virada UTC ainda é o mês anterior", () => {
  assert.equal(mesSaoPaulo(new Date("2026-06-15T15:00:00Z")), "2026-06");
  assert.equal(mesSaoPaulo(new Date("2026-03-01T02:30:00Z")), "2026-02");
});

test("Contador incrementa só na conclusão do orçamento e uma única vez por registro", async () => {
  const { req } = setup();
  const sol = await criarPedido(req);
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.uso, 0);

  const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca da torneira", valor: 120 }));
  assert.equal(orc.res.status, 200);
  const meio = await req("/api/owner/plano");
  assert.equal(meio.body.uso, 1);

  const deNovo = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Troca da torneira e do sifão", valor: 150 }));
  assert.equal(deNovo.res.status, 200);
  assert.equal((await req("/api/owner/plano")).body.uso, 1);

  await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "aprovado" }));
  await req(`/api/owner/solicitacoes/${sol.id}/agendar`, post({ prestador_id: 1 }));
  await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "em_execucao" }));
  const fim = await req(`/api/owner/solicitacoes/${sol.id}/status`, patch({ status: "concluido", forma_pagamento: "pix" }));
  assert.equal(fim.res.status, 200, JSON.stringify(fim.body));
  assert.equal((await req("/api/owner/plano")).body.uso, 1);
});

test("virada de mês zera a contagem", async () => {
  const { req } = setup();
  await req("/api/health");
  await contarOrcamento("default", 901, new Date("2026-02-20T15:00:00Z"));
  await contarOrcamento("default", 901, new Date("2026-02-20T18:00:00Z"));
  await contarOrcamento("default", 902, new Date("2026-03-02T15:00:00Z"));
  const fev = await estadoPlano("default", new Date("2026-02-27T15:00:00Z"));
  const mar = await estadoPlano("default", new Date("2026-03-10T15:00:00Z"));
  assert.equal(fev.uso, 1);
  assert.equal(mar.uso, 1);
  assert.equal(fev.mes, "2026-02");
  assert.equal(mar.mes, "2026-03");
});

test("teto abre folga de 72h sem bloquear; depois só orçamento novo para", async () => {
  const { req, sqlite } = setup();
  const data = nextWeekday();
  const ids: number[] = [];
  for (let i = 0; i < PLG.tetoOrcamentosMes; i++) {
    const sol = await criarPedido(req, { hora: `${String(8 + (i % 8)).padStart(2, "0")}:00`, data, telefone: `819900000${String(i).padStart(2, "0")}` });
    const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Serviço do mês", valor: 120 }));
    assert.equal(orc.res.status, 200, JSON.stringify(orc.body));
    ids.push(sol.id);
  }
  const noTeto = await req("/api/owner/plano");
  assert.equal(noTeto.body.uso, PLG.tetoOrcamentosMes);
  assert.equal(noTeto.body.carencia, true);
  assert.equal(noTeto.body.bloqueado, false);

  const durante = await criarPedido(req, { hora: "16:00", data, telefone: "81991111000" });
  const orcDurante = await req(`/api/owner/solicitacoes/${durante.id}/orcamento`, post({ descricao: "Ainda na folga", valor: 80 }));
  assert.equal(orcDurante.res.status, 200, JSON.stringify(orcDurante.body));

  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = '2000-01-01T00:00:00.000Z' WHERE tenant_id = 'default'").run();
  const pausado = await req("/api/owner/plano");
  assert.equal(pausado.body.bloqueado, true);

  const novo = await criarPedido(req, { hora: "17:00", data, telefone: "81991111001" });
  assert.equal(novo.id > 0, true);
  const bloqueado = await req(`/api/owner/solicitacoes/${novo.id}/orcamento`, post({ descricao: "Depois da folga", valor: 90 }));
  assert.equal(bloqueado.res.status, 403);

  await req(`/api/owner/solicitacoes/${ids[0]}/status`, patch({ status: "aprovado" }));
  await req(`/api/owner/solicitacoes/${ids[0]}/agendar`, post({ prestador_id: 1, data, hora: "08:00" }));
  await req(`/api/owner/solicitacoes/${ids[0]}/status`, patch({ status: "em_execucao" }));
  const concluir = await req(`/api/owner/solicitacoes/${ids[0]}/status`, patch({ status: "concluido", forma_pagamento: "pix" }));
  assert.equal(concluir.res.status, 200, JSON.stringify(concluir.body));
  assert.equal((await req("/api/owner/caixa")).res.status, 200);
  assert.equal((await req(`/api/owner/agenda?data=${data}`)).res.status, 200);
  assert.equal((await req("/api/owner/solicitacoes")).res.status, 200);
  assert.equal((await req("/api/owner/clientes")).res.status, 200);
});

test("plano pago não bloqueia nunca", async () => {
  const { req, sqlite } = setup();
  sqlite.prepare(
    "INSERT INTO tenant_plano (tenant_id, plano, origem, ativado_em) VALUES ('default', 'pago', 'manual', '2026-01-01T00:00:00.000Z')",
  ).run();
  for (let i = 0; i < PLG.tetoOrcamentosMes + 2; i++) {
    const sol = await criarPedido(req, { telefone: `819920000${String(i).padStart(2, "0")}` });
    const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Orçamento pago", valor: 100 }));
    assert.equal(orc.res.status, 200, JSON.stringify(orc.body));
  }
  const estado = await req("/api/owner/plano");
  assert.equal(estado.body.plano, "pago");
  assert.equal(estado.body.bloqueado, false);
  assert.equal(estado.body.marca, false);
  assert.equal(estado.body.teto, null);
});

test("tenant A não enxerga nem afeta o uso do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", post({ email: "a@casa.com", senha: "senha123", nome_empresa: "Casa A" }));
  const b = await req("/api/auth/cadastro", post({ email: "b@casa.com", senha: "senha123", nome_empresa: "Casa B" }));
  assert.equal(a.res.status, 201);
  const qa = `?tenant=${a.body.tenant}`;
  const qb = `?tenant=${b.body.tenant}`;
  const servicoA = (await req(`/api/public/servicos${qa}`)).body.servicos[0].id;
  const servicoB = (await req(`/api/public/servicos${qb}`)).body.servicos[0].id;
  const sol = await criarPedido(req, { servico_id: servicoA }, qa);
  const orc = await req(`/api/owner/solicitacoes/${sol.id}/orcamento${qa}`, post({ descricao: "Só da casa A", valor: 120 }), auth(a.body.token));
  assert.equal(orc.res.status, 200, JSON.stringify(orc.body));
  const usoA = await req(`/api/owner/plano${qa}`, undefined, auth(a.body.token));
  const usoB = await req(`/api/owner/plano${qb}`, undefined, auth(b.body.token));
  assert.equal(usoA.body.uso, 1);
  assert.equal(usoB.body.uso, 0);

  const solB = await criarPedido(req, { servico_id: servicoB }, qb);
  const orcB = await req(`/api/owner/solicitacoes/${solB.id}/orcamento${qb}`, post({ descricao: "Orçamento da casa B", valor: 90 }), auth(b.body.token));
  assert.equal(orcB.res.status, 200, JSON.stringify(orcB.body));
  assert.equal((await req(`/api/owner/plano${qa}`, undefined, auth(a.body.token))).body.uso, 1);
  assert.equal((await req(`/api/owner/plano${qb}`, undefined, auth(b.body.token))).body.uso, 1);
});

test("marca aparece no grátis e some no pago (pago só pelo suporte, nunca pelo dono)", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "suporte-teste" });
  const SUPORTE = { "x-facin-suporte": "suporte-teste" };
  const livre = await req("/api/public/loja");
  assert.equal(livre.body.marca, true);
  assert.equal(livre.body.marca_texto, "Pedido feito pelo facin.app");
  const peloDono = await req("/api/owner/plano", post({ acao: "pago" }));
  assert.equal(peloDono.res.status, 403);
  const semSegredo = await req("/api/suporte/plano", post({ acao: "pago" }));
  assert.equal(semSegredo.res.status, 401);
  const pago = await req("/api/suporte/plano", post({ acao: "pago" }), SUPORTE);
  assert.equal(pago.res.status, 200);
  const sem = await req("/api/public/loja");
  assert.equal(sem.body.marca, false);
  assert.equal(sem.body.marca_texto, "");
  const relLivre = await req("/api/suporte/plano", post({ acao: "gratis" }), SUPORTE);
  assert.equal(relLivre.body.plano, "gratis");
  const trava = await req("/api/owner/relatorios?de=2026-01-01&ate=2026-12-31");
  assert.equal(trava.res.status, 403);
  await req("/api/suporte/plano", post({ acao: "pago" }), SUPORTE);
  const rel = await req("/api/owner/relatorios?de=2026-01-01&ate=2026-12-31");
  assert.equal(rel.res.status, 200, JSON.stringify(rel.body));
  const caixa = await req("/api/owner/caixa/periodo?de=2026-01-01&ate=2026-12-31");
  assert.equal(caixa.res.status, 200);
});

test("aviso aos 80% não abre folga nem bloqueia", async () => {
  const { req } = setup();
  const limiteAviso = Math.ceil(PLG.tetoOrcamentosMes * PLG.avisoAPartirDe);
  for (let i = 0; i < limiteAviso; i++) {
    const sol = await criarPedido(req, { telefone: `819930000${String(i).padStart(2, "0")}` });
    await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Quase no teto", valor: 100 }));
  }
  const estado = await req("/api/owner/plano");
  assert.equal(estado.body.uso, limiteAviso);
  assert.equal(estado.body.aviso, true);
  assert.equal(estado.body.carencia, false);
  assert.equal(estado.body.bloqueado, false);
});
