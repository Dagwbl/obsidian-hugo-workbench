import type { CheckResult, ParsedFrontMatter } from '../types'
export interface CheckOptions { requiredFields: string[]; titleMax: number; descriptionMax: number }
export function checkPage(_fm: ParsedFrontMatter, _options: CheckOptions): CheckResult[] { throw new Error('todo') }
export function slugify(_title: string): string { throw new Error('todo') }
