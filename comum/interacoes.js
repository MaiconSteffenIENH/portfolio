(() => {
  "use strict";

  const model = document.documentElement.dataset.model;
  const desktopMotion = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");

  if (model === "b") {
    for (const card of document.querySelectorAll(".project")) {
      const preview = card.querySelector(".mock");
      if (!preview) continue;
      card.addEventListener("pointermove", event => {
        if (!desktopMotion.matches || event.pointerType !== "mouse" || !preview.offsetWidth) return;
        const bounds = card.getBoundingClientRect();
        const details = card.querySelector(".project-copy").getBoundingClientRect();
        const width = preview.offsetWidth;
        const clearance = Math.min(details.right - bounds.left + 12, bounds.width - width - 10);
        const x = Math.max(clearance, Math.min(bounds.width - width - 10, event.clientX - bounds.left + 24));
        const y = Math.max(-85, Math.min(75, event.clientY - bounds.top - preview.offsetHeight / 2));
        preview.style.setProperty("--preview-opacity", "1");
        preview.style.setProperty("--preview-x", x + "px");
        preview.style.setProperty("--preview-y", y + "px");
      });
    }
  }

  if (model === "c") {
    for (const card of document.querySelectorAll(".project")) {
      card.addEventListener("pointermove", event => {
        if (!desktopMotion.matches || event.pointerType !== "mouse") return;
        const bounds = card.getBoundingClientRect();
        const x = (event.clientX - bounds.left) / bounds.width - .5;
        const y = (event.clientY - bounds.top) / bounds.height - .5;
        card.style.setProperty("--tilt-x", -y * 6 + "deg");
        card.style.setProperty("--tilt-y", x * 6 + "deg");
      });
      card.addEventListener("pointerleave", () => {
        card.style.removeProperty("--tilt-x");
        card.style.removeProperty("--tilt-y");
      });
    }

    const strip = document.querySelector(".stack-strip");
    if (!strip) return;
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    const observer = new IntersectionObserver(entries => {
      if (!motion.matches || !entries.some(entry => entry.isIntersecting)) return;
      strip.classList.add("is-running");
      observer.disconnect();
    }, { threshold: .75 });
    observer.observe(strip);
  }
})();

