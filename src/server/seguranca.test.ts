import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { nextWeekday } from "./test-helpers.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outra empresa, e o endereço da casa do cliente nunca
// sai por uma rota pública. Aqui o pedido vai SEM o token automático dos
// outros testes: cada chamada leva só o que o teste passa.

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

type Req = ReturnType<typeof setup>["req"];

let contas = 0;
async function criarEmpresa(req: Req, nome: string) {
  const n = ++contas;
  const email = `dono${n}@empresa.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_empresa: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: Req, tenant: string) {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const p = await req("GET", `/api/public/prestadores?tenant=${tenant}`);
  return { servico: s.body.servicos[0].id as number, prestador: p.body.prestadores[0].id as number };
}

function pedido(servico: number, over: Record<string, unknown> = {}) {
  return {
    servico_id: servico, prestador_id: 0, nome: "Maria Sigilo", telefone: "(81) 98888-7777",
    endereco: "Rua do Segredo, 77, Casa Amarela, Recife", data: nextWeekday(), hora: "09:00",
    observacoes: "Portão azul, chave com a vizinha", ...over,
  };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do dono não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarEmpresa(req, "Empresa da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outra empresa dá 404; empresa cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "empresa-alheia" });
  assert.equal(naoExiste.status, 404);
  const reserva = sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'empresa-alheia'").get() as { n: number };
  assert.equal(reserva.n, 0, "o setup reservou o acesso de um slug futuro");
  const vitima = await criarEmpresa(req, "Empresa Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da empresa foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com o banco já tendo donos, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outra empresa também", async () => {
  const { req } = setup();
  const semNada = await req("GET", "/api/owner/resumo");
  assert.equal(semNada.status, 401);
  const a = await criarEmpresa(req, "Empresa A");
  const b = await criarEmpresa(req, "Empresa B");
  assert.equal((await req("GET", "/api/owner/clientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  // Header do Access não abre nada.
  const access = await req("GET", "/api/owner/clientes", undefined, { "cf-access-jwt-assertion": "x.y.z", "x-facin-tenant": a.tenant });
  assert.equal(access.status, 401);
  assert.equal((await req("GET", "/api/owner/clientes", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte-bem-comprido-123" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "segredo-do-suporte-bem-comprido-123" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246813" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const empresa = await criarEmpresa(req, "Empresa Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: empresa.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: empresa.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_empresa: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_empresa: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: ids de outra empresa no corpo são recusados", async () => {
  const { req, sqlite } = setup();
  const a = await criarEmpresa(req, "Empresa Isola A");
  const b = await criarEmpresa(req, "Empresa Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  // Pedido do dono de A com o serviço de B.
  const servicoAlheio = await req("POST", "/api/owner/solicitacoes", pedido(doB.servico), a.auth);
  assert.equal(servicoAlheio.status, 400);
  // Pedido de A com o prestador de B.
  const prestadorAlheio = await req("POST", "/api/owner/solicitacoes", pedido(doA.servico, { prestador_id: doB.prestador }), a.auth);
  assert.equal(prestadorAlheio.status, 400);
  // Visita de A marcada com o prestador de B.
  const sol = await req("POST", "/api/owner/solicitacoes", pedido(doA.servico), a.auth);
  assert.equal(sol.status, 201, JSON.stringify(sol.body));
  const id = sol.body.solicitacao?.id ?? sol.body.id;
  assert.equal((await req("POST", `/api/owner/solicitacoes/${id}/orcamento`, { descricao: "Troca de torneira", valor: 100 }, a.auth)).status, 200);
  assert.equal((await req("PATCH", `/api/owner/solicitacoes/${id}/status`, { status: "aprovado" }, a.auth)).status, 200);
  const agendar = await req("POST", `/api/owner/solicitacoes/${id}/agendar`, { prestador_id: doB.prestador }, a.auth);
  assert.ok(agendar.status >= 400, `agendou com o prestador de outra empresa (${agendar.status})`);
  const salvo = sqlite.prepare("SELECT prestador_id FROM solicitacoes WHERE id = ?").get(id) as { prestador_id: number };
  assert.notEqual(salvo.prestador_id, doB.prestador);
  // Folga de A para o prestador de B.
  const folga = await req("POST", "/api/settings/folgas", { prestador_id: doB.prestador, dia_semana: 1 }, a.auth);
  assert.equal(folga.status, 404);
  // Mensagem de A para um cliente de B.
  const clienteB = await req("POST", "/api/owner/clientes", { name: "Cliente de B", phone: "81977776666" }, b.auth);
  assert.equal(clienteB.status, 201, JSON.stringify(clienteB.body));
  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Oi", cliente_id: clienteB.body.id }, a.auth);
  assert.equal(msg.status, 201, JSON.stringify(msg.body));
  assert.equal(msg.body.envios, 0);
});

test("público: endereço, observações e dados do cliente nunca saem; código e telefone juntos", async () => {
  const { req, sqlite } = setup();
  const empresa = await criarEmpresa(req, "Empresa Privada");
  const { servico } = await primeiros(req, empresa.tenant);
  const qs = `?tenant=${empresa.tenant}`;
  const criado = await req("POST", `/api/public/solicitacoes${qs}`, pedido(servico));
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  const codigo = criado.body.identifier as string;
  const proibidos = ["Rua do Segredo", "Portão azul", "Maria Sigilo", "81988887777", "endereco", "observacoes", "cliente"];
  const semVazamento = (body: unknown, onde: string) => {
    const texto = JSON.stringify(body);
    for (const p of proibidos) assert.ok(!texto.includes(p), `${onde}: vazou ${p}`);
  };
  semVazamento(criado.body, "criação");

  // Só o telefone não lista nada.
  const soTelefone = await req("GET", `/api/public/minhas-solicitacoes${qs}&telefone=81988887777`);
  assert.equal(soTelefone.status, 400);
  semVazamento(soTelefone.body, "só telefone");
  const outroTelefone = await req("GET", `/api/public/minhas-solicitacoes${qs}&telefone=81911112222&codigo=${codigo}`);
  assert.equal(outroTelefone.status, 404);
  const meus = await req("GET", `/api/public/minhas-solicitacoes${qs}&telefone=81988887777&codigo=${codigo}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.solicitacoes.length, 1);
  assert.equal(meus.body.solicitacoes[0].identifier, codigo);
  semVazamento(meus.body, "consulta");

  // Cancelar exige o telefone certo junto com o código.
  const cancelaErrado = await req("POST", `/api/public/solicitacoes/${codigo}/cancelar${qs}`, { telefone: "81911112222" });
  assert.equal(cancelaErrado.status, 404);

  // Um pedido público com o telefone do cliente não troca o endereço da ficha dele.
  const outro = await req("POST", `/api/public/solicitacoes${qs}`, pedido(servico, {
    nome: "Golpista", endereco: "Rua Falsa, 1, Bairro Errado", hora: "11:00",
  }));
  assert.equal(outro.status, 201, JSON.stringify(outro.body));
  const ficha = sqlite.prepare("SELECT name, endereco FROM clientes WHERE tenant_id = ? AND phone = '81988887777'").get(empresa.tenant) as { name: string; endereco: string };
  assert.equal(ficha.name, "Maria Sigilo");
  assert.equal(ficha.endereco, "Rua do Segredo, 77, Casa Amarela, Recife");

  // Nenhuma rota pública devolve o endereço.
  for (const path of ["/api/public/loja", "/api/public/servicos", "/api/public/prestadores", "/api/public/tenant", "/api/public/auth-config"]) {
    const r = await req("GET", `${path}${qs}`);
    assert.ok(!JSON.stringify(r.body).includes("Rua do Segredo"), `${path} vazou o endereço`);
  }
});

test("pix: empresa cadastrada nunca usa o Pix do Worker; usa o dela", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const empresa = await criarEmpresa(req, "Empresa Pix");
  const qs = `?tenant=${empresa.tenant}`;
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, empresa.auth)).status, 200);
  const { servico } = await primeiros(req, empresa.tenant);
  const aprovar = async (hora: string, telefone: string) => {
    const sol = await req("POST", `/api/public/solicitacoes${qs}`, pedido(servico, { hora, telefone }));
    assert.equal(sol.status, 201, JSON.stringify(sol.body));
    const orc = await req("POST", `/api/owner/solicitacoes/${sol.body.solicitacao.id}/orcamento`, { descricao: "Serviço", valor: 100 }, empresa.auth);
    assert.equal(orc.status, 200, JSON.stringify(orc.body));
    return req("POST", `/api/public/solicitacoes/${sol.body.identifier}/aprovar${qs}`, { telefone });
  };
  const semPix = await aprovar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 200, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja${qs}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, empresa.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dono@empresapix.com", pix_nome: "Empresa Pix", pix_cidade: "RECIFE" }, empresa.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await aprovar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 200);
  assert.ok(String(comPix.body.pix_payload).includes("dono@empresapix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
});

test("identificador: pedidos ao mesmo tempo na mesma empresa não repetem o SOL-N", async () => {
  const { req } = setup();
  const empresa = await criarEmpresa(req, "Empresa Corrida");
  const outra = await criarEmpresa(req, "Empresa Corrida Dois");
  const { servico } = await primeiros(req, empresa.tenant);
  const { servico: servicoOutra } = await primeiros(req, outra.tenant);
  const pedidos = [0, 1, 2, 3, 4, 5].map((i) => {
    const loja = i % 2 === 0 ? empresa : outra;
    return req("POST", `/api/public/solicitacoes?tenant=${loja.tenant}`, pedido(loja === empresa ? servico : servicoOutra, {
      telefone: `(81) 96666-000${i}`, hora: `${String(8 + i).padStart(2, "0")}:00`,
    }));
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const empresa = await criarEmpresa(req, "Empresa Plano");
  for (const acao of ["pago", "mes_avulso", "usuario_extra"]) {
    const dono = await req("POST", "/api/owner/plano", { acao }, empresa.auth);
    assert.equal(dono.status, 403, acao);
  }
  assert.equal((await req("GET", "/api/owner/plano", undefined, empresa.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const inexistente = await req("POST", "/api/suporte/plano?tenant=nao-existe", { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(inexistente.status, 404);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, empresa.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const empresa = await criarEmpresa(req, "Empresa Endereço");
  const { servico } = await primeiros(req, empresa.tenant);
  const sol = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico));
  assert.equal(sol.status, 201);
  const orc = await req("POST", `/api/owner/solicitacoes/${sol.body.solicitacao.id}/orcamento`, { descricao: "Serviço", valor: 100 }, empresa.auth);
  assert.equal(orc.status, 200);
  // Linha solta de plano grátis no endereço novo (as visitas antigas à vitrine
  // criavam): a troca apaga só ela e não quebra.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-novo', 'gratis')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, empresa.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "uso_registro", "solicitacoes", "owner_auth", "configuracoes"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(empresa.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT orcamentos FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { orcamentos: number };
  assert.equal(uso.orcamentos, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/owner/solicitacoes", undefined, novoAuth)).body.solicitacoes.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarEmpresa(req, "Empresa Paga");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});
