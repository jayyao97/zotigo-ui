import { useEffect, useState } from "react";
import type { ProfilesResponse } from "@zotigo/shared/zotigod";
import { useDaemon } from "../../platform/context";

// A missing directory must not resolve a workspace key against the global catalog.
export function useScheduleProfiles(root?: string) {
  const daemon = useDaemon();
  const [loaded, setLoaded] = useState<{ root: string; catalog: ProfilesResponse }>();
  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    if (root) void daemon.profiles(root).then(catalog => {
      if (active) setLoaded({ root, catalog });
    }).catch(() => { /* The stored profile key is the offline label. */ });
    return () => { active = false; };
  }, [daemon, root]);
  return loaded && loaded.root === root ? loaded.catalog : undefined;
}
