/** A dialog a palette command opens that has no screen of its own to live in; CommandDialogs.tsx renders it. */
import { create } from "zustand";
import type { PageMeta } from "@/backend/types";

export type CommandDialog = { kind: "google"; meta: PageMeta };

export const useCommandDialog = create<{ dialog: CommandDialog | null }>()(() => ({ dialog: null }));

export const askCommandDialog = (dialog: CommandDialog | null): void => useCommandDialog.setState({ dialog });
