//! Folder import links to the folder's own page (r3-x-selflink): `[[Notes]]`, `../Notes` and `.` from a file in
//! `Notes/` are that folder's page, and an empty `[[ ]]` is no link: it stays as written (it used to resolve to the
//! folder the file is in, while the browser preview dropped it). The preview does the same
//! (src/features/editor/lib/folderImport.mock.test.ts).

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::import::files::ImportFile;

#[test]
fn links_to_the_folder_page_resolve_and_an_empty_wikilink_stays_text() {
    let e = env(false);
    let ws = e.workspace();
    let files = vec![
        ImportFile {
            path: "Notes/Plan.md".into(),
            bytes: b"Up [[Notes]], [the folder](../Notes) and [here](.). Empty [[ ]] and [[ | x]]. See [[Other]].\n"
                .to_vec(),
        },
        ImportFile {
            path: "Notes/Other.md".into(),
            bytes: b"Other page\n".to_vec(),
        },
    ];
    let r = e
        .store
        .import_markdown(&ws, None, files, &NoProgress)
        .unwrap();
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    let tree = e.store.page_tree(&ws).unwrap();
    let id = |t: &str| tree.iter().find(|m| m.title == t).unwrap().id.clone();
    let (folder, plan, other) = (id("Notes"), id("Plan"), id("Other"));
    let doc = e.store.page_get(&plan).unwrap().doc.expect("a document");
    let para = &doc.content[0].children()[0].children()[0];
    let mut inline: Vec<String> = Vec::new();
    for n in para.children() {
        if n.kind == "mention" {
            inline.push(format!("@{}", n.attr_str("pageId").unwrap_or("")));
        } else if let Some(last) = inline.last_mut().filter(|l| !l.starts_with('@')) {
            last.push_str(n.text.as_deref().unwrap_or(""));
        } else {
            inline.push(n.text.clone().unwrap_or_default());
        }
    }
    let at = |id: &str| format!("@{id}");
    assert_eq!(
        inline,
        vec![
            "Up ".to_owned(),
            at(&folder),
            ", ".into(),
            at(&folder),
            " and ".into(),
            at(&folder),
            ". Empty [[ ]] and [[ | x]]. See ".into(),
            at(&other),
            ".".into(),
        ]
    );
}
