/**
 * Post search: `id:` / `author:` / `date:` filters from the front of the query,
 * then a text phrase over the remaining posts.
 *
 * Date filters accept the timestamp the UI displays (`YYYY-MM-DD HH:mm`) as a
 * single value, plus unpadded and month-only forms. The previous parser split
 * the query at the first space, so `date:2026-11-07 21:45` silently turned the
 * time into a text filter and matched nothing.
 */

import type {Post} from './models'

interface DateParts {
  year?: number
  month?: number
  day?: number
  hour?: number
  minute?: number
}

type DateQuery =
  | {kind: 'parts'; parts: DateParts}
  // Unparseable `date:` values keep the historical literal substring match
  | {kind: 'literal'; text: string}

interface ParsedSearch {
  ids: string[]
  authors: string[]
  dates: DateQuery[]
  text: string
}

// A date value: YYYY[-MM[-DD]] plus an optional " HH[:mm[:ss]]" / "THH:mm" time.
// The time part requires a token boundary so `2026-11-07 2026-11-09` does not
// swallow "20" as the hour.
const DATE_VALUE_RE = /^\d{4}(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?(?:[t ]\d{1,2}(?::\d{1,2})?(?::\d{1,2})?(?=\s|$))?/i
const DATE_PARTS_RE = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?(?:[t ](\d{1,2})(?::(\d{1,2}))?(?::\d{1,2})?)?$/i
const MONTH_DAY_RE = /^(\d{1,2})[-/.](\d{1,2})$/
// Rendered post dates always start with the calendar date; the time is optional
// because `dateFormat` is configurable.
const POST_DATE_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[t ](\d{1,2}):(\d{1,2}))?/i

function parseDateValue(value: string): DateParts | null {
  const full = DATE_PARTS_RE.exec(value)
  if (full) {
    return {
      year: Number(full[1]),
      month: full[2] === undefined ? undefined : Number(full[2]),
      day: full[3] === undefined ? undefined : Number(full[3]),
      hour: full[4] === undefined ? undefined : Number(full[4]),
      minute: full[5] === undefined ? undefined : Number(full[5]),
    }
  }
  const monthDay = MONTH_DAY_RE.exec(value)
  if (monthDay) {
    return {month: Number(monthDay[1]), day: Number(monthDay[2])}
  }
  return null
}

function parsePostDate(dateText: string): DateParts | null {
  const match = POST_DATE_RE.exec(dateText.trim())
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: match[4] === undefined ? undefined : Number(match[4]),
    minute: match[5] === undefined ? undefined : Number(match[5]),
  }
}

function matchesDateParts(want: DateParts, dateText: string): boolean {
  const post = parsePostDate(dateText)
  if (!post) return false
  return (want.year === undefined || want.year === post.year)
    && (want.month === undefined || want.month === post.month)
    && (want.day === undefined || want.day === post.day)
    && (want.hour === undefined || want.hour === post.hour)
    && (want.minute === undefined || want.minute === post.minute)
}

function matchesDateQuery(query: DateQuery, dateText: string): boolean {
  return query.kind === 'literal'
    ? dateText.toLowerCase().includes(query.text)
    : matchesDateParts(query.parts, dateText)
}

function consumeDateValue(input: string): {value: string; rest: string} | null {
  const match = DATE_VALUE_RE.exec(input)
  if (!match || !match[0]) return null
  return {value: match[0], rest: input.slice(match[0].length)}
}

function takeUntilSpace(input: string): {value: string; rest: string} {
  const idx = input.search(/\s/)
  return idx === -1
    ? {value: input, rest: ''}
    : {value: input.slice(0, idx), rest: input.slice(idx)}
}

function parseSearchQuery(query: string): ParsedSearch | null {
  let rest = (query || '').trim().toLowerCase()
  if (!rest) return null

  const parsed: ParsedSearch = {ids: [], authors: [], dates: [], text: ''}

  // Special filters only bind at the front of the query, like before.
  while (rest) {
    if (rest.startsWith('id:')) {
      const taken = takeUntilSpace(rest.slice(3).trimStart())
      parsed.ids.push(taken.value)
      rest = taken.rest.trimStart()
      continue
    }

    if (rest.startsWith('author:')) {
      const taken = takeUntilSpace(rest.slice(7).trimStart())
      parsed.authors.push(taken.value)
      rest = taken.rest.trimStart()
      continue
    }

    if (rest.startsWith('date:')) {
      const taken = consumeDateValue(rest.slice(5).trimStart())
      if (taken) {
        const parts = parseDateValue(taken.value)
        parsed.dates.push(parts ? {kind: 'parts', parts} : {kind: 'literal', text: taken.value})
        rest = taken.rest.trimStart()
      } else {
        const token = takeUntilSpace(rest.slice(5).trimStart())
        parsed.dates.push({kind: 'literal', text: token.value})
        rest = token.rest.trimStart()
      }
      continue
    }

    // Bare dates from the front: `2026-11-07`, `2026-11-07 21:45`, `2026-11-7`.
    // Require a full calendar day so year-only text searches stay text searches.
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(rest)) {
      const taken = consumeDateValue(rest)
      const parts = taken ? parseDateValue(taken.value) : null
      if (taken && parts && parts.day !== undefined) {
        parsed.dates.push({kind: 'parts', parts})
        rest = taken.rest.trimStart()
        continue
      }
    }

    break
  }

  parsed.text = rest.trim()
  return parsed
}

/** Case-insensitive post search with id/author/date filters, as used by <TgBlog>. */
export function searchPosts(posts: Post[], query: string): Post[] {
  const parsed = parseSearchQuery(query)
  if (!parsed) return posts

  return posts.filter(post =>
    parsed.ids.every(id => String(post.id) === id)
    && parsed.authors.every(author => !!post.author && post.author.toLowerCase().startsWith(author))
    && parsed.dates.every(dateQuery => matchesDateQuery(dateQuery, post.date))
    && (!parsed.text || (!!post.text && post.text.toLowerCase().includes(parsed.text)))
  )
}
