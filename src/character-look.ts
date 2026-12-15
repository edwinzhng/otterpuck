export type CharacterRampStop = {
  position: number;
  color: readonly [number, number, number];
};

export const characterRampStops: readonly CharacterRampStop[] = [
  { position: 0, color: [0.21, 0.23, 0.4] },
  { position: 0.44, color: [0.27, 0.29, 0.46] },
  { position: 0.49, color: [0.58, 0.58, 0.68] },
  { position: 0.68, color: [0.68, 0.65, 0.71] },
  { position: 0.745, color: [1, 0.94, 0.81] },
  { position: 1, color: [1, 0.97, 0.88] },
];

export const sampleCharacterRamp = (
  position: number,
): readonly [number, number, number] => {
  const upper = characterRampStops.findIndex(
    (stop): boolean => stop.position >= position,
  );
  const end = characterRampStops.at(upper < 0 ? -1 : upper);
  const start = characterRampStops.at(Math.max(0, upper - 1));
  if (!start || !end) throw new Error("Character shading palette is empty");
  const width = end.position - start.position;
  const fraction =
    width > 0
      ? Math.max(0, Math.min(1, (position - start.position) / width))
      : 0;
  const blend = fraction * fraction * (3 - 2 * fraction);
  const channel = (index: number): number => {
    const from = start.color.at(index) ?? 0;
    return from + ((end.color.at(index) ?? from) - from) * blend;
  };
  return [channel(0), channel(1), channel(2)];
};

export const characterKeyDirection: readonly [number, number, number] = [
  -0.45, 0.85, -0.6,
];
