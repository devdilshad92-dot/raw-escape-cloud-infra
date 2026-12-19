export const CANVAS_WIDTH = 1000;
export const CANVAS_HEIGHT = 400;
/** The API refuses fewer points than this: a tap is not a signature. */
export const MIN_POINTS = 8;
/** Below the API's limit, so a long signature stops growing instead of failing. */
export const MAX_POINTS = 3500;
export const MAX_LINES = 80;

export function pointCount(strokes: number[][]): number {
  return strokes.reduce((sum, line) => sum + line.length / 2, 0);
}

/** Under 18 on the day the trek starts. Both are YYYY-MM-DD. */
export function isUnder18(dateOfBirth: string, trekStart: string): boolean {
  const [birthYear, ...birthDay] = dateOfBirth.split('-');
  const [startYear, ...startDay] = trekStart.split('-');
  const hadBirthday = startDay.join('-') >= birthDay.join('-');
  return Number(startYear) - Number(birthYear) - (hadBirthday ? 0 : 1) < 18;
}
