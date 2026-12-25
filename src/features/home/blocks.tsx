/**
 * Home's blocks and their menus: every block can be put away from its own menu and
 * brought back from Home's More menu, where its other actions also have a home. Nothing here is a hover-only path:
 * what a block's menu does, More or the app itself does too.
 */
import { Ellipsis, Eye, EyeOff, LayoutGrid, NotebookPen } from "lucide-react";
import type { ReactNode } from "react";
import { openTodayNote, runCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import { usePrivacy } from "@/stores/privacy";
import { notify } from "@/stores/toasts";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/Menu";

export const HOME_BLOCKS = ["day", "today", "habits", "money", "recent"] as const;
export type HomeBlock = (typeof HOME_BLOCKS)[number];

export const BLOCK_NAME: Record<HomeBlock, string> = { day: "Your day", today: "Today", habits: "Habits", money: "Money", recent: "Recent" };

export const isBlock = (v: unknown): v is HomeBlock => HOME_BLOCKS.includes(v as HomeBlock);

export const openNote = () => void openTodayNote().catch((e) => notify.fromError(e, "Couldn’t open today’s note"));

/** A block's own menu: in its head, there on hover, on focus and while it is open. */
export function BlockMenu({ block, onHide, children }: { block: HomeBlock; onHide: () => void; children?: ReactNode }) {
  return (
    <span className="emp-reveal-actions hm-block-menu">
      <Menu>
        <MenuTrigger asChild>
          <IconButton size="xs" noTooltip label={`${BLOCK_NAME[block]} options`} icon={<Ellipsis size={16} aria-hidden />} />
        </MenuTrigger>
        <MenuContent align="end">
          {children}
          {children ? <MenuSeparator /> : null}
          <MenuItem icon={EyeOff} onSelect={onHide}>
            Hide from Home
          </MenuItem>
        </MenuContent>
      </Menu>
    </span>
  );
}

export interface HomeMoreProps {
  /** The blocks this workspace can show (an app's block comes with the app). */
  blocks: readonly HomeBlock[];
  hidden: ReadonlySet<HomeBlock>;
  onToggle: (block: HomeBlock, shown: boolean) => void;
  /** A money app is here, so amounts can show on Home: "Hide numbers" stands in the menu. */
  numbers: boolean;
  /** First steps, once it was hidden, can come back too. */
  gettingStarted: { shown: boolean; toggle: (shown: boolean) => void } | null;
}

export function HomeMore({ blocks, hidden, onToggle, numbers, gettingStarted }: HomeMoreProps) {
  const masked = usePrivacy((s) => s.hidden);
  return (
    <Menu>
      <MenuTrigger asChild>
        <IconButton size="sm" label="Home options" icon={Ellipsis} data-home-options="" />
      </MenuTrigger>
      <MenuContent align="end" width={220}>
        <MenuItem icon={NotebookPen} shortcut="mod+alt+d" onSelect={openNote}>
          Today’s note
        </MenuItem>
        <MenuItem icon={LayoutGrid} onSelect={() => navigate({ t: "lifeapps" })}>
          Add an app
        </MenuItem>
        {numbers ? (
          <MenuItem icon={masked ? Eye : EyeOff} shortcut="mod+shift+h" onSelect={() => runCommand("privacy.toggle")}>
            {masked ? "Show numbers" : "Hide numbers"}
          </MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuLabel>Show on Home</MenuLabel>
        {blocks.map((b) => (
          <MenuCheckboxItem key={b} checked={!hidden.has(b)} onCheckedChange={(v) => onToggle(b, v)}>
            {BLOCK_NAME[b]}
          </MenuCheckboxItem>
        ))}
        {gettingStarted ? (
          <MenuCheckboxItem checked={gettingStarted.shown} onCheckedChange={gettingStarted.toggle}>
            First steps
          </MenuCheckboxItem>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
