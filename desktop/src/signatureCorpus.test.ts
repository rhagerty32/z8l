import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { peelPlainSignature } from "../electron/signatureParse.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { splitPlainQuote } from "./emailPeel.ts";

/**
 * Local mail used to check signature cuts. The files hold real messages, so they stay out of git.
 * train.jsonl is the newest 200 received messages. holdout.jsonl is the next 200.
 * next.jsonl is the 200 after those. The gold files are the labeled signature lines.
 */
const dir = path.join(import.meta.dirname, "fixtures/signature-corpus");

type Row = { from: string; fromName: string; text: string };
type Gold = { i: number; lines: string[] };

function load(name: string): Row[] {
  return fs
    .readFileSync(path.join(dir, name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Row);
}

function goldFor(name: string, count: number): string[][] {
  const marked = new Map<number, string[]>();
  if (fs.existsSync(path.join(dir, name))) {
    for (const item of JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as Gold[]) {
      marked.set(item.i, item.lines);
    }
  }
  return Array.from({ length: count }, (_, index) => marked.get(index) ?? []);
}

function signatureLines(row: Row): string[] {
  const visible = splitPlainQuote(decodeHtmlEntities(row.text)).visible;
  const peeled = peelPlainSignature(visible, { senderName: row.fromName, senderEmail: row.from });
  return peeled.signature
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function misses(rows: Row[], expected: string[][]): { index: number; got: string[]; want: string[] }[] {
  const found: { index: number; got: string[]; want: string[] }[] = [];
  rows.forEach((row, index) => {
    const got = signatureLines(row);
    const want = expected[index] ?? [];
    if (got.join("\n") !== want.join("\n")) found.push({ index, got, want });
  });
  return found;
}

const trainPath = path.join(dir, "train.jsonl");
const holdoutPath = path.join(dir, "holdout.jsonl");

test("the newest 200 messages match the labeled signatures", { skip: fs.existsSync(trainPath) ? false : "local signature corpus is not on this machine" }, () => {
  const rows = load("train.jsonl");
  const expected = goldFor("train-gold.json", rows.length);
  const wrong = misses(rows, expected);
  assert.equal(rows.length, 200);
  assert.deepEqual(
    wrong.map((item) => item.index),
    [],
  );
});

test("the next 200 messages report how many labeled signatures match", { skip: fs.existsSync(path.join(dir, "holdout-gold.json")) ? false : "holdout labels are not on this machine" }, () => {
  const rows = load("holdout.jsonl");
  const marked = new Map<number, string>();
  for (const item of JSON.parse(fs.readFileSync(path.join(dir, "holdout-gold.json"), "utf8")) as { i: number; start: string }[]) {
    marked.set(item.i, item.start);
  }
  let passed = 0;
  rows.forEach((row, index) => {
    const got = signatureLines(row)[0] ?? "";
    const want = marked.get(index) ?? "";
    if (got === want) passed += 1;
  });
  console.log(`holdout signatures ${passed}/${rows.length}`);
  assert.equal(rows.length, 200);
  assert.equal(passed, 200);
});

test("the following 200 messages match the labeled signatures", { skip: fs.existsSync(path.join(dir, "next-gold.json")) ? false : "the third signature set is not on this machine" }, () => {
  const rows = load("next.jsonl");
  const marked = new Map<number, string>();
  for (const item of JSON.parse(fs.readFileSync(path.join(dir, "next-gold.json"), "utf8")) as { i: number; start: string }[]) {
    marked.set(item.i, item.start);
  }
  let passed = 0;
  rows.forEach((row, index) => {
    const got = signatureLines(row)[0] ?? "";
    const want = marked.get(index) ?? "";
    if (got === want) passed += 1;
  });
  console.log(`next signatures ${passed}/${rows.length}`);
  assert.equal(rows.length, 200);
  assert.equal(passed, 200);
});
