/**
 * The calendar export (.ics) out of an encrypted workspace asks for the password first, in the browser preview as on
 * desktop (Rust `require_export_reauth` on `ics_export`, r3-x-icsreauth), like page, database and spreadsheet exports.
 * An unencrypted workspace has nothing to protect.
 */
import { describe, expect, test } from "vitest";
import { expectCode, mockApi } from "@/test/helpers";

type Backend = Awaited<ReturnType<typeof mockApi>>["backend"];
type Api = Awaited<ReturnType<typeof mockApi>>["api"];

/** A database with a date property and one dated row. */
async function datedDb(api: Api, backend: Backend) {
  const ws = backend.ctx.workspaceId();
  const { page, schema } = await api.db.create({ workspaceId: ws, parentId: null, title: "Appointments", inline: false, properties: [{ name: "When", type: "date" }] });
  const date = schema.properties.find((p) => p.type === "date")!;
  await api.db.rowCreate({ databaseId: page.id, values: { [schema.database.primaryPropId]: { t: "text", v: [{ text: "Dentist" }] }, [date.id]: { t: "date", v: { start: "2026-12-10", time: false } } } });
  return { databaseId: page.id, dateProp: date.id };
}

describe("calendar export needs re-auth in an encrypted workspace (mock = desktop)", () => {
  test("asks for the password, then writes the file", async () => {
    const { api, backend } = await mockApi({ encrypted: true });
    const source = await datedDb(api, backend);
    const grant = (name: string) => backend.ctx.grants.saveGrant("export", name).grantId;
    await expectCode(api.ics.export({ source, grantId: grant("a.ics") }), "REAUTH_REQUIRED");
    await api.vault.reauth({ password: "demo" });
    expect((await api.ics.export({ source, grantId: grant("b.ics") })).events).toBe(1);
  });

  test("an unencrypted workspace exports without asking", async () => {
    const { api, backend } = await mockApi();
    const source = await datedDb(api, backend);
    const grant = backend.ctx.grants.saveGrant("export", "open.ics").grantId;
    expect((await api.ics.export({ source, grantId: grant })).events).toBe(1);
  });
});
