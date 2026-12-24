export interface TimingBlock {
  /** GPU milliseconds of the frames of one block. */
  frames: ArrayLike<number>;
  /** GPU milliseconds of a small fixed drawing beside them. */
  probe: ArrayLike<number>;
}
export interface TimingRound { a: TimingBlock[]; b: TimingBlock[] }
export interface TimingSide {
  /** Milliseconds at the middle clock of the run. */
  mean: number;
  p95: number;
  frames: number;
  /** Mean of the milliseconds as they were read. */
  raw: number;
}
export interface TimingComparison {
  /** same: the whole interval lies within the floor. */
  verdict: 'faster' | 'slower' | 'same' | 'cannot tell';
  /** B against A: -0.2 is 20 % less time. */
  change: number;
  /** The interval of Student's t over the rounds, with the confidence asked for. */
  low: number;
  high: number;
  rounds: number;
  a: TimingSide;
  b: TimingSide;
  probe: number;
  clock: { low: number; high: number };
  /** Typical difference of two blocks of the same side in one round, null with one block per side. */
  noise: number | null;
}
export interface TimingOptions {
  confidence?: number;
  /** Changes below this share do not count. Default 0.01. */
  floor?: number;
}
export function abOrder(rounds: number): ('a' | 'b')[][];
export function compareTimes(rounds: TimingRound[], options?: TimingOptions): TimingComparison;
