import { RelayError } from "./errors.js";
                                             

/**
 * Upstash Redis over its REST API: one POST per command, `["CMD", arg, ...]`. REST has no blocking reads
 * (BLPOP and friends are unsupported there), which is why gmail-listen is a cheap single GET, not a hold.
 */
                                                                                

export function createRedis(fetchFn           , config                                )        {
  const url = config.url.replace(/\/+$/, "");
  return {
    async command(args) {
      let response          ;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
          body: JSON.stringify(args),
        });
      } catch {
        throw new RelayError(503, "could not reach Redis");
      }
      // Upstash answers 4xx/429 once the free monthly command cap or the rate limit is hit.
      if (!response.ok) throw new RelayError(503, `Redis refused the command (${response.status})`);
      const body = (await response.json())                                         ;
      if (body.error) throw new RelayError(503, "Redis error");
      return body.result ?? null;
    },
  };
}
