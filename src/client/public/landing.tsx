import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type LojaPublica, type Servico } from "../api";
import { Negocio } from "./negocio";

export function Landing() {
  const [loja, setLoja] = useState<LojaPublica | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.allSettled([
      api<LojaPublica>("GET", "/api/public/loja"),
      api<{ servicos: Servico[] }>("GET", "/api/public/servicos"),
    ]).then(([l, s]) => {
      if (l.status === "fulfilled") setLoja(l.value);
      else setErro(mensagemErro(l.reason));
      if (s.status === "fulfilled") setServicos(s.value.servicos);
      else if (l.status === "fulfilled") setErro(mensagemErro(s.reason));
    }).finally(() => setLoading(false));
  }, []);

  return (
    <div class="app-shell">
      {loading && <div class="skeleton sk-lg" style={{ marginTop: 28 }} />}
      {erro && <p class="pill pill-err" style={{ marginTop: 20 }}>{erro}</p>}
      {loja && (
        <Negocio
          loja={loja}
          servicos={servicos}
          pedirHref="/agendar"
          marcaTexto={loja.marca === false ? "" : (loja.marca_texto || "Pedido feito pelo facin.app")}
        />
      )}
      <section style={{ padding: "28px 0 8px" }}>
        <a href="/painel" class="btn-secondary" style={{ textDecoration: "none" }}>Área da empresa</a>
      </section>
      <footer class="caption" style={{ paddingBottom: 24 }}>
        <a href="/privacidade" style={{ color: "#57534C" }}>Privacidade</a>
        {" · "}
        domicilio.facin.app
      </footer>
    </div>
  );
}
