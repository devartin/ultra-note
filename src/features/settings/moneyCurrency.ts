/**
 * Money keeps its own currency, chosen when it was set up; Currency in Settings is for new apps, new databases and
 * Investments. When the two differ, Settings says so and offers to move Money, through its own tune-up.
 */
import { api } from "@/backend";
import type { Id, LifeAppInstance } from "@/backend/types";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface MoneyCurrency {
  instanceId: Id;
  currency: string;
}

/** The workspace's Money app when it is in another currency than `base`; null without Money or when they agree. */
export async function moneyInAnotherCurrency(apps: readonly LifeAppInstance[], base: string): Promise<MoneyCurrency | null> {
  const money = apps.find((a) => a.appId === "money-hq" && !a.detached);
  if (!money) return null;
  const glance = await api.finance.glance({ instanceId: money.id }).catch(() => null);
  return glance?.currency && glance.currency !== base ? { instanceId: money.id, currency: glance.currency } : null;
}

/** The answers that move Money to `code` (what its tune-up opens with); the day its month starts stays. */
export async function moneyAnswersIn(instanceId: Id, code: string, locale: string): Promise<Record<string, unknown>> {
  const stored = obj(await api.kv.get({ ns: "ui.lifeapps", key: `answers:${instanceId}` }).catch(() => null));
  return { currency: { monthStartDay: 1, ...obj(stored.currency), code, numberFormat: locale } };
}
