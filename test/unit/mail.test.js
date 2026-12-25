import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMail, mailText, fileText, MAIL, ATTACHED_MAX } from '../../src/core/mail.js';
import { utf8, concat, text } from '../../src/core/bytes.js';
import { parseIcs } from '../../src/core/ics.js';
import { appleMail, gmail, outlook, bookingSite, b64, qp, ics, PDF, PNG } from './mail-kit.js';
import { cpuMs } from './cpu.js';

/** A mail's attachments as [name, kind, kept]. @param {ReturnType<typeof readMail>} m */
const files = (m) => m.attached.map((a) => [a.name, a.type, a.kept]);
/** A mail of these parts, each its own headers and body. @param {string[]} parts @param {string} [kind] */
const mixed = (parts, kind = 'mixed') => `From: a@example.com\r\nContent-Type: multipart/${kind}; boundary="b"\r\n\r\n${parts.map((p) => `--b\r\n${p}\r\n`).join('')}--b--\r\n`;
const plain = (/** @type {string} */ s) => `Content-Type: text/plain; charset=utf-8\r\n\r\n${s}`;
const pdf = (/** @type {string} */ disposition, type = 'application/pdf') => `Content-Type: ${type}\r\nContent-Disposition: ${disposition}\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(PDF)}`;

test("Apple Mail's file: From, To, Subject and Date first, the words once, and the PDF that sits between two halves of the page, by its long name in pieces, byte for byte", () => {
  const m = readMail(appleMail());
  assert.equal(m.head, 'From: Mika Example <mika@example.com>\nTo: Ren Example <ren@example.com>\nSubject: Fwd: Your stay at Lantern Inn\nDate: Tue, 1 Dec 2026 09:14:22 -0800');
  assert.match(m.text, /^Here is our room\.\n\n> Begin forwarded message:\n/);
  assert.match(m.text, /Confirmation: LNT-40718, two guests, €212\.00 — paid\n\nSee you there\n-- \nMika$/);
  assert.equal(m.text.match(/LNT-40718/g)?.length, 1);
  assert.deepEqual(files(m), [['Lantern Inn – confirmation and house rules.pdf', 'application/pdf', true]]);
  assert.deepEqual(m.attached[0].bytes, PDF);
  assert.equal(m.attached[0].bytes.length, PDF.length);
});

test("Gmail's download: encoded words (one cut in two) and base64 read; an invitation's calendar once; a photo attached is kept though it has a Content-ID, the page's logo is not", () => {
  const m = readMail(gmail());
  assert.match(m.head, /^From: ほしゆり茶房 <tea@example\.com>\n/);
  assert.match(m.head, /\nSubject: お茶会のご予約（12月3日）確認のお知らせ\n/);
  assert.equal(m.text, 'ご予約を承りました。\n日時: 12月3日(木) 18:00\n人数: 2名\n予約番号: TEA-5521');
  assert.deepEqual(files(m), [['invite.ics', 'text/calendar', true], ['引換券.png', 'image/png', true]]);
  assert.deepEqual(m.pictures.map((a) => [a.name, a.kept]), [['logo.png', false]]);
  assert.deepEqual(m.attached[1].bytes, PNG);
});

test("a calendar sent only as a form of the mail's words is attached all the same", () => {
  const cal = ics('a@example.com', 'Tea');
  // Sent as plain text, it is a calendar by its name, not words of the mail.
  const said = readMail(utf8(mixed([plain('Come along'), `Content-Type: text/plain; name="tea.ics"\r\n\r\n${cal}`])));
  assert.deepEqual([said.text, files(said)], ['Come along', [['tea.ics', 'text/calendar', true]]]);
  const m = readMail(utf8(mixed([plain('Come along'), `Content-Type: text/calendar; charset=utf-8; method=REQUEST\r\n\r\n${cal}`], 'alternative')));
  assert.deepEqual(files(m), [['attachment.ics', 'text/calendar', true]]);
  assert.equal(m.text, 'Come along');
  assert.equal(text(m.attached[0].bytes), cal); // without the line break that is the boundary's
  assert.deepEqual(files(readMail(utf8(mixed([`Content-Type: application/ics\r\n\r\n${cal}`])))), [['attachment.ics', 'text/calendar', true]]);
});

test("Outlook's mail: ISO-2022-JP and windows-1252 read, Word's marks left out; the signature's picture and a document annai can't read are named, not kept; the mail attached reads under its own From and Subject, its PDF kept", () => {
  const m = readMail(outlook());
  assert.match(m.head, /\nSubject: 確認のご連絡: ferry\n/);
  assert.match(m.text, /^Hi Ren,\n\nThe ferry line’s own mail is attached\. Car deck, €84,50\.\n/);
  assert.match(m.text, /\n· Bring the car’s papers\./);
  assert.doesNotMatch(m.text, /supportLists|cid:|<[!/]|<p|o:p/);
  assert.match(m.text, /\n\nFrom: Blue Strait Ferries <tickets@example\.com>\nTo: noa@example\.com\nSubject: Booking BSF 77-1204\nDate: Wed, 2 Dec 2026 22:40:00 \+0000\n\nSailing 08:15, 5 December 2026, North Pier to Öland Quay\. Reference BSF 77-1204\.$/);
  assert.deepEqual(files(m), [['Conditions of carriage.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', false], ['boarding card.pdf', 'application/pdf', true]]);
  assert.deepEqual(m.pictures.map((a) => a.name), ['image001.png']);
});

test("a booking site's mail: the page, not a plain text that only asks for another app; a table's cells apart; the voucher kept by its name's ending though sent as application/octet-stream; no picture's address in it", () => {
  const m = readMail(bookingSite());
  assert.match(m.head, /\nSubject: 🛎 Your booking at Harbour Row Rooms is confirmed - 9031\.447\.208\n/);
  assert.match(m.text, /\nConfirmation number 9031\.447\.208\n/);
  assert.match(m.text, /\nCheck-in Monday 7 December 2026 \(15:00 – 22:00\)\n/);
  assert.match(m.text, /\nTotal € 198\.40\n/);
  assert.doesNotMatch(m.text, /can't show this message|img\.example\.com|open\.example\.com|&zwnj;|DOCTYPE/);
  assert.deepEqual(files(m), [['voucher-9031447208.pdf', 'application/pdf', true], ['stay.ics', 'text/calendar', true]]);
});

test('of the two forms the one that says more, an address counting for nothing: a page of pictures gives way to the plain text', () => {
  const m = readMail(utf8(mixed([plain('Room 12, two nights'), `Content-Type: text/html\r\n\r\n<a href="https://example.com/${'x'.repeat(500)}"><img src="https://example.com/all.png">Open</a>`], 'alternative')));
  assert.equal(m.text, 'Room 12, two nights');
  // Even: the plain text, as its writer laid it out.
  assert.equal(readMail(utf8(mixed([plain('Room 12\ntwo nights'), 'Content-Type: text/html\r\n\r\n<b>Room 12</b> two nights'], 'alternative'))).text, 'Room 12\ntwo nights');
});

test('a page is read whole: more than one article, and what a mail app added after its end', () => {
  const page = '<html><head><title>t</title></head><body><article>Outbound AN 12</article><article>Return AN 13</article></body></html><!DOCTYPE html><html><head><style>p{}</style></head><body><p>Sent on by Mika</p></body></html>';
  assert.equal(readMail(utf8(`Subject: x\r\nContent-Type: text/html\r\n\r\n${page}`)).text, 'Outbound AN 12\n\nReturn AN 13\n\nSent on by Mika');
});

test('a mail in a mail sent as base64 (an .eml picked by hand) is read too; past ten in one another, one is only named', () => {
  const inner = bookingSite();
  const one = readMail(utf8(mixed([plain('See below'), `Content-Type: application/octet-stream; name="Your booking.eml"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(inner)}`])));
  assert.match(one.text, /^See below\n\nFrom: "Example Stays" <noreply@example\.com>\n[^]*Confirmation number 9031\.447\.208/);
  assert.deepEqual(files(one).map(([n]) => n), ['voucher-9031447208.pdf', 'stay.ics']);
  let s = 'Subject: 12\r\n\r\nthe last';
  for (let n = 11; n; n--) s = `Subject: ${n}\r\nContent-Type: message/rfc822\r\n\r\n${s}`;
  const deep = readMail(utf8(s));
  assert.equal(deep.text, Array.from({ length: 10 }, (_, i) => `Subject: ${i + 2}`).join('\n\n'));
  assert.deepEqual(files(deep), [['attachment', MAIL, false]]);
  // Blank lines before the headers of a mail in a mail are passed over, as before a mail's own.
  assert.equal(readMail(utf8(mixed([plain('See'), 'Content-Type: message/rfc822\r\n\r\n\r\nX-Mailer: z\r\nSubject: inner\r\n\r\nRoom 12']))).text, 'See\n\nSubject: inner\n\nRoom 12');
});

test("a name can't leave its folder or show its ending reversed, and one with none is named by its kind", () => {
  const names = (/** @type {string} */ d, type = 'application/pdf') => readMail(utf8(mixed([pdf(d, type)]))).attached[0].name;
  assert.equal(names('attachment; filename="../../../me/memory.pdf"'), '..-..-..-me-memory.pdf');
  assert.equal(names('attachment; filename="C:\\Users\\ren\\ticket.pdf"'), 'C:-Users-ren-ticket.pdf');
  assert.equal(names("attachment; filename*=UTF-8''..%2F..%2Ftrip.json%00%0Aticket.pdf"), '..-..-trip.json ticket.pdf');
  assert.equal(names('attachment; filename="=?utf-8?q?ticket=E2=80=AEfdp=2Epdf?="'), 'ticket-fdp.pdf');
  assert.equal(names('attachment'), 'attachment.pdf');
  assert.equal(names('inline', 'application/vnd.apple.pkpass'), 'attachment.pkpass');
  assert.equal(names('attachment; filename="a;b \\"c\\".pdf"'), 'a;b -c-.pdf');
});

test('charsets: one no browser knows, none said, ASCII said of UTF-8, and one bad byte in UTF-8 said', () => {
  const body = (/** @type {string} */ type, /** @type {Uint8Array} */ b) => readMail(concat([utf8(`Subject: x\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: 8bit\r\n\r\n`), b])).text;
  assert.equal(body('text/plain; charset=x-nobody-knows', utf8('Öland 宿')), 'Öland 宿');
  assert.equal(body('text/plain', utf8('Öland 宿')), 'Öland 宿');
  assert.equal(body('text/plain; charset="US-ASCII"', utf8('Öland 宿')), 'Öland 宿');
  assert.equal(body('text/plain', new Uint8Array([0xd6, 0x6c, 0x61, 0x6e, 0x64])), 'Öland');
  assert.equal(body('text/plain; charset=shift_jis', new Uint8Array([0x8f, 0x68])), '宿');
  assert.equal(body('text/plain; charset=utf-8', concat([utf8('宿 '), new Uint8Array([0xff])])), '宿 \ufffd');
});

test('a character a mailer cut between two encoded words is whole again, and words between them keep their spaces', () => {
  const [a, b] = [b64(utf8('宿').subarray(0, 2)), b64(utf8('宿').subarray(2))];
  assert.equal(readMail(utf8(`Subject: Re: =?UTF-8?B?${a}?=\r\n =?UTF-8?B?${b}?= ok =?iso-8859-1?q?=D6land_a?=\r\n\r\nx`)).head, 'Subject: Re: 宿 ok Öland a');
});

test('a Japanese subject in two encoded words, each a whole ISO-2022-JP word of its own, comes out whole; one stream cut between them without a new escape too', () => {
  const word = (/** @type {string} */ s) => `=?ISO-2022-JP?B?${b64(s, '')}?=`;
  const subject = (/** @type {string} */ a, /** @type {string} */ b) => readMail(utf8(`Subject: ${word(a)}\r\n ${word(b)}\r\n\r\nx`)).head;
  assert.equal(subject("\u001b$B3NG'\u001b(B", '\u001b$B$N$4O"Mm\u001b(B'), 'Subject: 確認のご連絡');
  assert.equal(subject("\u001b$B3NG'", '$N$4O"Mm\u001b(B'), 'Subject: 確認のご連絡');
});

test('a long name in pieces is joined by their numbers, whatever order they are written in, its charset said by the first coded one; pieces with none keep their apostrophes', () => {
  const name = (/** @type {string} */ d) => readMail(utf8(mixed([pdf(`attachment; ${d}`, 'application/octet-stream')]))).attached[0].name;
  assert.equal(name('filename*10=".pdf"; filename*2="c"; filename*0="a"; filename*1="b"'), 'abc.pdf');
  assert.equal(name("filename*1*=%20b.pdf; filename*0*=utf-8''a"), 'a b.pdf');
  assert.equal(name('filename*0="Mika\'s "; filename*1="friend\'s ticket.pdf"'), "Mika's friend's ticket.pdf");
  assert.equal(name("filename*=shift_jis''%8F%68.pdf"), '宿.pdf');
  assert.equal(name('filename*0="100%41 "; filename*1="sure.pdf"'), '100%41 sure.pdf');
});

test("an empty name in one header doesn't hide the name in the other; a photo sent as application/octet-stream is kept as a photo", () => {
  const one = (/** @type {string} */ head) => files(readMail(utf8(mixed([`${head}\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(PNG)}`]))));
  for (const empty of ['""', '" "']) {
    assert.deepEqual(one(`Content-Type: application/octet-stream; name="voucher.pdf"\r\nContent-Disposition: attachment; filename=${empty}`), [['voucher.pdf', 'application/pdf', true]]);
  }
  assert.deepEqual(one('Content-Type: application/octet-stream; name="v.jpg"'), [['v.jpg', 'image/jpeg', true]]);
  // A name given only so, as an encoded word: read, or nothing says what the part is.
  assert.deepEqual(one('Content-Type: application/octet-stream; name="=?utf-8?q?v=2Epdf?="'), [['v.pdf', 'application/pdf', true]]);
});

test("a picture the page draws is none of the traveller's, its cid: written with marks in hex or its Content-ID without brackets; a PDF the page links by cid: is still a file", () => {
  const page = 'Content-Type: text/html\r\n\r\n<p><img src="cid:logo%40example.com"><img src="cid:logo2"><a href="cid:t1">your ticket</a></p>';
  const m = readMail(utf8(mixed([
    page,
    'Content-Type: image/png; name="a.png"\r\nContent-ID: <logo@example.com>\r\n\r\nx',
    'Content-Type: image/png; name="b.png"\r\nContent-ID: logo2\r\n\r\nx',
    'Content-Type: application/pdf; name="t.pdf"\r\nContent-ID: <t1>\r\n\r\n%PDF',
  ], 'related')));
  assert.deepEqual([files(m), m.pictures.map((a) => a.name)], [[['t.pdf', 'application/pdf', true]], ['a.png', 'b.png']]);
});

test('a mail that is only a link reads as its link, not as empty', () => {
  const link = 'https://tickets.example.com/t/AB12CD';
  const page = `Content-Type: text/html\r\n\r\n<a href="${link}">${link}</a>`;
  for (const said of [link, '']) assert.equal(readMail(utf8(mixed([plain(said), page], 'alternative'))).text, link, `plain text ${JSON.stringify(said)}`);
});

test("a picture written into a page as a data: address is none of its words, and doesn't win over the plain text", () => {
  const qr = `<img src="data:image/png;base64,${'iVBORw0KGgo'.repeat(2000)}">`;
  assert.match(mailText(utf8(mixed([plain('Door code 4471'), `Content-Type: text/html\r\n\r\n<p>Hi</p>${qr}`], 'alternative'))), /\nDoor code 4471$/);
  assert.doesNotMatch(mailText(utf8(`Subject: x\r\nContent-Type: text/html\r\n\r\n<p>Gate 4</p>${qr}`)), /iVBORw0KGgo/);
  // An address under 4,000 characters in a tag over it (html-text.js reads so long a tag as text), or one whose base64 is broken over lines.
  const short = `<img class="${'a'.repeat(200)}" src="data:image/png;base64,${'iVBORw0KGgo'.repeat(355)}">`;
  const broken = `<img src="data:image/png;base64,\r\n${b64(new Uint8Array(4000))}">`;
  for (const img of [short, broken]) assert.equal(readMail(utf8(`Subject: x\r\nContent-Type: text/html\r\n\r\n<p>Gate 4</p>${img}`)).text, 'Gate 4');
  // In a plain text no tag ends the address, so the words after it stay.
  assert.match(readMail(utf8('Subject: x\r\n\r\n[data:image/png;base64,iVBORw0KGgo]\r\nDoor code 4471')).text, /\nDoor code 4471$/);
  // One that names no picture type, or none at all, is as long and as little words; "data:" in a sentence is a word of it.
  for (const type of ['', 'application/octet-stream']) {
    const untyped = `<img src="data:${type};base64,${'iVBORw0KGgo'.repeat(2000)}">`;
    assert.match(mailText(utf8(mixed([plain('Door code 4471'), `Content-Type: text/html\r\n\r\n<p>Hi</p>${untyped}`], 'alternative'))), /\nDoor code 4471$/, type);
    assert.doesNotMatch(readMail(utf8(`Subject: x\r\n\r\n[data:${type};base64,iVBORw0KGgo]\r\nDoor code 4471`)).text, /iVBORw0KGgo/, type);
  }
  assert.equal(readMail(utf8('Subject: x\r\n\r\nMobile data: 5GB included')).text, 'Mobile data: 5GB included');
});

test('format=flowed: a line that ends in a space runs on, with delsp without the space; a quoted line, the line before the signature and a fixed text stay', () => {
  const body = (/** @type {string} */ params, /** @type {string} */ s) => readMail(utf8(`Subject: x\r\nContent-Type: text/plain; charset=utf-8; ${params}\r\n\r\n${s}`)).text;
  assert.equal(body('format=flowed; delsp=yes', 'キャンセル \r\n料がかかります。'), 'キャンセル料がかかります。');
  assert.equal(body('format=Flowed', 'two \r\nnights \r\n> as \r\n> quoted \r\nin all \r\n-- \r\nMika'), 'two nights \n> as \n> quoted \nin all \n-- \nMika');
  assert.equal(body('format=flowed', 'two \r\nnights\r\nin all'), 'two nights\nin all');
  assert.equal(body('format=fixed', 'a \r\nb'), 'a \nb');
});

test('a text only named .eml keeps all its lines, attached or alone, and a part with no headers but its own lines shows none of them', () => {
  const m = readMail(utf8(mixed([plain('See'), 'Content-Type: message/rfc822\r\n\r\nLantern Inn\r\n\r\nTwo nights', 'X-Note: 1\r\n\r\nRoom 12'])));
  assert.equal(m.text, 'See\n\nLantern Inn\n\nTwo nights\n\nRoom 12');
});

test("the screen's reading leaves out the address after a link's words, hers keeps it", () => {
  assert.match(readMail(bookingSite()).text, /Change your booking \(https:\/\/click\.example\.com\//);
  const shown = readMail(bookingSite(), { addresses: false }).text;
  assert.match(shown, /\nChange your booking$/);
  assert.doesNotMatch(shown, /https?:/);
});

test("a header can't write a line of its own: a line break that came encoded is a space", () => {
  assert.equal(readMail(utf8('Subject: =?utf-8?q?Hi=0D=0AAttached:_x=E2=80=A8y?=\r\n\r\nx')).head, 'Subject: Hi Attached: x y');
});

test('a calendar in another charset is kept as UTF-8, as calendars are read', () => {
  const cal = ics('a@example.com', 'Öl & Käse').replaceAll('\r\n', '\n');
  const latin = Uint8Array.from(cal, (c) => c.charCodeAt(0));
  const m = readMail(concat([utf8('Subject: x\r\nContent-Type: text/calendar; charset="windows-1252"; name="a.ics"\r\n\r\n'), latin]));
  assert.equal(parseIcs(text(m.attached[0].bytes), { defaultTz: 'UTC' })[0].summary, 'Öl & Käse');
});

test("a mail's other forms (an AMP page), its app's own parts and an empty file are no attachment kept", () => {
  const m = readMail(utf8(mixed([
    `Content-Type: multipart/alternative; boundary="c"\r\n\r\n--c\r\n${plain('Room 12')}\r\n--c\r\nContent-Type: text/x-amp-html\r\n\r\n<html amp4email><body>${'AMP '.repeat(50)}</body></html>\r\n--c--`,
    `Content-Type: application/applefile; name="ticket.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('resource fork')}`,
    'Content-Type: application/pkcs7-signature; name="smime.p7s"\r\n\r\nxx',
    'Content-Type: application/pdf; name="gone.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n',
  ])));
  assert.equal(m.text, 'Room 12');
  assert.deepEqual(files(m), [['gone.pdf', 'application/pdf', false]]);
});

test('a text attached reads under its name, the mail after it goes on', () => {
  const m = readMail(utf8(mixed([plain('Before'), 'Content-Type: text/html; name="itinerary.html"\r\nContent-Disposition: attachment; filename="itinerary.html"\r\n\r\n<p>Day 1</p>', plain('After')])));
  assert.equal(m.text, 'Before\n\n[itinerary.html]\nDay 1\n\nAfter');
  assert.deepEqual(m.attached, []);
});

test('what breaks the format still reads: cut off part way, a boundary that never comes, none named, no headers at all, blank lines first, an mbox line', () => {
  const cut = appleMail();
  const at = text(cut).indexOf('Content-Disposition: inline');
  assert.match(readMail(cut.subarray(0, at)).text, /LNT-40718/);
  assert.equal(readMail(utf8('Subject: x\r\nContent-Type: multipart/mixed; boundary=zz\r\n\r\nRoom 12')).text, 'Room 12');
  assert.equal(readMail(utf8('Subject: x\r\nContent-Type: multipart/mixed\r\n\r\n--b\r\n\r\nRoom 12')).text, '--b\n\nRoom 12');
  const note = 'Lantern Inn\nRoom 12\n\nTwo nights';
  assert.deepEqual(readMail(utf8(note)), { head: '', text: note, attached: [], pictures: [] });
  assert.equal(readMail(utf8('\r\n\r\nFrom - Tue Dec  1 09:14:22 2026\r\nSubject: x\r\n\r\nRoom 12')).head, 'Subject: x');
  assert.equal(readMail(new Uint8Array()).text, '');
  // A boundary's line may end in spaces; a line that only begins as one is a line of the text.
  const lines = `From: a@example.com\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b \t\r\n${plain('Room 12\r\n--bxy\r\n--bed and breakfast--')}\r\n--b--  \r\nafter`;
  assert.equal(readMail(utf8(lines)).text, 'Room 12\n--bxy\n--bed and breakfast--');
  // A boundary with marks a pattern would read as its own.
  assert.equal(readMail(utf8(`From: a@example.com\r\nContent-Type: multipart/mixed; boundary="a+(b)?[c]"\r\n\r\n--a+(b)?[c]\r\n${plain('Room 12')}\r\n--a+(b)?[c]--\r\nafter`)).text, 'Room 12');
  // One boundary for the mail and for its two forms, against the standard: the file after the inner closing line is still found.
  const same = ['Content-Type: multipart/mixed; boundary=X', '', '--X', 'Content-Type: multipart/alternative; boundary=X', '', '--X', plain('Room 12'), '--X--', '', '--X', pdf('attachment; filename="t.pdf"'), '--X--', ''].join('\r\n');
  assert.deepEqual(files(readMail(utf8(same))), [['t.pdf', 'application/pdf', true]]);
  // What a mailing list adds after the last boundary is no part of the mail, its own blank line or not.
  assert.equal(readMail(utf8(`${mixed([plain('Room 12')])}\r\nYou get this as a member.\r\n\r\nUnsubscribe\r\n`)).text, 'Room 12');
  assert.equal(readMail(utf8('Subject: only this')).head, 'Subject: only this');
});

test('base64 with what isn\'t of its alphabet, and quoted-printable with a space at a line\'s end or a mark that stands for nothing', () => {
  assert.equal(readMail(utf8('Subject: x\r\nContent-Transfer-Encoding: base64\r\n\r\nUm9v!bSAx\r\n Mg==\r\nIG9r')).text, 'Room 12 ok');
  // Cut off part way: a character left alone at the end is passed over.
  assert.equal(readMail(utf8('Subject: x\r\nContent-Transfer-Encoding: base64\r\n\r\nUm9vbQ==\r\nQ')).text, 'Room');
  // Each "=" ends a piece of its own; 10,000 of them are read, the rest left (30 MB of "AA=" ran Node out of memory).
  assert.equal(readMail(utf8(`Content-Type: application/pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${'QQ=='.repeat(10_001)}`)).attached[0].bytes.length, 10_000);
  assert.equal(readMail(utf8('Subject: x\r\nContent-Transfer-Encoding: Quoted-Printable\r\n\r\nRoom = \r\n12 = =zz =C3=96')).text, 'Room 12 = =zz Ö');
});

test('at most 19 attachments are kept, the rest named: 20 files with the mail is what Shiori is told by name', () => {
  const m = readMail(utf8(mixed(Array.from({ length: 25 }, (_, i) => pdf(`attachment; filename="${i + 1}.pdf"`)))));
  assert.equal(ATTACHED_MAX, 19);
  assert.deepEqual([m.attached.length, m.attached.filter((a) => a.kept).length, m.attached[19].kept], [25, 19, false]);
  assert.match(mailText(utf8(mixed(Array.from({ length: 25 }, (_, i) => pdf(`attachment; filename="${i + 1}.pdf"`))))), /"20\.pdf" \(application\/pdf, 1 KB\), and 5 more\. annai keeps /);
});

test('a huge or hostile mail is read in time by its size: 10,000 parts, parts and mails in one another, 8 MB of nothing, endless headers', () => {
  const head = 'From: a@example.com\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n';
  const MB8 = 8 * 1024 * 1024;
  const fill = (/** @type {string} */ s) => s.repeat(Math.ceil(MB8 / s.length));
  let nest = 'Content-Type: text/plain\r\n\r\nhello';
  let mails = nest;
  for (let i = 0; i < 5000; i++) {
    nest = `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n${nest}`;
    mails = `Subject: ${i}\r\nContent-Type: message/rfc822\r\n\r\n${mails}`;
  }
  const nasty = [
    head + '--b\r\nContent-Type: application/pdf; name=a.pdf\r\n\r\n%PDF\r\n'.repeat(10_000), head + '--b\r\nContent-Type: text/html\r\n\r\n<p>x\r\n'.repeat(10_000),
    nest, mails, head + fill('--b\n\n'), head + fill('--\n'), `Subject: x\r\n\r\n${fill('\n')}`, `Subject: ${fill('=?utf-8?q?a_b?= ')}`, `Subject: ${fill('=?a?b?')}`,
    `To: a\r\n${fill(' b,\r\n')}`, `Content-Type: multipart/mixed${fill(';a*0=x')}`, `Content-Type: multipart/mixed;boundary="${fill('\\"a;b=')}`,
    `Subject: x\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${fill('= = ')}`, `To: a\n${fill(' \n')}`, `Content-Type: a/b;name="${fill('\\"')}"`,
    // A boundary longer than a pattern can hold: read as text, not thrown.
    `Content-Type: multipart/mixed; boundary="${'+'.repeat(250_000)}"\r\n\r\nx`,
    // A long form and thousands of short ones: each must be counted once.
    mixed([plain('Check-in from three. '.repeat(50_000)), ...Array.from({ length: 6000 }, () => plain('x'))], 'alternative'),
  ].map(utf8);
  assert.equal(readMail(utf8(`Subject: x\r\n\r\n${fill('word ')}`)).text.length, 1_999_999); // as much as is read of a page, its last space trimmed
  // The parts of all the mails in it are counted together.
  const crowd = `Content-Type: message/rfc822\r\n\r\nContent-Type: multipart/mixed; boundary=c\r\n\r\n${'--c\r\nContent-Type: x/y\r\n\r\n.\r\n'.repeat(6000)}`;
  const { length } = readMail(utf8(mixed([crowd, crowd, crowd]))).attached;
  assert.ok(length > 6000 && length <= 10_000, `${length} parts`);
  const started = cpuMs();
  for (const b of nasty) mailText(b);
  // 3.6 s of CPU for them all on the build machine (2026-12-25), so three times that for a slower one; quadratic in any of them is far over.
  assert.ok(cpuMs() - started < 12_000, `took ${Math.round(cpuMs() - started)} ms of CPU`);
});

test('never throws, whatever a mail holds: the four mails with their bytes changed, cut and joined at 2,000 seeded places', () => {
  let seed = 7;
  // The product must stay exact (past 2^53 the low bits are lost), and the high bits are the random ones.
  const rnd = (/** @type {number} */ n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 16) % n; };
  const all = [appleMail(), gmail(), outlook(), bookingSite()];
  const bits = ['=', '%', '--', '\r\n', '\n', '"', ';', ':', '=?', '?=', '\0', 'Content-Type: message/rfc822\r\n\r\n', 'base64', "*0*=x'"].map(utf8);
  for (let i = 0; i < 2000; i++) {
    const a = all[rnd(4)];
    const at = rnd(a.length);
    const b = concat([a.subarray(0, at), rnd(2) ? bits[rnd(bits.length)] : all[rnd(4)].subarray(rnd(1000)), a.subarray(Math.min(a.length, at + rnd(200)))]);
    const m = readMail(b);
    for (const x of [...m.attached, ...m.pictures]) assert.doesNotMatch(x.name, /[/\\\u0000-\u001f]/);
    for (const x of m.attached) if (x.kept) assert.ok(x.bytes.length);
  }
});

test('as Shiori reads it: the first lines, what is attached, what it says; any other text file as it is', () => {
  const s = mailText(outlook());
  assert.match(s, /\nDate: Thu, 3 Dec 2026 02:11:05 \+0000\nAttached: "Conditions of carriage\.docx" \(application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document, 2 KB\), "boarding card\.pdf" \(application\/pdf, 1 KB\)\. annai keeps an attached PDF, calendar file, Wallet pass or photo as a file of its own beside the mail; if one isn't there, ask the user for it\.\nPictures in its text, which you don't see: "image001\.png" \(image\/png, 1 KB\)\.\n\nHi Ren,/);
  assert.equal(mailText(utf8('Subject: x\r\n\r\n')), 'Subject: x\n\n(No text was found in this mail.)');
  assert.equal(fileText('text/plain', utf8('Subject: x\r\n\r\n=C3')), 'Subject: x\r\n\r\n=C3');
  assert.equal(fileText(MAIL, utf8(`Subject: x\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qp('宿')}`)), 'Subject: x\n\n宿');
});
