import { channelFromListenToken, pingKey } from "./channel.js";
import { RelayError } from "./errors.js";
import { bearer } from "./google.js";
                                        
import { jsonResponse } from "./register.js";

                          
                   
                      
                                              
                                                        
                                                                                                          
                    
                                  
  

                            
                                                                                    
                           
                                    
                  
  

/**
 * GET with `Authorization: Bearer <listen token from gmail-register>`. One Redis GET, no loop, no hold:
 * a Vercel Hobby function is billed for provisioned memory (2 GB, fixed) for as long as a request is open, so
 * holding a request open for minutes per app would use the whole 360 GB-hour monthly allowance in a week.
 * The channel comes only from the verified token, so a caller can read nothing but their own mailbox's ping.
 */
export async function handleListen(request         , deps            )                    {
  if (request.method !== "GET") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (deps.disabled) throw new RelayError(503, "relay is switched off");
    if (!deps.config) throw new RelayError(500, "relay is not configured");
    const channel = await channelFromListenToken(token, deps.config.jwtSecret, deps.nowSec());
    // Only a valid token gets this far, so a bad token is a 401 even before Redis is attached.
    if (!deps.redis) throw new RelayError(500, "relay is not configured");
    const value = await deps.redis.command(["GET", pingKey(channel)]);
    const historyId = typeof value === "string" && /^\d{1,20}$/.test(value) ? value : typeof value === "number" ? String(value) : null;
    const result               = { historyId, pollSec: deps.config.pollSec };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`listen failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("listen failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
