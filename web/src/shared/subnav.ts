// Marks the current link in each section nav: the page's "On this page" row (.subnav)
// and the explainer's rail (.toc). The links work without JavaScript; this only adds aria-current.

function wire(nav: HTMLElement): void {
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const targets = links
    .map((link) => ({ link, target: document.getElementById(decodeURIComponent(link.hash.slice(1))) }))
    .filter((t): t is { link: HTMLAnchorElement; target: HTMLElement } => t.target !== null);
  if (targets.length === 0) return;

  // A target is current once its top passes a line 30% down the viewport.
  // The observer fires whenever a target's top crosses the thin band at that line.
  const update = (): void => {
    const line = window.innerHeight * 0.3;
    let current: HTMLAnchorElement | null = null;
    for (const { link, target } of targets) {
      if (target.getBoundingClientRect().top <= line) current = link;
    }
    for (const { link } of targets) {
      if (link === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    const list = current?.closest("ol");
    if (current && list && list.scrollWidth > list.clientWidth) {
      // Keep the current link visible when the list scrolls sideways on small screens.
      const left = current.offsetLeft - 16;
      if (left < list.scrollLeft || left + current.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = left;
    }
  };
  const observer = new IntersectionObserver(update, { rootMargin: "-30% 0px -69% 0px" });
  for (const { target } of targets) observer.observe(target);
  update();
}

export function wireSubnav(): void {
  if (!("IntersectionObserver" in window)) return;
  document.querySelectorAll<HTMLElement>(".subnav, .toc").forEach(wire);
}
