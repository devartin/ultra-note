/**
 * Taxes outside the United States: the Generic organizer the setup wizard promises ("documents, deductions and
 * deadlines you add. No tax estimate.", r1-apps-r4#2). The Taxes hub renders this instead of its US federal screens
 * when the instance's profile says `generic` (src/features/taxes/data.ts): no estimator, quarterly payments, US
 * deadlines or IRS forms, just the documents to collect, the deductions logged and the app's own databases.
 */
import { Check, ChevronRight, FileCheck2, FileText, Plus, ReceiptText } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Id, PageMeta } from "@/backend/types";
import { navigate } from "@/app/router";
import { isTreeVisible, useTree } from "@/stores/tree";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Sensitive } from "@/ui/Sensitive";
import { Skeleton } from "@/ui/Skeleton";
import { PageIcon } from "@/features/shell/PageIcon";
import "@/features/finance/shared/finance.css";
import { dayLabel } from "@/features/finance/shared/format";
import { Disclaimer, HubPage, Quiet, Section } from "@/features/finance/shared/ui";
import { DOC_LABEL, taxMoney, type TaxData } from "@/features/taxes/data";
import "@/features/taxes/taxes.css";
import { AppMenuFor } from "../AppMenuFor";
import { useInstance } from "../data";
import { appName } from "../identity";

/** "CA" → "Canada" in the reader's language; the code itself when the platform has no name for it. */
export function countryName(code: string | undefined): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames(undefined, { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** What the organizer's footer says: an organizer for that country, with no estimate outside the United States. */
export function organizerNote(country: string | undefined): string {
  const where = countryName(country);
  return `An organizer for your ${where ? `${where} ` : ""}tax return: the documents to collect, the deductions you log and the deadlines you add. Ultranote estimates tax only for the United States. Check deadlines and figures with official sources or a tax professional.`;
}

export default function TaxOrganizer({ instanceId, data }: { instanceId: Id; data: TaxData }) {
  const inst = useInstance(instanceId);
  const root = inst?.rootPageId;
  // The app's own pages and databases under its hub (Document checklist, Deductions & credits, Deadlines, …).
  const made = useTree(
    useShallow((s) =>
      root
        ? (s.children.get(root) ?? [])
            .map((id) => s.byId.get(id))
            .filter((m): m is PageMeta => !!m && isTreeVisible(m))
        : [],
    ),
  );
  const title = appName("tax-organizer");
  const country = countryName(data.profile?.country);
  const open = (id: Id | null | undefined) => (id ? () => navigate({ t: "db", id }) : undefined);
  return (
    <HubPage
      title={title}
      menu={<AppMenuFor instanceId={instanceId} title={title} />}
      subtitle={data.profile ? [String(data.year), country, "Organizer, no tax estimate"].filter(Boolean).join(" · ") : null}
      footer={<Disclaimer>{organizerNote(data.profile?.country)}</Disclaimer>}
    >
      <div className="fh-grid" data-tax-organizer="">
        <Documents data={data} onAdd={open(data.dbs.documents)} />
        <Deductions data={data} onOpen={open(data.dbs.deductions)} />
        <Section className="fh-span-12" title="In this app" subtitle="Add deadlines, documents and deductions here; each is an ordinary database you can change." pad={false}>
          {made.length ? (
            <div>
              {made.map((p) => (
                <button key={p.id} type="button" className="tx-doc w-full text-left" data-org-link={p.title} onClick={() => navigate(p.kind === "database" ? { t: "db", id: p.id } : { t: "page", id: p.id })}>
                  <span className="tx-doc-icon" aria-hidden>
                    <PageIcon page={p} size={16} />
                  </span>
                  <span className="tx-doc-main text-body font-semibold">{p.title || "Untitled"}</span>
                  <ChevronRight size={16} className="text-tertiary" aria-hidden />
                </button>
              ))}
            </div>
          ) : (
            <Skeleton height={96} radius={10} />
          )}
        </Section>
      </div>
    </HubPage>
  );
}

function Documents({ data, onAdd }: { data: TaxData; onAdd?: () => void }) {
  const docs = data.docs.filter((d) => d.status !== "n_a");
  const inHand = docs.filter((d) => d.status !== "expected").length;
  return (
    <Section
      className="fh-span-8"
      title="Documents"
      subtitle={docs.length ? `${inHand} of ${docs.length} in hand` : "The slips and statements your return needs."}
      actions={
        onAdd ? (
          <Button size="xs" variant="secondary" icon={Plus} onClick={onAdd}>
            Add a document
          </Button>
        ) : null
      }
      pad={false}
    >
      {!data.dbs.documents ? (
        <Skeleton height={160} radius={10} />
      ) : docs.length ? (
        <div>
          {docs.map((d) => {
            const received = d.status !== "expected";
            return (
              <div key={d.id} className="tx-doc" data-doc={d.name}>
                <span className="tx-doc-icon" data-status={d.status} aria-hidden>
                  {received ? <FileCheck2 size={16} /> : <FileText size={16} />}
                </span>
                <div className="tx-doc-main">
                  <div className="text-body font-semibold">{d.name}</div>
                  <div className="text-caption text-tertiary font-normal truncate">
                    {[d.expected ? `Expected by ${dayLabel(d.expected, true)}` : "", d.notes].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {received ? <Badge tone="outline" icon={Check}>{DOC_LABEL[d.status] ?? d.status}</Badge> : null}
                <Button size="xs" variant="ghost" onClick={() => void data.setDocStatus(d.id, received ? "expected" : "received")}>
                  {received ? "Not yet" : "Got it"}
                </Button>
              </div>
            );
          })}
        </div>
      ) : (
        <Quiet icon={FileText} title="No documents yet" body="Add each slip or statement you expect, such as income slips from employers and banks." action={onAdd ? <Button variant="secondary" icon={Plus} onClick={onAdd}>Add a document</Button> : undefined} />
      )}
    </Section>
  );
}

function Deductions({ data, onOpen }: { data: TaxData; onOpen?: () => void }) {
  const { whole } = taxMoney(data.currency);
  const cats = useMemo(() => data.deductionTotals.byCategory.slice(0, 5), [data.deductionTotals]);
  return (
    <Section
      className="fh-span-4"
      title="Deductions"
      subtitle={data.deductions.length ? <>Logged <Sensitive>{whole(data.deductionTotals.all)}</Sensitive></> : "Costs that may lower your tax."}
      actions={
        onOpen ? (
          <Button size="xs" variant="secondary" icon={Plus} onClick={onOpen}>
            Log one
          </Button>
        ) : null
      }
    >
      {cats.length ? (
        <div className="flex flex-col gap-2">
          {cats.map(([k, v]) => (
            <div key={k} className="flex justify-between text-body-sm">
              <span className="text-secondary">{v.name}</span>
              <span className="tabular font-semibold">
                <Sensitive>{whole(v.total)}</Sensitive>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <Quiet icon={ReceiptText} title="Nothing logged yet" body="Log gifts, medical bills and work costs as they happen, with the receipt." />
      )}
    </Section>
  );
}
