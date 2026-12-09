import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";

export function MessagesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<Array<{ cliente_name: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string }>>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");

  async function load() {
    try {
      const [f, r] = await Promise.all([
        api<{ fila: FilaItem[] }>("GET", "/api/lembretes"),
        api<{ lista: typeof retorno }>("GET", "/api/retencao/retorno"),
      ]);
      setFila(f.fila.filter((i) => i.status === "pendente"));
      setRetorno(r.lista);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { load(); }, []);

  async function marcar(id: number, link: string) {
    if (link) window.open(link, "_blank");
    await api("POST", `/api/lembretes/${id}/enviado`);
    await load();
  }

  async function criarMensagem() {
    setErro("");
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      await load();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <section style={{ display: "grid", gap: 20 }}>
      <div>
        <h2 class="heading" style={{ margin: "0 0 8px" }}>Fila do WhatsApp</h2>
        <p class="caption" style={{ margin: "0 0 12px" }}>Um toque abre o wa.me no seu celular.</p>
        {erro && <p class="pill pill-err">{erro}</p>}
        <div style={{ display: "grid", gap: 10 }}>
          {fila.length === 0 && <p class="caption">Nada pendente agora.</p>}
          {fila.map((item) => (
            <div key={item.id} class="card">
              <div style={{ fontWeight: 600 }}>{item.cliente_name} · {item.tipo}</div>
              <p class="caption" style={{ margin: "6px 0 10px", whiteSpace: "pre-wrap" }}>{item.mensagem}</p>
              <button class="btn-secondary" type="button" onClick={() => marcar(item.id, item.whatsapp_link)}>
                Enviar no WhatsApp
              </button>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h2 class="heading" style={{ margin: "0 0 8px" }}>Hora de voltar</h2>
        <div style={{ display: "grid", gap: 10 }}>
          {retorno.length === 0 && <p class="caption">Nenhum cliente na lista.</p>}
          {retorno.map((r, i) => (
            <div key={i} class="card">
              <div style={{ fontWeight: 600 }}>{r.cliente_name}</div>
              <p class="caption">{r.dias_sem_visita} dias sem serviço</p>
              {r.whatsapp_link && (
                <a class="btn-secondary" href={r.whatsapp_link} target="_blank" rel="noreferrer" style={{ textDecoration: "none", marginTop: 8 }}>
                  Abrir WhatsApp
                </a>
              )}
            </div>
          ))}
        </div>
      </div>

      <div>
        <h2 class="heading" style={{ margin: "0 0 8px" }}>Mensagem manual</h2>
        <p class="caption" style={{ margin: "0 0 10px" }}>Use {"{nome}"} para o primeiro nome do cliente.</p>
        <div style={{ display: "grid", gap: 10 }}>
          <input class="field" placeholder="Título" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          <textarea class="textarea" placeholder="Oi, {nome}!" value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
          <button class="btn-primary" type="button" onClick={criarMensagem}>Criar envios</button>
        </div>
      </div>
    </section>
  );
}
