import assert from "node:assert/strict";
import test from "node:test";
import {
  bufferedFraction,
  formatPlaybackRate,
  formatVideoTime,
  fractionAtTime,
  isVideoAttachment,
  playableVideoSrc,
  scrubFrameKey,
  scrubPreviewLeft,
  timeAtFraction,
} from "./videoAttachment.ts";

const file = (filename: string, mimeType?: string) => ({ filename, mimeType });

test("video detection covers common playable types", () => {
  assert.equal(isVideoAttachment(file("clip.mp4")), true);
  assert.equal(isVideoAttachment(file("Clip.MOV", "application/octet-stream")), true);
  assert.equal(isVideoAttachment(file("clip", "video/mp4")), true);
  assert.equal(isVideoAttachment(file("screen.webm", "video/webm")), true);
  assert.equal(isVideoAttachment(file("phone.m4v")), true);
});

test("video detection leaves audio and other files alone", () => {
  assert.equal(isVideoAttachment(file("note.m4a", "audio/mp4")), false);
  assert.equal(isVideoAttachment(file("song.mp3")), false);
  assert.equal(isVideoAttachment(file("photo.png", "image/png")), false);
  assert.equal(isVideoAttachment(file("notes.txt")), false);
  assert.equal(isVideoAttachment(file("movie.avi", "video/x-msvideo")), false);
});

test("playable src names the codec when the fetch sniffed octet-stream", () => {
  assert.equal(
    playableVideoSrc("data:application/octet-stream;base64,AAAA", "clip.mp4"),
    "data:video/mp4;base64,AAAA",
  );
  assert.equal(playableVideoSrc("data:;base64,AAAA", "phone.mov"), "data:video/quicktime;base64,AAAA");
});

test("playable src leaves real video mimes and non-data urls alone", () => {
  assert.equal(playableVideoSrc("data:video/mp4;base64,AAAA", "clip.mp4"), "data:video/mp4;base64,AAAA");
  assert.equal(playableVideoSrc("blob:https://local/1", "clip.mp4"), "blob:https://local/1");
});

test("timeline math clamps fractions and times", () => {
  assert.equal(fractionAtTime(10, 2.5), 0.25);
  assert.equal(fractionAtTime(0, 2), 0);
  assert.equal(timeAtFraction(10, 0.25), 2.5);
  assert.equal(timeAtFraction(10, 1.4), 10);
  assert.equal(formatVideoTime(65), "1:05");
});

test("playback rate labels stay short", () => {
  assert.equal(formatPlaybackRate(1), "1×");
  assert.equal(formatPlaybackRate(1.5), "1.5×");
  assert.equal(formatPlaybackRate(0.75), "0.75×");
  assert.equal(formatPlaybackRate(0), "1×");
});

test("hover preview stays inside the timeline", () => {
  assert.equal(scrubPreviewLeft(0, 200, 80), 40);
  assert.equal(scrubPreviewLeft(1, 200, 80), 160);
  assert.equal(scrubPreviewLeft(0.5, 200, 80), 100);
});

test("hover frames bucket nearby times together", () => {
  assert.equal(scrubFrameKey(1.04), 1);
  assert.equal(scrubFrameKey(1.16), 1.2);
  assert.equal(scrubFrameKey(-2), 0);
});

test("buffered fraction reads the last range", () => {
  const ranges = {
    length: 1,
    start: () => 0,
    end: () => 4,
  } as unknown as TimeRanges;
  assert.equal(bufferedFraction(ranges, 8), 0.5);
  assert.equal(bufferedFraction(null, 8), 0);
});
