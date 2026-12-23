// Light on the cards (from Upkeep's fx.js, recoloured): the light under the pointer on every card, and turning borders
// that stop while a card is off screen. The window-edge glow was taken out at the user's request (2026-12-23).

/* ---------------------------------------------------------------------------------------------- the cards */
/** The light under the pointer on whichever card it is over, and turning borders paused while a card is off screen. */
export function cards() {
  const all = [...document.querySelectorAll('.card')];
  const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('asleep', !e.isIntersecting)), { rootMargin: '60px' });
  all.forEach((c) => io.observe(c));
  let over = null;
  addEventListener('pointermove', (e) => {
    const c = e.target.closest?.('.card');
    if (over && over !== c) { over.style.removeProperty('--mx'); over.style.removeProperty('--my'); }
    over = c;
    if (!c) return;
    const b = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - b.left}px`); c.style.setProperty('--my', `${e.clientY - b.top}px`);
  }, { passive: true });
}
