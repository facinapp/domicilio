import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type Prestador } from "../api";
import type { Ir } from "../nav";
import { Back, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function PrestadorForm(props: { id: number | "nova"; ir: Ir }) {
  const novo = props.id === "nova";
  const load = useLoad(async () => {
    if (novo) return null;
    const res = await api<{ prestadores: Prestador[] }>("GET", "/api/owner/prestadores");
    return res.prestadores.find((p) => p.id === props.id) ?? null;
  }, [props.id]);
  const [nome, setNome] = useState("");
  const [titulo, setTitulo] = useState("");
  const [email, setEmail] = useState("");
  const [comissao, setComissao] = useState("0");
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    const p = load.data;
    if (!p) return;
    setNome(p.name);
    setTitulo(p.title ?? "");
    setEmail(p.email ?? "");
    setComissao(String(p.comissao_percent ?? 0));
  }, [load.data]);

  async function salvar() {
    setErro("");
    setMsg("");
    setBusy(true);
    const body = { name: nome.trim(), title: titulo.trim(), email: email.trim(), comissao_percent: Number(comissao) };
    try {
      if (novo) {
        const res = await api<{ id: number }>("POST", "/api/owner/prestadores", body);
        props.ir({ nome: "prestador", id: res.id });
      } else {
        await api("PUT", `/api/owner/prestadores/${props.id}`, body);
        setMsg("Prestador salvo.");
      }
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  async function apagar() {
    setBusy(true);
    try {
      await api("DELETE", `/api/owner/prestadores/${props.id}`);
      props.ir({ nome: "prestadores" });
    } catch (e) {
      setErro(mensagemErro(e));
      setBusy(false);
    }
  }

  const sumiu = !novo && !load.loading && !load.erro && load.data === null;

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "prestadores" })} label="Prestadores" />
      <h2 class="title" style={{ margin: 0 }}>{novo ? "Novo prestador" : "Prestador"}</h2>
      <ScreenBody loading={load.loading} erro={load.erro || (sumiu ? "Prestador não encontrado." : "")} onRetry={load.reload}>
        <div class="stack">
          {erro && <p class="pill pill-err">{erro}</p>}
          {msg && <p class="pill pill-ok">{msg}</p>}
          <div>
            <label class="label" for="nome">Nome</label>
            <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="esp">Especialidade</label>
            <input id="esp" class="field" placeholder="Encanador, diarista, pintor" value={titulo}
              onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="email">E-mail</label>
            <input id="email" class="field" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="com">Comissão (%)</label>
            <input id="com" class="field font-mono" inputMode="decimal" value={comissao}
              onInput={(e) => setComissao((e.target as HTMLInputElement).value)} />
          </div>
          <button class="btn-primary" type="button" disabled={busy || nome.trim().length < 2} onClick={() => void salvar()}>
            {busy ? "Salvando…" : "Salvar prestador"}
          </button>
          {!novo && !confirmar && <button class="btn-secondary" type="button" onClick={() => setConfirmar(true)}>Apagar prestador</button>}
          {!novo && confirmar && <button class="btn-danger" type="button" disabled={busy} onClick={() => void apagar()}>Apagar de verdade</button>}
        </div>
      </ScreenBody>
    </section>
  );
}
