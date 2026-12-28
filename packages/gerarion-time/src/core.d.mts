// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
/** Types mirror web/engine/core.mjs; the implementation is embedded verbatim. */
export declare const ORIGIN_JDN: 1719313;
export declare const SOLAR_DELTA_UD: 1242190;
export declare const SOLAR_THRESHOLD_UD: 7000000;
export declare const MONTH_BLOCK_DAYS: 360;
export declare const SECS_PER_DAY: 86400;
export declare const NANOS_MAX: 999999999;
export declare const WEEKDAYS: [string, string, string][];
export declare const MONTHS: Record<0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12, [string, string]>;
export type GregorianDate = [year: number, month: number, day: number];
export type Cycle = "SC" | "LC";

export interface GerarionDate {
  year: number;
  month: number;
  day: number;
  dayIndex: number;
  weekdayIndex: number;
  weekday: string;
  abbr: string;
}
export type CalendarDate = GerarionDate;
export interface ParsedStamp extends CalendarDate {
  hour: number;
  minute: number;
  second: number;
  nanos: number;
  cycle: Cycle | null;
  offset: number;
  offsetSeconds: number;
  hasTime: boolean;
  compact: boolean;
  flags: string[];
}
export interface InstantParts extends CalendarDate {
  hour: number;
  minute: number;
  second: number;
  cycle: Cycle;
  offset: 0;
  offsetSeconds: number;
}
export type StampParts = Pick<GerarionDate, "year" | "month" | "day" | "abbr"> &
  { hour?: number; minute?: number; second?: number; cycle?: Cycle | null;
    offset?: number; offsetSeconds?: number; hasTime?: boolean };
export declare class GeroError extends Error {}
export declare function isGranTempalum(year: number): boolean;
export declare function yearLength(year: number): number;
export declare function tempalumDays(year: number): number;
export declare function jdn(year: number, month: number, day: number): number;
export declare function jdnToGregorian(j: number): GregorianDate;
export declare function dayIndexFromGregorian(year: number, month: number, day: number): number;
export declare function gregorianFromDayIndex(dayIndex: number): GregorianDate;
export declare function yearStartDayIndex(year: number): number;
export declare function toGerarion(dayIndex: number): CalendarDate;
export declare function fromGerarion(year: number, month: number, day: number): CalendarDate;
export declare function normalize(raw: string): string;
export declare function parse(raw: string, opts?: { strictWeekday?: boolean }): ParsedStamp;
export declare function quickVerify(raw: string): boolean;
export declare function validateNanos(nanos: number): number;
export declare function nanosFromFraction(digits: string | number): number;
export declare function instantFromParts(dayIndex: number | bigint, hour?: number, minute?: number, second?: number, offsetSeconds?: number): bigint;
export declare function instantFromPartsNanos(dayIndex: number | bigint, hour?: number, minute?: number, second?: number, nanos?: number, offsetSeconds?: number): { instant: bigint; nanos: number };
export declare function instantParts(instant: bigint | number): InstantParts & { offsetSeconds: 0 };
export declare function partsFromInstant(instant: bigint | number, offsetSeconds?: number): InstantParts;
export declare function cycleOf(hour: number): Cycle;
export declare function formatOffset(offsetSeconds: number): string;
export declare function canonicalOf(d: StampParts): string;
export declare function compactOf(d: StampParts): string;
export declare function tempalumName(date: Pick<GerarionDate, "year" | "month" | "day">): string | null | undefined;
