// Preserve SoliPaw's eager restore by default. Do not carry the option into blank or skipped sessions.
export function firefoxStartupPreferences(restore = false, onDemand = false) {
  return {
    'browser.startup.page': restore ? 3 : 0,
    ...(restore && { 'browser.sessionstore.restore_on_demand': onDemand }),
    'browser.aboutwelcome.enabled': false,
    // Playwright's Firefox defaults enable the chrome-only TestUtils test
    // surface. SoliBrowser exposes fingerprint-configured pages; keep the
    // regular page global set free of automation-only test helpers.
    'dom.testing.testutils.enabled': false,
  }
}
