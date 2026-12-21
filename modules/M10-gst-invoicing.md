# M10: GST and invoicing

**Core phase:** 1 (invoices), 3 (filing packs)

## Goal
Produce correct tax documents and export data for filing.

## Features
- [ ] M10-F01 GST Invoices, Tax Breakdown and Per-item Tax
- [ ] M10-F02 HSN/SAC, Credit/Debit Notes, Composition Scheme and GST Filing Packs
- [ ] M10-F03 Digital Bills, Order Notifications and Email Digests

## Main flows
- Set GSTIN, scheme and rates > bill computes CGST/SGST or IGST
- Correct a paid invoice with a credit or debit note
- Export monthly pack as CSV or Excel for the accountant

## Business rules and edge cases
- Composition outlets issue a bill of supply with no tax charged
- Rates are configuration, confirmed by a CA
- Invoice numbers are sequential per series and financial year
- Issued invoices are never edited
- Filing packs are exports, not automatic filing

## Data
tax_profiles, bills, bill_lines, credit_debit_notes, notifications

## API
/bills/{id}/invoice, /notes, /reports/gst

## Acceptance criteria
- Tax and rounding match a CA-approved test sheet
- Cancelled numbers remain visible in the series
