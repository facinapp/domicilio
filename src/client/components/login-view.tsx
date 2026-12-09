import { useState } from "preact/hooks";
import { api, setToken } from "../api";

export function LoginView(props: { hasPin: boolean; onDone: () => void }) {
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit() {
    setErro("");
    setLoading(true);
    try {
      if (!props.hasPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(res.token, res.tenant);
      props.onDone();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div class="app-shell fade-up" style={{ paddingTop: 48 }}>
      <p class="caption" style={{ fontWeight: 600, color: "#12663D" }}>facin.app</p>
      <h1 class="title" style={{ margin: "12px 0 8px" }}>
        {props.hasPin ? "Entrar no painel" : "Criar seu PIN"}
      </h1>
      <p class="body muted">
        {props.hasPin
          ? "Digite o PIN de 4 a 8 dígitos."
          : "Na primeira entrada, escolha um PIN. Guarde-o: só o hash fica salvo."}
      </p>
      {erro && <p class="pill pill-err" style={{ marginTop: 12 }}>{erro}</p>}
      <div style={{ marginTop: 20 }}>
        <label class="label" for="pin">PIN</label>
        <input id="pin" class="field font-mono" inputMode="numeric" maxLength={8} value={pin}
          onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))} />
      </div>
      <button class="btn-primary" style={{ marginTop: 16 }} type="button" disabled={loading || pin.length < 4} onClick={submit}>
        {loading ? "Aguarde…" : props.hasPin ? "Entrar" : "Criar PIN"}
      </button>
    </div>
  );
}
