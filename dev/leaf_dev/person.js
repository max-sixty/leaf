// Has a scripted browser stand in for the user's own (`browser.stand_for_person`).
Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
