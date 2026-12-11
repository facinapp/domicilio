import { formatPhoneBR, precoServicoLabel } from "../../shared/format";
import type { DiaHorario, Servico } from "../api";

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export interface LojaVista {
  nome: string;
  whatsapp?: string;
  endereco?: string;
  area_atendimento?: string;
  horarios?: Record<string, DiaHorario>;
}

function diasAbertos(horarios?: Record<string, DiaHorario>) {
  if (!horarios) return [];
  return DIAS.map((nome, i) => {
    const dia = horarios[String(i)];
    if (!dia?.aberto || !dia.inicio || !dia.fim) return null;
    return { nome, inicio: dia.inicio, fim: dia.fim };
  }).filter((d): d is { nome: string; inicio: string; fim: string } => d !== null);
}

export function Negocio(props: { loja: LojaVista; servicos: Servico[]; pedirHref: string; marcaTexto?: string }) {
  const { loja, servicos } = props;
  const horas = diasAbertos(loja.horarios);
  const tel = (loja.whatsapp ?? "").replace(/\D/g, "");

  return (
    <>
      <header class="hero-landing fade-up">
        <p class="eyebrow">Domicílio</p>
        <h1 class="display" style={{ margin: "8px 0 0" }}>{loja.nome}</h1>
        {loja.area_atendimento?.trim() && (
          <p class="body muted" style={{ margin: "10px 0 0" }}>Atende em {loja.area_atendimento.trim()}.</p>
        )}
        <a class="btn-primary" href={props.pedirHref} style={{ marginTop: 22, textDecoration: "none" }}>
          Pedir um serviço
        </a>
      </header>

      {loja.endereco?.trim() && (
        <section class="stack" style={{ paddingTop: 22 }}>
          <h2 class="heading" style={{ margin: 0 }}>Endereço</h2>
          <p class="body" style={{ margin: 0 }}>{loja.endereco.trim()}</p>
        </section>
      )}

      {tel && (
        <section class="stack" style={{ paddingTop: 22 }}>
          <h2 class="heading" style={{ margin: 0 }}>Telefone</h2>
          <a class="body" href={`tel:+55${tel}`} style={{ color: "#12663D", fontWeight: 600 }}>{formatPhoneBR(tel)}</a>
        </section>
      )}

      {horas.length > 0 && (
        <section class="stack" style={{ paddingTop: 22 }}>
          <h2 class="heading" style={{ margin: 0 }}>Horários</h2>
          <div class="card stack" style={{ gap: 8 }}>
            {horas.map((d) => (
              <div key={d.nome} class="row-between">
                <span>{d.nome}</span>
                <span class="font-mono">{d.inicio} às {d.fim}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {servicos.length > 0 && (
        <section class="stack" style={{ paddingTop: 28 }}>
          <h2 class="heading" style={{ margin: 0 }}>Serviços</h2>
          <p class="body muted" style={{ margin: 0 }}>Escolha o que precisa e informe o endereço da visita.</p>
          {servicos.map((s) => (
            <a key={s.id} href={props.pedirHref} class="card" style={{ textDecoration: "none", color: "inherit" }}>
              <div class="row-between">
                <div>
                  <div class="heading" style={{ fontSize: 16 }}>{s.name}</div>
                  {s.description && <div class="caption" style={{ marginTop: 4 }}>{s.description}</div>}
                </div>
                <div class="font-mono" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                  {precoServicoLabel(s.price, s.unit, s.sob_orcamento)}
                </div>
              </div>
            </a>
          ))}
        </section>
      )}
      {props.marcaTexto && <p class="marca-rodape">{props.marcaTexto}</p>}
    </>
  );
}
