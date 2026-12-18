import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { api, body, type Schemas } from "../api/client";
import { ago, bytes, stamp } from "../format";
import { Failure, Loading, Panel } from "../ui";

type Attempt = Schemas["Par2Attempt"];

const states = [
  ["running", "Running"],
  ["publishing", "Verifying repair"],
  ["queued", "Queued"],
  ["deferred", "Deferred"],
  ["limit", "Repair limit reached"],
  ["unsupported", "Cannot repair locally"],
  ["repaired", "Repaired"],
  ["healthy", "Healthy"],
  ["superseded", "Source changed"],
] as const;

function AttemptRows({ attempts }: { attempts: Attempt[] }) {
  const now = Date.now();
  return (
    <ul className="divide-y border-t">
      {attempts.map((row) => {
        const waiting = row.state === "queued" || row.state === "deferred" || row.state === "publishing";
        return (
          <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2">
            <Link
              to={`/explorer?${new URLSearchParams({ item: row.item })}`}
              className="break-all font-mono text-xs hover:underline"
              aria-label={`Open source ${row.item} in Explorer`}
            >
              {row.item}
            </Link>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
              {row.urgent && <span>Playback or warming priority</span>}
              <span>{row.attempts} {row.attempts === 1 ? "attempt" : "attempts"}</span>
              {row.patch_articles > 0 && <span>{row.patch_articles} repaired · {bytes(row.patch_bytes)}</span>}
              <span title={stamp(row.updated_at)}>Updated {ago(row.updated_at)}</span>
              {waiting && (
                <span title={stamp(row.next_attempt)}>
                  {row.next_attempt <= now ? "Eligible for retry" : `Retry eligible ${ago(row.next_attempt)}`}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function AttemptGroups({ attempts }: { attempts: Attempt[] }) {
  const groups = new Map<string, Map<string, Attempt[]>>();
  for (const row of attempts) {
    const reasons = groups.get(row.state) ?? new Map<string, Attempt[]>();
    const reason = row.reason ?? "";
    const rows = reasons.get(reason) ?? [];
    rows.push(row);
    reasons.set(reason, rows);
    groups.set(row.state, reasons);
  }
  const knownStates = new Map<string, string>(states);
  for (const state of groups.keys()) {
    if (!knownStates.has(state)) knownStates.set(state, state);
  }
  return (
    <Panel className="divide-y">
      {[...knownStates].flatMap(([state, label]) =>
        [...(groups.get(state) ?? [])].map(([reason, rows]) => (
          <details key={`${state}:${reason}`} className="group/par2">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open/par2:rotate-90" />
              <span className="flex-1">
                <span className="font-medium">{label}</span>
                {reason && <span className="block text-xs text-muted-foreground sm:inline sm:before:content-['_·_']">{reason}</span>}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {rows.length} {rows.length === 1 ? "record" : "records"}
              </span>
            </summary>
            <AttemptRows attempts={rows} />
          </details>
        )),
      )}
    </Panel>
  );
}

export function Par2Attempts() {
  const query = useQuery({
    queryKey: ["par2-attempts"],
    queryFn: () => body(api.GET("/api/v1/health/par2")),
    refetchInterval: 10_000,
  });
  if (query.isSuccess && query.data.length === 0) return null;

  return (
    <section className="mb-6 space-y-3" aria-labelledby="par2-attempts-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="par2-attempts-heading" className="font-medium">Local PAR2 repair</h2>
        {query.data?.length === 128 && <p className="text-xs text-muted-foreground">Showing the latest 128 repair records</p>}
      </div>
      {query.isPending ? <Loading /> : query.isError ? <Failure error={query.error} /> : <AttemptGroups attempts={query.data} />}
    </section>
  );
}
