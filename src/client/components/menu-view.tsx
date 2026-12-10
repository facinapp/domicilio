import { MODULOS, type Ir, type Tela } from "../nav";

export function MenuView(props: { ir: Ir; atual: Tela["nome"] }) {
  return (
    <section class="fade-up">
      <p class="eyebrow">Menu</p>
      <h2 class="title" style={{ margin: "2px 0 14px" }}>Tudo da empresa</h2>
      <nav class="menu-list" aria-label="Módulos">
        {MODULOS.map((m) => (
          <button
            key={m.titulo}
            type="button"
            class={props.atual === m.tela.nome ? "menu-item menu-on" : "menu-item"}
            onClick={() => props.ir(m.tela)}
          >
            <span class="mark" aria-hidden="true">{m.titulo.slice(0, 1)}</span>
            <span>
              <span class="menu-title">{m.titulo}</span>
              <span class="caption">{m.texto}</span>
            </span>
          </button>
        ))}
      </nav>
    </section>
  );
}
