//! Renaming a payee everywhere (1.0): every transaction that carries the name, and the imports still to come.

use super::*;

/// `finance_payee_rename` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PayeeRenameReq {
    instance_id: String,
    /// The name as it is shown now ("Netflix.com").
    from: String,
    to: String,
}

/// The cells a row had before, for undo (`db_rows_update`).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellsBefore {
    /// Row id.
    pub id: String,
    /// Cell by property id (`None` = it was empty).
    pub values: BTreeMap<String, Option<CellValue>>,
}

/// `finance_payee_rename` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayeeRenamedDto {
    /// Transactions that got the new name.
    pub renamed: usize,
    /// Every changed cell as it was.
    pub undo: Vec<CellsBefore>,
}

/// Whether `t` is shown as, or was printed by the bank as, `key` (a [`emp_finance::payee::payee_key`]).
pub fn carries_name(l: &Ledger, t: &Txn, key: &str) -> bool {
    if t.split_parent.is_some() {
        return false;
    }
    let k = emp_finance::payee::payee_key;
    let imported = l.txn_meta.get(&t.id).is_some_and(|m| m.source == "import");
    k(&t.payee) == key || (imported && k(&emp_finance::payee::clean(&t.raw)) == key)
}

/// `finance_payee_rename` (testable body).
pub fn payee_rename(store: &Store, req: &PayeeRenameReq) -> ApiResult<PayeeRenamedDto> {
    let (from, to) = (req.from.trim(), req.to.trim());
    validate::non_empty("from", from, 500)?;
    validate::non_empty("to", to, 500)?;
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("transactions")?;
    let key = emp_finance::payee::payee_key(from);
    let raw_col = d
        .col_id("txn.raw", &[])
        .unwrap_or_else(|| d.title_id().to_owned());
    let payee_col = d.col_id("txn.payee", &["Payee"]);
    let pid = match &payee_col {
        Some(_) => payee_row(store, &l, to)?,
        None => None,
    };
    let rows: HashMap<&str, &RowDto> = d.rows.iter().map(|r| (r.id.as_str(), r)).collect();
    let (parts, _) = l.txn_index();
    let mut updates: Vec<RowUpdate> = Vec::new();
    let mut undo: Vec<CellsBefore> = Vec::new();
    let mut set = |r: &RowDto, values: BTreeMap<String, Option<CellValue>>| {
        undo.push(CellsBefore {
            id: r.id.clone(),
            values: values
                .keys()
                .map(|k| (k.clone(), r.values.get(k).cloned()))
                .collect(),
        });
        updates.push(RowUpdate {
            id: r.id.clone(),
            values,
            base_rev: None,
        });
    };
    let mut renamed = 0usize;
    for t in l.txns.iter().filter(|t| carries_name(&l, t, &key)) {
        let Some(r) = rows.get(t.id.as_str()) else {
            continue;
        };
        if t.payee == to {
            continue;
        }
        let mut values = BTreeMap::new();
        let linked = match (&payee_col, &pid) {
            (Some(c), Some(id)) => {
                values.insert(c.clone(), Some(rel_cell(Some(id))));
                true
            }
            _ => false,
        };
        // The bank's own text stays with an imported row; a name typed by hand is the text itself.
        let imported = l.txn_meta.get(&t.id).is_some_and(|m| m.source == "import");
        if !linked || !imported {
            values.insert(raw_col.clone(), Some(CellValue::text(to)));
            for part in parts.get(t.id.as_str()).into_iter().flatten() {
                if let Some(p) = rows.get(part.id.as_str()) {
                    set(
                        p,
                        BTreeMap::from([(raw_col.clone(), Some(CellValue::text(to)))]),
                    );
                }
            }
        }
        set(r, values);
        renamed += 1;
    }
    // The next import finds the bank's name among the payee's other names, with those the old payee already had.
    if let Some(id) = &pid
        && let Some(p) = Ledger::load(store, &req.instance_id)?.dbs.get("payees")
        && let Some(col) = p.keyed_id("aliases", &["Aliases"])
        && let Some(row) = p.rows.iter().find(|r| &r.id == id)
    {
        let names = |r: &RowDto| -> Vec<String> {
            text(r.values.get(&col))
                .split([',', ';', '\n'])
                .map(str::trim)
                .filter(|a| !a.is_empty())
                .map(str::to_owned)
                .collect()
        };
        let mut all = names(row);
        let old = p
            .rows
            .iter()
            .find(|r| &r.id != id && emp_finance::payee::payee_key(&p.title(r)) == key);
        let more = old.map(&names).unwrap_or_default();
        // A comma inside a bank's name would cut it in two.
        for a in std::iter::once(from.replace([',', ';', '\n'], " ")).chain(more) {
            let k = emp_finance::payee::payee_key(&a);
            if k != emp_finance::payee::payee_key(to)
                && !all.iter().any(|x| emp_finance::payee::payee_key(x) == k)
            {
                all.push(a);
            }
        }
        if all != names(row) {
            set(
                row,
                BTreeMap::from([(col.clone(), Some(CellValue::text(&all.join(", "))))]),
            );
        }
    }
    for chunk in updates.chunks(1_000) {
        store.db_rows_update(chunk.to_vec())?;
    }
    Ok(PayeeRenamedDto { renamed, undo })
}

/// `finance_payee_rename({ instanceId, from, to }) → { renamed, undo }`: gives every transaction called `from` the name `to`
/// and remembers `from` among the payee's other names, so the next import is named right by itself. `undo` holds every
/// changed cell as it was.
#[tauri::command]
pub async fn finance_payee_rename(
    app: AppHandle,
    req: PayeeRenameReq,
) -> ApiResult<PayeeRenamedDto> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        payee_rename(&store, &req)
    })
    .await
}
