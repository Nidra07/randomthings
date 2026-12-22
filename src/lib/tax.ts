export type Scheme = "regular" | "composition";

export type BillLineInput = {
  key?: string;
  pricePaise: number;
  qty: number;
  taxRateBps: number;
  hsn?: string;
  modifierNames?: string[];
};

export type BillLineResult = {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxRateBps: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  totalPaise: number;
  hsn: string;
};

export type BillResult = {
  lines: BillLineResult[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  roundOffPaise: number;
  totalPaise: number;
};

/** Exact half-up integer division for non-negative numbers. */
export function roundDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new Error("denominator must be positive");
  if (numerator < 0) return -roundDiv(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

export function computeLineTax(
  amountPaise: number,
  rateBps: number,
  inclusive: boolean
): { taxablePaise: number; taxPaise: number } {
  if (rateBps <= 0 || amountPaise <= 0) {
    return { taxablePaise: Math.max(amountPaise, 0), taxPaise: 0 };
  }
  if (inclusive) {
    const taxable = roundDiv(amountPaise * 10000, 10000 + rateBps);
    return { taxablePaise: taxable, taxPaise: amountPaise - taxable };
  }
  const tax = roundDiv(amountPaise * rateBps, 10000);
  return { taxablePaise: amountPaise, taxPaise: tax };
}

export function splitGst(
  taxPaise: number,
  interState: boolean
): { cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (interState) return { cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  const cgst = Math.floor(taxPaise / 2);
  return { cgstPaise: cgst, sgstPaise: taxPaise - cgst, igstPaise: 0 };
}

/**
 * Distributes a bill-level discount across lines proportionally by gross value
 * using the largest-remainder method so the sum matches exactly.
 */
export function allocateDiscount(grossValues: number[], totalDiscount: number): number[] {
  const sum = grossValues.reduce((a, b) => a + b, 0);
  if (totalDiscount <= 0 || sum <= 0) return grossValues.map(() => 0);
  const capped = Math.min(totalDiscount, sum);
  const base = grossValues.map((g) => Math.floor((g * capped) / sum));
  let remainder = capped - base.reduce((a, b) => a + b, 0);
  const order = grossValues
    .map((g, i) => ({ i, frac: (g * capped) % sum }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (remainder <= 0) break;
    base[o.i] += 1;
    remainder -= 1;
  }
  return base;
}

export type BillOptions = {
  discountPaise?: number;
  interState?: boolean;
  inclusive?: boolean;
  scheme?: Scheme;
  roundOff?: boolean;
};

export function computeBill(lines: BillLineInput[], opts: BillOptions = {}): BillResult {
  const inclusive = opts.inclusive ?? true;
  const scheme = opts.scheme ?? "regular";
  const interState = opts.interState ?? false;
  const discount = Math.max(0, Math.floor(opts.discountPaise ?? 0));
  const grossValues = lines.map((l) => Math.max(0, l.pricePaise) * Math.max(0, Math.floor(l.qty)));
  const subtotal = grossValues.reduce((a, b) => a + b, 0);
  const appliedDiscount = Math.min(discount, subtotal);
  const discounts = allocateDiscount(grossValues, appliedDiscount);

  let taxableSum = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;
  let taxSum = 0;
  const outLines: BillLineResult[] = [];

  lines.forEach((l, idx) => {
    const gross = grossValues[idx];
    const lineDiscount = discounts[idx];
    const net = gross - lineDiscount;
    const rate = scheme === "composition" ? 0 : Math.max(0, l.taxRateBps);
    const { taxablePaise, taxPaise } = computeLineTax(net, rate, inclusive);
    const split = splitGst(taxPaise, interState);
    const total = inclusive ? net : net + taxPaise;
    taxableSum += taxablePaise;
    cgstSum += split.cgstPaise;
    sgstSum += split.sgstPaise;
    igstSum += split.igstPaise;
    taxSum += taxPaise;
    outLines.push({
      grossPaise: gross,
      discountPaise: lineDiscount,
      taxablePaise,
      taxRateBps: rate,
      cgstPaise: split.cgstPaise,
      sgstPaise: split.sgstPaise,
      igstPaise: split.igstPaise,
      taxPaise,
      totalPaise: total,
      hsn: l.hsn || "996331",
    });
  });

  const beforeRound = outLines.reduce((a, b) => a + b.totalPaise, 0);
  let roundOff = 0;
  if (opts.roundOff !== false) {
    roundOff = roundDiv(beforeRound, 100) * 100 - beforeRound;
  }
  return {
    lines: outLines,
    subtotalPaise: subtotal,
    discountPaise: appliedDiscount,
    taxablePaise: taxableSum,
    cgstPaise: cgstSum,
    sgstPaise: sgstSum,
    igstPaise: igstSum,
    taxPaise: taxSum,
    roundOffPaise: roundOff,
    totalPaise: beforeRound + roundOff,
  };
}

export function formatPaise(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${neg ? "-" : ""}${rupees.toLocaleString("en-IN")}.${String(frac).padStart(2, "0")}`;
}
