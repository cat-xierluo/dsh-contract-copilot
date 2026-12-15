import { describe, expect, it } from 'vitest'
import { decodeHeaderWords, extractEmailText } from '../src/client/email-extract.ts'

const text = (source: string): string => {
  const result = extractEmailText(source)
  if (!result.ok) throw new Error('expected a successful extraction')
  return result.text
}

const MULTIPART = [
  'Received: from mail.example by mx.example; Mon, 7 Dec 2026 20:00:00 +0800',
  'From: 张三 <zhangsan@example.com>',
  'To: 李四 <lisi@example.com>',
  'Cc: 王五 <wangwu@example.com>',
  'Subject: 付款安排',
  'Date: Mon, 7 Dec 2026 19:58:00 +0800',
  'Message-ID: <abc@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="synthetic"',
  '',
  '--synthetic',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: 8bit',
  '',
  '张律师您好，',
  '',
  '付款我们希望签合同后五天内结清，请确认。',
  '--synthetic',
  'Content-Type: application/octet-stream',
  'Content-Disposition: attachment; filename="synthetic.txt"',
  '',
  'SYNTHETIC_ATTACHMENT',
  '--synthetic--',
  '',
].join('\r\n')

const ATTACHMENT_FIRST = [
  'From: a@example.com', 'To: b@example.com', 'Subject: 先附件后正文',
  'Content-Type: multipart/mixed; boundary="x"', '',
  '--x', 'Content-Type: text/plain; charset=utf-8', 'Content-Disposition: attachment; filename="notes.txt"', '',
  'ATTACHMENT SECRET', '--x', 'Content-Type: text/plain; charset=utf-8', '',
  'Actual negotiation body', '--x--',
].join('\r\n')

const HTML_ONLY = [
  'From: a@example.com', 'To: b@example.com', 'Subject: 仅 HTML',
  'Content-Type: text/html; charset=utf-8', '',
  '<html><body><p>付款期限三十天。</p><p>逾期按日计违约金。</p></body></html>',
].join('\r\n')

describe('email excerpt for review materials', () => {
  it('keeps identifying headers and the text body of a multipart message, and drops MIME noise and attachments', () => {
    const result = text(MULTIPART)
    expect(result).toContain('From: 张三 <zhangsan@example.com>')
    expect(result).toContain('To: 李四 <lisi@example.com>')
    expect(result).toContain('Cc: 王五 <wangwu@example.com>')
    expect(result).toContain('Date: Mon, 7 Dec 2026 19:58:00 +0800')
    expect(result).toContain('付款我们希望签合同后五天内结清，请确认。')
    expect(result).not.toContain('SYNTHETIC_ATTACHMENT')
    expect(result).not.toContain('--synthetic')
    expect(result).not.toContain('Content-Type')
    expect(result).not.toContain('Content-Disposition')
    expect(result).not.toContain('Received:')
    expect(result).not.toContain('MIME-Version')
    expect(result).not.toContain('Message-ID')
    // Envelope order is stable regardless of header order in the file.
    expect(result.indexOf('Date:')).toBeLessThan(result.indexOf('From:'))
  })

  it('never uses a text attachment as the body, even when it comes before the real body', () => {
    const result = text(ATTACHMENT_FIRST)
    expect(result).toContain('Actual negotiation body')
    expect(result).not.toContain('ATTACHMENT SECRET')
  })

  it.each([
    ['Content-Type name parameter', 'Content-Type: text/plain; charset=utf-8; name="secret.txt"'],
    ['bare disposition filename', 'Content-Type: text/plain; charset=utf-8\r\nContent-Disposition: filename="secret.txt"'],
    // These deliberately avoid "Content-Disposition: attachment", so only the parameter itself can classify the part.
    ['RFC 2231 extended filename on an inline part', 'Content-Type: text/plain; charset=utf-8\r\nContent-Disposition: inline; filename*=UTF-8\'\'secret.txt'],
    ['RFC 2231 segmented filename', 'Content-Type: text/plain; charset=utf-8\r\nContent-Disposition: inline; filename*0*=UTF-8\'\'secr; filename*1="et.txt"'],
    ['extended name on the content type', 'Content-Type: text/plain; charset=utf-8; name*=UTF-8\'\'secret.txt'],
    ['inline with filename', 'Content-Type: text/plain; charset=utf-8\r\nContent-Disposition: inline; filename="secret.txt"'],
  ])('never uses a text attachment named through %s as the body', (_label, partHeaders) => {
    const source = [
      'From: a@example.com', 'To: b@example.com', 'Subject: 附件先于正文',
      'Content-Type: multipart/mixed; boundary="x"', '',
      '--x', partHeaders, '', 'ATTACHMENT SECRET',
      '--x', 'Content-Type: text/plain; charset=utf-8', '', 'Actual negotiation body', '--x--',
    ].join('\r\n')
    const result = text(source)
    expect(result).toContain('Actual negotiation body')
    expect(result).not.toContain('ATTACHMENT SECRET')
  })

  it('refuses a body whose declared charset is not UTF-8 instead of producing mojibake', () => {
    // The file was already decoded as UTF-8 by the workbench; reinterpreting it as ISO-8859-1 would corrupt the text.
    const source = ['From: a@example.com', 'Subject: charset', 'Content-Type: text/plain; charset="iso-8859-1"', '', '付款期限30天'].join('\r\n')
    const result = extractEmailText(source)
    expect(result).toEqual({ ok: false })
  })

  it('refuses base64 that contains anything other than folded whitespace', () => {
    const damaged = ['From: a@example.com', 'Subject: damaged', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', `${Buffer.from('付款').toString('base64')}!!!`].join('\r\n')
    expect(extractEmailText(damaged)).toEqual({ ok: false })
    // Folded base64 across lines is still accepted.
    const folded = Buffer.from('付款期限三十天').toString('base64').replace(/(.{4})/gu, '$1\r\n')
    const ok = ['From: a@example.com', 'Subject: folded', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', folded].join('\r\n')
    expect(text(ok)).toContain('付款期限三十天')
  })

  it('refuses malformed quoted-printable instead of keeping the broken text as the body', () => {
    // A damaged preferred part must not shadow a valid alternative.
    const alternative = [
      'From: a@example.com', 'Subject: qp', 'Content-Type: multipart/alternative; boundary="x"', '',
      '--x', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '=G1 broken preferred body',
      '--x', 'Content-Type: text/plain; charset=utf-8', '', 'Valid fallback body', '--x--',
    ].join('\r\n')
    const result = text(alternative)
    expect(result).toContain('Valid fallback body')
    expect(result).not.toContain('broken preferred body')
    const only = ['From: a@example.com', 'Subject: qp', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'price = 100'].join('\r\n')
    expect(extractEmailText(only)).toEqual({ ok: false })
  })

  it('still validates the charset of quoted-printable text that has no encoded sequences', () => {
    // Pure ASCII decodes identically under any ASCII-compatible charset, so iso-8859-1 is acceptable…
    const ascii = ['From: a@example.com', 'Subject: qp', 'Content-Type: text/plain; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '', 'plain ascii body'].join('\r\n')
    expect(text(ascii)).toContain('plain ascii body')
    // …but an unknown charset is refused even when there is nothing to decode.
    const unknown = ['From: a@example.com', 'Subject: qp', 'Content-Type: text/plain; charset="no-such-charset"', 'Content-Transfer-Encoding: quoted-printable', '', 'plain ascii body'].join('\r\n')
    expect(extractEmailText(unknown)).toEqual({ ok: false })
  })

  it('accepts soft line breaks and a trailing soft break in quoted-printable', () => {
    // "付款" encoded, then a soft line break, then "期限三十天" encoded, then a trailing soft break.
    const encode = (value: string): string => Array.from(new TextEncoder().encode(value))
      .map((byte) => `=${byte.toString(16).padStart(2, '0')}`).join('').toUpperCase()
    const body = `${encode('付款')}=\r\n${encode('期限三十天')}=`
    const source = ['From: a@example.com', 'Subject: qp', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', body].join('\r\n')
    expect(text(source)).toContain('付款期限三十天')
  })

  it('refuses quoted-printable with literal characters under a charset that is not ASCII-transparent', () => {
    // "abcdefgh" read as UTF-16 becomes mojibake; it must not be presented as a successful excerpt.
    const utf16 = ['From: a@example.com', 'Subject: utf16', 'Content-Type: text/plain; charset="utf-16"', 'Content-Transfer-Encoding: quoted-printable', '', 'abcdefgh'].join('\r\n')
    expect(extractEmailText(utf16)).toEqual({ ok: false })
    // Fully escaped bytes carry no literal characters, so an arbitrary charset is still decodable.
    const escaped = Array.from(new TextEncoder().encode('付款')).map((byte) => `=${byte.toString(16).padStart(2, '0')}`).join('').toUpperCase()
    const ok = ['From: a@example.com', 'Subject: utf16', 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '', escaped].join('\r\n')
    expect(text(ok)).toContain('付款')
  })

  it('drops transport padding at quoted-printable line ends', () => {
    const source = ['From: a@example.com', 'Subject: padding', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'first line  \t', 'second line'].join('\r\n')
    expect(text(source)).toContain('first line\nsecond line')
  })

  it('keeps a meaningful space at the end of an RFC 2047 Q word', () => {
    // "_" inside an encoded word is a real space; it is not transport padding even at the word's end.
    expect(decodeHeaderWords('=?UTF-8?Q?Hello_?= =?UTF-8?Q?World?=')).toBe('Hello World')
    expect(decodeHeaderWords('=?UTF-8?Q?Re=3A_=E4=BB=98=E6=AC=BE_=E6=9C=9F?=')).toBe('Re: 付款 期')
  })

  // Labels the runtime's TextDecoder itself supports; unknown labels (e.g. "latin-9") fail closed either way.
  it.each(['iso-8859-10', 'ISO-8859-15', 'iso-8859-16', 'windows-1252'])('accepts pure-ASCII quoted-printable under the ASCII-transparent charset %s', (charset) => {
    const source = ['From: a@example.com', 'Subject: charset', `Content-Type: text/plain; charset="${charset}"`, 'Content-Transfer-Encoding: quoted-printable', '', 'plain ascii body'].join('\r\n')
    expect(text(source)).toContain('plain ascii body')
  })

  it('keeps a malformed RFC 2047 Q word exactly as written instead of decoding part of it', () => {
    expect(decodeHeaderWords('=?UTF-8?Q?=G1broken?=')).toBe('=?UTF-8?Q?=G1broken?=')
    expect(decodeHeaderWords('=?UTF-8?Q?Re=3A_=E4=BB=98=E6=AC=BE?=')).toBe('Re: 付款')
  })

  it('recovers the readable text of an HTML-only message instead of dropping its body', () => {
    const result = text(HTML_ONLY)
    expect(result).toContain('付款期限三十天。')
    expect(result).toContain('逾期按日计违约金。')
    expect(result).not.toContain('<p>')
  })

  it('reports failure when no body can be recovered so the caller falls back to the raw text', () => {
    const empty = ['From: a@example.com', 'Subject: empty', 'Content-Type: multipart/mixed; boundary="x"', '', '--x', 'Content-Type: application/pdf', '', '%PDF', '--x--'].join('\r\n')
    expect(extractEmailText(empty)).toEqual({ ok: false })
  })

  it('decodes base64 and quoted-printable bodies', () => {
    const base64 = [
      'From: a@example.com', 'Subject: b64', 'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64', '', Buffer.from('付款期限三十天').toString('base64'),
    ].join('\r\n')
    expect(text(base64)).toContain('付款期限三十天')
    const quoted = [
      'From: a@example.com', 'Subject: qp', 'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable', '', '=E4=BB=98=E6=AC=BE=0A=3D',
    ].join('\r\n')
    expect(text(quoted)).toContain('付款\n=')
  })

  it('follows multipart/alternative to the plain-text part and nested multiparts', () => {
    const nested = [
      'From: a@example.com', 'Subject: nested', 'Content-Type: multipart/mixed; boundary="outer"', '',
      '--outer', 'Content-Type: multipart/alternative; boundary="inner"', '',
      '--inner', 'Content-Type: text/html', '', '<p>html version</p>',
      '--inner', 'Content-Type: text/plain', '', 'plain version', '--inner--',
      '--outer', 'Content-Type: application/pdf', '', '%PDF-1.4', '--outer--',
    ].join('\n')
    const result = text(nested)
    expect(result).toContain('plain version')
    expect(result).not.toContain('html version')
    expect(result).not.toContain('%PDF')
  })

  it('leaves a plain-text note alone when it does not look like a message', () => {
    expect(extractEmailText('会议纪要\n\n对方希望在签约后五天内付款。\n价格: 一百万元')).toEqual({ ok: false })
    // A line that merely starts with "Subject:" inside a note is not a message.
    expect(extractEmailText('会议纪要\n\n价格: 一百万元\n后续: 下周回复')).toEqual({ ok: false })
  })

  it('bounds nesting depth', () => {
    let source = 'From: a@example.com\r\nSubject: deep\r\n'
    for (let depth = 0; depth < 12; depth += 1) source += `Content-Type: multipart/mixed; boundary="b${depth}"\r\n\r\n--b${depth}\r\n`
    source += 'Content-Type: text/plain\r\n\r\nbody at the bottom\r\n'
    // Deeply nested containers are not descended; the excerpt is refused rather than looping.
    expect(extractEmailText(source).ok).toBe(false)
  })

  it('decodes RFC 2047 subject and sender words, including adjacent and folded words', () => {
    const b = Buffer.from('付款安排确认').toString('base64')
    expect(decodeHeaderWords(`=?UTF-8?B?${b}?=`)).toBe('付款安排确认')
    expect(decodeHeaderWords('=?utf-8?q?Re=3A_=E4=BB=98=E6=AC=BE?=')).toBe('Re: 付款')
    // A long subject is often split into several encoded words separated by folded whitespace.
    const first = Buffer.from('关于合成采购合同的').toString('base64')
    const second = Buffer.from('付款安排').toString('base64')
    expect(decodeHeaderWords(`=?UTF-8?B?${first}?=\r\n =?UTF-8?B?${second}?=`)).toBe('关于合成采购合同的付款安排')
    expect(decodeHeaderWords('张三 <zhangsan@example.com>')).toBe('张三 <zhangsan@example.com>')
    // A lone surrogate escape is not valid UTF-8, so the word is shown as written.
    expect(decodeHeaderWords('=?UTF-8?B?//4=?=')).toBe('=?UTF-8?B?//4=?=')
    expect(decodeHeaderWords('plain subject')).toBe('plain subject')
    expect(decodeHeaderWords('=?no-such-charset?B?QUJD?=')).toContain('QUJD')
  })

  it('shows a decoded Chinese subject in the extracted excerpt', () => {
    const encoded = Buffer.from('付款安排确认').toString('base64')
    const source = `From: a@example.com\r\nSubject: =?UTF-8?B?${encoded}?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n正文\r\n`
    expect(text(source)).toContain('Subject: 付款安排确认')
  })

  it('handles a simple single-part message', () => {
    const simple = 'From: a@example.com\r\nTo: b@example.com\r\nSubject: hello\r\n\r\nbody line\r\n'
    expect(text(simple)).toBe('From: a@example.com\nTo: b@example.com\nSubject: hello\n\nbody line')
  })
})
