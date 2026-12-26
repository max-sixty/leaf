"""Start each browser the visitors use, so a machine's setup can be tried without visiting a site."""

import asyncio

from playwright.async_api import async_playwright

from visit import named


async def main():
    async with async_playwright() as playwright:
        for name in ("chromium", "firefox", "webkit"):
            browser = await getattr(playwright, name).launch()
            page = await browser.new_page()
            await page.set_content("<p>ok</p>")
            print(name, browser.version, await page.inner_text("p"), flush=True)
            await browser.close()
    print("refs", named("none"))


asyncio.run(main())
