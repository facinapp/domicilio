import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { nextWeekday } from "./test-helpers.ts";

// Rodada 2 (revisão independente): empresa antiga sem linha em `tenants`,
// limite atômico, rotas públicas com limite, Google por e-mail, troca de
// senha/PIN derrubando tokens, equipe e plano que volta ao grátis sozinho.
// Como em seguranca.test.ts, cada chamada leva só os headers que o teste passa.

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
  const email = `r2dono${n}@empresa.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_empresa: nome,
  }, { "cf-connecting-ip": `192.0.2.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, token: r.body.token as string, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

/** Empresa antiga do setup de PIN: owner_auth e clientes, sem linha em `tenants`. */
function criarOrfa(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string, comAcesso = true) {
  if (comAcesso) {
    sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-antigo', 'segredo-da-orfa')").run(tenant);
  }
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone, endereco) VALUES (?, 'Cliente Antiga', '81977776666', 'Rua Antiga, 1, Centro')").run(tenant);
}

const conta = (sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, tenant: string) =>
  (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;

function pedido(servico: number, over: Record<string, unknown> = {}) {
  return {
    servico_id: servico, prestador_id: 0, nome: "Cliente Público", telefone: "(81) 98888-1234",
    endereco: "Rua do Teste, 10, Boa Vista, Recife", data: nextWeekday(), hora: "09:00", ...over,
  };
}

test("B1: troca de endereço para uma empresa antiga sem `tenants` dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  criarOrfa(sqlite, "loja-antiga");
  const atacante = await criarEmpresa(req, "Empresa Nova");
  const troca = await req("POST", "/api/auth/slug", { slug: "loja-antiga" }, atacante.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(conta(sqlite, "clientes", "loja-antiga"), 1, "os clientes da loja antiga foram apagados");
  const acesso = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'loja-antiga'").get() as { jwt_secret: string };
  assert.equal(acesso.jwt_secret, "segredo-da-orfa", "o acesso da loja antiga foi trocado");
  // Só clientes, sem acesso: também em uso.
  criarOrfa(sqlite, "so-clientes", false);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-clientes" }, atacante.auth)).status, 409);
  assert.equal(conta(sqlite, "clientes", "so-clientes"), 1);
  // A troca recusada não gastou a única troca.
  assert.equal((await req("POST", "/api/auth/slug", { slug: "endereco-livre" }, atacante.auth)).status, 200);
});

test("B1: cadastro com o nome de uma empresa antiga não recebe o endereço nem os dados dela", async () => {
  const { req, sqlite } = setup();
  criarOrfa(sqlite, "reparos-silva", false);
  const nova = await criarEmpresa(req, "Reparos Silva");
  assert.notEqual(nova.tenant, "reparos-silva");
  assert.equal(conta(sqlite, "owner_auth", "reparos-silva"), 0, "o cadastro criou acesso para a empresa antiga");
  const alheio = await req("GET", "/api/owner/clientes", undefined, { authorization: `Bearer ${nova.token}`, "x-facin-tenant": "reparos-silva" });
  assert.equal(alheio.status, 401);
  // Com acesso antigo, o cadastro também não reaproveita o segredo dela.
  criarOrfa(sqlite, "eletrica-lima");
  const outra = await criarEmpresa(req, "Elétrica Lima");
  assert.notEqual(outra.tenant, "eletrica-lima");
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(outra.tenant) as { jwt_secret: string };
  assert.notEqual(segredo.jwt_secret, "segredo-da-orfa");
});

test("migração 0002: empresa antiga ganha linha em `tenants`; o piloto não", () => {
  const { sqlite } = makeTestDb();
  criarOrfa(sqlite, "loja-antiga");
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES ('loja-antiga', 'Loja Antiga')").run();
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 's')").run();
  const here = dirname(fileURLToPath(import.meta.url));
  const migracao = readFileSync(join(here, "..", "..", "migrations", "0002_seguranca.sql"), "utf-8");
  const inserts = migracao.split("\n").filter((l) => l.startsWith("INSERT"));
  assert.equal(inserts.length, 1);
  sqlite.exec(inserts[0]);
  sqlite.exec(inserts[0]); // de novo não duplica
  const linha = sqlite.prepare("SELECT nome FROM tenants WHERE tenant_id = 'loja-antiga'").get() as { nome: string };
  assert.equal(linha.nome, "Loja Antiga");
  assert.equal(conta(sqlite, "tenants", "default"), 0);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 passam do limite", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte-bem-comprido-123" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "segredo-do-suporte-bem-comprido-123" })).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(100000 + i) }, { "cf-connecting-ip": `198.18.0.${i}` })));
  const passaram = rajada.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} tentativas passaram do limite`);
});

test("público: empresa inexistente dá 404 e não cria linha; pedido e consulta têm limite por IP", async () => {
  const { req, sqlite } = setup();
  for (const rota of ["/api/public/loja", "/api/public/servicos", "/api/public/solicitacoes"]) {
    const r = rota.endsWith("solicitacoes")
      ? await req("POST", `${rota}?tenant=nao-existe`, pedido(1))
      : await req("GET", `${rota}?tenant=nao-existe`);
    assert.equal(r.status, 404, rota);
  }
  assert.equal(conta(sqlite, "tenant_plano", "nao-existe"), 0);
  assert.equal(conta(sqlite, "clientes", "nao-existe"), 0);

  const empresa = await criarEmpresa(req, "Empresa Pública");
  const servico = (await req("GET", `/api/public/servicos?tenant=${empresa.tenant}`)).body.servicos[0].id as number;
  const ip = { "cf-connecting-ip": "203.0.113.77" };
  // Erro de formulário não gasta o limite (LIMITE_PUBLICO: 30 por hora).
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico, { telefone: "123" }), ip);
    assert.equal(r.status, 400);
  }
  const status: number[] = [];
  for (let i = 0; i < 31; i++) {
    const r = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`,
      pedido(servico, { telefone: `8199000${String(1000 + i)}`, hora: `${String(8 + (i % 9)).padStart(2, "0")}:00` }), ip);
    status.push(r.status);
  }
  assert.deepEqual(status.slice(0, 30), Array(30).fill(201));
  assert.equal(status[30], 429);
  // Outro IP segue pedindo: não há teto da loja que um estranho possa travar.
  const outro = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico, { telefone: "81990009999", hora: "15:00" }), { "cf-connecting-ip": "203.0.113.78" });
  assert.equal(outro.status, 201);

  // Testar códigos com o telefone de alguém: LIMITE_CONSULTA (20 em 15 min) por IP em cada empresa.
  const tentativas: number[] = [];
  for (let n = 1; n <= 21; n++) {
    const r = await req("GET", `/api/public/minhas-solicitacoes?tenant=${empresa.tenant}&codigo=SOL-${n}-AAAAAAA&telefone=81999998888`, undefined, { "cf-connecting-ip": "203.0.113.90" });
    tentativas.push(r.status);
  }
  assert.deepEqual(tentativas.slice(0, 20), Array(20).fill(404));
  assert.equal(tentativas[20], 429);
  const cancelar = await req("POST", `/api/public/solicitacoes/SOL-1-AAAAAAA/cancelar?tenant=${empresa.tenant}`, { telefone: "81999998888" }, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(cancelar.status, 429);
  // A chave é por empresa: o mesmo IP consulta em outra empresa (antes era global).
  const outraEmpresa = await criarEmpresa(req, "Outra Pública");
  const emOutra = await req("GET", `/api/public/minhas-solicitacoes?tenant=${outraEmpresa.tenant}&codigo=SOL-1-AAAAAAA&telefone=81999998888`, undefined, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(emOutra.status, 404);
});

test("google: e-mail que já tem conta com senha não é ligado nem aberto pelo Google", async (t) => {
  const original = globalThis.fetch;
  let emailDoGoogle = "";
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: emailDoGoogle, sub: `sub-${emailDoGoogle}`, name: "Vítima",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // O atacante cadastra o e-mail da vítima com uma senha dele.
  const armadilha = await criarEmpresa(req, "Empresa Armadilha");
  emailDoGoogle = armadilha.email;
  const r = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  const row = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(armadilha.email) as { google_sub: string };
  assert.equal(row.google_sub, "", "o Google foi ligado à conta do atacante");
  // E-mail novo: cria a empresa; segunda entrada pelo mesmo Google entra nela.
  emailDoGoogle = "nova@gmail.com";
  const nova = await req("POST", "/api/auth/google", { id_token: "token-do-google" }, { "cf-connecting-ip": "192.0.2.200" });
  assert.equal(nova.status, 201, JSON.stringify(nova.body));
  const deNovo = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(deNovo.status, 200);
  assert.equal(deNovo.body.tenant, nova.body.tenant);
});

test("senha e PIN: trocar derruba os tokens antigos; token sozinho não troca PIN existente", async () => {
  const { req } = setup();
  const empresa = await criarEmpresa(req, "Empresa Tokens");
  const antigo = empresa.auth;
  // Cria o PIN com o token E a senha da conta do dono (não havia PIN).
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135791" }, antigo)).status, 401, "token sozinho criou PIN");
  const criado = await req("POST", "/api/owner/setup", { pin: "135791", senha: "senha123" }, antigo);
  assert.equal(criado.status, 200, JSON.stringify(criado.body));
  assert.equal((await req("GET", "/api/owner/clientes", undefined, antigo)).status, 401, "token antigo vale depois de criar o PIN");
  const comPin = { authorization: `Bearer ${criado.body.token}`, "x-facin-tenant": empresa.tenant };
  // Token sozinho não troca o PIN existente.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999", senha: "senha123" }, comPin)).status, 409);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "999999" }, comPin)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "999999", pin_atual: "000000" }, comPin)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "8642", senha: "senha123" }, comPin)).status, 400, "PIN novo de 4 dígitos");
  // Com a senha da conta (o dono que não sabe o PIN plantado por outra pessoa).
  const troca = await req("POST", "/api/owner/pin", { pin_novo: "864213", email: empresa.email, senha: "senha123" }, comPin);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.equal((await req("GET", "/api/owner/clientes", undefined, comPin)).status, 401, "token antigo vale depois da troca do PIN");
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": empresa.tenant };
  assert.equal((await req("GET", "/api/owner/clientes", undefined, novo)).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "135791" }, { "x-facin-tenant": empresa.tenant })).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "864213" }, { "x-facin-tenant": empresa.tenant })).status, 200);
  // Senha: exige a atual; depois da troca o token anterior cai.
  assert.equal((await req("POST", "/api/auth/senha", { email: empresa.email, senha_atual: "errada1", senha_nova: "nova12345" }, novo)).status, 401);
  const senha = await req("POST", "/api/auth/senha", { email: empresa.email, senha_atual: "senha123", senha_nova: "nova12345" }, novo);
  assert.equal(senha.status, 200, JSON.stringify(senha.body));
  assert.equal((await req("GET", "/api/owner/clientes", undefined, novo)).status, 401, "token antigo vale depois da troca da senha");
  assert.equal((await req("POST", "/api/auth/login", { email: empresa.email, senha: "nova12345" })).status, 200);
});

test("equipe: o dono tira alguém e o token de quem saiu para de valer", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const empresa = await criarEmpresa(req, "Empresa Equipe");
  await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "usuario_extra" }, { "x-facin-suporte": "segredo-do-suporte" });
  const semSenha = await req("POST", "/api/owner/usuarios", { email: "ajudante@empresa.com", senha: "ajuda123", nome: "Ajudante" }, empresa.auth);
  assert.equal(semSenha.status, 401, "token sozinho pôs alguém na equipe");
  const novo = await req("POST", "/api/owner/usuarios", { email: "ajudante@empresa.com", senha: "ajuda123", nome: "Ajudante", senha_dono: "senha123" }, empresa.auth);
  assert.equal(novo.status, 201, JSON.stringify(novo.body));
  const login = await req("POST", "/api/auth/login", { email: "ajudante@empresa.com", senha: "ajuda123" });
  assert.equal(login.status, 200);
  const doAjudante = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": empresa.tenant };
  const id = (sqlite.prepare("SELECT id FROM tenant_contas WHERE email = 'ajudante@empresa.com'").get() as { id: number }).id;
  assert.equal((await req("DELETE", `/api/owner/usuarios/${id}`, undefined, empresa.auth)).status, 401);
  const tirar = await req("DELETE", `/api/owner/usuarios/${id}`, { senha_dono: "senha123" }, empresa.auth);
  assert.equal(tirar.status, 200, JSON.stringify(tirar.body));
  assert.equal((await req("GET", "/api/owner/clientes", undefined, doAjudante)).status, 401);
  assert.equal((await req("POST", "/api/auth/login", { email: "ajudante@empresa.com", senha: "ajuda123" })).status, 401);
  const dono = { authorization: `Bearer ${tirar.body.token}`, "x-facin-tenant": empresa.tenant };
  const unica = sqlite.prepare("SELECT id FROM tenant_contas WHERE tenant_id = ?").get(empresa.tenant) as { id: number };
  assert.equal((await req("DELETE", `/api/owner/usuarios/${unica.id}`, { senha_dono: "senha123" }, dono)).status, 400);
});

test("plano: pago do thelinkpays volta ao grátis sozinho; troca de endereço confere o pago lá antes", async (t) => {
  const original = globalThis.fetch;
  const pagos = new Set<string>();
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const account = url.searchParams.get("account") ?? "";
    return new Response(JSON.stringify(pagos.has(account)
      ? { account, plan: "paid", state: "ACTIVE", validUntil: null, limits: null }
      : { account, plan: "free", state: null, validUntil: null, limits: {} }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ THELINKPAYS_SECRET: `tlp_sk_rodada2_${Date.now()}`, THELINKPAYS_URL: "https://thelinkpays.test" });
  const empresa = await criarEmpresa(req, "Empresa Assinante");
  // Assinou e sincronizou uma vez; depois cancelou lá e nunca mais abriu a tela Plano.
  sqlite.prepare("INSERT OR REPLACE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'pago', 'thelinkpays')").run(empresa.tenant);
  await req("GET", "/api/owner/clientes", undefined, empresa.auth);
  const linha = sqlite.prepare("SELECT plano FROM tenant_plano WHERE tenant_id = ?").get(empresa.tenant) as { plano: string };
  assert.equal(linha.plano, "gratis");

  // Pagou no thelinkpays e não voltou ao painel: não troca o endereço.
  const outra = await criarEmpresa(req, "Empresa Que Pagou");
  pagos.add(outra.tenant);
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-pago" }, outra.auth);
  assert.equal(troca.status, 403, JSON.stringify(troca.body));
});

test("auth-config: Google só aparece com GOOGLE_CLIENT_ID", async () => {
  assert.equal((await setup().req("GET", "/api/public/auth-config")).body.google, false);
  assert.equal((await setup({ GOOGLE_CLIENT_ID: "x.apps.googleusercontent.com" }).req("GET", "/api/public/auth-config")).body.google, true);
});
