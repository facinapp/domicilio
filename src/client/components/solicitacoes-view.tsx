import { useState } from "preact/hooks";
import { formatBRL, formatISODateBR } from "../../shared/format";
import { api, statusLabel, statusPillClass, type Solicitacao } from "../api";
import type { Ir } from "../nav";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

const FILTROS = [
  { id: "", label: "Todas" },
  { id: "solicitado", label: "Novas" },
  { id: "orcamento_enviado", label: "Orçamento" },
  { id: "aprovado", label: "Aprovadas" },
  { id: "agendado", label: "Agendadas" },
  { id: "em_execucao", label: "Em execução" },
  { id: "concluido", label: "Concluídas" },
];

export function SolicitacoesView(props: { ir: Ir }) {
  const [filtro, setFiltro] = useState("");
  const load = useLoad(
    () => api<{ solicitacoes: Solicitacao[] }>("GET", filtro ? `/api/owner/solicitacoes?status=${filtro}` : "/api/owner/solicitacoes"),
    [filtro],
  );
  const lista = load.data?.solicitacoes ?? [];

  return (
    <section class="fade-up stack">
      <div class="screen-head">
        <div>
          <p class="eyebrow">Pedidos</p>
          <h2 class="title" style={{ margin: 0 }}>Solicitações</h2>
        </div>
      </div>
      <div class="filters" role="tablist" aria-label="Filtrar por situação">
        {FILTROS.map((f) => (
          <button key={f.id || "todas"} type="button" class={filtro === f.id ? "chip chip-on" : "chip"} onClick={() => setFiltro(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <ScreenBody
        loading={load.loading}
        erro={load.erro}
        onRetry={load.reload}
        empty={!load.loading && !load.erro && lista.length === 0}
        emptyTitle={filtro ? "Nenhuma nesta situação" : "Nenhuma solicitação ainda"}
        emptyText={filtro
          ? "Troque o filtro ou espere o próximo pedido."
          : "Quando um cliente pedir um serviço, ou você lançar um, ele aparece aqui."}
        emptyAction="Nova solicitação"
        onEmpty={() => props.ir({ nome: "solicitacao-nova" })}
      >
        <div class="stack">
          {lista.map((s) => (
            <button key={s.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "solicitacao", id: s.id })}>
              <div class="row-between">
                <strong>{s.identifier} · {s.cliente_name}</strong>
                <span class={statusPillClass(s.status)}>{statusLabel(s.status)}</span>
              </div>
              <span class="caption">{s.servico_name} · {formatISODateBR(s.scheduled_date)} {s.start_time}</span>
              <span class="caption">{s.endereco_visita}</span>
              <span class="font-mono" style={{ fontWeight: 600 }}>{formatBRL(s.total)}</span>
            </button>
          ))}
        </div>
      </ScreenBody>
      <button class="btn-primary" type="button" onClick={() => props.ir({ nome: "solicitacao-nova" })}>
        Nova solicitação
      </button>
    </section>
  );
}
