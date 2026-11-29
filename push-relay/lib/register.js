import { channelId, mintListenToken, TOKEN_TTL_SEC } from "./channel.js";
import { RelayError } from "./errors.js";
import { bearer } from "./google.js";

                            
                                                                       
                                                        
                   
                                              
                                                                                                
                                  
  

                              
                  
                                                   
                
                       
                    
                                                         
                     
                                                                                                              
                  
  

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

export function jsonResponse(status        , body         )           {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * POST with `Authorization: Bearer <the user's Google token>`. Verifies it with Google, derives the
 * opaque channel id from the verified email, and returns a one-hour listen token for that channel only.
 */
export async function handleRegister(request         , deps              )                    {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "relay is not configured");
    const { email } = await deps.verifyUser(token);
    const channel = await channelId(email, deps.config.hmacSecret);
    const nowSec = deps.nowSec();
    const result                 = {
      channel,
      token: await mintListenToken(channel, nowSec, deps.config.jwtSecret),
      expiresAt: nowSec + TOKEN_TTL_SEC,
      watchTopic: deps.config.watchTopic,
      pollSec: deps.config.pollSec,
    };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`register failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("register failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
