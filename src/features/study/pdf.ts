import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { convertFileSrc } from '@tauri-apps/api/core'
import { studySlidesPdf } from '../../lib/bridge'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { OutlineItem } from './model'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { pdfjs }

/** A presentation (read as the PDF made from it on this computer). */
export const isSlideFile = (file: string) => /\.(pptx?|key|odp)$/i.test(file)

/** A book's bytes from the library, through the `bdbook` scheme (study.rs serves library books only). */
export async function loadBookBytes(course: string, file: string) {
  if (isSlideFile(file)) await studySlidesPdf(course, file)
  const response = await fetch(convertFileSrc(`${course}/${file}`, 'bdbook'))
  if (!response.ok) throw new Error(`The book couldn't be opened (${response.status}). Has it finished syncing?`)
  return response.arrayBuffer()
}

const CHUNK = 1 << 20

/** One piece of a book: bytes `start` to `end` (exclusive), and the book's whole size. */
async function readRange(url: string, start: number, end: number) {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } })
  if (response.status !== 206) throw new Error(`no byte ranges (${response.status})`)
  const total = Number(response.headers.get('Content-Range')?.split('/')[1])
  return { bytes: new Uint8Array(await response.arrayBuffer()), total }
}

/** Hands pdf.js the pieces it asks for. Given a URL instead, pdf.js first asks for the whole file
 *  to see whether it can read pieces, and the whole book is read before the first page shows. */
class BookPieces extends pdfjs.PDFDataRangeTransport {
  constructor(private readonly url: string, total: number, first: Uint8Array) { super(total, first) }
  override requestDataRange(begin: number, end: number) {
    readRange(this.url, begin, end)
      .then(({ bytes }) => this.onDataRange(begin, bytes))
      .catch(error => console.warn(`Couldn't read part of the book (${begin}-${end}):`, error))
  }
}

/** A PDF book from the library. Read in pieces as pages are shown (study.rs serves byte ranges), so
 *  a 400 MB textbook opens at once; if that doesn't work in this window, the whole file is loaded. */
export async function loadBook(course: string, file: string) {
  if (isSlideFile(file)) await studySlidesPdf(course, file)
  const url = convertFileSrc(`${course}/${file}`, 'bdbook')
  try {
    const { bytes, total } = await readRange(url, 0, CHUNK)
    if (!Number.isFinite(total) || total <= 0) throw new Error('unknown size')
    if (bytes.length >= total) return await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise
    const range = new BookPieces(url, total, bytes)
    return await pdfjs.getDocument({ range, rangeChunkSize: CHUNK, disableAutoFetch: true, isEvalSupported: false }).promise
  } catch {
    return pdfjs.getDocument({ data: new Uint8Array(await loadBookBytes(course, file)), isEvalSupported: false }).promise
  }
}

type RawOutline = Array<{ title: string; dest: unknown; items: RawOutline }>

/** A book's contents with page numbers (from 1); entries whose link is broken have no page. */
export async function resolveOutline(doc: PDFDocumentProxy, items: RawOutline | null): Promise<OutlineItem[]> {
  if (!items) return []
  return Promise.all(items.map(async item => {
    let page: number | null = null
    try {
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest as unknown[] | null
      if (Array.isArray(dest) && dest[0]) page = (await doc.getPageIndex(dest[0] as never)) + 1
    } catch { /* a broken link in the book: no page */ }
    // Some books pad their titles with invisible control characters, which show as boxes.
    return { title: item.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(), page, items: await resolveOutline(doc, item.items) }
  }))
}

/** What a book's parts should keep when it's cut up: its contents and each page's label (null when
 *  the book has none, so its parts get plain page numbers). */
export async function bookPages(course: string, file: string): Promise<{ outline: OutlineItem[]; labels: string[] | null }> {
  const doc = await loadBook(course, file)
  try {
    const [outline, labels] = await Promise.all([resolveOutline(doc, await doc.getOutline() as RawOutline | null), doc.getPageLabels().catch(() => null)])
    return { outline, labels }
  } finally { void doc.destroy() }
}

/** A library book's contents, read without showing it. */
export async function bookOutline(course: string, file: string): Promise<OutlineItem[]> {
  const doc = await loadBook(course, file)
  try { return await resolveOutline(doc, await doc.getOutline() as RawOutline | null) } finally { void doc.destroy() }
}
