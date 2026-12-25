/**
 * The top of Home (docs/design/LOOK.md §4): the day in one small line, with a public holiday's name beside it in words, and
 * under it the one headline that says what now. Nothing here has a colour.
 */
import { memo } from "react";
import { dayText, toDate } from "@/lib/dates";
import type { Status } from "./status";

export interface DateHeadProps {
  today: string;
  holiday: string | null;
  /** Null while the day loads. */
  status: Pick<Status, "lead" | "then"> | null;
}

export const DateHead = memo(function DateHead({ today, holiday, status }: DateHeadProps) {
  return (
    <header className="hm-head">
      <h1 className="hm-date">
        {dayText(toDate(today), { weekday: "long", month: "long", day: "numeric" })}
        {holiday ? (
          <>
            <span className="hm-sep" aria-hidden>
              {" · "}
            </span>
            <span className="sr-only">, </span>
            {holiday}
          </>
        ) : null}
      </h1>
      {/* Its place is kept while the day loads, so nothing below moves. */}
      <p className="hm-status">
        {status ? (
          <>
            {status.lead}
            {status.then ? (
              <>
                {" "}
                <span>{status.then}</span>
              </>
            ) : null}
          </>
        ) : (
          "\u00a0"
        )}
      </p>
    </header>
  );
});
