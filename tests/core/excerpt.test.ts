import { describe, expect, it } from 'vitest'
import { excerpt } from '../../src/core/excerpt'

describe('excerpt', () => {
  it('keeps a short text whole', () => expect(excerpt('\n\nHi\n\nthere\n', 100)).toEqual({ text: 'Hi\n\nthere', more: false }))
  it('stops at an empty line', () => expect(excerpt('one two\nthree\n\nfour\n\nfive', 5)).toEqual({ text: 'one two\nthree', more: true }))
  it('does not stop inside a code block', () => {
    expect(excerpt('```js\na\n\nb\n```\n\nafter', 6)).toEqual({ text: '```js\na\n\nb\n```', more: true })
    expect(excerpt('~~~~\na\n~~~\n\nb\n~~~~\n\nafter', 6).text).toBe('~~~~\na\n~~~\n\nb\n~~~~')
  })
  it('stops somewhere without empty lines', () => expect(excerpt('abc\n'.repeat(50), 8)).toEqual({ text: 'abc\n'.repeat(6).trimEnd(), more: true }))
})
