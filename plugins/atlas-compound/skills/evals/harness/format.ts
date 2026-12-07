// Numbers and values as the reports print them.
export const fixed = (value: number, decimals: number): string => value.toFixed(decimals);
export const percent = (value: number, decimals: number): string => `${(value * 100).toFixed(decimals)}%`;
// At most `precision` significant digits, with no trailing zero.
export const general = (value: number, precision = 6): string => String(Number(value.toPrecision(precision)));
export const cell = (value: unknown): string => (value === null || value === undefined ? "-" : String(value));
export const pyStr = cell; // plugin-eval.ts reads this name
