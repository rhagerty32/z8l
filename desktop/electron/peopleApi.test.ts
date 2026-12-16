import assert from "node:assert/strict";
import test from "node:test";
import { photoFromSearch } from "./peopleApi.js";

test("photoFromSearch keeps a real photo for the exact address", () => {
  const url = photoFromSearch(
    [
      {
        person: {
          emailAddresses: [{ value: "other@leehayes.com" }],
          photos: [{ url: "https://lh3.googleusercontent.com/other", default: false }],
        },
      },
      {
        person: {
          emailAddresses: [{ value: "Steven.Philbin@leehayes.com" }],
          photos: [
            { url: "https://lh3.googleusercontent.com/a-/default-user", default: false },
            { url: "https://lh3.googleusercontent.com/a/steven", default: false },
          ],
        },
      },
    ],
    "steven.philbin@leehayes.com",
  );
  assert.equal(url, "https://lh3.googleusercontent.com/a/steven");
});

test("photoFromSearch skips a default silhouette", () => {
  assert.equal(
    photoFromSearch(
      [
        {
          person: {
            emailAddresses: [{ value: "steven.philbin@leehayes.com" }],
            photos: [{ url: "https://lh3.googleusercontent.com/a/silhouette", default: true }],
          },
        },
      ],
      "steven.philbin@leehayes.com",
    ),
    undefined,
  );
});
