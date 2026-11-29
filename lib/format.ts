export function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function formatRp(n: number): string {
  const sign = n < 0 ? "-" : "";
  const s = Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp ${s}`;
}

export function parseRupiahInput(v: string): number {
  const digits = v.replace(/\D/g, "");
  return digits ? parseInt(digits, 10) : 0;
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

export function initials(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

export function shortHash(h: string): string {
  return h.slice(0, 10);
}
