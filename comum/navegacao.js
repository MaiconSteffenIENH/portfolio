(() => {
  "use strict";

  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  if (!reduced.matches) root.classList.add("page-arrived");
  addEventListener("pageshow", event => {
    root.classList.remove("page-leaving");
    if (event.persisted) root.classList.remove("page-arrived");
  });

  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-page-transition]");
    if (!link || reduced.matches || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    if (root.classList.contains("page-leaving")) return;
    root.classList.remove("page-arrived");
    root.classList.add("page-leaving");
    setTimeout(() => location.assign(link.href), 165);
  });
})();

