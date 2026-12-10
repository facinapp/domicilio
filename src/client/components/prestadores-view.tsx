import { api, type Prestador } from "../api";
import type { Ir } from "../nav";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function PrestadoresView(props: { ir: Ir }) {
  const load = useLoad(() => api<{ prestadores: Prestador[] }>("GET", "/api/owner/prestadores"), []);
  const lista = load.data?.prestadores ?? [];
  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Prestadores</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Quem faz a visita</h2>
      </div>
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && lista.length === 0}
        emptyTitle="Nenhum prestador"
        emptyText="Cadastre quem vai até a casa do cliente. A agenda e a comissão usam essa lista."
        emptyAction="Novo prestador"
        onEmpty={() => props.ir({ nome: "prestador", id: "nova" })}
      >
        <div class="stack">
          {lista.map((p) => (
            <button key={p.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "prestador", id: p.id })}>
              <strong>{p.name}</strong>
              {p.title && <span class="caption">{p.title}</span>}
              <span class="caption">Comissão {p.comissao_percent ?? 0}%</span>
            </button>
          ))}
        </div>
      </ScreenBody>
      <button class="btn-primary" type="button" onClick={() => props.ir({ nome: "prestador", id: "nova" })}>Novo prestador</button>
    </section>
  );
}
