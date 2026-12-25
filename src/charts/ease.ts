/** cubic-bezier(.2, 0, 0, 1), the app's --ease-out, for paths moved by hand: x(s) solved by halving, y(s) returned. */
export function easeOut(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  let lo = 0;
  let hi = 1;
  let s = u;
  for (let i = 0; i < 14; i++) {
    const r = 1 - s;
    const x = 3 * r * r * s * 0.2 + s * s * s;
    if (Math.abs(x - u) < 1e-4) break;
    if (x < u) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  const r = 1 - s;
  return 3 * r * s * s + s * s * s;
}
