// Has a scripted browser stand in for the user's own (`dev/ts/lib/browser.ts`).
Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
