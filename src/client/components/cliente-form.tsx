import { useEffect, useState } from "preact/hooks";
import { formatPhoneBR } from "../../shared/format";
import { api, mensagemErro, type Cliente, type Solicitacao } from "../api";
import type { Ir } from "../nav";
import { Back, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function ClienteForm(props: { id: number | "nova"; ir: Ir }) {
  const novo = props.id === "nova";
  const load = useLoad(async () => {
    if (novo) return { cliente: null as Cliente | null, solicitacoes: [] as Solicitacao[] };
    const ficha = await api<{ cliente: Cliente; solicitacoes: Solicitacao[] }>("GET", `/api/owner/clientes/${props.id}/solicitacoes`);
    return { cliente: ficha.cliente, solicitacoes: ficha.solicitacoes };
  }, [props.id]);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [endereco, setEndereco] = useState("");
  const [semWhats, setSemWhats] = useState(false);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    const c = load.data?.cliente;
    if (!c) return;
    setNome(c.name);
    setTelefone(formatPhoneBR(c.phone));
    setEmail(c.email ?? "");
    setEndereco(c.endereco ?? "");
    setSemWhats(!!c.nao_receber_whatsapp);
  }, [load.data]);

  async function salvar() {
    setErro("");
    setMsg("");
    setBusy(true);
    const body = { name: nome.trim(), phone: telefone, email: email.trim(), endereco: endereco.trim(), nao_receber_whatsapp: semWhats };
    try {
      if (novo) {
        const res = await api<{ id: number }>("POST", "/api/owner/clientes", body);
        props.ir({ nome: "cliente", id: res.id });
      } else {
        await api("PUT", `/api/owner/clientes/${props.id}`, body);
        setMsg("Cliente salvo.");
      }
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  async function apagar() {
    setBusy(true);
    setErro("");
    try {
      await api("DELETE", `/api/owner/clientes/${props.id}`);
      props.ir({ nome: "clientes" });
    } catch (e) {
      setErro(mensagemErro(e));
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "clientes" })} label="Clientes" />
      <h2 class="title" style={{ margin: 0 }}>{novo ? "Novo cliente" : "Cliente"}</h2>
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}>
        <div class="stack">
          {erro && <p class="pill pill-err">{erro}</p>}
          {msg && <p class="pill pill-ok">{msg}</p>}
          <div>
            <label class="label" for="nome">Nome</label>
            <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="tel">Telefone com DDD</label>
            <input id="tel" class="field" inputMode="tel" value={telefone}
              onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))} />
          </div>
          <div>
            <label class="label" for="email">E-mail</label>
            <input id="email" class="field" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="end">Endereço</label>
            <input id="end" class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
          </div>
          <label class="check">
            <input type="checkbox" checked={semWhats} onChange={(e) => setSemWhats((e.target as HTMLInputElement).checked)} />
            Não receber WhatsApp
          </label>
          <button class="btn-primary" type="button" disabled={busy || nome.trim().length < 2} onClick={() => void salvar()}>
            {busy ? "Salvando…" : "Salvar cliente"}
          </button>
          {!novo && !confirmar && (
            <button class="btn-secondary" type="button" onClick={() => setConfirmar(true)}>Apagar cliente</button>
          )}
          {!novo && confirmar && (
            <button class="btn-danger" type="button" disabled={busy} onClick={() => void apagar()}>Apagar de verdade</button>
          )}
          {!novo && (load.data?.solicitacoes.length ?? 0) > 0 && (
            <div class="stack">
              <h3 class="heading" style={{ margin: "8px 0 0" }}>Pedidos deste cliente</h3>
              {load.data!.solicitacoes.map((s) => (
                <button key={s.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "solicitacao", id: s.id })}>
                  <strong>{s.identifier} · {s.servico_name}</strong>
                  <span class="caption">{s.scheduled_date} {s.start_time}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </ScreenBody>
    </section>
  );
}
