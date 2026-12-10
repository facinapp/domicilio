import { formatBRL, formatISODateBR } from "../../shared/format";
import { api, statusLabel, statusPillClass, type Solicitacao } from "../api";
import { diaSemana, shiftISO, todayISO } from "../dates";
import type { Ir } from "../nav";
import { useState } from "preact/hooks";
import { DayBar, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

interface Resumo {
  shopName?: string;
  receita: number;
  total: number;
  visitas: Solicitacao[];
  pendentes: { solicitado: number; orcamento_enviado: number; aprovado: number; sinal_pendente: number };
}

export function HojeView(props: { ir: Ir }) {
  const [data, setData] = useState(todayISO());
  const load = useLoad(() => api<Resumo>("GET", `/api/owner/resumo?data=${data}`), [data]);
  const r = load.data;
  const abertas = r ? r.pendentes.solicitado + r.pendentes.orcamento_enviado + r.pendentes.aprovado : 0;

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Hoje</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>O dia da empresa</h2>
      </div>
      <DayBar iso={data} label={`${diaSemana(data)}, ${formatISODateBR(data)}`} onPrev={() => setData(shiftISO(data, -1))} onNext={() => setData(shiftISO(data, 1))} />
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}>
        {r && (
          <>
            <div class="stat-grid">
              <button type="button" class="card stat" onClick={() => props.ir({ nome: "solicitacoes" })}>
                <span class="caption">Esperando você</span>
                <span class="display font-mono">{abertas}</span>
                <span class="caption">orçamento, aprovação ou sinal</span>
              </button>
              <button type="button" class="card stat" onClick={() => props.ir({ nome: "caixa" })}>
                <span class="caption">Caixa do dia</span>
                <span class="money">{formatBRL(r.receita)}</span>
                <span class="caption">{r.total} pedidos nesta data</span>
              </button>
            </div>
            {r.pendentes.sinal_pendente > 0 && (
              <p class="pill pill-warn">
                {r.pendentes.sinal_pendente === 1
                  ? "1 pedido com sinal pendente"
                  : `${r.pendentes.sinal_pendente} pedidos com sinal pendente`}
              </p>
            )}
            <h3 class="heading" style={{ margin: "4px 0 0" }}>Visitas</h3>
            {r.visitas.length === 0 ? (
              <div class="empty">
                <p class="heading" style={{ margin: "0 0 6px" }}>Nenhuma visita nesta data</p>
                <p class="body muted" style={{ margin: 0 }}>Quando um pedido for marcado, o horário, o endereço e o telefone aparecem aqui.</p>
                <button class="btn-secondary" type="button" style={{ marginTop: 14 }} onClick={() => props.ir({ nome: "solicitacoes" })}>
                  Ver solicitações
                </button>
              </div>
            ) : r.visitas.map((v) => (
              <button key={v.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "solicitacao", id: v.id })}>
                <div class="row-between">
                  <strong>{v.start_time} · {v.cliente_name}</strong>
                  <span class={statusPillClass(v.status)}>{statusLabel(v.status)}</span>
                </div>
                <span class="caption">{v.servico_name}</span>
                <span class="caption">{v.endereco_visita}</span>
              </button>
            ))}
          </>
        )}
      </ScreenBody>
    </section>
  );
}
