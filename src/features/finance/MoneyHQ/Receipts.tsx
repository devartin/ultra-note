/**
 * The receipts of a transaction: a picture or PDF kept with it, copied into the vault like every other file. One quiet row
 * in the dialogs; dropping a file on a row of the list does the same (`keepReceipts`).
 */
import { Paperclip, X } from "lucide-react";
import { useState } from "react";
import { api } from "@/backend";
import { pickFiles, uploadBlob } from "@/features/editor/lib/assets";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";

export interface Receipt {
  assetId: string;
  name: string;
}

export const RECEIPT_TYPES = "image/*,application/pdf";
const MAX = 25 * 1024 * 1024;
const isReceipt = (f: File) => /^image\/|^application\/pdf$/.test(f.type) || /\.(pdf|png|jpe?g|gif|webp|heic)$/i.test(f.name);

/** Copies files into the vault; what is no picture or PDF, or too large, is said and left out. */
export async function keepReceipts(files: File[]): Promise<Receipt[]> {
  const ws = useWorkspace.getState().workspace?.id;
  const good = files.filter((f) => isReceipt(f) && f.size <= MAX);
  const out: Receipt[] = [];
  if (good.length < files.length) notify.warning("A receipt is a picture or a PDF of up to 25 MB", { description: `${files.length - good.length === 1 ? "One file was" : `${files.length - good.length} files were`} left out.` });
  if (!ws) return out;
  for (const f of good) {
    try {
      const a = await uploadBlob(ws, f, f.name || "Receipt");
      out.push({ assetId: a.id, name: f.name || "Receipt" });
    } catch (e) {
      notify.fromError(e, "Couldn’t keep the receipt");
    }
  }
  return out;
}

export function ReceiptField({ value, onChange }: { value: Receipt[]; onChange: (v: Receipt[]) => void }) {
  const [busy, setBusy] = useState(false);
  const add = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const kept = await keepReceipts(files);
    setBusy(false);
    if (kept.length) onChange([...value, ...kept].slice(0, 20));
  };
  return (
    <div
      role="group"
      aria-label="Receipt"
      className="mo-receipts"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void add([...e.dataTransfer.files]);
      }}
    >
      {value.map((r) => (
        <div key={r.assetId} className="mo-receipt">
          <Paperclip size={14} className="text-icon flex-none" aria-hidden />
          <button type="button" className="mo-inline truncate" onClick={() => void api.asset.openExternal({ id: r.assetId }).catch((e) => notify.fromError(e, "Couldn’t open the receipt"))}>
            {r.name}
          </button>
          <IconButton size="sm" icon={X} label={`Remove ${r.name}`} className="ml-auto" onClick={() => onChange(value.filter((x) => x !== r))} />
        </div>
      ))}
      <Button size="sm" variant="link" type="button" icon={Paperclip} loading={busy} className="self-start" onClick={() => void pickFiles(RECEIPT_TYPES, true).then(add)}>
        {value.length ? "Add another" : "Add a receipt (picture or PDF)"}
      </Button>
    </div>
  );
}
