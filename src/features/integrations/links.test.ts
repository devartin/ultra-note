import { describe, expect, it } from "vitest";
import { checkGoogleLink, DOC_LINK_HELP, grantedLabel, hasScope, OPEN_LINK_LABEL, SHEET_LINK_HELP, signInLinkOf } from "./links";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz";

// The same cases as Rust's `links_are_checked_before_anything_is_sent` (src-tauri/src/commands/google.rs).
describe("checkGoogleLink", () => {
  it("accepts Docs and Sheets links and bare ids", () => {
    expect(checkGoogleLink(`https://docs.google.com/document/d/${ID}/edit`, "doc")).toBeNull();
    expect(checkGoogleLink(`  https://docs.google.com/document/d/${ID}/edit  `, "doc")).toBeNull();
    expect(checkGoogleLink(ID, "doc")).toBeNull();
    expect(checkGoogleLink(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, "sheet")).toBeNull();
    expect(checkGoogleLink(`https://docs.google.com/a/example.com/spreadsheets/d/${ID}/edit`, "sheet")).toBeNull();
  });

  it("says which entry to use for the other kind", () => {
    expect(checkGoogleLink(`https://docs.google.com/spreadsheets/d/${ID}/edit`, "doc")).toMatch(/^That’s a link to a Google Sheet/);
    expect(checkGoogleLink(`https://docs.google.com/document/d/${ID}/edit`, "sheet")).toMatch(/^That’s a link to a Google Doc/);
    expect(checkGoogleLink("https://drive.google.com/file/d/abc/view", "doc")).toMatch(/Google Drive link/);
    expect(checkGoogleLink("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMn/edit", "doc")).toMatch(/not Slides/);
  });

  it("explains what to paste for anything else", () => {
    for (const bad of [
      "",
      "hello",
      "https://docs.google.com.evil.io/document/d/1AbCdEfGhIjKlMnOp/edit",
      "http://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr/edit",
      "https://docs.google.com/document/u/0/",
      "https://example.com/document/d/1AbCdEfGhIjKlMnOpQr/edit",
    ]) {
      expect(checkGoogleLink(bad, "doc")).toBe(DOC_LINK_HELP);
    }
    expect(checkGoogleLink("nope", "sheet")).toBe(SHEET_LINK_HELP);
  });
});

describe("scopes", () => {
  it("names what the account allows", () => {
    const a = {
      scopes: ["openid", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/documents.readonly"],
    };
    expect(hasScope(a, "docs_import")).toBe(true);
    expect(hasScope(a, "export")).toBe(false);
    expect(grantedLabel(a)).toBe("Calendar and Docs");
    expect(grantedLabel({ scopes: [] })).toBe("");
  });
});

// Rust `connect_label` / `a_browser_that_does_not_open_hands_the_link_to_the_dialog`.
describe("signInLinkOf", () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y";
  it("finds the link after the label Rust sends when no browser opens", () => {
    expect(signInLinkOf(`${OPEN_LINK_LABEL}${url}`)).toBe(url);
  });
  it("ignores ordinary progress and links to other sites", () => {
    expect(signInLinkOf("Waiting for you to finish in your browser")).toBeNull();
    expect(signInLinkOf(`${OPEN_LINK_LABEL}https://evil.example.com/auth`)).toBeNull();
    expect(signInLinkOf(`${OPEN_LINK_LABEL}http://accounts.google.com/auth`)).toBeNull();
  });
});
