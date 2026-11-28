import { createBlobStore } from "./blobStore.js";
import { blobsDir } from "./paths.js";

/** The app's inline-image store, under the user data directory. */
export const blobStore = createBlobStore(blobsDir);
