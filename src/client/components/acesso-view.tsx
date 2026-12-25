import { useState } from "preact/hooks";
import { api, getTenant, mensagemErro, setToken } from "../api";
import { useLoad } from "./use-load";

/**
 * Acesso da empresa, em Ajustes: criar, trocar ou tirar o PIN e trocar a
 * senha. Criar o PIN pede a senha da conta do dono; trocar ou tirar pede o
 * PIN atual ou a senha do dono. Cada troca devolve um token novo (os
 * antigos, de outros aparelhos, param de valer).
 */
export function AcessoView() {
  const status = useLoad(() => api<{ hasPin: boolean }>("GET", "/api/owner/status"), []);
  const [pinNovo, setPinNovo] = useState("");
  const [pinAtual, setPinAtual] = useState("");
  const [senhaDono, setSenhaDono] = useState("");
  const [email, setEmail] = useState("");
  const [senhaAtual, setSenhaAtual] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const temPin = status.data?.hasPin ?? false;

  async function enviar(fn: () => Promise<{ token?: string }>, ok: string) {
    setErro("");
    setMsg("");
    setBusy(true);
    try {
      const res = await fn();
      if (res.token) setToken(res.token, getTenant() ?? undefined);
      setMsg(ok);
      setPinNovo("");
      setPinAtual("");
      setSenhaDono("");
      setSenhaAtual("");
      setSenhaNova("");
      await status.reload();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  const salvarPin = (tirar: boolean) => enviar(
    () => temPin
      ? api("POST", "/api/owner/pin", { pin_novo: tirar ? "" : pinNovo, pin_atual: pinAtual, senha: senhaDono })
      : api("POST", "/api/owner/setup", { pin: pinNovo, senha: senhaDono }),
    tirar ? "PIN tirado. Os outros aparelhos precisam entrar de novo." : "PIN salvo. Os outros aparelhos precisam entrar de novo.",
  );

  const trocarSenha = () => enviar(
    () => api("POST", "/api/auth/senha", { email, senha_atual: senhaAtual, senha_nova: senhaNova }),
    "Senha trocada. Os outros aparelhos precisam entrar de novo.",
  );

  const soDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  return (
    <div class="stack">
      <h3 class="heading" style={{ margin: "8px 0 0" }}>Acesso</h3>
      {erro && <p class="pill pill-err">{erro}</p>}
      {msg && <p class="pill pill-ok">{msg}</p>}
      <div class="card stack" style={{ gap: 10 }}>
        <strong>PIN da empresa</strong>
        <p class="caption" style={{ margin: 0 }}>
          {temPin
            ? "Esta empresa tem PIN. Para trocar ou tirar, confirme com o PIN atual ou com a senha da conta do dono."
            : "Sem PIN. Para criar, use de 6 a 8 dígitos e confirme com a senha da conta do dono."}
        </p>
        <div>
          <label class="label" for="pin-novo">PIN novo (6 a 8 dígitos)</label>
          <input id="pin-novo" class="field font-mono" inputMode="numeric" autoComplete="off" maxLength={8} value={pinNovo}
            onInput={(e) => setPinNovo(soDigitos((e.target as HTMLInputElement).value))} />
        </div>
        {temPin && (
          <div>
            <label class="label" for="pin-atual">PIN atual</label>
            <input id="pin-atual" class="field font-mono" inputMode="numeric" autoComplete="off" maxLength={8} value={pinAtual}
              onInput={(e) => setPinAtual(soDigitos((e.target as HTMLInputElement).value))} />
          </div>
        )}
        <div>
          <label class="label" for="senha-dono">{temPin ? "Ou a senha da conta do dono" : "Senha da conta do dono"}</label>
          <input id="senha-dono" class="field" type="password" autoComplete="current-password" value={senhaDono}
            onInput={(e) => setSenhaDono((e.target as HTMLInputElement).value)} />
        </div>
        <button class="btn-primary" type="button" disabled={busy || pinNovo.length < 6} onClick={() => void salvarPin(false)}>
          {temPin ? "Trocar PIN" : "Criar PIN"}
        </button>
        {temPin && (
          <button class="text-btn" type="button" disabled={busy} onClick={() => void salvarPin(true)}>
            Tirar o PIN (entrar só pela conta)
          </button>
        )}
      </div>
      <div class="card stack" style={{ gap: 10 }}>
        <strong>Senha da conta</strong>
        <div>
          <label class="label" for="conta-email">E-mail da conta</label>
          <input id="conta-email" class="field" type="email" autoComplete="username" value={email}
            onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
        </div>
        <div>
          <label class="label" for="senha-atual">Senha atual</label>
          <input id="senha-atual" class="field" type="password" autoComplete="current-password" value={senhaAtual}
            onInput={(e) => setSenhaAtual((e.target as HTMLInputElement).value)} />
        </div>
        <div>
          <label class="label" for="senha-nova">Senha nova (pelo menos 6 caracteres)</label>
          <input id="senha-nova" class="field" type="password" autoComplete="new-password" value={senhaNova}
            onInput={(e) => setSenhaNova((e.target as HTMLInputElement).value)} />
        </div>
        <button class="btn-primary" type="button" disabled={busy || senhaNova.length < 6 || !senhaAtual} onClick={() => void trocarSenha()}>
          Trocar senha
        </button>
      </div>
    </div>
  );
}
