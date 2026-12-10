import { formatPhoneBR } from "../../shared/format";
import { api, type Cliente } from "../api";
import type { Ir } from "../nav";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function ClientesView(props: { ir: Ir }) {
  const load = useLoad(() => api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"), []);
  const lista = load.data?.clientes ?? [];
  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Clientes</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Quem pede o serviço</h2>
      </div>
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && lista.length === 0}
        emptyTitle="Nenhum cliente ainda"
        emptyText="O primeiro pedido cria a ficha. Você também pode cadastrar antes da visita."
        emptyAction="Novo cliente"
        onEmpty={() => props.ir({ nome: "cliente", id: "nova" })}
      >
        <div class="stack">
          {lista.map((c) => (
            <button key={c.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "cliente", id: c.id })}>
              <strong>{c.name}</strong>
              <span class="font-mono caption">{formatPhoneBR(c.phone)}</span>
              {c.endereco && <span class="caption">{c.endereco}</span>}
              {c.nao_receber_whatsapp ? <span class="pill">Sem WhatsApp</span> : null}
            </button>
          ))}
        </div>
      </ScreenBody>
      <button class="btn-primary" type="button" onClick={() => props.ir({ nome: "cliente", id: "nova" })}>Novo cliente</button>
    </section>
  );
}
