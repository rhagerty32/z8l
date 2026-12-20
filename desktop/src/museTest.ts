import type { MuseConfig } from "./museConfig.ts";

export type MuseTestState =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "ok"; status: number; message: string; detail: string }
  | { phase: "error"; message: string; status?: number; failure?: string };

type MuseApi = {
  musePost?: (payload: { jobsUrl: string; key: string; kind: "test" }) => Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    failure?: string;
  }>;
};

export async function runMuseTest(api: MuseApi | null | undefined, config: Pick<MuseConfig, "jobsUrl" | "key">): Promise<MuseTestState> {
  if (!config.jobsUrl.trim() || !config.key.trim()) {
    return { phase: "error", message: "Create the inbox first." };
  }
  if (!api?.musePost) {
    return { phase: "error", message: "The test only works in the z8l desktop app." };
  }
  try {
    const result = await api.musePost({ jobsUrl: config.jobsUrl.trim(), key: config.key, kind: "test" });
    if (result.ok) {
      const status = result.status ?? 200;
      return {
        phase: "ok",
        status,
        message: `Delivered (${status})`,
        detail: "Look for the reply in your Muse chat.",
      };
    }
    return {
      phase: "error",
      message: result.error ?? "The test did not go through.",
      status: result.status,
      failure: result.failure,
    };
  } catch {
    return { phase: "error", message: "Could not reach the Muse inbox. Check your connection.", failure: "network" };
  }
}
