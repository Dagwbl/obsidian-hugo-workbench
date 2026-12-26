import type { HugoListRow, HugoSite, PageEntry, PageFilter, TranslationStatus } from '../types'
export function buildPage(_path: string, _text: string, _site: HugoSite, _row?: HugoListRow): PageEntry { throw new Error('todo') }
export function translationStatus(_page: PageEntry, _all: PageEntry[], _site: HugoSite): TranslationStatus { throw new Error('todo') }
/** Where the translation of `page` in `language` belongs. */
export function translationPath(_page: PageEntry, _language: string, _site: HugoSite): string { throw new Error('todo') }
/** Filtered, newest first, undated last. */
export function filterPages(_all: PageEntry[], _filter: PageFilter, _site: HugoSite): PageEntry[] { throw new Error('todo') }
