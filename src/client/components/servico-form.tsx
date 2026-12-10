import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type Servico } from "../api";
import type { Ir } from "../nav";
import { Back, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

const UNIDADES = [
  { id: "visita", label: "Por visita" },
  { id: "diaria", label: "Diária" },
  { id: "movel", label: "Por móvel" },
  { id: "hora", label: "Por hora" },
  { id: "orcamento", label: "Sob orçamento" },
];

export function ServicoForm(props: { id: number | "nova"; ir: Ir }) {
  const novo = props.id === "nova";
  const load = useLoad(async () => {
    if (novo) return null;
    const res = await api<{ servicos: Servico[] }>("GET", "/api/owner/servicos");
    return res.servicos.find((s) => s.id === props.id) ?? null;
  }, [props.id]);
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [duracao, setDuracao] = useState("60");
  const [preco, setPreco] = useState("");
  const [unidade, setUnidade] = useState("visita");
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    const s = load.data;
    if (!s) return;
    setNome(s.name);
    setDescricao(s.description ?? "");
    setDuracao(String(s.duration));
    setPreco(s.price ? String(s.price) : "");
    setUnidade(s.unit || (s.sob_orcamento ? "orcamento" : "visita"));
  }, [load.data]);

  async function salvar() {
    setErro("");
    setMsg("");
    setBusy(true);
    const sob = unidade === "orcamento" || !(Number(preco) > 0);
    const body = {
      name: nome.trim(),
      description: descricao.trim(),
      duration: Number(duracao),
      price: sob ? 0 : Number(preco),
      sob_orcamento: sob ? 1 : 0,
      unit: unidade,
    };
    try {
      if (novo) {
        const res = await api<{ id: number }>("POST", "/api/owner/servicos", body);
        props.ir({ nome: "servico", id: res.id });
      } else {
        await api("PUT", `/api/owner/servicos/${props.id}`, body);
        setMsg("Serviço salvo.");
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
      await api("DELETE", `/api/owner/servicos/${props.id}`);
      props.ir({ nome: "servicos" });
    } catch (e) {
      setErro(mensagemErro(e));
      setBusy(false);
    }
  }

  const sumiu = !novo && !load.loading && !load.erro && load.data === null;

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "servicos" })} label="Serviços" />
      <h2 class="title" style={{ margin: 0 }}>{novo ? "Novo serviço" : "Serviço"}</h2>
      <ScreenBody loading={load.loading} erro={load.erro || (sumiu ? "Serviço não encontrado." : "")} onRetry={load.reload}>
        <div class="stack">
          {erro && <p class="pill pill-err">{erro}</p>}
          {msg && <p class="pill pill-ok">{msg}</p>}
          <div>
            <label class="label" for="nome">Nome</label>
            <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="desc">O que está incluso</label>
            <textarea id="desc" class="textarea" value={descricao} onInput={(e) => setDescricao((e.target as HTMLTextAreaElement).value)} />
          </div>
          <div>
            <label class="label" for="dur">Duração (minutos)</label>
            <input id="dur" class="field font-mono" inputMode="numeric" value={duracao} onInput={(e) => setDuracao((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="un">Como cobra</label>
            <select id="un" class="field" value={unidade} onChange={(e) => setUnidade((e.target as HTMLSelectElement).value)}>
              {UNIDADES.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </div>
          {unidade !== "orcamento" && (
            <div>
              <label class="label" for="preco">Preço (R$)</label>
              <input id="preco" class="field font-mono" inputMode="decimal" value={preco} onInput={(e) => setPreco((e.target as HTMLInputElement).value)} />
            </div>
          )}
          <button class="btn-primary" type="button" disabled={busy || nome.trim().length < 2} onClick={() => void salvar()}>
            {busy ? "Salvando…" : "Salvar serviço"}
          </button>
          {!novo && !confirmar && <button class="btn-secondary" type="button" onClick={() => setConfirmar(true)}>Apagar serviço</button>}
          {!novo && confirmar && <button class="btn-danger" type="button" disabled={busy} onClick={() => void apagar()}>Apagar de verdade</button>}
        </div>
      </ScreenBody>
    </section>
  );
}
