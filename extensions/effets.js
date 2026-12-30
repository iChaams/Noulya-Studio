// Animations réglées élément par élément avec le générateur.
// Web Animations : aucun style en ligne, la politique de sécurité reste respectée.
(() => {
  const BASE = location.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
  const regles = (EFFETS['*'] || []).concat(EFFETS[`public/${BASE}.html`] || []);
  const reduit = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // « translate », « scale » et « rotate » se cumulent avec les transformations du thème.
  const TYPES = {
    fondu: [{ opacity: 0 }, { opacity: 1 }],
    monter: [{ opacity: 0, translate: '0 60px' }, { opacity: 1, translate: '0 0' }],
    descendre: [{ opacity: 0, translate: '0 -60px' }, { opacity: 1, translate: '0 0' }],
    gauche: [{ opacity: 0, translate: '-90px 0' }, { opacity: 1, translate: '0 0' }],
    droite: [{ opacity: 0, translate: '90px 0' }, { opacity: 1, translate: '0 0' }],
    'zoom-avant': [{ opacity: 0, scale: '0.5' }, { opacity: 1, scale: '1' }],
    'zoom-arriere': [{ opacity: 0, scale: '1.5' }, { opacity: 1, scale: '1' }],
    rotation: [{ rotate: '0deg' }, { rotate: '360deg' }],
    bascule: [{ opacity: 0, transform: 'perspective(800px) rotateX(70deg)' }, { opacity: 1, transform: 'perspective(800px) rotateX(0deg)' }],
    retournement: [{ transform: 'perspective(800px) rotateY(180deg)' }, { transform: 'perspective(800px) rotateY(0deg)' }],
    flou: [{ opacity: 0, filter: 'blur(14px)' }, { opacity: 1, filter: 'blur(0)' }],
    rebond: [{ translate: '0 0' }, { translate: '0 -28px', offset: 0.4 }, { translate: '0 0', offset: 0.6 }, { translate: '0 -10px', offset: 0.8 }, { translate: '0 0' }],
    pulsation: [{ scale: '1' }, { scale: '1.1' }, { scale: '1' }],
    flottement: [{ translate: '0 0' }, { translate: '0 -14px' }, { translate: '0 0' }],
    balancement: [{ rotate: '0deg' }, { rotate: '6deg' }, { rotate: '-6deg' }, { rotate: '0deg' }],
    secousse: [{ translate: '0 0' }, { translate: '-10px 0' }, { translate: '10px 0' }, { translate: '-6px 0' }, { translate: '0 0' }],
    brillance: [{ filter: 'brightness(1)' }, { filter: 'brightness(1.6)' }, { filter: 'brightness(1)' }],
    'arc-en-ciel': [{ filter: 'hue-rotate(0deg)' }, { filter: 'hue-rotate(360deg)' }],
    ombre: [{ boxShadow: '0 0 0 rgba(0,0,0,0)' }, { boxShadow: '0 18px 40px rgba(0,0,0,.35)' }, { boxShadow: '0 0 0 rgba(0,0,0,0)' }],
  };

  function jouer(noeud, r, rang) {
    return noeud.animate(TYPES[r.type], {
      duration: r.duree * 1000,
      delay: (r.delai + rang * r.decalage) * 1000,
      iterations: r.repetition || Infinity,
      easing: r.courbe === 'rebond' ? 'cubic-bezier(.34, 1.56, .64, 1)' : r.courbe,
      // Avant son départ, l'élément garde l'état initial (invisible pour un fondu).
      fill: 'backwards',
    });
  }

  function animer(noeud, r, rang) {
    if (r.type === 'aucune') {
      for (const a of noeud.getAnimations()) a.cancel();
      return;
    }
    if (reduit || !TYPES[r.type]) return;
    if (r.declencheur === 'survol' || r.declencheur === 'clic') {
      let actuelle;
      noeud.addEventListener(r.declencheur === 'clic' ? 'click' : 'mouseenter', () => {
        actuelle?.cancel();
        actuelle = jouer(noeud, r, 0);
      });
      if (r.declencheur === 'survol') noeud.addEventListener('mouseleave', () => { if (!r.repetition) actuelle?.cancel(); });
      return;
    }
    if (r.declencheur === 'chargement' || !('IntersectionObserver' in window)) {
      jouer(noeud, r, rang);
      return;
    }
    // À l'arrivée à l'écran : la première image est posée en attendant.
    const animation = jouer(noeud, r, rang);
    animation.pause();
    const observateur = new IntersectionObserver((entrees) => {
      if (!entrees.some((e) => e.isIntersecting)) return;
      animation.play();
      observateur.disconnect();
    });
    observateur.observe(noeud);
  }

  const faits = new Map();
  function appliquer() {
    regles.forEach((r, n) => {
      let trouves = [];
      try {
        trouves = document.querySelectorAll(r.cible);
      } catch { return; }
      if (!faits.has(n)) faits.set(n, new WeakSet());
      trouves.forEach((noeud, rang) => {
        if (faits.get(n).has(noeud)) return;
        faits.get(n).add(noeud);
        animer(noeud, r, rang);
      });
    });
  }

  // L'en-tête, les produits et le panier sont ajoutés après le chargement.
  new MutationObserver(appliquer).observe(document.body, { childList: true, subtree: true });
  appliquer();
})();
