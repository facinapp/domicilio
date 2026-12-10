export function todayISO(): string {
  const d = new Date();
  return isoOf(d);
}

export function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftISO(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoOf(new Date(y, (m || 1) - 1, (d || 1) + days));
}

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function diaSemana(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return DIAS[new Date(y, (m || 1) - 1, d || 1).getDay()] ?? "";
}
