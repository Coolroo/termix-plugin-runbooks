/**
 * Termix's public address and the agent API's, from the server (1.4.18).
 * Under plugin API 2 the page is a frame with no address of its own
 * (window.location is the frame's, and its origin is "null").
 */

import { useEffect, useState } from "react";
import { usePluginApi } from "@termix-ssh/plugin-sdk/frontend";

export interface Addresses {
  /** Termix's address, like https://termix.example; "" while unknown. */
  termix: string;
  /** Runbooks' API under it; "/plugin-api/runbooks" while unknown. */
  agentApi: string;
}

/** What the page shows before the server answers, or when it gives none. */
export const UNKNOWN_ADDRESSES: Addresses = {
  termix: "",
  agentApi: "/plugin-api/runbooks",
};

/** Only an http(s) address the server gave, without a trailing slash. */
export function addressesFrom(data: unknown): Addresses {
  const raw = (data ?? {}) as { termix?: unknown; agentApi?: unknown };
  const clean = (value: unknown) =>
    typeof value === "string" && /^https?:\/\/[^\s]+$/.test(value)
      ? value.replace(/\/+$/, "")
      : "";
  const termix = clean(raw.termix);
  const agentApi = clean(raw.agentApi);
  return {
    termix,
    agentApi: agentApi || UNKNOWN_ADDRESSES.agentApi,
  };
}

export function useAddresses(): Addresses {
  const api = usePluginApi();
  const [addresses, setAddresses] = useState<Addresses>(UNKNOWN_ADDRESSES);
  useEffect(() => {
    let live = true;
    api
      .get("/address")
      .then(({ data }) => {
        if (live) setAddresses(addressesFrom(data));
      })
      .catch(() => {
        // The page keeps the relative path; nothing else depends on it.
      });
    return () => {
      live = false;
    };
  }, [api]);
  return addresses;
}
