/**
 * Page info, "Linked from": the pages and database rows that link here, and under them, folded, the places that say this
 * page's title without linking ("Also mentioned in 3 places"). A place opens where it is said; Link turns the words into
 * a link right there, and can be undone.
 */
import { ChevronRight, Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { navigate } from "@/app/router";
import { api, hasCode } from "@/backend";
import type { Backlink, Id, PageMeta, TipTapDoc } from "@/backend/types";
import { readableSnippet } from "@/features/editor/lib/dateText";
import { notify } from "@/stores/toasts";
import { offerUndo } from "@/stores/undo";
import { linkInBlock } from "./linkMention";
import { PageIcon } from "./PageIcon";

/** More than anybody goes through by hand; the line says "50 or more". */
const MOST = 50;

const open = (l: Backlink) => navigate(l.sourceKind === "row" ? { t: "row", id: l.sourceId } : { t: "page", id: l.sourceId, blockId: l.blockId });

function Place({ link: l, action }: { link: Backlink; action?: React.ReactNode }) {
  const db = l.sourcePath?.[l.sourcePath.length - 1];
  return (
    <li className="emp-linked-row">
      <button type="button" onClick={() => open(l)}>
        <span className="title">
          <PageIcon icon={l.sourceIcon} size={15} />
          <span className="name">{l.sourceTitle || "Untitled"}</span>
          {db ? <span className="where">{db}</span> : null}
        </span>
        {l.snippet ? <span className="said">{readableSnippet(l.snippet)}</span> : null}
      </button>
      {action}
    </li>
  );
}

async function readDoc(l: Backlink): Promise<{ doc: TipTapDoc | null; docRev: number }> {
  return l.sourceKind === "row" ? api.db.rowGet({ id: l.sourceId }) : api.page.get({ id: l.sourceId });
}

/** Links the words of one place; Undo puts them back as they were. */
async function linkPlace(l: Backlink, page: { id: Id; title: string }, changed: () => void): Promise<void> {
  const ownerKind = l.sourceKind === "row" ? ("row" as const) : ("page" as const);
  const save = async (doc: TipTapDoc, baseRev: number) => (await api.page.saveDoc({ ownerId: l.sourceId, ownerKind, doc, baseRev })).rev;
  const link = async () => {
    const { doc, docRev } = await readDoc(l);
    const next = doc && l.blockId ? linkInBlock(doc, l.blockId, page.title, page.id) : null;
    if (!doc || !next) return null;
    return { before: doc, rev: await save(next, docRev) };
  };
  const moved = () => notify.info("That text has changed", { description: "Open it to see what it says now." });
  try {
    let made = await link();
    changed();
    if (!made) return void moved();
    offerUndo(
      {
        label: "Link",
        do: async () => {
          made = await link();
          changed();
        },
        undo: async () => {
          if (made) await save(made.before, made.rev);
          changed();
        },
      },
      `Linked in “${l.sourceTitle || "Untitled"}”`,
    );
  } catch (e) {
    changed();
    if (hasCode(e, "CONFLICT")) moved();
    else notify.fromError(e, "Couldn’t link it");
  }
}

export function LinkedFrom({ meta, bump, skeleton }: { meta: PageMeta; bump: number; skeleton: React.ReactNode }) {
  const [links, setLinks] = useState<Backlink[] | null>(null);
  const [said, setSaid] = useState<Backlink[]>([]);
  const [unfolded, setUnfolded] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => setUnfolded(false), [meta.id]);
  useEffect(() => {
    let live = true;
    void api.page.backlinks({ id: meta.id }).then((r) => live && setLinks(r), () => live && setLinks([]));
    void api.page.unlinkedMentions({ id: meta.id, limit: MOST }).then((r) => live && setSaid(r), () => live && setSaid([]));
    return () => {
      live = false;
    };
  }, [meta.id, meta.title, bump, again]);
  return (
    <section aria-labelledby="bl-h">
      <h3 id="bl-h" className="mb-2 flex items-center gap-1.5 text-caption text-tertiary">
        <Link2 size={12} aria-hidden /> Linked from
      </h3>
      {!links ? (
        skeleton
      ) : links.length ? (
        <ul className="flex flex-col gap-1">
          {links.map((l, i) => (
            <Place key={`${l.sourceId}${l.blockId ?? ""}${i}`} link={l} />
          ))}
        </ul>
      ) : (
        <p className="px-2 text-body-sm text-tertiary">No pages link here yet. Type @ in another page to mention this one.</p>
      )}
      {said.length ? (
        <div className="mt-3">
          <button type="button" className="emp-linked-more" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
            <ChevronRight size={13} aria-hidden />
            Also mentioned in {said.length >= MOST ? `${MOST} or more places` : said.length === 1 ? "1 place" : `${said.length} places`}
          </button>
          {unfolded ? (
            <ul className="mt-1 flex flex-col gap-1">
              {said.map((l) => (
                <Place
                  key={`${l.sourceId}${l.blockId ?? ""}`}
                  link={l}
                  action={
                    <button type="button" className="emp-linked-key" aria-label={`Link it in “${l.sourceTitle || "Untitled"}”`} onClick={() => void linkPlace(l, meta, () => setAgain((n) => n + 1))}>
                      Link
                    </button>
                  }
                />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
