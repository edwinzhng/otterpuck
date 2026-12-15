import { expect, test } from "bun:test";
import { createSimulation } from "../simulation";
import { createNetworkMatch } from "./match";
import type { ServerMessage } from "./protocol";
import {
  createServerEncoder,
  packSnapshot,
  parseSnapshot,
  stringifySnapshot,
} from "./snapshot";

test("compact snapshots preserve state and optional fields within wire precision", () => {
  const match = createNetworkMatch();
  for (let i = 0; i < 1200; i++) match.advance(1 / 60);
  const full = JSON.parse(JSON.stringify(match.state));
  const text = stringifySnapshot(packSnapshot(match.state));
  const decoded = parseSnapshot(JSON.parse(text));
  expect(decoded).toBeDefined();
  expect(JSON.parse(stringifySnapshot(decoded))).toEqual(
    JSON.parse(stringifySnapshot(full)),
  );
  expect(text.length).toBeLessThan(JSON.stringify(full).length * 0.6);
  expect(
    match.state.players[0]?.position.distanceTo(
      decoded?.players[0]?.position ?? match.state.puck.position,
    ),
  ).toBeLessThan(0.0001);
});
test("malformed compact snapshots are rejected; full checkpoints still decode", () => {
  expect(
    parseSnapshot({ wire: 1, state: [], players: [], puck: [] }),
  ).toBeUndefined();
  expect(
    parseSnapshot(JSON.parse(JSON.stringify(createSimulation()))),
  ).toBeDefined();
});
test("mixed clients receive equivalent 60 Hz snapshots within the direct connection budget", () => {
  const match = createNetworkMatch();
  for (let i = 0; i < 1200; i++) match.advance(1 / 60);
  const acknowledged = Object.fromEntries(
    match.state.players.map(({ id }) => [id, 1_800_000_000_000_000 + id]),
  );
  const encode = createServerEncoder();
  let bytes = 0;
  for (let frame = 0; frame < 60; frame++) {
    expect(match.advance(1 / 60)).toBe(true);
    const message: ServerMessage = {
      type: "snapshot",
      state: packSnapshot(match.state),
      acknowledged,
    };
    const compact = encode(message, true);
    bytes += compact.length;
    if (frame === 0) {
      const legacy = encode(message);
      expect(legacy).toEqual(stringifySnapshot(message));
      expect(compact.length).toBeLessThan(legacy.length);
      const state = parseSnapshot(JSON.parse(compact).state);
      expect(state).toBeDefined();
      expect(state).toEqual(parseSnapshot(JSON.parse(legacy).state));
      expect(JSON.parse(compact).acknowledged).toEqual(acknowledged);
    }
  }
  expect(bytes).toBeLessThan(512_000);
});
test("compact snapshots reject invalid vectors and flags", () => {
  const state = JSON.parse(stringifySnapshot(createSimulation(), true));
  expect(parseSnapshot(state)).toBeDefined();
  state.players[0].charging = 2;
  expect(parseSnapshot(state)).toBeUndefined();
  state.players[0].charging = 0;
  for (const invalid of [
    [1, 2],
    [1, 2, 3, 4],
    [1, 2, Infinity],
    [1, "2", 3],
  ]) {
    state.players[0].position = invalid;
    expect(parseSnapshot(state)).toBeUndefined();
  }
});
test("finished matches emit the final state once and stop work", () => {
  const initial = createSimulation();
  initial.faceoff = undefined;
  initial.seconds = 0.001;
  const match = createNetworkMatch(initial);
  expect(match.advance(1 / 60)).toBe(true);
  expect(match.state.finished).toBe(true);
  const time = match.state.time;
  for (let i = 0; i < 120; i++) expect(match.advance(1 / 60)).toBe(false);
  expect(match.state.time).toBe(time);
});
