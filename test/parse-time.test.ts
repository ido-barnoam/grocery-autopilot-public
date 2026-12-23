import { describe, expect, it } from 'vitest';

import { parseAddItems, parseAmount, productFromSku, quantityFrom } from '../lib/parse.js';
import { cutoffClock, fillWindow, israelClock, nextSlot, readSchedule, retrySlots, weekOf } from '../lib/time.js';

describe('parseAmount', () => {
  it('reads a leading or an x amount', () => {
    expect(parseAmount('2 חלב')).toEqual({ title: 'חלב', amount: '2' });
    expect(parseAmount('חלב x2')).toEqual({ title: 'חלב', amount: '2' });
    expect(parseAmount('לחם ×3')).toEqual({ title: 'לחם', amount: '3' });
    expect(parseAmount('3 x עגבניות')).toEqual({ title: 'עגבניות', amount: '3' });
  });
  it('keeps numbers that belong to the name', () => {
    expect(parseAmount('ביצים L 12')).toEqual({ title: 'ביצים L 12', amount: '' });
    expect(parseAmount('חלב 3%')).toEqual({ title: 'חלב 3%', amount: '' });
    expect(parseAmount('קוקה קולה 1.5')).toEqual({ title: 'קוקה קולה 1.5', amount: '' });
    expect(parseAmount('3%')).toEqual({ title: '3%', amount: '' });
  });
  it('ignores amounts out of range', () => {
    expect(parseAmount('99 חלב')).toEqual({ title: '99 חלב', amount: '' });
  });
});

describe('parseAddItems', () => {
  it('splits on commas and new lines, drops empties and repeats', () => {
    expect(parseAddItems('חלב, 2 ביצים,,\nלחם אחיד, חלב ').items).toEqual([
      { title: 'חלב', amount: '' },
      { title: 'ביצים', amount: '2' },
      { title: 'לחם אחיד', amount: '' },
    ]);
  });
  it('takes at most 30 items', () => {
    const many = Array.from({ length: 35 }, (_, i) => `פריט ${String.fromCharCode(0x5d0 + (i % 22))}${i}`).join(',');
    const result = parseAddItems(many);
    expect(result.items).toHaveLength(30);
    expect(result.tooMany).toBe(true);
  });
});

describe('quantityFrom', () => {
  it('uses a plain whole number, otherwise a note', () => {
    expect(quantityFrom('3')).toEqual({ quantity: 3 });
    expect(quantityFrom('')).toEqual({ quantity: 1 });
    expect(quantityFrom(null)).toEqual({ quantity: 1 });
    expect(quantityFrom('1 ק"ג')).toEqual({ quantity: 1, note: '1 ק"ג' });
    expect(quantityFrom('40')).toEqual({ quantity: 1, note: '40' });
  });
});

describe('Saturday window, in Israel time', () => {
  it('is open Saturday 18:00-21:59 in winter and in summer', () => {
    expect(fillWindow(new Date('2026-11-21T16:00:00Z'))).toBe('open'); // 18:00 IST
    expect(fillWindow(new Date('2026-11-21T19:59:00Z'))).toBe('open'); // 21:59 IST
    expect(fillWindow(new Date('2026-06-20T15:00:00Z'))).toBe('open'); // 18:00 IDT
    expect(israelClock(new Date('2026-06-20T15:05:00Z'))).toBe('18:05');
  });
  it('is early before 18:00 and late from 22:00 and on other days', () => {
    expect(fillWindow(new Date('2026-11-21T15:59:00Z'))).toBe('early');
    expect(fillWindow(new Date('2026-11-21T20:00:00Z'))).toBe('late'); // 22:00 IST
    expect(fillWindow(new Date('2026-11-22T08:00:00Z'))).toBe('late'); // Sunday
    expect(fillWindow(new Date('2026-11-20T16:00:00Z'))).toBe('late'); // Friday
  });
  it('belongs to the Saturday on or before the date', () => {
    expect(weekOf(new Date('2026-11-21T16:00:00Z'))).toBe('2026-11-21');
    expect(weekOf(new Date('2026-11-21T22:30:00Z'))).toBe('2026-11-21'); // Sun 00:30 IST
    expect(weekOf(new Date('2026-11-27T10:00:00Z'))).toBe('2026-11-21'); // Friday
    expect(weekOf(new Date('2026-11-28T10:00:00Z'))).toBe('2026-11-28');
  });
});

describe('another day and hour (config/schedule.json)', () => {
  const thursday = readSchedule({ day: 'Thursday', hour: 9 });
  it('moves the window, the start times and the week', () => {
    expect(retrySlots(thursday)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30']);
    expect(cutoffClock(thursday)).toBe('13:00');
    expect(fillWindow(new Date('2026-11-19T06:59:00Z'), thursday)).toBe('early'); // Thu 08:59 IST
    expect(fillWindow(new Date('2026-11-19T07:00:00Z'), thursday)).toBe('open');
    expect(fillWindow(new Date('2026-11-19T11:00:00Z'), thursday)).toBe('late');
    expect(fillWindow(new Date('2026-11-21T16:00:00Z'), thursday)).toBe('late'); // Saturday
    expect(nextSlot(new Date('2026-11-19T07:05:00Z'), thursday)).toBe('09:30');
    expect(weekOf(new Date('2026-11-21T16:00:00Z'), thursday)).toBe('2026-11-19');
    expect(weekOf(new Date('2026-11-18T10:00:00Z'), thursday)).toBe('2026-11-12');
  });
  it('refuses a day or hour it cannot use', () => {
    expect(() => readSchedule({ day: 'שבת', hour: 18 })).toThrow('"day" must be one of');
    expect(() => readSchedule({ day: 'Sunday', hour: 20 })).toThrow('0 to 19');
  });
});

describe('a מק"ט entered on the choose page', () => {
  it('reads the number, with spaces, dashes or direction marks copied around it', () => {
    const want = { code: 'P_7296073746362', sku: '7296073746362' };
    for (const text of ['7296073746362', '  7296073746362 ', '7296-073-746362', '\u200f7296073746362\u200e', 'P_7296073746362']) {
      expect(productFromSku(text), text).toEqual(want);
    }
    expect(productFromSku('4131074')).toEqual({ code: 'P_4131074', sku: '4131074' });
  });

  it('also reads a Shufersal product address, in case one is pasted', () => {
    const want = { code: 'P_7290115733099', sku: '7290115733099' };
    expect(productFromSku('https://www.shufersal.co.il/online/he/%D7%A7%D7%98/p/P_7290115733099')).toEqual(want);
    expect(productFromSku('כוסות https://www.shufersal.co.il/online/he/p/P_7290115733099?x=1 שופרסל')).toEqual(want);
  });

  it('refuses anything else', () => {
    for (const text of [
      '',
      'טונה',
      '123',
      '729607374636212345',
      '7296073746362 טונה',
      'https://www.shufersal.co.il/online/he/search?text=טונה',
      'https://evil.example/shufersal.co.il/p/P_7290115733099',
      'https://shufersal.co.il.evil.example/online/he/p/P_7290115733099',
    ]) {
      expect(productFromSku(text), text).toBeNull();
    }
  });
});
