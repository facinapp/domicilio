import test from "node:test";
import assert from "node:assert/strict";
import { setup, nextWeekday, criarPedido, ateAgendado, post, type Req } from "./test-helpers.ts";
import { productFromHost, slugifyTenant, isValidTenantSlug, resolveTenantId } from "./lib/tenancy.ts";
import { TABELAS_TENANT } from "./routes/auth.ts";

async function cadastrar(req: Req, email: string, senha: string, nomeEmpresa: string) {
  const cad = await req("/api/auth/cadastro", post({ email, senha, nome_empresa: nomeEmpresa }));
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("PIN: cria uma vez, segunda tentativa 409 com a mensagem da empresa; login e token", async () => {
  const { req } = setup();
  const st = await req("/api/owner/status");
  assert.equal(st.body.hasPin, false);
  const aberto = await req("/api/owner/resumo");
  assert.equal(aberto.res.status, 200);
  const curto = await req("/api/owner/setup", post({ pin: "12" }));
  assert.equal(curto.res.status, 400);
  const ok = await req("/api/owner/setup", post({ pin: "4321" }));
  assert.equal(ok.res.status, 200);
  const dup = await req("/api/owner/setup", post({ pin: "9999" }));
  assert.equal(dup.res.status, 409);
  assert.equal(dup.body.error, "PIN já criado para esta empresa.");
  const fechado = await req("/api/owner/resumo");
  assert.equal(fechado.res.status, 401);
  const fechadoSettings = await req("/api/settings");
  assert.equal(fechadoSettings.res.status, 401);
  const errado = await req("/api/owner/login", post({ pin: "0000" }));
  assert.equal(errado.res.status, 401);
  const login = await req("/api/owner/login", post({ pin: "4321" }));
  assert.equal(login.res.status, 200);
  const comToken = await req("/api/owner/resumo", undefined, auth(login.body.token));
  assert.equal(comToken.res.status, 200);
  assert.equal(comToken.body.shopName, "Domicílio Piloto");
  const falso = await req("/api/owner/resumo", undefined, auth("a.b.c"));
  assert.equal(falso.res.status, 401);
  // O pedido público continua aberto.
  const publico = await req("/api/public/servicos");
  assert.equal(publico.res.status, 200);
});

test("PIN: login sem PIN criado avisa a empresa", async () => {
  const { req } = setup();
  const r = await req("/api/owner/login", post({ pin: "1234" }));
  assert.equal(r.res.status, 401);
  assert.equal(r.body.error, "Nenhum PIN criado para esta empresa.");
});

test("Access: sem credencial, 401; placeholder de AUD segue o piloto", async () => {
  const { req } = setup({ CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com", CF_ACCESS_AUD: "aud-real" });
  const r = await req("/api/owner/resumo");
  assert.equal(r.res.status, 401);
  const st = await req("/api/owner/status");
  assert.equal(st.body.accessConfigured, true);
  const placeholder = setup({ CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com", CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS" });
  const aberto = await placeholder.req("/api/owner/resumo");
  assert.equal(aberto.res.status, 200);
});

test("dono: com Access ligado, conta ou PIN entram sem o header do Access", async () => {
  const { req } = setup({ CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com", CF_ACCESS_AUD: "aud-real" });
  const sem = await req("/api/owner/resumo");
  assert.equal(sem.res.status, 401);

  const casa = await cadastrar(req, "dona@casaemdia.com", "senha123", "Casa em Dia Reparos");
  const qs = `?tenant=${casa.tenant}`;
  const comConta = await req(`/api/owner/resumo${qs}`, undefined, auth(casa.token));
  assert.equal(comConta.res.status, 200, JSON.stringify(comConta.body));
  assert.equal(comConta.body.shopName, "Casa em Dia Reparos");

  const outra = await cadastrar(req, "outra@larfeliz.com", "senha123", "Lar Feliz");
  const cruzado = await req(`/api/owner/resumo${qs}`, undefined, auth(outra.token));
  assert.ok(cruzado.res.status === 401 || cruzado.res.status === 403, String(cruzado.res.status));

  const setupPin = await req(`/api/owner/setup${qs}`, post({ pin: "1357" }));
  assert.equal(setupPin.res.status, 200, JSON.stringify(setupPin.body));
  const pinLogin = await req(`/api/owner/login${qs}`, post({ pin: "1357" }));
  assert.equal(pinLogin.res.status, 200, JSON.stringify(pinLogin.body));
  const comPin = await req(`/api/owner/resumo${qs}`, undefined, auth(pinLogin.body.token));
  assert.equal(comPin.res.status, 200);
});

test("settings: nome vazio aparece de tenants.nome e grava em configurações", async () => {
  const { req, sqlite } = setup();
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'Oficina do Zé', '81988887777')").run();
  const s = await req("/api/settings");
  assert.equal(s.res.status, 200);
  assert.equal(s.body.nome, "Oficina do Zé");
  assert.equal(s.body.whatsapp, "81988887777");
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.nome, "Oficina do Zé");
  assert.equal(loja.body.whatsapp, "81988887777");
  const put = await req("/api/settings", { method: "PUT", body: JSON.stringify({ nome: "Oficina do Zé" }) });
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  const gravado = sqlite.prepare("SELECT nome FROM configuracoes WHERE tenant_id = 'default'").get() as { nome: string };
  assert.equal(gravado.nome, "Oficina do Zé");
  const ficha = sqlite.prepare("SELECT nome FROM tenants WHERE tenant_id = 'default'").get() as { nome: string };
  assert.equal(ficha.nome, "Oficina do Zé");
});

test("multi-tenant: cadastro cria empresa com seed próprio, slug único e login por e-mail", async () => {
  const { req } = setup();
  const { token, tenant } = await cadastrar(req, "dono@casaemdia.com", "senha123", "Casa em Dia Reparos");
  assert.equal(tenant, "casa-em-dia-reparos");
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.body.servicos.length, 6);
  const prest = await req(`/api/public/prestadores?tenant=${tenant}`);
  assert.equal(prest.body.prestadores.length, 3);
  const clientes = await req(`/api/owner/clientes?tenant=${tenant}`, undefined, auth(token));
  assert.equal(clientes.body.clientes.length, 0);
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.body.nome, "Casa em Dia Reparos");
  const outro = await cadastrar(req, "outro@casaemdia.com", "senha123", "Casa em Dia Reparos");
  assert.equal(outro.tenant, "casa-em-dia-reparos-2");
  const dup = await req("/api/auth/cadastro", post({ email: "dono@casaemdia.com", senha: "outra123", nome_empresa: "X Y" }));
  assert.equal(dup.res.status, 409);
  const semNome = await req("/api/auth/cadastro", post({ email: "novo@x.com", senha: "senha123" }));
  assert.equal(semNome.res.status, 400);
  assert.equal(semNome.body.error, "Informe o nome da empresa.");
  const login = await req("/api/auth/login", post({ email: "dono@casaemdia.com", senha: "senha123" }));
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, tenant);
  const errada = await req("/api/auth/login", post({ email: "dono@casaemdia.com", senha: "errada1" }));
  assert.equal(errada.res.status, 401);
});

test("isolamento: um tenant não vê nem mexe nos pedidos e na agenda do outro", async () => {
  const { req } = setup();
  const { token, tenant } = await cadastrar(req, "dono@casaemdia.com", "senha123", "Casa em Dia Reparos");
  const servicoId = (await req(`/api/public/servicos?tenant=${tenant}`)).body.servicos[0].id;
  const qs = `?tenant=${tenant}`;
  const sol = await criarPedido(req, { servico_id: servicoId }, qs);
  const piloto = await req("/api/owner/solicitacoes");
  assert.equal(piloto.body.solicitacoes.length, 0);
  const daEmpresa = await req(`/api/owner/solicitacoes${qs}`, undefined, auth(token));
  assert.equal(daEmpresa.body.solicitacoes.length, 1);
  const cruzado = await req(`/api/owner/solicitacoes/${sol.id}`);
  assert.equal(cruzado.res.status, 404);
  const orcCruzado = await req(`/api/owner/solicitacoes/${sol.id}/orcamento`, post({ descricao: "Teste cruzado", valor: 10 }));
  assert.equal(orcCruzado.res.status, 404);
  // Serviço de outro tenant não vale no pedido do piloto.
  const servicoAlheio = await req("/api/public/solicitacoes", { method: "POST", body: JSON.stringify({
    servico_id: servicoId, nome: "Maria Teste", telefone: "81999998888",
    endereco: "Rua das Flores, 123, Boa Viagem", data: nextWeekday(), hora: "09:00",
  }) });
  assert.equal(servicoAlheio.res.status, 400);
  // Mesma hora, mesmo id de prestador "1" no piloto não conflita com o outro tenant.
  await ateAgendado(req, { hora: "11:00" }, 1);
  const agendaOutro = await req(`/api/owner/agenda${qs}&data=${nextWeekday()}`, undefined, auth(token));
  assert.equal(agendaOutro.body.visitas.length, 0);
});

test("slug: troca o endereço da empresa sem perder pedidos; token antigo e 'default' recusados", async () => {
  const { req } = setup();
  const { token, tenant } = await cadastrar(req, "dono@casaemdia.com", "senha123", "Casa em Dia Reparos");
  const qs = `?tenant=${tenant}`;
  const servicoId = (await req(`/api/public/servicos${qs}`)).body.servicos[0].id;
  await criarPedido(req, { servico_id: servicoId }, qs);
  await req(`/api/owner/setup${qs}`, post({ pin: "2468" }));
  const pinLogin = await req(`/api/owner/login${qs}`, post({ pin: "2468" }));
  const pinToken = pinLogin.body.token as string;
  const def = await req(`/api/auth/slug${qs}`, post({ slug: "default" }), auth(pinToken));
  assert.equal(def.res.status, 400);
  const ocupado = await cadastrar(req, "b@b.com", "senha123", "Lar Feliz");
  const taken = await req(`/api/auth/slug${qs}`, post({ slug: ocupado.tenant }), auth(pinToken));
  assert.equal(taken.res.status, 409);
  const troca = await req(`/api/auth/slug${qs}`, post({ slug: "casaemdia" }), auth(pinToken));
  assert.equal(troca.res.status, 200, JSON.stringify(troca.body));
  assert.equal(troca.body.tenant, "casaemdia");
  const pedidos = await req("/api/owner/solicitacoes?tenant=casaemdia", undefined, auth(pinToken));
  assert.equal(pedidos.res.status, 401);
  const relogin = await req("/api/owner/login?tenant=casaemdia", post({ pin: "2468" }));
  assert.equal(relogin.res.status, 200);
  const novos = await req("/api/owner/solicitacoes?tenant=casaemdia", undefined, auth(relogin.body.token));
  assert.equal(novos.body.solicitacoes.length, 1);
  const antigo = await req(`/api/owner/solicitacoes${qs}`, undefined, auth(token));
  assert.equal(antigo.res.status, 401);
  const login = await req("/api/auth/login", post({ email: "dono@casaemdia.com", senha: "senha123" }));
  assert.equal(login.body.tenant, "casaemdia");
  assert.deepEqual([...TABELAS_TENANT], [
    "prestadores", "folgas_prestador", "servicos", "clientes", "solicitacoes",
    "lembretes_fila", "mensagens_agendadas", "mensagem_envios", "configuracoes",
    "owner_auth", "tenants", "tenant_contas",
  ]);
});

test("tenancy: produto pelo host, slug e resolução do tenant", () => {
  assert.equal(productFromHost("domicilio.facin.app"), "domicilio");
  assert.equal(productFromHost(undefined), "domicilio");
  assert.equal(productFromHost("localhost:5173"), "domicilio");
  assert.equal(slugifyTenant("Casa em Dia Reparos"), "casa-em-dia-reparos");
  assert.equal(slugifyTenant("Elétrica São João"), "eletrica-sao-joao");
  assert.equal(isValidTenantSlug("default"), false);
  assert.equal(isValidTenantSlug("Com Espaço"), false);
  assert.equal(resolveTenantId({ env: { FACIN_TENANT_ID: "piloto-x" } }), "piloto-x");
  assert.equal(resolveTenantId({}), "default");
  assert.equal(resolveTenantId({ req: { header: () => "via-header", query: () => null } }), "via-header");
});
