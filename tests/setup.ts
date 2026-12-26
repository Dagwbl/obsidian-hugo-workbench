// The code asks for window's timers, as Obsidian wants, but the tests run in Node.
Object.assign(globalThis, { window: globalThis })
