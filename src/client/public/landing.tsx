import { formatBRL } from "../../shared/format";
import { api, type Servico } from "../api";
import { useEffect, useState } from "preact/hooks";

export function Landing() {
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [nome, setNome] = useState("facin.app");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja").then((l) => setNome(l.nome || "facin.app")).catch(() => {});
    api<{ servicos: Servico[] }>("GET", "/api/public/servicos").then((r) => setServicos(r.servicos.slice(0, 4))).catch(() => {});
  }, []);

  return (
    <div class="app-shell">
      <section class="hero-landing fade-up">
        <p class="caption" style={{ fontWeight: 600, color: "#12663D", marginBottom: 8 }}>facin.app</p>
        <h1 class="display" style={{ margin: "0 0 12px" }}>{nome}</h1>
        <p class="body muted" style={{ margin: "0 0 24px", maxWidth: "28ch" }}>
          Pedidos e agenda para quem atende na casa do cliente. Simples, barato e no celular.
        </p>
        <a class="btn-primary" href="/agendar" style={{ textDecoration: "none" }}>Pedir um serviço</a>
        <p class="caption" style={{ marginTop: 12 }}>Começa grátis, sem cartão.</p>
      </section>

      <section class="fade-up-delay" style={{ paddingTop: 28 }}>
        <h2 class="heading" style={{ margin: "0 0 8px" }}>Serviços de hoje</h2>
        <p class="body muted" style={{ margin: "0 0 16px" }}>Escolha o que precisa e informe o endereço da visita.</p>
        <div style={{ display: "grid", gap: 12 }}>
          {servicos.map((s) => (
            <a key={s.id} href="/agendar" class="card" style={{ textDecoration: "none", color: "inherit" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <div class="heading" style={{ fontSize: 16 }}>{s.name}</div>
                  <div class="caption" style={{ marginTop: 4 }}>{s.description}</div>
                </div>
                <div class="font-mono" style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                  {s.sob_orcamento || s.price === 0 ? "sob orçamento" : formatBRL(s.price)}
                </div>
              </div>
            </a>
          ))}
        </div>
      </section>

      <section style={{ padding: "36px 0 24px" }}>
        <h2 class="heading" style={{ margin: "0 0 8px" }}>Para quem atende em casa</h2>
        <p class="body muted" style={{ margin: 0 }}>
          Solicitações, orçamentos e visitas no mesmo lugar. Cliente avisado pelo WhatsApp do seu celular. Dinheiro no bolso, caixa fechado no fim do dia.
        </p>
        <a href="/painel" class="btn-secondary" style={{ marginTop: 20, textDecoration: "none" }}>Abrir o painel</a>
      </section>

      <footer class="caption" style={{ paddingBottom: 24 }}>
        <a href="/privacidade" style={{ color: "#57534C" }}>Privacidade</a>
        {" · "}
        domicilio.facin.app
      </footer>
    </div>
  );
}
