import type { BarPlayer } from "./portal/ambient";
import { drumKit, pickedStrings } from "./score-band";
import { scoreSynth } from "./score-synth";
import type { Phrase } from "./score-synth";

// Amber Postcard · D♭ major, 6/8. The descending answer returns in a lower register at the close.
const eighth = .375;
const chords = {
  db: [37, 49, 56, 60, 63, 65], // D♭maj9
  dbF: [41, 53, 56, 61, 63, 65],
  dbA: [44, 53, 56, 61, 63, 68],
  bb: [46, 53, 56, 61, 65, 68],
  gb: [42, 54, 58, 61, 65, 68],
  eb: [39, 51, 58, 61, 65, 66],
  eb7: [39, 51, 58, 61, 67, 70],
  fm: [41, 53, 56, 63, 65, 72],
  ab: [44, 51, 56, 60, 63, 66],
  abSus: [44, 51, 56, 61, 63, 66],
  cb: [47, 54, 59, 63, 66, 70], // Borrowed C♭maj7
  gm: [42, 54, 57, 61, 64, 68], // Borrowed G♭m9
} as const;
const score: readonly [keyof typeof chords, lead: Phrase, answer?: Phrase][] = [
  // Fingerpicked opening
  ["db", [[.56, 77, 1.24], [2.05, 75, .55], [2.98, 80, 2.45, 1.04]]],
  ["dbF", [[.42, 78, .76], [1.68, 77, 1.18], [3.42, 73, 1.94]]],
  ["gb", [[.29, 73, .86], [1.72, 77, .77], [2.95, 78, 2.21]]],
  ["abSus", [[.68, 75, 1.68], [3.30, 73, 1.91]]],
  // Verse · a melody in the gaps of the alternating thumb
  ["bb", [[.39, 77, 1.24], [2.09, 80, .61], [3.03, 77, 2.33]]],
  ["fm", [[.33, 75, .77], [1.60, 72, 1.11], [3.20, 68, 2.12]]],
  ["gb", [[.40, 70, .83], [1.72, 73, .88], [3.23, 78, 2.10]]],
  ["dbA", [[.41, 77, 1.11], [2.30, 75, .65], [3.43, 73, 1.81]]],
  ["eb", [[.41, 75, 1.1], [1.97, 77, .73], [3.11, 82, 2.28, 1.07]]],
  ["gb", [[.20, 80, .74], [1.50, 78, 1.72], [3.89, 73, 1.47]]],
  ["ab", [[.58, 75, .89], [1.97, 72, .68], [3.24, 75, 1.71]]],
  ["db", [[.35, 73, 4.83, .91]], [[2.88, 68, 1.25], [4.23, 65, 1.29]]],
  // Refrain · the guitar opens out and a separate warm line rises beneath the lead
  ["gb", [[.42, 77, 1.26], [2.02, 75, .62], [2.96, 80, 2.31]], [[.20, 61, 2.02], [3.27, 65, 2.06]]],
  ["dbF", [[.30, 81, .61], [1.47, 80, 1.04], [3.02, 77, 2.29]], [[.55, 68, 1.35], [3.70, 65, 1.39]]],
  ["bb", [[.31, 82, 1.11], [1.91, 77, .73], [3.00, 85, 2.27, 1.08]], [[.19, 65, 2.20], [3.18, 68, 2.16]]],
  ["ab", [[.36, 84, 1.07], [1.82, 80, .76], [3.11, 75, 2.16]], [[.53, 66, 1.74], [3.17, 72, 2.09]]],
  ["eb", [[.39, 78, 1.19], [2.04, 82, .70], [3.13, 85, 2.23]], [[.26, 63, 2.22], [3.43, 65, 1.89]]],
  ["fm", [[.37, 84, .93], [1.84, 80, .71], [3.00, 77, 2.24]], [[.70, 68, 1.30], [3.20, 72, 2.06]]],
  ["gm", [[.36, 81, 1.21], [2.15, 80, .63], [3.27, 76, 2.00]], [[.44, 69, 1.69], [3.29, 64, 2.04]]],
  ["db", [[.41, 77, .90], [1.90, 75, .70], [3.13, 73, 2.13]], [[.38, 68, 2.09], [3.39, 65, 1.71]]],
  // Bare bridge · borrowed C♭ and a secondary dominant bring the climb back
  ["cb", [[.64, 78, 1.79], [3.44, 75, 1.61]], [[1.14, 70, 1.42], [4.31, 66, 1.08]]],
  ["gb", [[.66, 73, 1.28], [2.60, 70, .61], [3.69, 78, 1.70]], [[.73, 66, 1.62], [3.80, 65, 1.55]]],
  ["eb7", [[.52, 79, .89], [2.12, 82, 1.00], [3.74, 85, 1.58]], [[.54, 67, 1.56], [3.31, 70, 1.81]]],
  ["abSus", [[.29, 85, 1.33], [2.35, 80, .72], [3.69, 84, 1.62]], [[.48, 68, 1.70], [3.59, 72, 1.54]]],
  // Reprise · a broader register, pedal bass, then the cadence softens
  ["db", [[.43, 77, 1.20], [2.02, 75, .62], [2.95, 80, 2.37, 1.05]], [[.36, 61, 1.89], [3.19, 65, 1.99]]],
  ["dbF", [[.36, 85, 1.02], [1.90, 84, .70], [3.08, 80, 2.22]], [[.44, 65, 1.71], [3.22, 68, 1.98]]],
  ["bb", [[.40, 82, 1.07], [2.02, 80, .71], [3.22, 77, 2.15]], [[.37, 68, 1.97], [3.11, 65, 2.08]]],
  ["gm", [[.40, 76, 1.23], [2.22, 73, .60], [3.18, 81, 2.16]], [[.47, 69, 1.80], [3.20, 64, 2.01]]],
  ["eb", [[.35, 78, .86], [1.72, 82, .71], [2.99, 85, 2.32, 1.07]], [[.38, 63, 1.78], [3.14, 65, 2.06]]],
  ["fm", [[.21, 84, .81], [1.54, 80, .75], [2.80, 77, 2.38]], [[.49, 68, 1.69], [3.19, 72, 2.10]]],
  ["ab", [[.34, 78, 1.17], [2.06, 75, .53], [3.14, 72, 2.03]], [[.54, 66, 1.66], [3.24, 68, 1.76]]],
  ["db", [[.33, 73, 4.84, .95]], [[1.43, 65, .98], [3.04, 68, 1.83]]],
  // Coda · the lower answer over an iv–I release
  ["gb", [[.50, 73, 1.24], [2.01, 75, .59], [3.12, 77, 2.20]]],
  ["gm", [[.55, 76, 1.34], [2.61, 73, .52], [3.59, 69, 1.58]]],
  ["dbA", [[.43, 68, 1.11], [2.13, 72, .61], [3.22, 73, 2.03]]],
  ["db", [[.54, 65, .94], [1.96, 68, .68], [3.12, 73, 2.43]]],
];

type Picking = readonly [eighth: number, position: number, weight: number][];
const tide: Picking = [[.025, 0, 1], [.94, 2, .72], [2.03, 3, .67], [2.95, 1, .88], [3.93, 4, .75], [4.99, 2, .61]];
const turn: Picking = [[.025, 0, 1], [.89, 3, .73], [1.98, 1, .66], [2.91, 2, .85], [4.01, 4, .74], [5.08, 3, .57]];
const bare: Picking = [[.03, 0, 1], [1.03, 2, .64], [3.12, 1, .77], [4.48, 3, .62]];
const last: Picking = [[.03, 0, 1], [.83, 1, .64], [1.8, 3, .62], [2.74, 2, .73], [3.29, 4, .64]];

export function postcard(context: BaseAudioContext): BarPlayer {
  const { instrument, bass } = scoreSynth(context);
  const nylon = pickedStrings(context, "nylon", chords.db.slice(1));
  const steel = pickedStrings(context, "steel", score[0][1].filter(([, , gate]) => gate > 1.15).map(([, pitch]) => pitch));
  const hit = drumKit(context);
  const felt = instrument({ partials: [1, .55, .19, .23, .047, .026], attack: .018, decay: .26,
    sustain: .46, filter: [4000, 1640] });
  const bow = instrument({ partials: [1, .31, .46, .10, .09, .038], attack: .14, decay: .63,
    sustain: .79, vibrato: [-26, 4.6, 12], filter: [3100, 2190] });
  const bloom = instrument({ partials: [1, .14, .26, .057], attack: .25, decay: .89, sustain: .68 });
  return (room, start, bar) => {
    const index = bar % score.length;
    const [key, phrase, answer] = score[index];
    const [root, ...notes] = chords[key];
    const at = (beat: number) => start + beat * eighth;
    const verse = index >= 4 && index < 12;
    const refrain = index >= 12 && index < 20 || index >= 24 && index < 32;
    const bridge = index >= 20 && index < 24;
    const coda = index >= 32;
    const final = index === 35;
    bass(room, start, root, eighth * (bridge || coda ? 5.62 : 3.38), refrain ? .161 : .132);
    if (refrain || verse) {
      bass(room, at(3.14), notes[1] - 12, eighth * 2.34, refrain ? .104 : .075);
      if (index === 7 || index === 15 || index === 30)
        bass(room, at(5.41), chords[score[index + 1][0]][0] - 2, eighth * .48, .059);
    }

    for (const [pos, string, weight] of final ? last : bridge ? bare : index % 2 ? turn : tide) {
      nylon(room, at(pos), notes[string], eighth * (final ? 1.16 : string < 2 ? 3.15 : 2.17),
        weight * (bridge ? .106 : .118), -.24, -2);
    }
    if (refrain) {
      for (const [tick, strike] of [[.06, 1], [2.79, .64], [4.91, .44]]) {
        for (let string = 0; string < 4; string++) {
          const note = notes[strike > .5 ? 1 + string : 4 - string];
          steel(room, at(tick) + string * .021, note, eighth * (strike > .5 ? 2.48 : 1.23),
            (.061 - string * .007) * strike, .32, 4);
        }
      }
      bloom(room, at(.58), notes[2], eighth * 4.78, .066);
      bloom(room, at(1.46), notes[4], eighth * 3.85, .041);
    }

    for (const [tick, pitch, gate, accent = 1] of phrase) {
      const length = gate * eighth;
      const color = (refrain ? .185 : bridge ? .118 : .164) * accent;
      felt(room, at(tick), pitch, length, color);
      if (refrain) bow(room, at(tick) + .038, pitch, length * .96 + .09, .088 * accent);
      else if (index < 12 && gate > 1.15)
        steel(room, at(tick) + .018, pitch, length * .75, .058 * accent, .24, 3);
    }
    for (const [tick, pitch, gate] of answer ?? []) {
      if (bridge) steel(room, at(tick), pitch, gate * eighth, .111, .22);
      else bow(room, at(tick), pitch, gate * eighth, refrain ? .095 : .072);
    }

    if (refrain || verse) {
      hit(room, at(3.08), "brush", refrain ? .104 : .071, .17);
      if (refrain) {
        hit(room, at(.045), "kick", .107);
        hit(room, at(1.98), "hat", .041, .36, .86);
        if (index % 2 === 0) hit(room, at(5.08), "brush", .052, -.13, 1.14);
      }
    } else if (index === 23) hit(room, at(4.35), "air", .060, .35, .87);
    return eighth * 6;
  };
}
