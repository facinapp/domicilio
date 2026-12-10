import { useState } from "preact/hooks";
import { api, mensagemErro, type FilaItem } from "../api";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function MessagesView() {
  const load = useLoad(() => api<{ fila: FilaItem[] }>("GET", "/api/lembretes"), []);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const fila = (load.data?.fila ?? []).filter((i) => i.status === "pendente");

  async function marcar(id: number, link: string) {
    if (link) window.open(link, "_blank", "noopener");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await load.reload();
    } catch (e) {
      setErro(mensagemErro(e));
    }
  }

  async function criar() {
    setErro("");
    setMsg("");
    setBusy(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setMsg("Aviso criado. Abra cada conversa no WhatsApp.");
      await load.reload();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Mensagens</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>WhatsApp</h2>
        <p class="caption" style={{ margin: "6px 0 0" }}>Nada sai sozinho. Um toque abre a conversa no seu celular.</p>
      </div>
      {erro && <p class="pill pill-err">{erro}</p>}
      {msg && <p class="pill pill-ok">{msg}</p>}
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && fila.length === 0}
        emptyTitle="Nenhum aviso pendente"
        emptyText="Quando uma visita for marcada, a mensagem aparece aqui para você enviar."
      >
        <div class="stack">
          {fila.map((item) => (
            <article key={item.id} class="card stack" style={{ gap: 8 }}>
              <div class="row-between">
                <strong>{item.cliente_name}</strong>
                <span class="pill">{item.tipo}</span>
              </div>
              <p class="caption" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{item.mensagem}</p>
              <button class="btn-secondary" type="button" onClick={() => void marcar(item.id, item.whatsapp_link)}>
                Abrir no WhatsApp
              </button>
            </article>
          ))}
        </div>
      </ScreenBody>
      <div class="stack">
        <h3 class="heading" style={{ margin: 0 }}>Aviso para os clientes</h3>
        <p class="caption" style={{ margin: 0 }}>Use {"{nome}"} no lugar do primeiro nome.</p>
        <div>
          <label class="label" for="tit">Título</label>
          <input id="tit" class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        </div>
        <div>
          <label class="label" for="txt">Mensagem</label>
          <textarea id="txt" class="textarea" value={texto} placeholder="Oi, {nome}. Na segunda não teremos visitas."
            onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
        </div>
        <button class="btn-primary" type="button" disabled={busy || titulo.trim().length < 2 || texto.trim().length < 2}
          onClick={() => void criar()}>
          {busy ? "Criando…" : "Preparar envios"}
        </button>
      </div>
    </section>
  );
}
