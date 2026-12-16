// An old CommonJS module: it gets require() calls instead of imports.
'use strict'

module.exports = {
  legacyHealth() {
    return { ok: true, id: randomUUID(), cwd: basename(process.cwd()) }
  },
}
