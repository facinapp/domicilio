import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, setToken } from "../api";

type Modo = "conta" | "pin" | "cadastro" | "recuperar";

export function LoginView(props: { hasPin: boolean; shopName: string; podeVoltar?: boolean; onDone: () => void }) {
  const [modo, setModo] = useState<Modo>("conta");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nome, setNome] = useState("");
  const [pin, setPin] = useState("");
  const [criarPin, setCriarPin] = useState(!props.hasPin);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => { setCriarPin(!props.hasPin); }, [props.hasPin]);

  async function entrarConta() {
    setErro("");
    setLoading(true);
    try {
      const res = await api<{ token: string; tenant: string }>("POST", "/api/auth/login", { email, senha });
      setToken(res.token, res.tenant);
      props.onDone();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setLoading(false);
    }
  }

  async function criarConta() {
    setErro("");
    setLoading(true);
    try {
      const res = await api<{ token: string; tenant: string }>("POST", "/api/auth/cadastro", {
        email, senha, nome_empresa: nome,
      });
      setToken(res.token, res.tenant);
      props.onDone();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setLoading(false);
    }
  }

  async function entrarPin() {
    setErro("");
    setLoading(true);
    try {
      if (criarPin) await api("POST", "/api/owner/setup", { pin });
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(res.token, res.tenant);
      props.onDone();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div class="app-shell login-shell">
      <header class="login-hero fade-up">
        <p class="eyebrow">facin.app</p>
        <p class="product-name">Domicílio</p>
        <h1 class="display" style={{ margin: "8px 0 0" }}>{props.shopName || "Sua empresa"}</h1>
        <p class="body muted" style={{ margin: "10px 0 0" }}>
          Pedidos, orçamentos e visitas na casa do cliente.
        </p>
      </header>

      <div class="seg" role="tablist" aria-label="Como entrar">
        <button type="button" role="tab" aria-selected={modo === "conta"} class={modo === "conta" ? "seg-on" : ""} onClick={() => { setModo("conta"); setErro(""); }}>
          Conta
        </button>
        <button type="button" role="tab" aria-selected={modo === "pin"} class={modo === "pin" ? "seg-on" : ""} onClick={() => { setModo("pin"); setErro(""); }}>
          PIN
        </button>
      </div>

      {erro && <p class="pill pill-err" style={{ marginTop: 14 }}>{erro}</p>}

      {modo === "conta" && (
        <form class="stack fade-up" style={{ marginTop: 18 }} onSubmit={(e) => { e.preventDefault(); void entrarConta(); }}>
          <p class="caption" style={{ margin: 0 }}>E-mail e senha da empresa.</p>
          <div>
            <label class="label" for="email">E-mail</label>
            <input id="email" class="field" type="email" autoComplete="username" value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="senha">Senha</label>
            <input id="senha" class="field" type="password" autoComplete="current-password" value={senha}
              onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          </div>
          <button class="btn-primary" type="submit" disabled={loading || !email.includes("@") || senha.length < 6}>
            {loading ? "Entrando…" : "Entrar"}
          </button>
          <button class="text-btn" type="button" onClick={() => { setModo("recuperar"); setErro(""); }}>
            Esqueci a senha
          </button>
          <button class="btn-secondary" type="button" onClick={() => { setModo("cadastro"); setErro(""); }}>
            Criar conta da empresa
          </button>
        </form>
      )}

      {modo === "pin" && (
        <form class="stack fade-up" style={{ marginTop: 18 }} onSubmit={(e) => { e.preventDefault(); void entrarPin(); }}>
          <p class="caption" style={{ margin: 0 }}>
            {criarPin
              ? "Primeira vez neste aparelho: escolha um PIN de 4 a 8 dígitos."
              : "PIN de 4 a 8 dígitos da empresa."}
          </p>
          <div>
            <label class="label" for="pin">PIN</label>
            <input id="pin" class="field font-mono" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin}
              onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))} />
          </div>
          {!props.hasPin && (
            <button class="text-btn" type="button" onClick={() => setCriarPin((v) => !v)}>
              {criarPin ? "Já tenho um PIN" : "Ainda não tenho PIN"}
            </button>
          )}
          <button class="btn-primary" type="submit" disabled={loading || pin.length < 4}>
            {loading ? "Entrando…" : criarPin ? "Criar PIN e entrar" : "Entrar com o PIN"}
          </button>
        </form>
      )}

      {modo === "cadastro" && (
        <form class="stack fade-up" style={{ marginTop: 18 }} onSubmit={(e) => { e.preventDefault(); void criarConta(); }}>
          <p class="caption" style={{ margin: 0 }}>A conta é da empresa. O nome aparece para os clientes.</p>
          <div>
            <label class="label" for="empresa">Nome da empresa</label>
            <input id="empresa" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="email-novo">E-mail</label>
            <input id="email-novo" class="field" type="email" autoComplete="username" value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="senha-nova">Senha</label>
            <input id="senha-nova" class="field" type="password" autoComplete="new-password" value={senha}
              onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          </div>
          <button class="btn-primary" type="submit" disabled={loading || nome.trim().length < 2 || !email.includes("@") || senha.length < 6}>
            {loading ? "Criando…" : "Criar conta"}
          </button>
          <button class="text-btn" type="button" onClick={() => setModo("conta")}>Já tenho conta</button>
        </form>
      )}

      {props.podeVoltar && (
        <button class="text-btn" type="button" style={{ marginTop: 8 }} onClick={props.onDone}>
          Voltar para o dia
        </button>
      )}

      {modo === "recuperar" && (
        <section class="stack fade-up" style={{ marginTop: 18 }}>
          <h2 class="heading" style={{ margin: 0 }}>Esqueci a senha</h2>
          <p class="body muted" style={{ margin: 0 }}>
            A senha da conta não volta por e-mail. O PIN da empresa abre o mesmo lugar.
            Entre com o PIN e, em Ajustes, confira o nome e o telefone da empresa.
          </p>
          <button class="btn-primary" type="button" onClick={() => setModo("pin")}>Entrar com o PIN</button>
          <button class="text-btn" type="button" onClick={() => setModo("conta")}>Voltar para a conta</button>
        </section>
      )}
    </div>
  );
}
