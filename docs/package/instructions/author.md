The product site's furniture, which `overrides.css` styles on every page that writes
it:

- `nav.sitenav`, the site's compact route bar, is the first child of `main`:
  `<nav class="sitenav" aria-label="Site"><a class="brand" href="/">leaf</a> <a href="/examples/">Examples</a></nav>`.
- `header.hero` opens a product page with extra room and one larger headline:
  `<header class="hero" id="top"><h1>A living page between you and your agent</h1><p class="lf-lede">Your agent gives every plan, review and design an interface of its own.</p></header>`.
- `footer.site-footer` is the site's quiet route and license colophon:
  `<footer class="site-footer" id="colophon"><p><a href="/">Home</a> · <a href="/examples/">Examples</a></p></footer>`.
