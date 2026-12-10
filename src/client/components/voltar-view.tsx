import { api } from "../api";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

interface Retorno {
  cliente_name: string;
  dias_sem_visita: number;
  mensagem: string;
  whatsapp_link: string;
}

export function VoltarView() {
  const load = useLoad(() => api<{ lista: Retorno[]; retorno_dias: number }>("GET", "/api/retencao/retorno"), []);
  const lista = load.data?.lista ?? [];
  const dias = load.data?.retorno_dias ?? 90;

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Hora de voltar</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Quem sumiu</h2>
        <p class="caption" style={{ margin: "6px 0 0" }}>Clientes sem serviço há mais de {dias} dias.</p>
      </div>
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && lista.length === 0}
        emptyTitle="Ninguém nesta lista"
        emptyText="Quando um cliente ficar tempo demais sem pedir, o nome e a mensagem pronta aparecem aqui."
      >
        <div class="stack">
          {lista.map((r, i) => (
            <article key={`${r.cliente_name}-${i}`} class="card stack" style={{ gap: 8 }}>
              <strong>{r.cliente_name}</strong>
              <span class="caption">{r.dias_sem_visita} dias sem serviço</span>
              <p class="caption" style={{ margin: 0 }}>{r.mensagem}</p>
              {r.whatsapp_link && (
                <a class="btn-secondary" href={r.whatsapp_link} target="_blank" rel="noreferrer">Abrir no WhatsApp</a>
              )}
            </article>
          ))}
        </div>
      </ScreenBody>
    </section>
  );
}
