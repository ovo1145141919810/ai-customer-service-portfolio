const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const TEN = 10n;

interface ExactDecimal {
  readonly coefficient: bigint;
  readonly scale: number;
}

export class InvalidExactDecimalError extends Error {
  constructor() {
    super("invalid exact decimal");
    this.name = "InvalidExactDecimalError";
  }
}

function invalid(): never {
  throw new InvalidExactDecimalError();
}

function normalize(value: ExactDecimal): ExactDecimal {
  if (value.coefficient === 0n) return { coefficient: 0n, scale: 0 };
  let coefficient = value.coefficient;
  let scale = value.scale;
  while (scale > 0 && coefficient % TEN === 0n) {
    coefficient /= TEN;
    scale -= 1;
  }
  return { coefficient, scale };
}

function assertBounds(value: ExactDecimal, precision: number, maximumScale: number): ExactDecimal {
  if (precision % 1 !== 0 || maximumScale % 1 !== 0 || precision < 1 || maximumScale < 0 || maximumScale > precision) {
    return invalid();
  }
  if (value.scale > maximumScale) return invalid();
  const absolute = value.coefficient < 0n ? -value.coefficient : value.coefficient;
  const digits = absolute.toString().padStart(value.scale + 1, "0");
  const integerDigits = Math.max(1, digits.length - value.scale);
  if (integerDigits > precision - maximumScale) return invalid();
  return value;
}

function parse(value: string, precision: number, maximumScale: number): ExactDecimal {
  if (typeof value !== "string") return invalid();
  const match = DECIMAL.exec(value);
  if (!match) return invalid();
  const integer = match[2]!;
  const fraction = match[3] ?? "";
  if (fraction.length > maximumScale) return invalid();
  const unsigned = BigInt(`${integer}${fraction}`);
  const coefficient = match[1] === "-" && unsigned !== 0n ? -unsigned : unsigned;
  return normalize(assertBounds({ coefficient, scale: fraction.length }, precision, maximumScale));
}

function format(value: ExactDecimal): string {
  const normalized = normalize(value);
  if (normalized.coefficient === 0n) return "0";
  const negative = normalized.coefficient < 0n;
  const absolute = negative ? -normalized.coefficient : normalized.coefficient;
  const digits = absolute.toString().padStart(normalized.scale + 1, "0");
  const rendered = normalized.scale === 0
    ? digits
    : `${digits.slice(0, -normalized.scale)}.${digits.slice(-normalized.scale)}`;
  return negative ? `-${rendered}` : rendered;
}

function align(left: ExactDecimal, right: ExactDecimal): readonly [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale);
  return [
    left.coefficient * TEN ** BigInt(scale - left.scale),
    right.coefficient * TEN ** BigInt(scale - right.scale),
    scale,
  ];
}

export function canonicalDecimal(value: string, precision = 25, maximumScale = 8): string {
  return format(parse(value, precision, maximumScale));
}

export function addDecimals(left: string, right: string, precision = 25, maximumScale = 8): string {
  const [leftCoefficient, rightCoefficient, scale] = align(
    parse(left, precision, maximumScale),
    parse(right, precision, maximumScale),
  );
  return format(assertBounds(normalize({ coefficient: leftCoefficient + rightCoefficient, scale }), precision, maximumScale));
}

export function compareDecimals(left: string, right: string, precision = 25, maximumScale = 8): -1 | 0 | 1 {
  const [leftCoefficient, rightCoefficient] = align(
    parse(left, precision, maximumScale),
    parse(right, precision, maximumScale),
  );
  return leftCoefficient < rightCoefficient ? -1 : leftCoefficient > rightCoefficient ? 1 : 0;
}
