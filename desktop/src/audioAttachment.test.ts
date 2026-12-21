import assert from "node:assert/strict";
import test from "node:test";
import { formatAudioTime, isAudioAttachment, playableAudioSrc, waveformPeaks, waveformProgressClip } from "./audioAttachment.ts";

const file = (filename: string, mimeType?: string) => ({ filename, mimeType });

test("audio detection covers voicemail mp3s and common audio types", () => {
  assert.equal(isAudioAttachment(file("msg_e01936fe.mp3")), true);
  assert.equal(isAudioAttachment(file("voicemail.MP3", "application/octet-stream")), true);
  assert.equal(isAudioAttachment(file("clip", "audio/mpeg")), true);
  assert.equal(isAudioAttachment(file("note.m4a", "audio/x-m4a")), true);
  assert.equal(isAudioAttachment(file("song.flac")), true);
  assert.equal(isAudioAttachment(file("recording.wav", "audio/wav; codecs=1")), true);
});

test("audio detection leaves unplayable and non-audio files alone", () => {
  assert.equal(isAudioAttachment(file("voicemail.amr", "audio/amr")), false);
  assert.equal(isAudioAttachment(file("tune.mid", "audio/midi")), false);
  assert.equal(isAudioAttachment(file("photo.png", "image/png")), false);
  assert.equal(isAudioAttachment(file("movie.mp4", "video/mp4")), false);
  assert.equal(isAudioAttachment(file("notes.txt")), false);
});

test("audio time formats minutes, hours, and unknowns", () => {
  assert.equal(formatAudioTime(0), "0:00");
  assert.equal(formatAudioTime(7.9), "0:07");
  assert.equal(formatAudioTime(222), "3:42");
  assert.equal(formatAudioTime(3725), "1:02:05");
  assert.equal(formatAudioTime(Number.NaN), "0:00");
  assert.equal(formatAudioTime(Number.POSITIVE_INFINITY), "0:00");
  assert.equal(formatAudioTime(-3), "0:00");
});

test("waveform peaks downsample and normalize to the loudest bar", () => {
  const quiet = new Float32Array([0.1, -0.1, 0.1, -0.1]);
  const loud = new Float32Array([0.5, -0.5, 0.25, -0.25]);
  const peaks = waveformPeaks([quiet, loud], 2);
  assert.deepEqual(peaks, [1, 0.5]);
});

test("waveform peaks handle silence, empty input, and more bars than samples", () => {
  assert.deepEqual(waveformPeaks([new Float32Array(8)], 4), [0, 0, 0, 0]);
  assert.deepEqual(waveformPeaks([], 3), [0, 0, 0]);
  assert.deepEqual(waveformPeaks([new Float32Array([0.5])], 0), []);
  const peaks = waveformPeaks([new Float32Array([0, 1])], 4);
  assert.equal(peaks.length, 4);
  assert.equal(Math.max(...peaks), 1);
});

test("playable src names the codec when the fetch sniffed octet-stream", () => {
  // The voicemail case: waveform decoded, media element refused octet-stream.
  assert.equal(
    playableAudioSrc("data:application/octet-stream;base64,AAAA", "msg_e01936fe.mp3"),
    "data:audio/mpeg;base64,AAAA",
  );
  assert.equal(playableAudioSrc("data:;base64,AAAA", "note.m4a"), "data:audio/mp4;base64,AAAA");
});

test("playable src leaves real audio mimes and non-data urls alone", () => {
  assert.equal(playableAudioSrc("data:audio/mpeg;base64,AAAA", "msg.mp3"), "data:audio/mpeg;base64,AAAA");
  assert.equal(playableAudioSrc("data:audio/x-m4a;base64,AAAA", "note.m4a"), "data:audio/x-m4a;base64,AAAA");
  assert.equal(playableAudioSrc("file:///tmp/msg.mp3", "msg.mp3"), "file:///tmp/msg.mp3");
  assert.equal(playableAudioSrc("data:application/octet-stream;base64,AAAA", "archive.zip"), "data:application/octet-stream;base64,AAAA");
});

test("waveform progress clip glides as a continuous edge, clamped to the bars", () => {
  assert.equal(waveformProgressClip(0), "inset(0 100.000% 0 0)");
  assert.equal(waveformProgressClip(0.25), "inset(0 75.000% 0 0)");
  assert.equal(waveformProgressClip(1), "inset(0 0.000% 0 0)");
  assert.equal(waveformProgressClip(1.4), "inset(0 0.000% 0 0)");
  assert.equal(waveformProgressClip(-0.2), "inset(0 100.000% 0 0)");
  assert.equal(waveformProgressClip(Number.NaN), "inset(0 100.000% 0 0)");
});
