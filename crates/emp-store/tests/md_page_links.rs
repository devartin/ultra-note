//! Markdown import reads `emp://page/<id>` links (fix round 5, r5-md-pagelinks). The export writes a page outside the
//! export as `[Title](emp://page/<id>)`; importing that file into the same workspace gives the mention back (or a
//! link to the page when the label is not the page's name, or the link goes to a block). A link to a page that is not
//! there, is in the trash or is in another workspace keeps only its label text: no link that goes nowhere. The browser
//! preview does the same (src/features/editor/lib/markdownParity.test.ts, "links to pages of the workspace").

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::import::files::ImportFile;
use emp_store::model::{PageCreate, PageKind, TipTapNode};

/// The inline nodes of a paragraph, as `@id` for a mention, `[text](href)` for linked text and the text otherwise.
fn inline(para: &TipTapNode) -> Vec<String> {
    para.children()
        .iter()
        .map(|n| {
            if n.kind == "mention" {
                format!("@{}", n.attr_str("pageId").unwrap_or(""))
            } else {
                let text = n.text.clone().unwrap_or_default();
                match n
                    .marks
                    .iter()
                    .flatten()
                    .find(|m| m.kind == "link")
                    .and_then(|m| m.attrs.as_ref())
                    .and_then(|a| a.get("href"))
                    .and_then(|h| h.as_str())
                {
                    Some(href) => format!("[{text}]({href})"),
                    None => text,
                }
            }
        })
        .collect()
}

#[test]
fn links_to_live_pages_of_the_workspace_come_back_and_others_keep_their_text() {
    let e = env(false);
    let ws = e.workspace();
    let live = e.page(None, "Link target");
    let blank = e.page(None, "");
    let gone = e.page(None, "Gone page");
    e.store.page_delete(std::slice::from_ref(&gone)).unwrap();
    let other_ws = e.store.workspace_create("Elsewhere", None).unwrap().id;
    let elsewhere = e
        .store
        .page_create(PageCreate::new(&other_ws, None, PageKind::Doc, "Far page"))
        .unwrap()
        .meta
        .id;
    let md = format!(
        "[Link target](emp://page/{live})\n\n\
         [Untitled](emp://page/{blank})\n\n\
         [Linked page](emp://page/{live})\n\n\
         [see this](emp://page/{live})\n\n\
         [Link target](emp://page/{live}#blk1)\n\n\
         [Gone page](emp://page/{gone})\n\n\
         [Far page](emp://page/{elsewhere})\n\n\
         [Nowhere](emp://page/pg_doesnotexist0000)\n\n\
         Hi\\![Link target](emp://page/{live})\n"
    );
    let files = vec![ImportFile {
        path: "Links.md".into(),
        bytes: md.into_bytes(),
    }];
    let r = e
        .store
        .import_markdown(&ws, None, files, &NoProgress)
        .unwrap();
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    let tree = e.store.page_tree(&ws).unwrap();
    let page = tree.iter().find(|m| m.title == "Links").unwrap().id.clone();
    let doc = e.store.page_get(&page).unwrap().doc.expect("a document");
    let paras: Vec<Vec<String>> = doc.content[0]
        .children()
        .iter()
        .map(|c| inline(&c.children()[0]))
        .collect();
    assert_eq!(
        paras,
        vec![
            vec![format!("@{live}")],
            vec![format!("@{blank}")],
            vec![format!("@{live}")],
            vec![format!("[see this](emp://page/{live})")],
            vec![format!("[Link target](emp://page/{live}#blk1)")],
            vec!["Gone page".to_owned()],
            vec!["Far page".to_owned()],
            vec!["Nowhere".to_owned()],
            // The export escapes a "!" before a link so it is no image; the mention still comes back after it.
            vec!["Hi!".to_owned(), format!("@{live}")],
        ]
    );
}
