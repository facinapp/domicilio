import { useState } from "preact/hooks";
import { formatISODateBR, formatPhoneBR } from "../../shared/format";
import { api, statusLabel, statusPillClass, type AgendaVisita } from "../api";
import { diaSemana, shiftISO, todayISO } from "../dates";
import type { Ir } from "../nav";
import { DayBar, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

interface Agenda {
  visitas: AgendaVisita[];
  por_prestador: Array<{ id: number; name: string; title: string; visitas: AgendaVisita[] }>;
}

export function AgendaView(props: { ir: Ir }) {
  const [data, setData] = useState(todayISO());
  const load = useLoad(() => api<Agenda>("GET", `/api/owner/agenda?data=${data}`), [data]);
  const grupos = (load.data?.por_prestador ?? []).filter((p) => p.visitas.length > 0);

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Agenda</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Visitas</h2>
      </div>
      <DayBar iso={data} label={`${diaSemana(data)}, ${formatISODateBR(data)}`} onPrev={() => setData(shiftISO(data, -1))} onNext={() => setData(shiftISO(data, 1))} />
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && (load.data?.visitas.length ?? 0) === 0}
        emptyTitle="Nenhuma visita neste dia"
        emptyText="Marque um pedido aprovado e ele entra na agenda do prestador, com endereço e telefone."
        emptyAction="Ver solicitações"
        onEmpty={() => props.ir({ nome: "solicitacoes" })}
      >
        <div class="stack">
          {grupos.map((p) => (
            <div key={p.id} class="stack">
              <h3 class="heading" style={{ margin: 0 }}>{p.name}</h3>
              {p.title && <p class="caption" style={{ margin: "-6px 0 0" }}>{p.title}</p>}
              {p.visitas.map((v) => (
                <button key={v.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "solicitacao", id: v.id })}>
                  <div class="row-between">
                    <strong>{v.start_time} · {v.cliente_name}</strong>
                    <span class={statusPillClass(v.status)}>{statusLabel(v.status)}</span>
                  </div>
                  <span class="caption">{v.servico_name}</span>
                  <span class="caption">{v.endereco_visita}</span>
                  {v.cliente_phone && <span class="font-mono caption">{formatPhoneBR(v.cliente_phone)}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      </ScreenBody>
    </section>
  );
}
