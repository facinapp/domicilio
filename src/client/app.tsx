import { useEffect, useState } from "preact/hooks";
import { api, getToken, mensagemErro, setToken, type LojaPublica } from "./api";
import { AgendaView } from "./components/agenda-view";
import { CaixaPeriodoView } from "./components/caixa-periodo-view";
import { CaixaView } from "./components/caixa-view";
import { ClienteForm } from "./components/cliente-form";
import { ClientesView } from "./components/clientes-view";
import { HojeView } from "./components/hoje-view";
import { LoginView } from "./components/login-view";
import { MenuView } from "./components/menu-view";
import { MessagesView } from "./components/messages-view";
import { PlanoFaixa } from "./components/plano-faixa";
import { PlanoView } from "./components/plano-view";
import { RelatoriosView } from "./components/relatorios-view";
import { PrestadorForm } from "./components/prestador-form";
import { PrestadoresView } from "./components/prestadores-view";
import { ServicoForm } from "./components/servico-form";
import { ServicosView } from "./components/servicos-view";
import { SettingsView } from "./components/settings-view";
import { SolicitacaoDetalhe } from "./components/solicitacao-detalhe";
import { SolicitacaoNova } from "./components/solicitacao-nova";
import { SolicitacoesView } from "./components/solicitacoes-view";
import { VoltarView } from "./components/voltar-view";
import type { Tela } from "./nav";

function navDe(nome: Tela["nome"]): "hoje" | "solicitacoes" | "agenda" | "menu" {
  if (nome === "hoje") return "hoje";
  if (nome === "solicitacoes" || nome === "solicitacao" || nome === "solicitacao-nova") return "solicitacoes";
  if (nome === "agenda") return "agenda";
  return "menu";
}

export function App() {
  const [tela, setTela] = useState<Tela>({ nome: "hoje" });
  const [ready, setReady] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [shopName, setShopName] = useState("");
  const [tokenOn, setTokenOn] = useState(!!getToken());
  const [loginVoluntario, setLoginVoluntario] = useState(false);

  async function bootstrap() {
    const [status, loja] = await Promise.all([
      api<{ hasPin: boolean }>("GET", "/api/owner/status").catch(() => ({ hasPin: false })),
      api<LojaPublica>("GET", "/api/public/loja").catch(() => ({ nome: "Domicílio" })),
    ]);
    setHasPin(status.hasPin);
    setShopName(loja.nome || "Domicílio");
    // Sem token não há painel: não existe mais modo piloto aberto.
    if (!getToken()) {
      setNeedsLogin(true);
      setReady(true);
      return;
    }
    try {
      await api("GET", "/api/owner/resumo");
      setNeedsLogin(false);
    } catch (e) {
      if (mensagemErro(e).toLowerCase().includes("login")) setNeedsLogin(true);
    }
    setReady(true);
  }

  useEffect(() => { void bootstrap(); }, []);

  function entrar() {
    setTokenOn(!!getToken());
    setNeedsLogin(false);
    setTela({ nome: "hoje" });
    void bootstrap();
  }

  function sair() {
    setToken(null);
    setTokenOn(false);
    setNeedsLogin(true);
  }

  if (!ready) {
    return (
      <div class="app-shell" style={{ paddingTop: 28 }}>
        <p class="eyebrow">Domicílio</p>
        <div class="skeleton sk-lg" style={{ marginTop: 16 }} />
        <div class="skeleton" />
      </div>
    );
  }

  if (needsLogin) {
    return (
      <LoginView
        hasPin={hasPin}
        shopName={shopName}
        podeVoltar={loginVoluntario}
        onDone={() => { setLoginVoluntario(false); entrar(); }}
      />
    );
  }

  const nav = navDe(tela.nome);

  return (
    <div class="app-shell">
      <header class="topbar">
        <div>
          <p class="eyebrow">Domicílio</p>
          <h1 class="topbar-title">{shopName}</h1>
        </div>
        {tokenOn ? (
          <button type="button" class="text-btn" onClick={sair}>Sair</button>
        ) : (
          <button type="button" class="text-btn" onClick={() => { setLoginVoluntario(true); setNeedsLogin(true); }}>Entrar</button>
        )}
      </header>

      <PlanoFaixa ir={setTela} selo={tela.nome} />

      {tela.nome === "hoje" && <HojeView ir={setTela} />}
      {tela.nome === "solicitacoes" && <SolicitacoesView ir={setTela} />}
      {tela.nome === "solicitacao" && <SolicitacaoDetalhe id={tela.id} ir={setTela} />}
      {tela.nome === "solicitacao-nova" && <SolicitacaoNova ir={setTela} />}
      {tela.nome === "agenda" && <AgendaView ir={setTela} />}
      {tela.nome === "clientes" && <ClientesView ir={setTela} />}
      {tela.nome === "cliente" && <ClienteForm id={tela.id} ir={setTela} />}
      {tela.nome === "servicos" && <ServicosView ir={setTela} />}
      {tela.nome === "servico" && <ServicoForm id={tela.id} ir={setTela} />}
      {tela.nome === "prestadores" && <PrestadoresView ir={setTela} />}
      {tela.nome === "prestador" && <PrestadorForm id={tela.id} ir={setTela} />}
      {tela.nome === "caixa" && <CaixaView ir={setTela} />}
      {tela.nome === "caixa-periodo" && <CaixaPeriodoView ir={setTela} />}
      {tela.nome === "relatorios" && <RelatoriosView ir={setTela} />}
      {tela.nome === "plano" && <PlanoView />}
      {tela.nome === "mensagens" && <MessagesView />}
      {tela.nome === "voltar" && <VoltarView />}
      {tela.nome === "ajustes" && <SettingsView onSaved={(nome) => { if (nome) setShopName(nome); }} />}
      {tela.nome === "menu" && <MenuView ir={setTela} atual={tela.nome} />}

      <nav class="bottom-nav" aria-label="Navegação">
        <button type="button" class={nav === "hoje" ? "active" : ""} onClick={() => setTela({ nome: "hoje" })}>Hoje</button>
        <button type="button" class={nav === "solicitacoes" ? "active" : ""} onClick={() => setTela({ nome: "solicitacoes" })}>Pedidos</button>
        <button type="button" class={nav === "agenda" ? "active" : ""} onClick={() => setTela({ nome: "agenda" })}>Agenda</button>
        <button type="button" class={nav === "menu" ? "active" : ""} onClick={() => setTela({ nome: "menu" })}>Menu</button>
      </nav>
    </div>
  );
}
