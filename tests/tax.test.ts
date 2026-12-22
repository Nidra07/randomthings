import { describe, expect, it } from "vitest";
import { allocateDiscount, computeBill, computeLineTax, formatPaise, roundDiv, splitGst } from "@/lib/tax";

describe("integer money helpers", () => {
  it("rounds half up without floats", () => {
    expect(roundDiv(5, 10)).toBe(1);
    expect(roundDiv(4, 10)).toBe(0);
    expect(roundDiv(15, 10)).toBe(2);
    expect(roundDiv(0, 7)).toBe(0);
  });

  it("formats paise as rupees", () => {
    expect(formatPaise(12345)).toBe("123.45");
    expect(formatPaise(100)).toBe("1.00");
    expect(formatPaise(-250)).toBe("-2.50");
  });
});

describe("computeLineTax", () => {
  it("extracts tax from tax-inclusive prices", () => {
    // 105.00 incl 5% => taxable 100.00, tax 5.00
    expect(computeLineTax(10500, 500, true)).toEqual({ taxablePaise: 10000, taxPaise: 500 });
  });

  it("adds tax on tax-exclusive prices", () => {
    expect(computeLineTax(10000, 500, false)).toEqual({ taxablePaise: 10000, taxPaise: 500 });
    expect(computeLineTax(10000, 1200, false)).toEqual({ taxablePaise: 10000, taxPaise: 1200 });
  });

  it("handles zero rate", () => {
    expect(computeLineTax(9999, 0, true)).toEqual({ taxablePaise: 9999, taxPaise: 0 });
  });
});

describe("splitGst", () => {
  it("splits intra-state tax into equal CGST and SGST", () => {
    expect(splitGst(501, false)).toEqual({ cgstPaise: 250, sgstPaise: 251, igstPaise: 0 });
  });
  it("uses IGST for inter-state supply", () => {
    expect(splitGst(500, true)).toEqual({ cgstPaise: 0, sgstPaise: 0, igstPaise: 500 });
  });
});

describe("allocateDiscount", () => {
  it("distributes the discount exactly and proportional to line value", () => {
    const out = allocateDiscount([10000, 20000, 30000], 6000);
    expect(out).toEqual([1000, 2000, 3000]);
    expect(out.reduce((a, b) => a + b, 0)).toBe(6000);
  });

  it("assigns remainder using largest remainder method", () => {
    const out = allocateDiscount([100, 100, 100], 100);
    expect(out.reduce((a, b) => a + b, 0)).toBe(100);
    expect(out).toEqual([34, 33, 33]);
  });

  it("caps discount at subtotal", () => {
    const out = allocateDiscount([5000], 99999);
    expect(out).toEqual([5000]);
  });
});

describe("computeBill", () => {
  it("computes inclusive prices with per-item rates and rounds the total", () => {
    const bill = computeBill(
      [
        { pricePaise: 26000, qty: 1, taxRateBps: 500 }, // 260.00 incl 5%
        { pricePaise: 15000, qty: 2, taxRateBps: 1200 }, // 300.00 incl 12%
      ],
      { inclusive: true }
    );
    expect(bill.subtotalPaise).toBe(56000);
    expect(bill.lines[0].taxPaise).toBe(1238); // 26000 - round(26000*10000/10500)
    expect(bill.lines[1].taxPaise).toBe(3214); // 30000 - round(30000*10000/11200)
    expect(bill.taxPaise).toBe(bill.cgstPaise + bill.sgstPaise + bill.igstPaise);
    expect(bill.totalPaise).toBe(56000);
    expect(bill.roundOffPaise).toBe(0);
  });

  it("applies bill discount proportionally and taxes the discounted value", () => {
    const bill = computeBill(
      [
        { pricePaise: 10000, qty: 1, taxRateBps: 500 },
        { pricePaise: 20000, qty: 1, taxRateBps: 500 },
      ],
      { inclusive: true, discountPaise: 3000 }
    );
    expect(bill.discountPaise).toBe(3000);
    expect(bill.lines[0].discountPaise).toBe(1000);
    expect(bill.lines[1].discountPaise).toBe(2000);
    expect(bill.lines[0].totalPaise).toBe(9000);
    expect(bill.lines[1].totalPaise).toBe(18000);
    expect(bill.totalPaise).toBe(27000);
    expect(bill.taxPaise).toBe(bill.lines[0].taxPaise + bill.lines[1].taxPaise);
  });

  it("supports exclusive pricing", () => {
    const bill = computeBill([{ pricePaise: 10000, qty: 2, taxRateBps: 500 }], { inclusive: false });
    expect(bill.subtotalPaise).toBe(20000);
    expect(bill.taxPaise).toBe(1000);
    expect(bill.cgstPaise).toBe(500);
    expect(bill.sgstPaise).toBe(500);
    expect(bill.totalPaise).toBe(21000);
  });

  it("rounds off to the nearest rupee", () => {
    const bill = computeBill([{ pricePaise: 10550, qty: 1, taxRateBps: 0 }], { inclusive: true });
    expect(bill.totalPaise).toBe(10600);
    expect(bill.roundOffPaise).toBe(50);
  });

  it("can disable round off", () => {
    const bill = computeBill([{ pricePaise: 10550, qty: 1, taxRateBps: 0 }], { inclusive: true, roundOff: false });
    expect(bill.totalPaise).toBe(10550);
    expect(bill.roundOffPaise).toBe(0);
  });

  it("uses IGST for inter-state bills", () => {
    const bill = computeBill([{ pricePaise: 21000, qty: 1, taxRateBps: 500 }], { inclusive: false, interState: true });
    expect(bill.igstPaise).toBe(1050);
    expect(bill.cgstPaise).toBe(0);
    expect(bill.sgstPaise).toBe(0);
  });

  it("charges no GST under composition scheme", () => {
    const bill = computeBill([{ pricePaise: 10000, qty: 1, taxRateBps: 500 }], { inclusive: true, scheme: "composition" });
    expect(bill.taxPaise).toBe(0);
    expect(bill.totalPaise).toBe(10000);
  });

  it("never produces negative tax or totals with empty input", () => {
    const bill = computeBill([]);
    expect(bill.totalPaise).toBe(0);
    expect(bill.taxPaise).toBe(0);
  });
});
