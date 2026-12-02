// Run: node scripts/receipt.test.ts
import assert from 'node:assert/strict';
import { parseReceiptText } from '../src/lib/receiptOcrParser.ts';

// OCR text of a real Petron Baclayon sales invoice, with card number, names and long IDs removed.
// Kept as read: the logo split over two lines and "Php7l.40" with a letter l.
const petronInvoice = `24P
ETRON
PETROBEST BOHOL CORP.
Dealer: PETROBEST BOHOL CORP.
TAGUIHON BACLAYON BOHOL
SALES INVOICE "
Date 11/14/2026 Time: 11:35:51 .
Desaiption Qty. Price Amount 2
*Xtra Advance wv)
® : 05) 1.68 Php7l.40 Php120.00
Discount amount w/o VA Php-0.00 .
Total (incl. VAT) Php120.00
Zero Rated Sale Php0.00
VAT Exempt Sale Php0.00
VATable Sales Php107.14 - Ea
VAT Amount Php12.86 :
Payment: Cash Tendered Php120.00`;

const r = parseReceiptText(petronInvoice);
assert.equal(r.stationName, 'Petron Baclayon');
assert.equal(r.municipality, 'Baclayon');
assert.deepEqual([r.liters, r.pricePerLiter, r.totalCost], [1.68, 71.4, 120]);
assert.equal(r.date, '2026-11-14');
assert.ok(!r.isPriceEstimated && !r.isLitersEstimated);
assert.equal(r.confidence, 100);
assert.equal(r.rawText, petronInvoice, 'the text shown to the user stays as scanned');

// Without a readable item line, "Total (incl. VAT)" wins over the VATable Sales amount.
const noItemLine = petronInvoice.replace(/^® .*$/m, '');
assert.equal(parseReceiptText(noItemLine).totalCost, 120);

// An item line whose numbers don't add up is not trusted.
const wrongLine = petronInvoice.replace('Php120.00', 'Php999.00');
assert.notDeepEqual([parseReceiptText(wrongLine).liters, parseReceiptText(wrongLine).pricePerLiter], [1.68, 71.4]);

// The labelled layout used by the built-in sample still works.
const labelled = parseReceiptText(`PETRON CORPORATION
PETRON TAGBILARAN NORTH
DATE: 11/15/2026   TIME: 14:10
PRODUCT: XCS PLUS (RON 95)
PUMP: 03
VOLUME : 4.50 L
PRICE / L: P 63.85 /L
TOTAL AMOUNT: P 287.33`);
assert.deepEqual([labelled.liters, labelled.pricePerLiter, labelled.totalCost], [4.5, 63.85, 287.33]);
assert.equal(labelled.fuelType, 'Premium 95');
assert.equal(labelled.date, '2026-11-15');
assert.equal(labelled.stationName, 'PETRON TAGBILARAN NORTH');

// Letter/number mix-ups are fixed only inside numbers, not in words.
assert.equal(parseReceiptText('SHELL BOOL\nPRICE / L: P 6O.5O\nVOLUME: 2.00 L').pricePerLiter, 60.5);
assert.equal(parseReceiptText('SHELL\nTOTAL: P 1OO.OO').stationName, 'SHELL');

console.log('receipt ok');
