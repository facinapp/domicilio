import { useEffect, useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, type Servico } from "../api";

function slugFromPath(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  return parts[1] || "default";
}

export function Vitrine() {
  const slug = slugFromPath();
  const [nome, setNome] = useState("");
  const [area, setArea] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    const q = `?tenant=${encodeURIComponent(slug)}`;
    Promise.all([
      api<{ nome: string; area_atendimento?: string }>("GET", `/api/public/loja${q}`),
      api<{ servicos: Servico[] }>("GET", `/api/public/servicos${q}`),
    ]).then(([loja, svc]) => {
      setNome(loja.nome || slug);
      setArea(loja.area_atendimento || "");
      setServicos(svc.servicos);
    }).catch((e) => setErro(e.message || "Não foi possível abrir esta página."));
  }, [slug]);

  return (
    <div class="app-shell">
      <header class="fade-up" style={{ paddingTop: 28 }}>
        <p class="caption" style={{ fontWeight: 600, color: "#12663D" }}>facin.app</p>
        <h1 class="display" style={{ margin: "8px 0 8px" }}>{nome || "…"}</h1>
        {area && <p class="body muted" style={{ margin: 0 }}>Atende em {area}.</p>}
        <p class="body muted" style={{ margin: "8px 0 0" }}>Peça o serviço, informe o endereço e o horário.</p>
      </header>

      {erro && <p class="pill pill-err" style={{ marginTop: 16 }}>{erro}</p>}

      <section class="fade-up-delay" style={{ marginTop: 24, display: "grid", gap: 12 }}>
        {servicos.map((s) => (
          <div key={s.id} class="card">
            <div class="heading" style={{ fontSize: 16 }}>{s.name}</div>
            <p class="caption" style={{ margin: "6px 0 10px" }}>{s.description}</p>
            <div class="font-mono" style={{ fontWeight: 500 }}>
              {s.sob_orcamento || s.price === 0 ? "sob orçamento" : formatBRL(s.price)}
            </div>
          </div>
        ))}
      </section>

      <a
        class="btn-primary"
        href={`/agendar?tenant=${encodeURIComponent(slug)}`}
        style={{ marginTop: 24, textDecoration: "none" }}
      >
        Pedir um serviço
      </a>
    </div>
  );
}
