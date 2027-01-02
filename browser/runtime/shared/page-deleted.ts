/** How a page's server answers once the page's folder is gone, for as long as it goes on
 *  running: the status, and why an act there is refused, as the user reads it. */
export const PAGE_DELETED = { status: 410, error: "the page was deleted" } as const;
