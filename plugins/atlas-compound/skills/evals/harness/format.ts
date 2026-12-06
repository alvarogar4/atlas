// Numbers and values written the way Python writes them, so a report reads the same as before:
// `{:.2f}`, `{:.6g}`, `{:.1%}`, round() and str(). Python rounds the exact binary value half to
// even; JavaScript's toFixed and toPrecision round a tie up, which shows on the p-values of the
// sign test (0.03125 is `0.0312` at three digits).

// A finite double as an exact decimal: digits × 10^-scale.
function exact(value: number): { digits: bigint; scale: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  let mantissa = bits & ((1n << 52n) - 1n);
  let power = exponent - 1075;
  if (exponent === 0) power = -1074;
  else mantissa |= 1n << 52n;
  if (power >= 0) return { digits: mantissa << BigInt(power), scale: 0 };
  return { digits: mantissa * 5n ** BigInt(-power), scale: -power };
}

// digits / 10^drop, rounded half to even.
function roundDigits(digits: bigint, drop: number): bigint {
  if (drop <= 0) return digits * 10n ** BigInt(-drop);
  const unit = 10n ** BigInt(drop);
  const kept = digits / unit;
  const rest = (digits % unit) * 2n;
  if (rest > unit || (rest === unit && kept % 2n === 1n)) return kept + 1n;
  return kept;
}

function withPoint(digits: bigint, decimals: number): string {
  const text = digits.toString().padStart(decimals + 1, "0");
  return decimals ? `${text.slice(0, -decimals)}.${text.slice(-decimals)}` : text;
}

function special(value: number): string | undefined {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  return undefined;
}

const sign = (value: number) => (value < 0 || Object.is(value, -0) ? "-" : "");

// Python's format(value, f".{decimals}f").
export function fixed(value: number, decimals: number): string {
  const odd = special(value);
  if (odd) return odd;
  const { digits, scale } = exact(value);
  return sign(value) + withPoint(roundDigits(digits, scale - decimals), decimals);
}

// Python's format(value, f".{decimals}%").
export function percent(value: number, decimals: number): string {
  return fixed(value * 100, decimals) + "%";
}

// Python's format(value, f".{precision}g"), and str.format's bare `g` with precision 6.
export function general(value: number, precision = 6): string {
  const odd = special(value);
  if (odd) return odd;
  if (value === 0) return sign(value) + "0";
  const { digits, scale } = exact(value);
  const length = digits.toString().length;
  let rounded = roundDigits(digits, length - precision);
  let power = length - scale - 1;
  if (rounded.toString().length > precision) {
    rounded /= 10n;
    power += 1;
  }
  const text = rounded.toString();
  let out: string;
  if (power >= -4 && power < precision) {
    out = withPoint(rounded * 10n ** BigInt(Math.max(0, power - precision + 1)), Math.max(0, precision - 1 - power));
    if (out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
  } else {
    let mantissa = text.length > 1 ? `${text[0]}.${text.slice(1)}` : text;
    if (mantissa.includes(".")) mantissa = mantissa.replace(/0+$/, "").replace(/\.$/, "");
    out = `${mantissa}e${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  return sign(value) + out;
}

// Python's round(value, decimals) for a float.
export function roundTo(value: number, decimals: number): number {
  return Number(fixed(value, decimals));
}

// Python's sum() of floats: compensated (Neumaier), as CPython 3.12 and later add.
export function pySum(values: Iterable<number>): number {
  let total = 0;
  let carry = 0;
  for (const x of values) {
    const t = total + x;
    carry += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total;
    total = t;
  }
  return carry && Number.isFinite(carry) ? total + carry : total;
}

// Python's str() of a JSON value, for a table cell or a line of text.
export function pyStr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return Number.isInteger(value) || !Number.isFinite(value) ? special(value) ?? String(value) : pyFloat(value);
  return String(value);
}

// repr() of a float that is not an integer: the same shortest digits, written with an exponent
// below 1e-4 as Python does (`1e-05`, never `0.00001`).
function pyFloat(value: number): string {
  const [mantissa, power] = value.toExponential().split("e");
  const exponent = Number(power);
  return exponent >= -4 ? String(value) : `${mantissa}e-${String(-exponent).padStart(2, "0")}`;
}
