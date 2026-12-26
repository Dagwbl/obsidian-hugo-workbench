import type { ParsedFrontMatter } from '../types'
export function parseFrontMatter(_text: string): ParsedFrontMatter { throw new Error('todo') }
/** Changes one top-level YAML scalar and nothing else in the text. Throws on TOML/JSON, invalid YAML or a non-scalar existing value. */
export function setFrontMatterValue(_text: string, _key: string, _value: string | boolean): string { throw new Error('todo') }
/** Text for a new translation: source front matter verbatim with draft true, empty body. */
export function translationSkeleton(_source: string): string { throw new Error('todo') }
