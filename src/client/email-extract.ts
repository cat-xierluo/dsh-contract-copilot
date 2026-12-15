/**
 * Turn an RFC 822 / .eml file into the readable part a lawyer expects as
 * review context: the envelope headers that identify the message, followed by
 * the first text body. MIME boundaries, transfer encodings, attachments and
 * transport headers are dropped.
 *
 * Failure is explicit. Anything that cannot be decoded with certainty makes the
 * whole extraction report `{ ok: false }`, so the workbench falls back to the raw
 * text and asks the reviewer to trim it. An excerpt that silently dropped the
 * real body, or showed an attachment as if it were the negotiation, would put
 * the wrong material in front of the analysis Agent.
 */

/** Headers worth showing to the reviewer, in a stable order. */
const KEPT_HEADERS = ['date', 'from', 'to', 'cc', 'subject'] as const
const MAX_BODY_CHARS = 200_000
const MAX_MIME_DEPTH = 8

/** Normalise a declared charset label: drop quotes, lower-case, trim. */
function charsetLabel(charset: string): string {
  return charset.trim().replace(/^["']|["']$/gu, '').toLowerCase()
}

/**
 * Charsets whose single-byte range is ASCII. The workbench has already decoded
 * the file as UTF-8, so reinterpreting literal (unescaped) characters as any
 * other charset would only produce mojibake.
 */
const ASCII_COMPATIBLE = /^(?:utf-?8|us-ascii|ascii|iso-8859-(?:[1-9]|1[0-6])|iso8859-(?:[1-9]|1[0-6])|latin-?(?:[1-9]|1[0-6])|windows-12\d\d|cp125\d|gbk|gb18030|big5|shift_jis|euc-jp|euc-kr|ks_c_5601-1987)$/u

interface QuotedPrintable { readonly bytes: number[]; readonly hasLiteral: boolean }

/**
 * Parse strict quoted-printable. Input must be ASCII; every `=` is either a soft
 * line break or exactly two hex digits; unencoded trailing spaces/tabs before a
 * line break are transport padding and carry no content. Returns undefined when
 * the text is malformed, so another candidate (or the raw text) is used instead.
 */
function parseQuotedPrintable(text: string, dropTrailingPadding = true): QuotedPrintable | undefined {
  if (/[^\x00-\x7F]/u.test(text)) return undefined
  const bytes: number[] = []
  let hasLiteral = false
  for (let index = 0; index < text.length;) {
    const char = text[index]
    if (char !== '=') {
      const rest = text.slice(index)
      if (dropTrailingPadding && (char === ' ' || char === '\t') && /^[ \t]*(?:\r?\n|$)/u.test(rest)) {
        // Skip the whole run of padding up to the line break.
        const padding = /^[ \t]*/u.exec(rest)![0]
        index += padding.length
        continue
      }
      bytes.push(char.charCodeAt(0))
      hasLiteral = true
      index += 1
      continue
    }
    if (/^\r?\n/u.test(text.slice(index + 1, index + 3))) { index += text[index + 1] === '\r' ? 3 : 2; continue }
    const hex = /^[0-9A-F]{2}$/iu.exec(text.slice(index + 1, index + 3))
    // A soft break at the very end of the body carries nothing further.
    if (!hex) { if (index + 1 === text.length) break; return undefined }
    bytes.push(Number.parseInt(hex[0], 16))
    index += 3
  }
  return { bytes, hasLiteral }
}

function decodeQuotedPrintable(text: string, charset: string): string | undefined {
  const label = charsetLabel(charset)
  const parsed = parseQuotedPrintable(text)
  if (parsed === undefined) return undefined
  // Literal characters were already read as UTF-8 by the workbench. Reinterpreting them as a
  // charset that is not ASCII-transparent (utf-16, utf-32, …) would only yield mojibake.
  if (parsed.hasLiteral && !ASCII_COMPATIBLE.test(label)) return undefined
  return decodeBytes(Uint8Array.from(parsed.bytes), label)
}

function decodeBytes(bytes: Uint8Array, charset: string): string | undefined {
  try { return new TextDecoder(charset || 'utf-8', { fatal: true }).decode(bytes) }
  catch { return undefined }
}

function decodeBody(body: string, transfer: string | undefined, charset: string): string | undefined {
  const trimmed = body.replace(/^\r?\n/u, '').replace(/\r?\n$/u, '')
  if (transfer === 'base64') {
    // Only line folding is allowed inside base64; anything else means the content is damaged.
    if (/[^A-Za-z0-9+/=\r\n\t ]/u.test(trimmed)) return undefined
    const compact = trimmed.replace(/[\r\n\t ]+/gu, '')
    if (compact.length % 4 !== 0) return undefined
    try { return decodeBytes(Uint8Array.from(atob(compact), (char) => char.charCodeAt(0)), charset) }
    catch { return undefined }
  }
  if (transfer === 'quoted-printable') return decodeQuotedPrintable(trimmed, charset)
  // No transfer encoding. The file was decoded as UTF-8 by the workbench before it reached us, so
  // a different declared charset would produce mojibake; refuse and let the reviewer see the raw text.
  if (charsetLabel(charset) !== 'utf-8' && charsetLabel(charset) !== 'us-ascii' && charsetLabel(charset) !== 'ascii') return undefined
  return trimmed
}

/** Unfold a header block into lower-cased name → value (continuation lines joined). */
function splitPart(part: string): { headers: Map<string, string>; body: string } {
  const boundary = part.search(/\r?\n\r?\n/u)
  const head = boundary < 0 ? part : part.slice(0, boundary)
  const headers = new Map<string, string>()
  let current: string | undefined
  for (const line of head.split(/\r?\n/u)) {
    const match = /^([!-9;-~]+):\s*(.*)$/u.exec(line)
    if (match) {
      current = match[1].toLowerCase()
      headers.set(current, match[2])
    } else if (current && /^[ \t]/u.test(line)) {
      headers.set(current, `${headers.get(current) ?? ''} ${line.trim()}`)
    }
  }
  return { headers, body: boundary < 0 ? '' : part.slice(boundary).replace(/^\r?\n\r?\n/u, '') }
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** True when the parameter list contains `name`, `name*` or any RFC 2231 segment `name*0*`, `name*1` … of it. */
function hasParameter(list: string | undefined, name: string): boolean {
  if (!list) return false
  const base = escapeRegExp(name)
  // Extended forms first: a plain `filename` alternative would otherwise accept `filename*=` by matching the prefix.
  return new RegExp(`(?:^|;)\\s*(?:${base}\\*(?:\\d+\\*?)?|${base})\\s*=`, 'iu').test(list)
}

/** Value of a simple `name=value` / `name="value"` parameter. */
function parameter(value: string | undefined, name: string): string | undefined {
  if (!value) return undefined
  const match = new RegExp(`(?:^|;)\\s*${escapeRegExp(name)}\\s*=\\s*"?([^";\r\n]+)"?`, 'iu').exec(value)
  return match?.[1]?.trim()
}

/**
 * True when the part carries a file. Every common way of naming an attachment
 * counts, because a text attachment placed before the body would otherwise be
 * taken as the negotiation itself: a disposition of `attachment`, a plain or
 * RFC 2231 extended filename (`filename`, `filename*`, `filename*0*` …), a name
 * on the content type, or an inline part that is also named like a file.
 */
function isAttachment(headers: Map<string, string>): boolean {
  const type = headers.get('content-type')
  const dispositionValue = headers.get('content-disposition')
  const disposition = dispositionValue?.split(';', 1)[0]?.trim().toLowerCase()
  if (disposition === 'attachment') return true
  const named = ['filename', 'name'].some((key) => hasParameter(dispositionValue, key) || hasParameter(type, key))
  return named
}

interface TextPart { readonly headers: Map<string, string>; readonly body: string; readonly rank: number }

/** Collect leaf text parts of the message body; attachments and multipart containers are never candidates. */
function collectText(part: string, depth = 0, found: TextPart[] = []): TextPart[] {
  const { headers, body } = splitPart(part)
  const type = headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (type?.startsWith('multipart/') && depth < MAX_MIME_DEPTH) {
    const boundary = parameter(headers.get('content-type'), 'boundary')
    if (boundary) {
      const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
      const sections = body.split(new RegExp(`\\r?\\n?--${escaped}(?:--)?(?=\\r?\\n|$)`, 'gu'))
      for (const section of sections.slice(1)) collectText(section, depth + 1, found)
    }
  } else if ((type === undefined || type.startsWith('text/')) && !isAttachment(headers)) {
    // Plain text wins; HTML is a last resort so an HTML-only message keeps its body.
    found.push({ headers, body, rank: type === 'text/plain' ? 0 : type === 'text/html' ? 2 : 1 })
  }
  return found
}

/** Strip tags from an HTML-only body. Returns undefined when the text cannot be recovered. */
function htmlToText(html: string): string | undefined {
  const withoutBlocks = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, '')
  const withBreaks = withoutBlocks.replace(/<\/(?:p|div|tr|li|h[1-6]|blockquote|pre)>|<br\s*\/?>/giu, '\n')
  const text = withBreaks.replace(/<[^>]+>/gu, '').replace(/&nbsp;/giu, ' ').replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>').replace(/&quot;/giu, '"').replace(/&amp;/giu, '&')
  try {
    return text.replace(/&#(\d+);/gu, (_m, code: string) => String.fromCodePoint(Number(code)))
      .split(/\r?\n/u).map((line) => line.replace(/[\t ]+/gu, ' ').trim()).join('\n').replace(/\n{3,}/gu, '\n\n').trim() || undefined
  } catch {
    return undefined
  }
}

function decodePart(part: TextPart): string | undefined {
  const type = part.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  const charset = parameter(part.headers.get('content-type'), 'charset') ?? 'utf-8'
  const decoded = decodeBody(part.body, part.headers.get('content-transfer-encoding')?.trim().toLowerCase(), charset)
  if (decoded === undefined) return undefined
  if (type === 'text/html') return htmlToText(decoded)
  return decoded.replace(/^\r?\n/u, '').trim() || undefined
}

const ENCODED_WORD = /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/u

/** Decode one RFC 2047 encoded word; undefined when it cannot be decoded. */
function decodeWord(charset: string, encoding: string, data: string): string | undefined {
  // Inside an encoded word "_" means a space and there are no soft line breaks.
  const qp = data.replace(/_/gu, ' ')
  const bytes = encoding.toLowerCase() === 'b'
    ? (() => { try { return Uint8Array.from(atob(data), (char) => char.charCodeAt(0)) } catch { return undefined } })()
    // No line breaks exist inside an encoded word, so trailing spaces there are content, not padding.
    : (() => { const parsed = parseQuotedPrintable(qp, false); return parsed === undefined ? undefined : Uint8Array.from(parsed.bytes) })()
  if (bytes === undefined) return undefined
  return decodeBytes(bytes, charsetLabel(charset))
}

/**
 * Decode RFC 2047 encoded words in a header ("=?UTF-8?B?…?=" / "?Q?").
 * Whitespace between two encoded words is folded away; anything that cannot be
 * decoded is shown exactly as it was written.
 */
export function decodeHeaderWords(value: string): string {
  if (!ENCODED_WORD.test(value)) return value
  const tokens: string[] = []
  const pattern = /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/gu
  let cursor = 0
  let previousWasWord = false
  for (const match of value.matchAll(pattern)) {
    const literal = value.slice(cursor, match.index)
    const decoded = decodeWord(match[1], match[2], match[3])
    // Whitespace between adjacent encoded words is folding, not content.
    if (!(previousWasWord && decoded !== undefined && literal.trim() === '')) tokens.push(literal)
    tokens.push(decoded ?? match[0])
    previousWasWord = decoded !== undefined
    cursor = match.index + match[0].length
  }
  tokens.push(value.slice(cursor))
  return tokens.join('')
}

/**
 * Human-readable excerpt of an .eml file.
 * `{ ok: false }` when the text does not look like a message or no body could be
 * decoded with certainty, so the caller keeps the raw text instead of presenting
 * a partial or wrong excerpt as success.
 */
export function extractEmailText(source: string): { readonly ok: true; readonly text: string } | { readonly ok: false } {
  const { headers } = splitPart(source)
  const looksLikeMail = headers.has('from') || headers.has('subject') || /^received:/imu.test(source.slice(0, 4000))
    || headers.get('content-type')?.startsWith('multipart/')
  if (!looksLikeMail) return { ok: false }
  const lines: string[] = []
  for (const name of KEPT_HEADERS) {
    const value = headers.get(name)
    if (value) lines.push(`${name[0].toUpperCase()}${name.slice(1)}: ${decodeHeaderWords(value)}`)
  }
  const parts = collectText(source).sort((left, right) => left.rank - right.rank)
  let body: string | undefined
  for (const part of parts) {
    body = decodePart(part)
    if (body) break
  }
  if (!body) return { ok: false }
  lines.push('', ...body.split(/\r?\n/u))
  return { ok: true, text: lines.join('\n').slice(0, MAX_BODY_CHARS) }
}
