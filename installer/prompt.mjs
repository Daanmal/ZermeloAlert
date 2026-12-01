/**
 * The few questions the installer asks in its console window.
 *
 * Every wait can end without an answer: there may be no console (stdin is a
 * pipe), the input may end (Ctrl+Z, a closed pipe) or the window may receive
 * Ctrl+C, which calls cancelPrompt(). In all of those cases the caller gets
 * false instead of a question that never finishes.
 */
import { createInterface } from 'node:readline/promises'

let active = null

/** An empty answer means yes, because questions are asked as `[Y/n]`. */
export function isYes(answer) {
  const normalized = String(answer ?? '')
    .trim()
    .toLowerCase()
  return normalized === '' || normalized === 'y' || normalized === 'yes'
}

export function askYesNo(text, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve) => {
    if (!input.isTTY) {
      resolve(false)
      return
    }

    let lines
    try {
      // terminal: false keeps the console in its normal (cooked) mode. In
      // readline's raw terminal mode Ctrl+C is swallowed as a keypress, so the
      // installer's SIGINT handler would never run and the app would keep
      // going after the user asked it to stop.
      lines = createInterface({ input, output, terminal: false })
    } catch {
      resolve(false)
      return
    }
    active = lines

    let settled = false
    const onEnd = () => finish(false)
    const finish = (answer) => {
      if (settled) return
      settled = true
      if (active === lines) active = null
      input.removeListener('end', onEnd)
      lines.close()
      // Readline resumes the input; pause it again so a running app, not this
      // question, is what keeps the installer window open.
      input.pause?.()
      resolve(answer)
    }

    if (input.readableEnded) {
      finish(false)
      return
    }

    lines.once('close', () => finish(false))
    input.once('end', onEnd)
    lines.question(text).then(
      (answer) => finish(isYes(answer)),
      () => finish(false),
    )
  })
}

/** Closes a pending question; the caller receives false. Used for Ctrl+C. */
export function cancelPrompt() {
  const lines = active
  active = null
  lines?.close()
}
