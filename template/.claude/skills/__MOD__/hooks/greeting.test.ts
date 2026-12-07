import { expect, test } from 'claude-code/testing'
import { greeting } from './greeting'

test('greeting names the mod', () => {
  expect(greeting('__MOD__')).toBe('__MOD__ is loaded')
})
