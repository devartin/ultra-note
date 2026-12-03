/**
 * The browser mock's Google commands follow Rust (src-tauri/src/commands/google.rs `save_client`, `disconnect_local`,
 * `status_of`, `account_to_update`; held by `changing_the_client_keeps_the_saved_secret_unless_a_new_one_is_given`
 * and `disconnecting_keeps_the_events_visible_until_they_are_deleted`).
 */
import { describe, expect, it } from "vitest";
import { expectCode, mockApi } from "@/test/helpers";

const CLIENT = "1234-abc.apps.googleusercontent.com";
const RANGE = { from: "2026-10-01", to: "2027-01-31", sources: ["google" as const] };

describe("google_set_client (mock parity)", () => {
  it("keeps the saved secret for the same client and makes another client bring its own", async () => {
    const { api } = await mockApi();
    await expectCode(api.google.setClient({ clientId: CLIENT }), "INVALID");
    await api.google.setClient({ clientId: CLIENT, clientSecret: "GOCSPX-one" });
    // "Leave empty to keep the saved one".
    await api.google.setClient({ clientId: CLIENT });
    await api.google.setClient({ clientId: CLIENT, clientSecret: "  " });
    expect((await api.google.status()).clientConfigured).toBe(true);
    // Another client can't borrow the saved secret.
    const e = await api.google.setClient({ clientId: "999-other.apps.googleusercontent.com" }).catch((x: unknown) => x as { code: string; message: string; details?: { field?: string } });
    expect(e).toMatchObject({ code: "INVALID", details: { field: "clientSecret" } });
    expect((e as { message: string }).message).toMatch(/belongs to the client you used before/);
  });
});

describe("google_disconnect (mock parity)", () => {
  it("keeps the calendar events visible until they are deleted, and a reconnect picks them up", async () => {
    const { api } = await mockApi();
    const before = await api.google.status();
    expect(before.accounts).toHaveLength(1);
    const id = before.accounts[0].id;
    const events = (await api.calendar.events(RANGE)).length;
    expect(events).toBeGreaterThan(0);

    await api.google.disconnect({ accountId: id, revoke: false, deleteCache: false });
    const kept = await api.google.status();
    expect(kept.accounts).toEqual([]);
    expect(kept.kept).toEqual([{ accountId: id, email: before.accounts[0].email }]);
    expect((await api.calendar.events(RANGE)).length).toBe(events);

    // Deleting the kept events removes everything.
    await api.google.disconnect({ accountId: id, revoke: false, deleteCache: true });
    const gone = await api.google.status();
    expect(gone.kept).toEqual([]);
    expect(await api.calendar.events(RANGE)).toEqual([]);
  });

  it("deletes everything when asked", async () => {
    const { api } = await mockApi();
    const id = (await api.google.status()).accounts[0].id;
    await api.google.disconnect({ accountId: id, revoke: true, deleteCache: true });
    const st = await api.google.status();
    expect(st.accounts).toEqual([]);
    expect(st.kept).toEqual([]);
    expect(await api.calendar.events(RANGE)).toEqual([]);
  });
});
