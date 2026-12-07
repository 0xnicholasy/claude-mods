import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import { greeting } from './greeting'

// True once the greeting toast was shown, so it appears once per session.
const greeted = atom({ plugin: '__MOD__', key: 'greeted' } as const, false as boolean)

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    if (e.isInteractive && !(await read($, greeted))) {
      await update($, greeted, () => true)
      $.ui.toast(greeting('__MOD__'))
    }
    return next(e)
  })
}
