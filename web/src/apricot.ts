import type { BarPlayer } from "./portal/ambient";
import { scoreSynth } from "./score-synth";
import type { Phrase } from "./score-synth";

// Apricot Steps · G major, 4/4. A syncopated lead over a brushed, alternating strum.
const beat = .625;
const harmony = {
  g: [43, 55, 59, 62, 67],
  d: [42, 57, 62, 66, 69], // D/F♯
  e: [40, 55, 59, 62, 67], // Em7
  c: [48, 55, 60, 64, 74], // Cadd9
  a: [45, 57, 60, 64, 67], // Am7
  b: [47, 57, 59, 62, 66], // Bm7
  gOverB: [47, 55, 59, 62, 67],
  suspended: [50, 57, 62, 67, 69],
} as const;
const score: readonly [keyof typeof harmony, Phrase][] = [
  // A · a loping pickup and a falling answer
  ["g", [[.43, 71, .38], [.92, 74, .68], [1.84, 79, .51, 1.09], [2.51, 76, .40], [3.16, 74, .59]]],
  ["d", [[.08, 69, .61], [1.15, 74, .37], [1.69, 78, .76], [2.98, 76, .70]]],
  ["e", [[.42, 71, .41], [.95, 74, .71], [1.87, 76, .66], [3.04, 67, .77]]],
  ["c", [[.10, 72, .89], [1.49, 71, .46], [2.18, 67, 1.29]]],
  ["g", [[.43, 71, .36], [.98, 74, .63], [1.78, 79, .66], [2.78, 81, .42], [3.39, 79, .48]]],
  ["d", [[.10, 78, .95], [1.51, 74, .45], [2.17, 69, .53], [3.05, 71, .73]]],
  ["c", [[.12, 72, .77], [1.36, 76, .66], [2.36, 74, .59], [3.33, 72, .50]]],
  ["g", [[.18, 71, .79], [1.40, 67, 2.00, .92]]],
  // B · fingerpicked chords first, then the backbeat returns under the climb
  ["a", [[.16, 64, 1.24], [1.65, 69, .77], [2.77, 72, 1.01]]],
  ["b", [[.34, 71, .71], [1.43, 66, 1.08], [3.04, 69, .75]]],
  ["c", [[.28, 67, .54], [1.02, 72, 1.22], [2.53, 76, 1.19]]],
  ["gOverB", [[.11, 74, .75], [1.23, 71, .58], [2.16, 67, 1.51]]],
  ["e", [[.44, 71, .46], [1.07, 76, .83], [2.18, 79, 1.25]]],
  ["a", [[.14, 81, .88, 1.14], [1.42, 76, .70], [2.55, 72, 1.09]]],
  ["c", [[.34, 79, .51], [1.07, 76, .67], [2.04, 74, .55], [2.87, 72, .82]]],
  ["suspended", [[.10, 74, .97], [1.48, 69, .63], [2.42, 66, 1.24]]],
  // A′ · stronger strum and an octave answer on the long notes
  ["g", [[.43, 71, .38], [.92, 74, .67], [1.85, 79, .53], [2.54, 76, .43], [3.19, 74, .66]]],
  ["d", [[.10, 78, .93], [1.49, 81, .56], [2.24, 78, .57], [3.10, 74, .71]]],
  ["e", [[.44, 76, .42], [1.04, 79, .83], [2.22, 83, .81, 1.12], [3.38, 79, .50]]],
  ["c", [[.10, 76, .86], [1.41, 74, .58], [2.29, 72, 1.24]]],
  ["gOverB", [[.43, 71, .39], [.99, 74, .68], [1.91, 79, .65], [2.84, 74, .91]]],
  ["a", [[.18, 76, .85], [1.43, 72, .51], [2.16, 69, .68], [3.13, 72, .61]]],
  ["suspended", [[.14, 74, .66], [1.23, 67, .59], [2.19, 66, 1.42]]],
  ["g", [[.21, 67, 2.95, .96]]],
  // Tag · the pickup slows down into a voiced IV–ii–V–I cadence
  ["c", [[.39, 76, .70], [1.46, 74, .55], [2.43, 72, 1.13]]],
  ["a", [[.25, 69, .98], [1.78, 72, 1.57]]],
  ["d", [[.22, 74, .94], [1.70, 69, .68], [2.74, 66, .84]]],
  ["g", [[.16, 67, 3.40, .88]]],
];

// Positive strokes lead with the low strings, negative ones brush back up.
const patterns = {
  stroll: [[.02, 1], [1.48, -.64], [2.11, .83], [3.52, -.53]],
  lift: [[.02, .94], [.89, -.54], [1.61, -.69], [2.45, .90], [3.48, -.70]],
  bridge: [[.03, .86], [2.50, -.64], [3.58, -.56]],
  coda: [[.04, .81], [2.33, -.55]],
};

export function apricot(context: BaseAudioContext): BarPlayer {
  const { instrument, texture, bass } = scoreSynth(context, .85);
  const guitar = instrument({ partials: [1, .66, .50, .23, .12, .24, .085, .12], attack: .008,
    decay: .18, sustain: .31, filter: [3800, 930] });
  const lead = instrument({ partials: [1, .51, .24, .16, .08, .12], attack: .022, decay: .27,
    sustain: .46, filter: [2900, 1540] });
  const warmth = instrument({ partials: [1, .22, .09], attack: .22, decay: .95, sustain: .79 });
  return (room, start, bar) => {
    const index = bar % score.length;
    const section = Math.floor(index / 8);
    const [chord, phrase] = score[index];
    const [root, ...voicing] = harmony[chord];
    const sparse = index >= 8 && index < 12;
    const last = index === score.length - 1;
    bass(room, start, root, beat * (sparse || last ? 3.72 : 1.91), section === 2 ? .178 : .156);
    if (!sparse && !last) {
      const answer = index % 2 === 0 ? root + 12 : root;
      bass(room, start + 2.04 * beat, answer, beat * 1.44, .106);
      if (section < 3 && index % 4 === 2) bass(room, start + 3.54 * beat, root + 7, beat * .42, .082);
    }
    if (sparse) {
      for (const [at, tone] of [[.06, 0], [.51, 2], [1.33, 1], [2.02, 3], [3.13, 2]])
        guitar(room, start + at * beat, voicing[tone], beat * 1.72, .096);
      warmth(room, start + .31, voicing[1], beat * 3.29, .071);
      warmth(room, start + .72, voicing[3], beat * 2.63, .042);
    } else {
      const pattern = section === 3 ? patterns.coda : section === 1 ? patterns.bridge :
        section === 2 || index % 4 > 1 ? patterns.lift : patterns.stroll;
      for (const [at, strike] of pattern) {
        if (last && at > 1) continue;
        const down = strike > 0;
        for (let i = 0; i < (down ? 4 : 3); i++) {
          const pitch = voicing[down ? i : 3 - i];
          guitar(room, start + at * beat + i * (down ? .026 : .017), pitch, beat * (down ? 1.68 : .86),
            .115 * Math.abs(strike) * (1 - i * .12));
        }
      }
      if (!last) {
        texture(room, start + beat * 1.02, .185, 2250, .76, .122);
        texture(room, start + beat * 3.03, .230, 2790, .82, section === 2 ? .151 : .133);
        if (section < 3) texture(room, start + beat * .04, .109, 715, 1.3, .109);
        if (index % 4 === 3 && section !== 3) texture(room, start + beat * 2.57, .146, 3190, .82, .084);
      }
    }
    for (const [at, pitch, length, emphasis = 1] of phrase) {
      lead(room, start + at * beat, pitch, length * beat, (sparse ? .178 : .207) * emphasis);
      if (section === 2 && length > .8)
        guitar(room, start + at * beat + .04, pitch - 12, length * beat * .88, .067);
    }
    return beat * 4;
  };
}
