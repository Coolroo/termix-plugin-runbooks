/**
 * Termix's public address as the server sees it (1.4.18). Under plugin API 2
 * the page runs in a frame with no address of its own, so the agent API
 * address on the Agent tokens page and a runbook link's "Open in Termix"
 * come from here.
 */

import type { Router } from "express";
import { wrap } from "../core/http.js";
import type { PersonKit } from "./person-kit.js";

/** The address without a trailing slash; "" when core gives none. */
export function trimmedBase(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\/+$/, "") : "";
}

export function registerAddressRoute(router: Router, kit: PersonKit): void {
  const { ctx, use } = kit;

  /**
   * @openapi
   * /plugin-api/runbooks/address:
   *   get:
   *     summary: Termix's public address and the agent API's
   *     description: >
   *       { termix, agentApi }: Termix's address as the server sees this
   *       request, and Runbooks' API address under it. Both are "" when
   *       Termix gives no address.
   *     tags: [Runbooks]
   *     responses:
   *       200: { description: The addresses }
   */
  router.get(
    "/address",
    ...use,
    wrap(async (req) => {
      const termix = trimmedBase(ctx.http.baseUrl(req));
      return {
        termix,
        agentApi: termix ? `${termix}/plugin-api/${ctx.manifest.id}` : "",
      };
    }),
  );
}
