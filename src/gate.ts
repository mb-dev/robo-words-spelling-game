/** The grown-ups gate for the app build: a few digits written as words, tapped on a 0-9 pad. Pure, so it is unit tested. */
export const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/** n different digits: a repeated one ("nine, nine, nine") is too easy for a child to mash through. */
export function makeGate(rand: () => number = Math.random, n = 3): number[] {
  const left = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  return Array.from({ length: n }, () => left.splice(Math.min(left.length - 1, Math.floor(rand() * left.length)), 1)[0]);
}
export const gatePrompt = (digits: number[]) => `Grown-ups only. Tap these numbers: ${digits.map(d => DIGIT_WORDS[d]).join(', ')}`;
/** After each tap: 'more' (so far right), 'done' (all right) or 'wrong' (close the gate). */
export function checkGate(digits: number[], tapped: number[]): 'more' | 'done' | 'wrong' {
  if (tapped.some((d, i) => d !== digits[i])) return 'wrong';
  return tapped.length >= digits.length ? 'done' : 'more';
}
