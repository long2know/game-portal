import type { BarPlayer } from "./portal/ambient";
import { scoreSynth } from "./score-synth";
import type { Phrase } from "./score-synth";

// Rain on the Inkstone · A minor, 3/4. The plucked figure opens out into a wordless reed, then settles.
const beat = .8;
const harmony = {
  rain: [45, 57, 64, 71, 72], // Am(add9)
  fields: [41, 57, 60, 64, 72], // Fmaj7
  ink: [40, 55, 60, 62, 67], // Cadd9/E
  eaves: [43, 55, 62, 69, 71], // G(add9)
  reeds: [50, 57, 62, 65, 72], // Dm7
  shade: [52, 59, 62, 67, 74], // Em7
  window: [48, 55, 62, 64, 71], // Cmaj9
  turn: [52, 56, 62, 65, 71], // E7(b9)
} as const;
const score: readonly [keyof typeof harmony, Phrase][] = [
  // A · question and answer
  ["rain", [[.32, 76, .86], [1.32, 79, .46], [1.96, 81, .94, 1.12]]],
  ["fields", [[.09, 79, .73], [1.08, 76, 1.5]]],
  ["ink", [[.24, 74, .51], [.94, 76, .62], [1.91, 79, .99]]],
  ["eaves", [[.20, 74, 1.06], [1.54, 71, 1.25, .92]]],
  ["reeds", [[.08, 74, .68], [.91, 77, 1.08], [2.26, 76, .65]]],
  ["fields", [[.18, 72, .82], [1.19, 69, 1.56]]],
  ["shade", [[.06, 71, .55], [.76, 74, .62], [1.56, 79, .52], [2.25, 76, .62]]],
  ["rain", [[.28, 69, 2.44, .9]]],
  // B · open register, rising to C6 and falling through the dominant
  ["window", [[.06, 79, 1.39], [1.74, 83, .97]]],
  ["fields", [[.15, 84, 1.21, 1.1], [1.57, 81, .53], [2.29, 79, .6]]],
  ["reeds", [[.29, 77, .87], [1.38, 81, 1.41]]],
  ["rain", [[.08, 79, 1.02], [1.37, 76, 1.43]]],
  ["fields", [[.4, 76, .61], [1.19, 81, .64], [2.03, 84, .89, 1.1]]],
  ["eaves", [[.07, 83, .69], [.99, 81, .6], [1.83, 74, 1]]],
  ["turn", [[.19, 77, .84], [1.34, 76, .59], [2.12, 68, .69, .88]]],
  ["rain", [[.10, 69, 2.58]]],
  // A′ · the opening rhythm returns against a lower answer
  ["rain", [[.34, 76, .83], [1.36, 79, .42], [2.02, 81, .92]]],
  ["fields", [[.08, 84, .61, .94], [.94, 81, .79], [1.92, 76, .87]]],
  ["ink", [[.25, 74, .54], [.98, 76, .63], [1.94, 72, .98]]],
  ["eaves", [[.24, 71, 1.03], [1.54, 67, 1.21]]],
  ["reeds", [[.04, 69, .72], [.94, 74, .51], [1.63, 77, 1.21]]],
  ["window", [[.18, 76, .79], [1.2, 79, 1.48]]],
  ["shade", [[.08, 74, .52], [.76, 71, .76], [1.8, 67, 1.01]]],
  ["rain", [[.24, 69, 2.45]]],
  // Coda · a small plucked echo, then E7 to A minor
  ["fields", [[.56, 76, .62], [1.49, 72, 1.23]]],
  ["reeds", [[.22, 74, 1.07], [1.83, 69, 1.01]]],
  ["turn", [[.36, 71, .73], [1.42, 68, 1.36]]],
  ["rain", [[.18, 69, 2.55, .91]]],
];

const figures = [
  [[.04, 1], [.68, 3], [1.26, 2], [2.23, 4]],
  [[.15, 2], [1.36, 4], [2.48, 3]],
  [[.07, 1], [.53, 2], [1.49, 4], [2.16, 3], [2.62, 2]],
  [[.05, 2], [1.08, 1], [2.06, 4]],
];

export function inkstone(context: BaseAudioContext): BarPlayer {
  const { instrument, texture, bass } = scoreSynth(context);
  const strings = instrument({ partials: [1, .51, .28, .34, .17, .08, .10], attack: .011,
    decay: .23, sustain: .29, filter: [4500, 1050] });
  const air = instrument({ partials: [1, .27, .14, .09, .12, .028], attack: .075, decay: .49,
    sustain: .69, vibrato: [-33, 4.65, 11] });
  const reed = instrument({ partials: [.79, .3, .64, .18, .38, .08, .07], attack: .133, decay: .61,
    sustain: .74, vibrato: [-24, 4.3, 15], filter: [3400, 2540] });
  const glow = instrument({ partials: [1, .31, .06], attack: .31, decay: 1.08, sustain: .78 });
  return (room, start, bar) => {
    const index = bar % score.length;
    const section = Math.floor(index / 8);
    const [chord, phrase] = score[index];
    const voicing = harmony[chord];
    bass(room, start, voicing[0], beat * 2.92, section === 1 ? .155 : .132);
    if (section === 2 && index % 4 === 2) bass(room, start + beat * 2.04, voicing[0] + 12, beat * .89, .086);
    for (const [at, tone] of figures[section]) {
      if (index === score.length - 1 && at > 1.1) continue;
      strings(room, start + at * beat, voicing[tone], beat * (section === 1 ? 1.68 : 1.31),
        (at < .25 ? .116 : .081) * (section === 3 ? .8 : 1));
    }
    if (section === 1 || section === 2 && index % 4 < 2) {
      glow(room, start + .29, voicing[2], beat * 2.52, .062);
      glow(room, start + .71, voicing[4], beat * 2.06, .041);
    }
    const lead = section === 1 ? reed : air;
    for (const [at, pitch, length, emphasis = 1] of phrase) {
      const when = start + at * beat;
      lead(room, when, pitch, length * beat, (section === 3 ? .134 : .166) * emphasis);
      if (section !== 1 && length > .75) texture(room, when, .27, 2150, .88, .036);
    }
    if (index % 2 === 0 || section === 2 && index % 4 === 1) texture(room, start + .04, .13, 930, 2.4, .11);
    if (section === 2 && index % 2 === 0) texture(room, start + beat * 2.67, .096, 1700, 2, .059);
    return beat * 3;
  };
}
