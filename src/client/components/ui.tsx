import type { ComponentChildren } from "preact";

export function Skeleton() {
  return (
    <div class="stack" aria-busy="true" aria-label="Carregando">
      <div class="skeleton sk-lg" />
      <div class="skeleton" />
      <div class="skeleton" />
    </div>
  );
}

export function EmptyState(props: { title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div class="empty">
      <p class="heading" style={{ margin: "0 0 6px" }}>{props.title}</p>
      <p class="body muted" style={{ margin: 0 }}>{props.text}</p>
      {props.action && props.onAction && (
        <button class="btn-primary" type="button" style={{ marginTop: 16 }} onClick={props.onAction}>
          {props.action}
        </button>
      )}
    </div>
  );
}

export function ErrorState(props: { message: string; onRetry: () => void }) {
  return (
    <div class="empty">
      <p class="heading" style={{ margin: "0 0 6px" }}>Não deu para carregar</p>
      <p class="body muted" style={{ margin: 0 }}>{props.message}</p>
      <button class="btn-primary" type="button" style={{ marginTop: 16 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

export function ScreenBody(props: {
  loading: boolean;
  erro: string;
  onRetry: () => void;
  empty?: boolean;
  emptyTitle?: string;
  emptyText?: string;
  emptyAction?: string;
  onEmpty?: () => void;
  children: ComponentChildren;
}) {
  if (props.loading) return <Skeleton />;
  if (props.erro) return <ErrorState message={props.erro} onRetry={props.onRetry} />;
  if (props.empty) {
    return (
      <EmptyState
        title={props.emptyTitle ?? "Nada por aqui"}
        text={props.emptyText ?? ""}
        action={props.emptyAction}
        onAction={props.onEmpty}
      />
    );
  }
  return <>{props.children}</>;
}

export function Back(props: { onClick: () => void; label?: string }) {
  return (
    <button type="button" class="back" onClick={props.onClick}>
      <span aria-hidden="true">‹</span>
      {props.label ?? "Voltar"}
    </button>
  );
}

export function ScreenHead(props: { kicker?: string; title: string; action?: ComponentChildren }) {
  return (
    <div class="screen-head">
      <div>
        {props.kicker && <p class="eyebrow">{props.kicker}</p>}
        <h2 class="title" style={{ margin: 0 }}>{props.title}</h2>
      </div>
      {props.action}
    </div>
  );
}

export function DayBar(props: { iso: string; label: string; onPrev: () => void; onNext: () => void }) {
  return (
    <div class="daybar">
      <button type="button" class="icon-btn" aria-label="Dia anterior" onClick={props.onPrev}>‹</button>
      <div class="daybar-label">
        <span class="caption" style={{ textTransform: "capitalize" }}>{props.label}</span>
      </div>
      <button type="button" class="icon-btn" aria-label="Próximo dia" onClick={props.onNext}>›</button>
    </div>
  );
}
