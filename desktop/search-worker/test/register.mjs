// Test-only loader: electron/*.ts sources import siblings with Node16-style ".js" specifiers.
// When the .js file does not exist next to the importer, resolve the .ts source instead, so worker
// tests run straight from source with --experimental-strip-types (no build step).
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      if (specifier.endsWith(".js")) {
        const asJs = new URL(specifier, context.parentURL);
        if (!existsSync(fileURLToPath(asJs))) {
          const asTs = new URL(specifier.replace(/\.js$/, ".ts"), context.parentURL);
          if (existsSync(fileURLToPath(asTs))) return nextResolve(asTs.href, context);
        }
      } else if (!context.parentURL.includes("/node_modules/") && !/\.[a-zA-Z0-9]+$/.test(specifier)) {
        for (const ext of [".ts", ".tsx"]) {
          const candidate = new URL(`${specifier}${ext}`, context.parentURL);
          if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
