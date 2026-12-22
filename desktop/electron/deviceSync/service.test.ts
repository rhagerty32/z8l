import assert from "node:assert/strict";
import test from "node:test";
import { lanAddressRank, pickLanAddresses } from "./service.js";

test("LAN rank prefers home Wi-Fi and drops loopback and link-local", () => {
  assert.equal(lanAddressRank("192.168.1.20"), 0);
  assert.equal(lanAddressRank("10.0.0.8"), 1);
  assert.equal(lanAddressRank("172.16.4.2"), 2);
  assert.equal(lanAddressRank("8.8.8.8"), 3);
  assert.equal(lanAddressRank("100.64.1.9"), 4);
  assert.equal(lanAddressRank("127.0.0.1"), null);
  assert.equal(lanAddressRank("169.254.10.2"), null);
});

test("QR addresses put Wi-Fi first and omit Tailscale when a LAN IP exists", () => {
  const addresses = pickLanAddresses(
    {
      utun: [{ address: "100.64.1.9", family: "IPv4", internal: false } as never],
      en0: [{ address: "192.168.1.20", family: "IPv4", internal: false } as never],
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true } as never],
      awdl: [{ address: "169.254.12.4", family: "IPv4", internal: false } as never],
      en1: [{ address: "10.0.0.8", family: "IPv4", internal: false } as never],
    },
    5555,
  );
  assert.deepEqual(addresses, ["192.168.1.20:5555", "10.0.0.8:5555"]);
});

test("QR addresses keep a Tailscale IP when that is the only reachable address", () => {
  const addresses = pickLanAddresses(
    {
      utun: [{ address: "100.64.1.9", family: "IPv4", internal: false } as never],
    },
    5555,
  );
  assert.deepEqual(addresses, ["100.64.1.9:5555"]);
});
