import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type LojaPublica, type Servico } from "../api";
import { Negocio } from "./negocio";

function slugFromPath(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  return parts[1] || "default";
}

export function Vitrine() {
  const slug = slugFromPath();
  const q = `?tenant=${encodeURIComponent(slug)}`;
  const [loja, setLoja] = useState<LojaPublica | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.allSettled([
      api<LojaPublica>("GET", `/api/public/loja${q}`),
      api<{ servicos: Servico[] }>("GET", `/api/public/servicos${q}`),
    ]).then(([l, s]) => {
      if (l.status === "fulfilled") setLoja(l.value);
      else setErro(mensagemErro(l.reason) || "Não foi possível abrir esta página.");
      if (s.status === "fulfilled") setServicos(s.value.servicos);
      else if (l.status === "fulfilled") setErro(mensagemErro(s.reason));
    }).finally(() => setLoading(false));
  }, [slug]);

  return (
    <div class="app-shell">
      {loading && <div class="skeleton sk-lg" style={{ marginTop: 28 }} />}
      {erro && <p class="pill pill-err" style={{ marginTop: 20 }}>{erro}</p>}
      {loja && (
        <Negocio
          loja={loja}
          servicos={servicos}
          pedirHref={`/agendar?tenant=${encodeURIComponent(slug)}`}
          marcaTexto={loja.marca === false ? "" : (loja.marca_texto || "Pedido feito pelo facin.app")}
        />
      )}
      <footer class="caption" style={{ padding: "28px 0 24px" }}>
        <a href="/privacidade" style={{ color: "#57534C" }}>Privacidade</a>
      </footer>
    </div>
  );
}
