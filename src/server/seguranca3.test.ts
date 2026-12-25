import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { nextWeekday } from "./test-helpers.ts";

// Rodada 3 (segunda revisão independente): Google plantado, PIN novo de 6 a 8
// dígitos e só com a senha do dono, piloto só pelo suporte, código público com
// final aleatório, endereço antigo reservado, troca de endereço atômica e
// equipe que não expulsa o dono. Cada chamada leva só os headers que o teste passa.

const SUPORTE = "segredo-do-suporte-bem-comprido-123";

function setup(envExtra: Record<string, unknown> = {}, intercalar = false) {
  const { db: base, sqlite } = makeTestDb();
  // `intercalar`: cada consulta espera uma volta do event loop, como no D1 de
  // verdade (rede), para dois pedidos ao mesmo tempo se misturarem.
  const volta = () => new Promise((r) => setImmediate(r));
  const db = intercalar ? {
    all: async (sql: string, p?: unknown[]) => { await volta(); return base.all(sql, p); },
    get: async (sql: string, p?: unknown[]) => { await volta(); return base.get(sql, p); },
    run: async (sql: string, p?: unknown[]) => { await volta(); return base.run(sql, p); },
    exec: async (sql: string) => { await volta(); return base.exec(sql); },
  } : base;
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
type Sqlite = ReturnType<typeof setup>["sqlite"];

let contas = 0;
async function criarEmpresa(req: Req, nome: string) {
  const n = ++contas;
  const email = `r3dono${n}@empresa.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_empresa: nome }, { "cf-connecting-ip": `192.0.2.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, token: r.body.token as string, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

const conta = (sqlite: Sqlite, tabela: string, tenant: string) =>
  (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;

function pedido(servico: number, over: Record<string, unknown> = {}) {
  return {
    servico_id: servico, prestador_id: 0, nome: "Cliente Público", telefone: "(81) 98888-1234",
    endereco: "Rua do Teste, 10, Boa Vista, Recife", data: nextWeekday(), hora: "09:00", ...over,
  };
}

let ips = 0;
const ipNovo = () => ({ "cf-connecting-ip": `198.51.100.${++ips}` });

test("google: id plantado na conta de outra pessoa não abre a conta (e-mail diferente → 409)", async (t) => {
  const original = globalThis.fetch;
  let doGoogle = { email: "", sub: "" };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: doGoogle.email, sub: doGoogle.sub, name: "Alguém",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarEmpresa(req, "Empresa Vítima");
  // O código antigo gravava o sub de um token sem assinatura em qualquer conta.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  doGoogle = { email: "atacante@gmail.com", sub: "sub-do-atacante" };
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  // O dono de verdade, com o Google ligado e o mesmo e-mail, entra.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-vitima' WHERE email = ?").run(vitima.email);
  doGoogle = { email: vitima.email.toUpperCase(), sub: "sub-da-vitima" };
  const dono = await req("POST", "/api/auth/google", { id_token: "token-da-vitima" });
  assert.equal(dono.status, 200, JSON.stringify(dono.body));
  assert.equal(dono.body.tenant, vitima.tenant);
});

test("piloto: sem o segredo do suporte o setup anônimo dá 404, mesmo com o banco vazio", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  const anonimo = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(anonimo.status, 404);
  assert.equal(conta(sqlite, "owner_auth", "default"), 0);
  // Com outra empresa já cadastrada, o suporte ainda cria o PIN do piloto (antes ficava sem acesso).
  await criarEmpresa(req, "Outra Empresa");
  const pelo = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE });
  assert.equal(pelo.status, 200, JSON.stringify(pelo.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" })).status, 200);
  // Nunca por cima de um PIN que existe.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "654321" }, { "x-facin-suporte": SUPORTE })).status, 409);
  // Empresa que não existe: 404 também para o suporte.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE, "x-facin-tenant": "nao-existe" })).status, 404);
});

test("PIN: equipe não cria nem troca o PIN do dono; a senha de quem é da equipe não serve", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  const empresa = await criarEmpresa(req, "Empresa PIN Equipe");
  await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "pago" }, { "x-facin-suporte": SUPORTE });
  const add = await req("POST", "/api/owner/usuarios", { email: "equipe@empresa.com", senha: "equipe123", nome: "Equipe", senha_dono: "senha123" }, empresa.auth);
  assert.equal(add.status, 201, JSON.stringify(add.body));
  const login = await req("POST", "/api/auth/login", { email: "equipe@empresa.com", senha: "equipe123" });
  const equipe = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": empresa.tenant };
  const criar = await req("POST", "/api/owner/setup", { pin: "777777", email: "equipe@empresa.com", senha: "equipe123" }, equipe);
  assert.equal(criar.status, 401, JSON.stringify(criar.body));
  const trocar = await req("POST", "/api/owner/pin", { pin_novo: "777777", email: "equipe@empresa.com", senha: "equipe123" }, equipe);
  assert.equal(trocar.status, 401);
  const pin = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(empresa.tenant) as { pin_hash: string };
  assert.equal(pin.pin_hash, "");
});

test("equipe: conta plantada não põe ninguém, não tira o dono e o dono a tira com a senha", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  const empresa = await criarEmpresa(req, "Empresa Plantada");
  await req("POST", `/api/suporte/plano?tenant=${empresa.tenant}`, { acao: "pago" }, { "x-facin-suporte": SUPORTE });
  // Alguém com um token (ex.: entrou por um PIN plantado) tenta criar conta sem a senha do dono.
  const semSenha = await req("POST", "/api/owner/usuarios", { email: "invasor@x.com", senha: "invasor1", nome: "Invasor" }, empresa.auth);
  assert.equal(semSenha.status, 401);
  assert.equal(conta(sqlite, "tenant_contas", empresa.tenant), 1);
  // Conta plantada antes da correção (ex.: pelo PIN antigo).
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, 'invasor@x.com', 'Invasor', ?, '')").run(empresa.tenant, await hashPin("invasor1"));
  const login = await req("POST", "/api/auth/login", { email: "invasor@x.com", senha: "invasor1" });
  const invasor = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": empresa.tenant };
  const donoId = (sqlite.prepare("SELECT id FROM tenant_contas WHERE email = ?").get(empresa.email) as { id: number }).id;
  const expulsa = await req("DELETE", `/api/owner/usuarios/${donoId}`, { senha_dono: "invasor1" }, invasor);
  assert.equal(expulsa.status, 400, JSON.stringify(expulsa.body));
  assert.equal(conta(sqlite, "tenant_contas", empresa.tenant), 2);
  const lista = await req("GET", "/api/owner/usuarios", undefined, invasor);
  assert.equal(lista.body.usuarios.find((u: any) => u.dono)?.email, empresa.email);
  const invasorId = (sqlite.prepare("SELECT id FROM tenant_contas WHERE email = 'invasor@x.com'").get() as { id: number }).id;
  const doDonoAuth = { authorization: `Bearer ${(await req("POST", "/api/auth/login", { email: empresa.email, senha: "senha123" })).body.token}`, "x-facin-tenant": empresa.tenant };
  const tira = await req("DELETE", `/api/owner/usuarios/${invasorId}`, { senha_dono: "senha123" }, doDonoAuth);
  assert.equal(tira.status, 200, JSON.stringify(tira.body));
  assert.equal((await req("GET", "/api/owner/clientes", undefined, invasor)).status, 401);
});

test("código público: com o telefone e um código próprio, adivinhar o do vizinho não acha nada", async () => {
  const { req, sqlite } = setup();
  const empresa = await criarEmpresa(req, "Empresa Códigos");
  const servico = (await req("GET", `/api/public/servicos?tenant=${empresa.tenant}`)).body.servicos[0].id as number;
  const telefone = "81977001122";
  const meu = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico, { telefone, hora: "09:00" }), ipNovo());
  assert.equal(meu.status, 201);
  const vizinho = await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico, { telefone, hora: "10:00" }), ipNovo());
  assert.equal(vizinho.status, 201);
  const meuCodigo = meu.body.identifier as string;
  const codigoVizinho = vizinho.body.identifier as string;
  assert.match(meuCodigo, /^SOL-\d+-[A-HJKMNP-Z2-9]{7}$/);
  const [, n, sufixo] = meuCodigo.split("-");
  const proximo = Number(n) + 1;
  const chutes = [`SOL-${proximo}`, `SOL-${proximo}-${sufixo}`, `SOL-${proximo}-AAAAAAA`, `SOL-${proximo}-2222222`];
  for (const codigo of chutes) {
    const r = await req("GET", `/api/public/minhas-solicitacoes?tenant=${empresa.tenant}&codigo=${codigo}&telefone=${telefone}`, undefined, ipNovo());
    assert.equal(r.status, 404, codigo);
    const c = await req("POST", `/api/public/solicitacoes/${codigo}/cancelar?tenant=${empresa.tenant}`, { telefone }, ipNovo());
    assert.equal(c.status, 404, codigo);
  }
  const st = sqlite.prepare("SELECT status FROM solicitacoes WHERE identifier = ?").get(codigoVizinho) as { status: string };
  assert.equal(st.status, "solicitado");
  // O próprio código continua abrindo.
  const meuPedido = await req("GET", `/api/public/minhas-solicitacoes?tenant=${empresa.tenant}&codigo=${meuCodigo}&telefone=${telefone}`, undefined, ipNovo());
  assert.equal(meuPedido.status, 200);
  // Código antigo (só o número): a rota pública manda falar com a empresa; o painel vê.
  sqlite.prepare("UPDATE solicitacoes SET identifier = 'SOL-5' WHERE identifier = ?").run(codigoVizinho);
  const antigo = await req("GET", `/api/public/minhas-solicitacoes?tenant=${empresa.tenant}&codigo=SOL-5&telefone=${telefone}`, undefined, ipNovo());
  assert.equal(antigo.status, 404);
  assert.match(String(antigo.body.error), /antigo.*empresa/i);
  const painel = await req("GET", `/api/owner/solicitacoes`, undefined, empresa.auth);
  assert.ok(painel.body.solicitacoes.some((s: any) => s.identifier === "SOL-5"));
});

test("endereço antigo: fica reservado depois da troca e a vitrine nele dá 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const empresa = await criarEmpresa(req, "Reparos Antigos");
  const antigo = empresa.tenant;
  const troca = await req("POST", "/api/auth/slug", { slug: "reparos-novos" }, empresa.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Vitrine e pedido no endereço antigo: 404, com o endereço novo, sem linha nova.
  const loja = await req("GET", `/api/public/loja?tenant=${antigo}`);
  assert.equal(loja.status, 404);
  assert.equal(loja.body.endereco_novo, "reparos-novos");
  const ped = await req("POST", `/api/public/solicitacoes?tenant=${antigo}`, pedido(1), ipNovo());
  assert.equal(ped.status, 404);
  for (const tabela of ["clientes", "solicitacoes", "tenant_plano", "owner_auth", "tenants"]) {
    assert.equal(conta(sqlite, tabela, antigo), 0, tabela);
  }
  // Cadastro com o mesmo nome não recebe o endereço antigo.
  const outro = await criarEmpresa(req, "Reparos Antigos");
  assert.notEqual(outro.tenant, antigo);
  // Outra empresa não troca para ele.
  const toma = await req("POST", "/api/auth/slug", { slug: antigo }, outro.auth);
  assert.equal(toma.status, 409, JSON.stringify(toma.body));
});

test("troca de endereço: duas ao mesmo tempo, só uma passa e a empresa não se parte", async () => {
  const { req, sqlite } = setup({}, true);
  const empresa = await criarEmpresa(req, "Empresa Corrida");
  const servico = (await req("GET", `/api/public/servicos?tenant=${empresa.tenant}`)).body.servicos[0].id as number;
  await req("POST", `/api/public/solicitacoes?tenant=${empresa.tenant}`, pedido(servico), ipNovo());
  const [a, b] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "corrida-a" }, empresa.auth),
    req("POST", "/api/auth/slug", { slug: "corrida-b" }, empresa.auth),
  ]);
  const ok = [a, b].filter((r) => r.status === 200);
  assert.equal(ok.length, 1, `${a.status} ${b.status}`);
  const destino = ok[0].body.tenant as string;
  const perdedor = destino === "corrida-a" ? "corrida-b" : "corrida-a";
  for (const tabela of ["tenants", "tenant_contas", "owner_auth", "servicos", "solicitacoes", "clientes"]) {
    assert.equal(conta(sqlite, tabela, perdedor), 0, `${tabela} foi para ${perdedor}`);
    assert.equal(conta(sqlite, tabela, empresa.tenant), 0, `${tabela} ficou em ${empresa.tenant}`);
    assert.ok(conta(sqlite, tabela, destino) > 0, `${tabela} não foi para ${destino}`);
  }
});

test("troca de senha: errar a senha atual não trava o login por senha de outra empresa", async () => {
  const { req } = setup();
  const vitima = await criarEmpresa(req, "Empresa Login Livre");
  const outra = await criarEmpresa(req, "Empresa Que Tenta");
  for (let i = 0; i < 8; i++) {
    await req("POST", "/api/auth/senha", { email: vitima.email, senha_atual: "errada1", senha_nova: "nova12345" }, { ...outra.auth, ...ipNovo() });
  }
  const login = await req("POST", "/api/auth/login", { email: vitima.email, senha: "senha123" }, ipNovo());
  assert.equal(login.status, 200, JSON.stringify(login.body));
});
