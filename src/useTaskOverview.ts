import { useEffect, useRef, useState } from "react";
import type { ClientApi } from "../shared/clientTypes";
import type { MainOverview } from "../shared/mainAgent";

type BoardClient = Pick<ClientApi, "mainOverview">;

export function useTaskOverview(client: BoardClient, card: {id: string}, enabled = true) {
  const [data, setData] = useState<MainOverview>();
  const [error, setError] = useState("");
  const pending = useRef<{ client: BoardClient; task: string; result: Promise<MainOverview> } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    // Each successful board poll supplies a new card. Old executions and
    // source-turn costs can finish without changing the current receipts.
    let live = true;
    if (pending.current?.client !== client || pending.current.task !== card.id) {
      const result = client.mainOverview({ view: "task", task: card.id });
      pending.current = { client, task: card.id, result };
    }
    const request = pending.current;
    void request.result.then(result => {
      if (live) { setData(result); setError(""); }
    }, err => { if (live) setError(String(err)); }).finally(() => {
      if (pending.current === request) pending.current = null;
    });
    return () => { live = false; };
  }, [client, card, enabled]);
  return { data, error };
}
