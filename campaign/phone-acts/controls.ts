/** Everything on the page that can be pressed now, by name, for writing an act. */
import type { Page } from "playwright/test";

export async function controls(page: Page): Promise<string> {
  const all: string[] = [];
  for (const frame of page.frames())
    all.push(
      await frame
        .evaluate(() => {
          const out: string[] = [];
          const walk = (root: Document | ShadowRoot) => {
            for (const node of root.querySelectorAll<HTMLElement>("*")) {
              if (node.shadowRoot) walk(node.shadowRoot);
              if (
                !node.matches(
                  "button, a[href], input, select, summary, leaf-text, [role=button], [role=tab], [role=option], [role=radio], [tabindex='0']",
                )
              )
                continue;
              const r = node.getBoundingClientRect();
              if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
              if (
                !node.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                })
              )
                continue;
              const said =
                node.getAttribute("aria-label") ?? node.textContent ?? "";
              out.push(
                `${node.tagName.toLowerCase()}${node.id ? "#" + node.id : ""}.${[...node.classList].join(".")} “${said.replace(/\s+/g, " ").trim().slice(0, 50)}” ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`,
              );
            }
          };
          walk(document);
          return out.join("\n");
        })
        .catch(() => ""),
    );
  return all.filter(Boolean).join("\n-- frame\n");
}
