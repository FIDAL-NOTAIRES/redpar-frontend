import React, { useState, useRef, useEffect } from 'react';
import { ChevronRight, ChevronLeft, Mic, MicOff, Loader2, CheckCircle2, Building2, MapPin, FileText, RotateCcw, ArrowRight, AlertCircle, Download, FileDown, BarChart3, Map as MapIcon } from 'lucide-react';

const BACKEND_URL = 'https://redpar-backend.vercel.app';

// PAINT expose un endpoint qui renvoie directement le PDF de l'extrait
// cadastral officiel. Il attend commune, préfixe, section et numéro : or notre
// référence à quatorze caractères les contient exactement, dans cet ordre.
// REDPAR est même mieux placé que l'interface de PAINT, qui doit deviner le
// préfixe via l'IGN quand la saisie est manuelle.
// ⚠ Ce service interroge le service de consultation du plan cadastral par un
// procédé non officiel, sujet à limitation de débit : un lien à la demande,
// jamais de génération en masse.
const PAINT_URL = 'https://paint-blue.vercel.app';

// Deux liens, deux usages assumés.
// À l'écran : on ouvre PAINT, qui génère l'extrait ET colorie la parcelle, prêt
// à annoter et à exporter — c'est l'outil de travail.
// Dans le classeur : on pointe le PDF brut, parce qu'un tableur remis à un tiers
// doit livrer une pièce, pas ouvrir une application du cabinet.
// ----------------------------------------------------------------------
// PROJECTION CONIQUE CONFORME DE LAMBERT — méthode EPSG 9802, ellipsoïde GRS80
// Les extraits DGFiP portent leurs coordonnées en projection conique conforme
// (RGF93CC50 pour Saint-Omer). Convertir le contour dans cette projection
// permet à PAINT de savoir EXACTEMENT quels pixels appartiennent à la parcelle,
// par simple application du géoréférencement qu'il lit en marge du plan.
// Neuf zones : CC42 à CC50. Parallèle d'origine = numéro de zone, parallèles
// automécoïques à ±0,75°, méridien central 3° Est, constante en X 1 700 000 m,
// constante en Y (zone − 41) millions + 200 000.
// Vérifié contre le géoréférencement mesuré sur la planche de Saint-Omer : le
// centroïde d'AV 1 se projette en X 1 647 577 / Y 9 283 388, soit exactement
// entre les étiquettes 1647500-1647600 et 9283300-9283400, et au centre du
// cadre — là où l'extrait est effectivement centré.
// ⚠ LIMITE : cette projection ne couvre que la métropole et la Corse. Appliquée
// à Pointe-à-Pitre elle donne X = −5 170 838, valeur absurde. D'où la garde de
// latitude ci-dessous ; les départements d'outre-mer emploient d'autres
// projections et retomberont sur la détection par taille.
// ----------------------------------------------------------------------
const LAMBERT_A = 6378137.0;
const LAMBERT_APLAT = 1 / 298.257222101;
const LAMBERT_E2 = 2 * LAMBERT_APLAT - LAMBERT_APLAT * LAMBERT_APLAT;
const LAMBERT_E = Math.sqrt(LAMBERT_E2);
const enRad = (d) => d * Math.PI / 180;
const tIsometrique = (phi) => {
  const s = Math.sin(phi);
  return Math.tan(Math.PI / 4 - phi / 2)
    / Math.pow((1 - LAMBERT_E * s) / (1 + LAMBERT_E * s), LAMBERT_E / 2);
};
const mParallele = (phi) =>
  Math.cos(phi) / Math.sqrt(1 - LAMBERT_E2 * Math.sin(phi) ** 2);

// ----------------------------------------------------------------------
// ZONE CONIQUE CONFORME PAR DÉPARTEMENT — TABLE MESURÉE LE 27/08/2026
// ----------------------------------------------------------------------
// ⚠⚠ NE PAS REMPLACER PAR UN CALCUL SUR LA LATITUDE. C'est précisément ce que
// faisait le code d'avant — `Math.round(lat)` sur la latitude de la PARCELLE —
// et c'est FAUX, parce que les neuf zones se RECOUVRENT d'un degré et que la
// DGFiP tranche par voie administrative, non par géométrie. Toutes les règles
// latitudinaires ont été essayées et RÉFUTÉES sur des zones mesurées :
//   round(lat de la parcelle)   : faux au nord de l'Aisne, faux à Toulouse
//   round(lat du centroïde)     : faux pour l'Aisne (50 au lieu de 49),
//                                 l'Hérault (44 au lieu de 43), la Lozère
//   floor(lat du centroïde)     : faux pour Paris (48 au lieu de 49)
//   « la zone doit couvrir tout le département » : AUCUNE solution pour
//                                 l'Aisne, qui s'étend de 48,84° à 50,07° et
//                                 est pourtant servie en CC49, soit 8 km hors
//                                 de la bande théorique de la zone.
//
// PORTÉE DU DÉFAUT CORRIGÉ : 78 départements sur 96 avaient une partie de leur
// territoire mal zonée par l'ancien calcul. Ce n'était donc pas un cas
// exotique — il était latent presque partout, et n'avait échappé que parce que
// les cas de contrôle du projet (Saint-Omer, Bergues, Watten, Paris) tombaient
// tous du bon côté de l'arrondi. Le premier à tomber côté défavorable a été
// TOULOUSE le 27/08/2026 : latitude 43,6037° arrondie à 44, alors que la
// Haute-Garonne est servie en CC43 — 888 931 m d'écart en Y, colorisation
// silencieusement morte, plan correct mais non recentré.
//
// COMMENT LA TABLE A ÉTÉ ÉTABLIE — et comment la refaire. Une parcelle réelle
// par département (API Carto de l'IGN), interrogée par
// paint-blue.vercel.app/api/extrait?...&diag=1, dont le champ
// centre_du_service.y donne la zone SANS AMBIGUÏTÉ :
//        zone = Math.round((y - 200000) / 1e6) + 41
// Les zones sont séparées d'un MILLION de mètres en Y pour une étendue de
// ±111 km : là où la latitude est ambiguë, le Y ne l'est pas. Marge la plus
// faible mesurée sur les 96 relevés : 0,085 — très loin du 0,5 qui signalerait
// un doute. 96 mesures, aucun échec.
//
// ⚠ LA TABLE RESTE UNE APPROXIMATION PAR DÉPARTEMENT. La DGFiP décide FEUILLE
// PAR FEUILLE : un département hétérogène est possible, et alors cette table
// sera fausse pour certaines de ses feuilles. C'est pourquoi PAINT compare, à
// chaque extrait, la zone reçue à celle qu'il lit dans le plan, et le DIT.
// Ne jamais supprimer cette comparaison en croyant la table suffisante.
const ZONE_CC_PAR_DEPARTEMENT = {
  '01':46, '02':49, '03':46, '04':44, '05':45, '06':44, '07':45, '08':50, '09':43, '10':48,
  '11':43, '12':44, '13':44, '14':49, '15':45, '16':46, '17':46, '18':47, '19':45, '21':47,
  '22':48, '23':46, '24':45, '25':47, '26':45, '27':49, '28':48, '29':48, '2A':42, '2B':42,
  '30':44, '31':43, '32':44, '33':45, '34':43, '35':48, '36':47, '37':47, '38':45, '39':47,
  '40':44, '41':48, '42':46, '43':45, '44':47, '45':48, '46':45, '47':44, '48':44, '49':47,
  '50':49, '51':49, '52':48, '53':48, '54':49, '55':49, '56':48, '57':49, '58':47, '59':50,
  '60':49, '61':49, '62':50, '63':46, '64':43, '65':43, '66':43, '67':49, '68':48, '69':46,
  '70':48, '71':47, '72':48, '73':45, '74':46, '75':49, '76':50, '77':49, '78':49, '79':47,
  '80':50, '81':44, '82':44, '83':43, '84':44, '85':47, '86':47, '87':46, '88':48, '89':48,
  '90':48, '91':49, '92':49, '93':49, '94':49, '95':49
};
// Département au format des codes INSEE, outre-mer sur trois caractères comme
// dans api/extrait.js de PAINT. Sur 97x la projection rend null de toute façon.
const departementDe = (ref) => {
  const c = String(ref || '');
  return c.startsWith('97') ? c.slice(0, 3) : c.slice(0, 2);
};
// Zone à employer. Sans département connu, on retombe sur l'ancien arrondi —
// repli assumé : mieux vaut une zone probable qu'aucune projection, et le
// contrôle de PAINT signalera l'erreur si elle survient.
const zoneCadastrale = (dep, lat) => {
  const t = ZONE_CC_PAR_DEPARTEMENT[dep];
  return t || Math.min(50, Math.max(42, Math.round(lat)));
};

const versConiqueConforme = (lat, lon, dep) => {
  if (!(lat > 41 && lat < 52)) return null;          // hors métropole et Corse
  const z = zoneCadastrale(dep, lat);
  const phi0 = enRad(z), phi1 = enRad(z - 0.75), phi2 = enRad(z + 0.75), lam0 = enRad(3);
  const X0 = 1700000, Y0 = (z - 41) * 1000000 + 200000;
  const phi = enRad(lat), lam = enRad(lon);
  const m1 = mParallele(phi1), m2 = mParallele(phi2);
  const t1 = tIsometrique(phi1), t2 = tIsometrique(phi2);
  const t0 = tIsometrique(phi0), t = tIsometrique(phi);
  const n = (Math.log(m1) - Math.log(m2)) / (Math.log(t1) - Math.log(t2));
  const Fc = m1 / (n * Math.pow(t1, n));
  const r0 = LAMBERT_A * Fc * Math.pow(t0, n);
  const r = LAMBERT_A * Fc * Math.pow(t, n);
  const theta = n * (lam - lam0);
  return { zone: z, X: X0 + r * Math.sin(theta), Y: Y0 + r0 - r * Math.cos(theta) };
};

// Simplification de Douglas-Peucker. Nécessaire parce que le contour voyage dans
// une URL, et qu'Excel plafonne ses liens hypertexte à environ 2 000 caractères :
// on ne peut pas y mettre deux cents sommets. Une tolérance d'un demi-mètre est
// insensible à l'échelle d'un extrait cadastral, et l'on plafonne à 40 points.
const simplifier = (pts, tol) => {
  if (pts.length <= 2) return pts;
  const dist2 = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (dx === 0 && dy === 0) return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    return (p[0] - (a[0] + t * dx)) ** 2 + (p[1] - (a[1] + t * dy)) ** 2;
  };
  const garder = new Array(pts.length).fill(false);
  garder[0] = garder[pts.length - 1] = true;
  const pile = [[0, pts.length - 1]];
  while (pile.length) {
    const [i, j] = pile.pop();
    let pire = -1, dPire = 0;
    for (let k = i + 1; k < j; k++) {
      const d = dist2(pts[k], pts[i], pts[j]);
      if (d > dPire) { dPire = d; pire = k; }
    }
    if (pire > 0 && dPire > tol * tol) {
      garder[pire] = true;
      pile.push([i, pire], [pire, j]);
    }
  }
  return pts.filter((_, i) => garder[i]);
};

// ⚠⚠ UN ANNEAU NE SE COUPE JAMAIS PAR SLICE — correctif du 03/09/2026.
// L'ancien code plafonnait le contour par `reduit.slice(0, 40)`. Couper la queue
// d'un anneau l'OUVRE : PAINT le referme par une CORDE entre le 40e sommet et le
// premier, et tout le lobe laissé de l'autre côté de cette corde reste BLANC sur
// le plan. C'est la cause exacte des « parties de parcelles non colorisées ».
// Deux garanties désormais : on desserre la tolérance jusqu'à tenir dans le
// budget, et si cela ne suffit pas on RÉÉCHANTILLONNE uniformément (ce qui
// conserve le tour complet), puis on REFERME explicitement l'anneau.
const fermerAnneau = (pts) => {
  if (!pts || pts.length < 3) return pts;
  const a = pts[0], z = pts[pts.length - 1];
  return (a[0] === z[0] && a[1] === z[1]) ? pts : [...pts, [a[0], a[1]]];
};

// PLAFONDS DE TRANSPORT — un par canal, et c'est le CANAL qui commande, jamais
// le goût. Mesurés le 04/09/2026 sur des liens réels (banc `mesure-liens.js`) :
// un sommet coûte une vingtaine de caractères d'URL.
//   • EXCEL : les hyperliens d'un classeur plafonnent vers 2 000 caractères.
//     Un lien de parcelle porte ~400 caractères de paramètres hors contour, il
//     reste donc ~1 500 caractères, soit 70 sommets.
//   • URL : <a href> et window.open direct. Vercel refuse au-delà de ~14 ko
//     (URI_TOO_LONG, constaté le 01/08 sur Watten). 450 sommets ≈ 9 ko : la
//     marge est large, et elle doit l'être — le lien porte aussi tab, pp, bat.
//   • MESSAGE : canal postMessage (charge=message). Il n'y a plus de ligne de
//     requête, donc plus de limite ; on borne quand même pour ne pas peindre
//     un plan de section avec plus de sommets que le plan n'a de pixels.
// ⚠ TOUT window.open D'UN LIEN CALIBRÉ À CANAL_MESSAGE DOIT PASSER PAR
// ouvrirPaint — sinon on retombe dans l'URI_TOO_LONG que le canal évite.
// `sommets` = budget visé ; `cars` = longueur maximale du lien, 0 pour « aucune
// limite ». Le budget de sommets est une CIBLE, la longueur un PLAFOND VÉRIFIÉ :
// lienPaintUnite compose, MESURE, et resserre tant que ça ne tient pas. C'est la
// mesure qui garantit, pas l'estimation.
// `sansPoly` dit ce qu'on fait quand MÊME le tracé minimal ne tient pas : à
// l'écran on émet le lien sans contour (PAINT sort l'extrait brut et ÉCRIT que
// la parcelle n'y est pas surlignée — contrat « reserve ») ; dans un CLASSEUR on
// rend null, parce qu'une cellule intitulée « Colorier » qui ne colorie pas est
// un mensonge, et que l'appelant sait écrire « voir à l'écran ».
const CANAL_EXCEL = { sommets: 55, cars: 1900, sansPoly: false };
const CANAL_URL = { sommets: 450, cars: 12000, sansPoly: true };
const CANAL_MESSAGE = { sommets: 4000, cars: 0, sansPoly: true };

// RÉPARTITION DU BUDGET AU PRORATA DES BESOINS. La part ÉGALE, en vigueur
// jusqu'au 04/09/2026, affamait l'anneau dentelé et gaspillait sur le
// quadrilatère : une parcelle en trois morceaux dont l'un porte trois cents
// sommets et les autres quatre recevait 13 sommets chacun. Plancher de 5, sans
// quoi un morceau minuscule disparaîtrait. Et si TOUT tient, on ne rabote RIEN.
const PLANCHER_SOMMETS = 5;
const repartirBudget = (tailles, total) => {
  if (!tailles.length) return [];
  const somme = tailles.reduce((t, v) => t + v, 0);
  if (somme <= total) return tailles.slice();
  return tailles.map((v) => Math.max(PLANCHER_SOMMETS, Math.floor(total * v / somme)));
};

// ⚠ ET ON DÉPENSE LE BUDGET — DANS LES DEUX SENS. Le doublement seul
// SUR-SIMPLIFIE : sur un anneau de 200 sommets à dentelure de 6 m, il passait
// de 0,5 m à 8 m de tolérance et rendait NEUF sommets alors que quarante
// étaient permis. Mais la version du 03/09 ne corrigeait QUE ce sens-là : quand
// la tolérance de départ rendait DÉJÀ moins de sommets que le budget, on gardait
// ce compte-là et le reste du budget dormait. Mesuré sur le Dunkerque du 04/09 :
// AK 164 coloriée avec CINQ sommets pour quarante permis, et son angle
// nord-ouest arrondi coupé par une corde — un croissant blanc de 1,7 m.
// Trois règles désormais :
//   1. si l'anneau ENTIER tient dans le budget, on ne simplifie PAS DU TOUT ;
//   2. sinon on encadre la tolérance dans le bon sens — doublements si elle rend
//      trop de sommets, DIVISIONS si elle en rend trop peu — puis dichotomie ;
//   3. on garde le tracé le plus FIDÈLE qui tienne encore dans le budget.
const reduireAnneau = (pts, max, tol0) => {
  if (!pts || pts.length < 4) return null;
  // 1. TRACÉ EXACT. C'est le cas le plus fréquent : une parcelle ordinaire porte
  // de dix à cinquante sommets, très en dessous des plafonds de transport.
  if (pts.length <= max) return fermerAnneau(pts);

  // 2. Encadrement. `haut` = une tolérance qui TIENT dans le budget, `bas` = une
  // tolérance qui n'y tient pas. On part de tol0 et l'on va du côté utile.
  let r = simplifier(pts, tol0);
  let bas = 0, haut = tol0;
  if (r.length > max) {
    bas = tol0;
    let i = 0;
    while (r.length > max && i < 20) { bas = haut; haut *= 2; r = simplifier(pts, haut); i += 1; }
  } else {
    let t = tol0;
    for (let i = 0; i < 20; i += 1) {
      t /= 2;
      const essai = simplifier(pts, t);
      if (essai.length > max) { bas = t; break; }
      haut = t; r = essai;
    }
  }
  // 3. Dichotomie : la plus PETITE tolérance qui tienne encore.
  if (r.length <= max) {
    let meilleur = r;
    for (let k = 0; k < 12; k += 1) {
      const mid = (bas + haut) / 2;
      if (!(mid > bas) || !(mid < haut)) break;
      const essai = simplifier(pts, mid);
      if (essai.length <= max) { meilleur = essai; haut = mid; } else { bas = mid; }
    }
    r = meilleur;
  }

  if (r.length > max || r.length < 4) {
    // Sommets uniques : le dernier point d'un anneau GeoJSON répète le premier.
    const uniques = pts.length - 1;
    const n = Math.max(4, Math.min(max - 1, uniques));
    r = Array.from({ length: n }, (_, k) => pts[Math.floor(k * uniques / n)]);
  }
  return fermerAnneau(r);
};

// Anneaux EXTÉRIEURS d'une géométrie. ⚠ anneauxDe (plus bas) renvoie AUSSI les
// trous : y choisir « l'anneau le plus long » pouvait peindre un TROU à la place
// du fonds. Et une parcelle en PLUSIEURS MORCEAUX (MultiPolygon) n'était
// coloriée que sur son plus gros morceau, le reste restant blanc en silence.
const anneauxExterieursDe = (geom) => {
  if (!geom) return [];
  if (geom.type === 'Polygon') return geom.coordinates.slice(0, 1);
  if (geom.type === 'MultiPolygon') return geom.coordinates.map((q) => q[0]).filter(Boolean);
  return [];
};

// UN BLOC = les anneaux d'UNE parcelle, séparés par « ~ ». Les parcelles, elles,
// se séparent par « | ». Contrat d'URL étendu le 03/09/2026, côté PAINT aussi.
const blocPoly = (anneaux) => (anneaux || [])
  .filter(Boolean)
  .map((pts) => pts.map(([X, Y]) => `${X.toFixed(1)},${Y.toFixed(1)}`).join(';'))
  .join('~');

// Point GARANTI INTÉRIEUR au polygone. Le centroïde suffit dans la plupart des
// cas, mais il tombe hors d'une parcelle concave ou en L : on le teste, et à
// défaut on cherche par BALAYAGE PAR LANCER DE RAYON.
//
// ⚠ POURQUOI PAS UNE GRILLE. Le repli d'origine échantillonnait la boîte
// englobante en 7 × 7 points. Sur une parcelle en ruban, il ne trouve rien :
// mesuré le 29/07/2026 sur une parcelle de la section BE à Saint-Omer, 2 120 m²
// dans une boîte de 347 × 181 m, soit un remplissage de 3,4 % — un ruban de 5 m
// de large sur 391 m de long, que les 49 points d'une grille au pas de 43 × 23 m
// manquent tous. Ni « pt » ni « poly » ne partaient alors vers PAINT, qui
// refusait de colorier faute de position, et rendait la main à l'outil manuel.
//
// Le balayage, lui, ne peut pas manquer une surface non vide : sur chaque ligne
// horizontale on calcule les intersections avec les côtés, on les trie, et les
// segments de rang pair sont intérieurs par la règle de parité. On retient le
// MILIEU DU SEGMENT INTÉRIEUR LE PLUS LARGE de tout le balayage — donc l'endroit
// le plus confortablement dedans, ce qui est précisément ce qu'un amorçage de
// remplissage demande, et non un point collé à une limite.
const dansPolygone = (x, y, anneau) => {
  let dedans = false;
  for (let i = 0, j = anneau.length - 2; i < anneau.length - 1; j = i++) {
    const [xi, yi] = anneau[i], [xj, yj] = anneau[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) dedans = !dedans;
  }
  return dedans;
};

// Nombre de lignes du balayage. Soixante-quatre suffisent : sur le ruban de
// Saint-Omer, dont la boîte fait 181 m de haut, cela donne une ligne tous les
// 2,8 m pour une largeur de 5 m — le ruban est traversé plusieurs fois.
const LIGNES_BALAYAGE = 64;

const pointInterieur = (anneau) => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < anneau.length - 1; i++) {
    const [x0, y0] = anneau[i], [x1, y1] = anneau[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (a !== 0) {
    const c = [cx / (3 * a), cy / (3 * a)];
    if (dansPolygone(c[0], c[1], anneau)) return c;
  }
  const ys = anneau.map((q) => q[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (!(y1 > y0)) return null;
  let meilleur = null;
  for (let i = 1; i < LIGNES_BALAYAGE; i++) {
    const y = y0 + (y1 - y0) * i / LIGNES_BALAYAGE;
    const xs = [];
    for (let k = 0, j = anneau.length - 2; k < anneau.length - 1; j = k++) {
      const [xk, yk] = anneau[k], [xj, yj] = anneau[j];
      // Le côté franchit-il cette ligne ? Comparaison stricte d'un seul côté,
      // pour ne compter qu'une fois un sommet posé exactement sur la ligne.
      if ((yk > y) !== (yj > y)) xs.push(xk + (xj - xk) * (y - yk) / (yj - yk));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const largeur = xs[k + 1] - xs[k];
      if (largeur > 0 && (!meilleur || largeur > meilleur.largeur)) {
        meilleur = { x: (xs[k] + xs[k + 1]) / 2, y, largeur };
      }
    }
  }
  return meilleur ? [meilleur.x, meilleur.y] : null;
};

// Descripteurs métriques d'une parcelle, calculés sur son contour cadastral.
// Ils permettent à PAINT de PRÉDIRE la taille attendue de la parcelle en pixels
// au lieu de la deviner : un extrait A4 à 1/1000 couvre 210 m de largeur, donc
// connaissant la largeur du rendu on connaît l'échelle pixels par mètre.
// Projection locale équirectangulaire : suffisante à l'échelle d'une parcelle,
// et sans dépendance à une bibliothèque de projection.
// ⚠ `max` = plafond de sommets du canal qui transportera le lien. Sa valeur par
// défaut est celle d'EXCEL, la plus étroite des trois : tout appelant qui ne dit
// rien obtient donc un lien qui tient dans un hyperlien de classeur. Les canaux
// plus larges doivent le DIRE.
const descripteursForme = (geom, dep, max = CANAL_EXCEL.sommets) => {
  if (!geom) return null;
  const anneaux = geom.type === 'Polygon' ? [geom.coordinates[0]]
    : geom.type === 'MultiPolygon' ? geom.coordinates.map((p) => p[0]) : [];
  if (!anneaux.length) return null;
  // Anneau extérieur le plus vaste, comme côté serveur pour le centroïde.
  const aireBrute = (a) => {
    let s2 = 0;
    for (let i = 0; i < a.length - 1; i++) s2 += a[i][0] * a[i + 1][1] - a[i + 1][0] * a[i][1];
    return Math.abs(s2 / 2);
  };
  const anneau = anneaux.reduce((m, a) => (aireBrute(a) > aireBrute(m) ? a : m));
  if (anneau.length < 4) return null;
  const lat0 = anneau.reduce((t, pt) => t + pt[1], 0) / anneau.length;
  const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
  const xy = anneau.map(([lo, la]) => [lo * mx, la * my]);
  let a2 = 0;
  for (let i = 0; i < xy.length - 1; i++) a2 += xy[i][0] * xy[i + 1][1] - xy[i + 1][0] * xy[i][1];
  const aire = Math.abs(a2 / 2);
  const xs = xy.map((q) => q[0]), ys = xy.map((q) => q[1]);
  const largeur = Math.max(...xs) - Math.min(...xs);
  const hauteur = Math.max(...ys) - Math.min(...ys);
  if (!(largeur > 0) || !(hauteur > 0)) return null;
  // Point intérieur, projeté en conique conforme.
  const pi = pointInterieur(anneau);
  const cc = pi ? versConiqueConforme(pi[1], pi[0], dep) : null;

  // CONTOUR PROJETÉ, sommet par sommet. C'est lui qui permet à PAINT de PEINDRE
  // le polygone au lieu de le tracer par remplissage. Décisif en rural : les
  // limites y sont dessinées en traits d'axe interrompus — tirets et points —
  // qu'un remplissage traverse. Observé à Pusey : 42 % du plan atteint.
  // Simplifié à 40 sommets au plus, contrainte des liens hypertexte d'Excel.
  let poly = null, polys = null;
  if (cc) {
    const projetesParAnneau = [];
    for (const a of anneaux) {
      const projetes = [];
      let ok = true;
      for (const [lo, la] of a) {
        const q = versConiqueConforme(la, lo, dep);
        if (!q || q.zone !== cc.zone) { ok = false; break; }
        projetes.push([q.X, q.Y]);
      }
      if (ok && projetes.length >= 4) projetesParAnneau.push({ src: a, pts: projetes });
    }
    // ⚠ LE BUDGET EST UN TOTAL, pas une part par anneau : trois morceaux à 70
    // sommets chacun feraient 4 200 caractères de poly à eux seuls — hyperlien
    // Excel cassé. Réparti au prorata des besoins de chaque morceau, et non plus
    // à parts égales.
    const parts = repartirBudget(projetesParAnneau.map((pa) => pa.pts.length), max);
    const rendus = [];
    projetesParAnneau.forEach((pa, i) => {
      const r = reduireAnneau(pa.pts, parts[i], 0.5);
      if (r) rendus.push({ src: pa.src, pts: r });
    });
    if (rendus.length) {
      polys = rendus.map((r) => r.pts);
      // poly reste l'anneau PRINCIPAL (le plus vaste) : choisirOrientation et les
      // anciens appelants raisonnent sur une seule forme.
      const principal = rendus.find((r) => r.src === anneau) || rendus[0];
      poly = principal.pts;
    }
  }
  return {
    largeur: Math.round(largeur * 10) / 10,
    hauteur: Math.round(hauteur * 10) / 10,
    aire: Math.round(aire),
    remplissage: Math.round(100 * aire / (largeur * hauteur)) / 100,
    cc,
    poly,
    polys,
  };
};

// Rotation optimale de la zone d'impression, calculée sur le contour projeté.
// Séparée de descripteursForme parce que choisirOrientation dépend de
// choisirEchelle, défini plus bas : ce n'est appelé qu'à la construction des
// liens, jamais pendant le calcul des descripteurs.
const orientationDe = (f) => (f && f.poly ? choisirOrientation(f.poly) : null);

// ----------------------------------------------------------------------
// CHOIX DE L'ÉCHELLE ET DU FORMAT
// Le 1/1000 est la norme des éditions du cabinet et le reste : on ne s'en écarte
// que lorsque la parcelle n'y tient pas.
//
// EMPRISES TERRAIN EXACTES, relevées dans api/extrait.js de PAINT (constante
// MAP_SIZES, exprimée en centièmes de millimètre) — ce ne sont donc pas des
// estimations mais les dimensions réelles de la carte produite :
//     A4 portrait 195,5 × 211,0 mm      A4 paysage 210,7 × 197,0 mm
//     A3 portrait 281,5 × 301,0 mm      A3 paysage 316,0 × 283,0 mm
// À 1/1000, un A4 portrait couvre donc 195,5 × 211,0 m de terrain.
//
// TROIS PRINCIPES, dans l'ORDRE OÙ LES BOUCLES LES APPLIQUENT — et cet ordre est
// un CHOIX D'ÉDITION, arbitré par JFD le 29/07/2026 (option « A ») :
//  1. LE CONFORT D'ABORD. La passe est la boucle EXTÉRIEURE : toutes les échelles
//     sont essayées à 60 % d'occupation avant qu'on n'envisage de laisser la
//     parcelle remplir le cadre. On voit donc son voisinage — parcelles
//     riveraines, voie d'accès, alignements —, ce qu'exige une désignation
//     contextuelle ou l'examen d'une servitude ;
//  2. puis l'ÉCHELLE, de la plus fine à la plus lâche ;
//  3. puis le FORMAT, A4 avant A3 : un A3 ne s'imprime pas au cabinet aussi
//     facilement. À échelle et passe égales, l'orientation paysage est essayée
//     avant de desserrer l'échelle.
//
// ⚠ CE QUE CE CHOIX COÛTE, ASSUMÉ ET NON IGNORÉ. Le confort passant avant
// l'échelle, une parcelle de 150 × 160 m sort au 1/1500 avec de la marge blanche
// alors qu'elle tiendrait au 1/1000 en occupant 95 % du cadre (150 ≤ 185,7 et
// 160 ≤ 200,5). On perd un facteur 1,5 sur l'échelle pour gagner du vide. C'est
// délibéré. Une version antérieure de ce commentaire affirmait l'inverse —
// « l'ORIENTATION change avant l'ÉCHELLE » — et NE DÉCRIVAIT PAS LE CODE : elle
// est corrigée ici. Ne pas rétablir cette formulation sans changer les boucles.
//
// ⚠ ASYMÉTRIE DÉLIBÉRÉE AVEC LE RANG DE choisirOrientation — NE PAS L'« ALIGNER ».
// Le rang, lui, classe par ÉCHELLE D'ABORD, et c'est correct : les deux
// mécanismes ne répondent pas à la même question. Cette fonction demande
// « quelle édition produire ? », où le confort a sa place. Le rang demande
// « vaut-il la peine de TOURNER LA PAGE ? » — et tourner est un COÛT, la flèche
// du nord n'étant plus verticale. On ne l'accepte que pour un gain d'échelle réel ;
// gagner du blanc ne justifie pas de tourner une pièce de dossier. Un rang classant
// par confort d'abord a été essayé le 29/07/2026 et retiré : sur un rectangle de
// 600 × 300 m incliné à 30°, il faisait tourner le plan POUR PASSER DU 1/4000 AU
// 1/5000, donc un plan tourné ET moins précis. Voir l'addendum REDPAR v4, § 4.
//
// Mesuré sur la base : 88,3 % des parcelles tiennent à 1/1000. La couverture
// maximale atteignable est l'A3 paysage à 1/5000, soit 1 580 × 1 415 m ; au-delà
// il reste 0,025 % des parcelles, soit 4 649 sur 18,7 millions, pour l'essentiel
// des emprises forestières de Guyane de 100 000 hectares — qui relèvent de la
// carte et non de l'extrait cadastral.
// ----------------------------------------------------------------------
const CARTES = {
  'A4|portrait': { l: 195.5, h: 211.0, a3: false },
  'A4|paysage': { l: 210.7, h: 197.0, a3: false },
  'A3|portrait': { l: 281.5, h: 301.0, a3: true },
  'A3|paysage': { l: 316.0, h: 283.0, a3: true },
};
// PLAFOND À 1/5000, VÉRIFIÉ EXPÉRIMENTALEMENT le 28/07/2026 : une demande à
// 1/10000 est SILENCIEUSEMENT SERVIE À 1/1000 par le service du cadastre. Pas de
// refus, pas de message — le cartouche indique 1/1000 et le plan couvre dix fois
// moins de terrain que demandé. Ne pas rétablir 10000 ni 25000 sans avoir
// revérifié : la substitution est invisible et produirait un plan faux sur une
// pièce de dossier. PAINT contrôle désormais l'échelle réellement délivrée en la
// mesurant sur les étiquettes de coordonnées.
const ECHELLES = [1000, 1250, 1500, 2000, 2500, 4000, 5000];

// Le RANG rend deux résultats comparables entre eux, ce dont on a besoin pour
// choisir une orientation de zone d'impression (voir choisirOrientation) : plus
// il est bas, meilleur est le résultat.
// ⚠ IL NE RECOPIE PAS L'ORDRE DES BOUCLES CI-DESSOUS, et c'est délibéré. Les
// boucles placent la passe en premier, donc le confort de 60 % avant l'échelle :
// un 1/5000 avec de la marge y est préféré à un 1/4000 serré. Pour arbitrer une
// ROTATION, ce classement conduit à des absurdités — sur un rectangle de
// 600 × 300 m incliné à 30°, il faisait choisir de tourner le plan pour passer
// du 1/4000 au 1/5000, soit un plan tourné ET moins précis. Le rang classe donc
// par ÉCHELLE d'abord, puis A4 avant A3, puis le confort. Il ne sert qu'à cette
// comparaison : le choix rendu par la fonction, lui, est inchangé.
const choisirEchelle = (largeurM, hauteurM) => {
  const L = Number(largeurM) || 0, H = Number(hauteurM) || 0;
  if (!L || !H) return { echelle: '1000', format: 'A4|portrait', occupation: 0.6, deborde: false, rang: 99999 };
  // Trois passes de plus en plus permissives, pour n'élargir qu'à contrecœur.
  const passes = [
    { occ: 0.60, a3: false },   // confortable, A4
    { occ: 0.95, a3: false },   // la parcelle remplit le cadre, A4
    { occ: 0.95, a3: true },    // dernier recours : A3
  ];
  for (let ip = 0; ip < passes.length; ip++) {
    const passe = passes[ip];
    for (let ie = 0; ie < ECHELLES.length; ie++) {
      const ech = ECHELLES[ie];
      for (const [nom, c] of Object.entries(CARTES)) {
        if (c.a3 && !passe.a3) continue;
        if (L <= c.l * ech / 1000 * passe.occ && H <= c.h * ech / 1000 * passe.occ) {
          return { echelle: String(ech), format: nom, occupation: passe.occ, deborde: false,
            rang: ie * 100 + (c.a3 ? 10 : 0) + ip };
        }
      }
    }
  }
  // Aucune combinaison ne suffit : l'extrait cadastral n'est pas le bon document.
  return { echelle: '25000', format: 'A3|paysage', occupation: 1, deborde: true, rang: 99999 };
};

// ----------------------------------------------------------------------
// ROTATION DE LA ZONE D'IMPRESSION
// Le service du cadastre accepte un champ MAPROTATION que PAINT laissait à zéro.
// CONVENTION ÉTABLIE EXPÉRIMENTALEMENT le 29/07/2026, par la direction de la
// flèche du nord sur cinq extraits de contrôle à Saint-Omer : la valeur est en
// DEGRÉS, et une valeur POSITIVE fait tourner le contenu du plan dans le SENS
// DES AIGUILLES sur la page — +45° amène la flèche du nord à 1 h 30, −45° à
// 10 h 30. D'où la transformation ci-dessous : un vecteur terrain (x vers l'Est,
// y vers le Nord) apparaît sur la page en
//     u =  x·cos θ + y·sin θ        (vers la droite de la page)
//     v = −x·sin θ + y·cos θ        (vers le haut de la page)
//
// À QUOI CELA SERT. L'emprise au sol de la page est INVARIANTE — mesuré sur les
// extraits de contrôle : 100 m de terrain occupent 100 mm de papier au 1/1000,
// que le plan soit droit ou tourné. La rotation ne donne donc pas plus de place,
// elle l'ORIENTE. Tout le gain est là : une lanière de 300 m orientée à 45°
// présente une boîte droite de 212 × 212 m, qui ne tient pas en A4 au 1/1000 ;
// tournée dans son axe elle occupe 300 × 15 m et tient en A4 paysage.
//
// ON NE TOURNE QUE SI L'ON Y GAGNE : à rang égal, l'angle nul est conservé. Un
// plan incliné se lit moins bien qu'un plan nord en haut, et le basculement
// portrait/paysage — que choisirEchelle essaie déjà — doit rester le premier
// recours. C'est aussi ce qui garantit que 88,3 % des parcelles, celles qui
// tiennent déjà à 1/1000, sortiront exactement comme avant.
//
// ⚠ RÉSERVÉ AU LIEN « EXTRAIT DGFiP ». Les liens « Colorier » et « Annoté »
// passent par le frontend de PAINT, dont le géoréférencement lit les étiquettes
// de coordonnées en supposant les abscisses en haut et en bas, les ordonnées à
// gauche et à droite. Sur un plan tourné cette hypothèse tombe : il faudrait une
// transformation affine complète, et transmettre la rotation en l'état peindrait
// le polygone de travers. Ne pas propager avant d'avoir traité ce point.
// ----------------------------------------------------------------------

// Enveloppe convexe par chaîne monotone d'Andrew. Le rectangle englobant d'aire
// minimale d'un ensemble de points est toujours aligné sur une arête de son
// enveloppe convexe : les directions de ces arêtes forment donc l'ensemble
// complet des angles à examiner, et il est petit — au plus quarante ici.
const enveloppeConvexe = (pts) => {
  if (pts.length < 4) return pts.slice();
  const p = pts.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const croix = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const bas = [];
  for (const q of p) {
    while (bas.length >= 2 && croix(bas[bas.length - 2], bas[bas.length - 1], q) <= 0) bas.pop();
    bas.push(q);
  }
  const haut = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (haut.length >= 2 && croix(haut[haut.length - 2], haut[haut.length - 1], q) <= 0) haut.pop();
    haut.push(q);
  }
  return bas.slice(0, -1).concat(haut.slice(0, -1));
};

// Étendue de la parcelle dans le repère de la PAGE, pour une rotation donnée.
const empriseSurPage = (pts, angleDeg) => {
  const a = angleDeg * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, y] of pts) {
    const u = x * c + y * s;
    const v = -x * s + y * c;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  return { L: maxU - minU, H: maxV - minV };
};

// Angle ramené dans (−90, 90]. Un demi-tour ne change ni l'emprise ni la
// lisibilité d'un plan cadastral, et le service n'a pas à recevoir de valeurs
// qu'il pourrait refuser.
const normaliserAngle = (a) => {
  let r = ((a % 180) + 180) % 180;
  if (r > 90) r -= 180;
  return Math.round(r * 100) / 100;
};

// Choisit la rotation qui donne le meilleur couple échelle / format, sur le
// contour PROJETÉ en conique conforme — c'est-à-dire dans le même repère que
// celui où l'extrait est composé.
const choisirOrientation = (polyProjete) => {
  const nul = { rotation: 0, rang: null, ef: null, L: 0, H: 0 };
  if (!polyProjete || polyProjete.length < 4) return nul;
  const enveloppe = enveloppeConvexe(polyProjete);
  if (enveloppe.length < 3) return nul;

  // Référence : sans rotation. C'est elle qu'il faudra battre STRICTEMENT.
  const base = empriseSurPage(enveloppe, 0);
  let meilleur = { rotation: 0, ef: choisirEchelle(base.L, base.H), L: base.L, H: base.H };

  const angles = new Set();
  for (let i = 0; i < enveloppe.length; i++) {
    const [x0, y0] = enveloppe[i];
    const [x1, y1] = enveloppe[(i + 1) % enveloppe.length];
    const dx = x1 - x0, dy = y1 - y0;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) continue;
    // Angle qui amène cette arête à l'horizontale sur la page : la page voit
    // l'arête sous l'angle atan2(−dy·sin+…) — il suffit d'annuler v, donc de
    // prendre θ = atan2(dy, dx).
    angles.add(normaliserAngle(Math.atan2(dy, dx) * 180 / Math.PI));
    angles.add(normaliserAngle(Math.atan2(dy, dx) * 180 / Math.PI + 90));
  }

  for (const angle of angles) {
    if (!angle) continue;                       // le zéro est déjà la référence
    const e = empriseSurPage(enveloppe, angle);
    if (!(e.L > 0) || !(e.H > 0)) continue;     // contour dégénéré : sans objet
    const ef = choisirEchelle(e.L, e.H);
    // STRICTEMENT meilleur, ou rang égal et angle plus faible : on ne penche un
    // plan que pour un gain réel.
    if (ef.rang < meilleur.ef.rang
      || (ef.rang === meilleur.ef.rang && Math.abs(angle) < Math.abs(meilleur.rotation))) {
      meilleur = { rotation: angle, ef, L: e.L, H: e.H };
    }
  }
  return {
    rotation: meilleur.rotation,
    rang: meilleur.ef.rang,
    ef: meilleur.ef,
    L: Math.round(meilleur.L * 10) / 10,
    H: Math.round(meilleur.H * 10) / 10,
  };
};

// Contenance dans la forme notariale : hectares, ares, centiares. Un are vaut
// cent mètres carrés, un centiare un mètre carré. C'est la forme attendue dans
// une désignation, et non le mètre carré brut.
/* ==================================================================
   ADRESSE CADASTRALE, FORME DU M1                  (31/07/2026)
   ------------------------------------------------------------------
   ⚠ ON RESTE EN CAPITALES, ABRÉVIATIONS CONSERVÉES. Décision JFD du 31/07,
   prise sur pièce : un extrait cadastral modèle 1 réel (Bergues, AC 0170 et
   0185) imprime « 6 PL DU MARCHE AUX BESTIAUX » et « 16 RUE DU COLLEGE ».
   Donc numéro SANS remplissage à zéro, nature de voie ABRÉGÉE, capitales, pas
   d'accent. La seule chose retirée est le bourrage « 0010 » du fichier MAJIC,
   qui est un artefact de format et ne figure sur AUCUN document imprimé.

   ⚠ DIVERGENCE ASSUMÉE AVEC TRENTE, À NE PAS « HARMONISER ». L'addendum TRENTE
   v3 prescrit l'inverse — libellés rétablis en langage d'acte, « 11 ALL DU
   TENNIS » devenant « 11 allée du Tennis ». Les deux ont raison, parce qu'ils ne
   font pas la même chose : TRENTE RÉDIGE UNE CLAUSE D'ACTE, où le langage
   d'acte s'impose ; REDPAR produit une ANNEXE ILLUSTRATIVE que l'on doit pouvoir
   recouper avec un M1, donc qui doit lui ressembler. Ne pas aligner l'un sur
   l'autre au nom de la cohérence : ce serait casser l'un des deux usages.

   ⚠ CONSÉQUENCE HEUREUSE : plus de problème d'accents. Le fichier MAJIC étant en
   capitales non accentuées, rester en capitales supprime la question — et avec
   elle la relecture qu'imposait toute tentative de restitution. Le dictionnaire
   d'accents et la table des natures de voie, écrits puis éprouvés le 31/07, ont
   été RETIRÉS : ne pas les réintroduire ici, ils appartiennent à TRENTE.
   ================================================================== */
function adresseM1(brut){
  let t = String(brut || '').trim().toUpperCase();
  if (!t) return '';
  // La virgule et le point-virgule séparent les champs et les rangs du
  // paramètre « tab » : ils ne peuvent pas traverser une valeur.
  t = t.replace(/[;,]/g, ' ').replace(/\s+/g, ' ').trim();
  const mots = t.split(' ');
  if (/^\d+$/.test(mots[0])) {
    const n = parseInt(mots[0], 10);
    if (n === 0) mots.shift(); else mots[0] = String(n);
  }
  return mots.join(' ').trim();
}

const contenanceNotariale = (m2) => {
  const a = Math.max(0, Math.round(Number(m2) || 0));
  const ha = Math.floor(a / 10000);
  const ares = Math.floor((a % 10000) / 100);
  const ca = a % 100;
  const deuxChiffres = (n) => String(n).padStart(2, '0');
  return `${ha} ha ${deuxChiffres(ares)} a ${deuxChiffres(ca)} ca`;
};

// Section et numéro, extraits de la référence à 14 caractères, pour alimenter les
// colonnes du tableau d'annotation. Les zéros de tête sont retirés, comme sur le
// plan. Le préfixe est joint à la section quand il n'est pas 000, cas des communes
// issues de fusion où il identifie l'ancienne commune.
const sectionEtNumero = (codeParcelle) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return null;
  const prefixe = r.slice(5, 8);
  const section = r.slice(8, 10).replace(/^0+/, '') || r.slice(8, 10);
  const numero = r.slice(10, 14).replace(/^0+/, '') || '0';
  return { section: prefixe !== '000' ? `${prefixe} ${section}` : section, numero };
};

// Référence courte des tableaux de détail — demandée par JFD le 28/09/2026 :
// la commune a désormais sa propre colonne, le code INSEE en tête de la
// référence faisait doublon. On garde PRÉFIXE, SECTION et NUMÉRO tels qu'au
// fichier (« 000 AB 0617 »), sans rien retrancher : l'écran reste le reflet de
// la donnée. La référence complète reste en infobulle, et le tri se fait
// toujours sur le code à 14 caractères.
const refCourte = (codeParcelle) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return r;
  return `${r.slice(5, 8)} ${r.slice(8, 10)} ${r.slice(10, 14)}`;
};

// Désignation cadastrale lisible, à partir de la référence à 14 caractères.
// Le préfixe n'est mentionné que s'il n'est pas 000 : il ne l'est que dans les
// communes issues de fusion, où il identifie l'ancienne commune.
const designationCadastrale = (codeParcelle) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return '';
  const prefixe = r.slice(5, 8), section = r.slice(8, 10).replace(/^0+/, '') || r.slice(8, 10);
  const numero = r.slice(10, 14).replace(/^0+/, '') || '0';
  return (prefixe !== '000' ? `Préfixe ${prefixe} — ` : '')
    + `Section ${section} — Parcelle n° ${numero}`;
};

// ----------------------------------------------------------------------
// LIEN D'UNITÉ FONCIÈRE : un plan, toutes les parcelles de l'unité
// Trois différences avec le lien d'une parcelle seule :
//  — plusieurs contours sont transmis, séparés par une barre verticale ;
//  — l'échelle est choisie sur l'emprise de l'UNITÉ ENTIÈRE ;
//  — l'extrait est RECENTRÉ sur l'unité par les paramètres x et y, que
//    api/extrait.js substitue au centre de la parcelle demandée. Sans cela une
//    unité vaste sortirait du cadre, puisque le service centre sur la parcelle.
// Le budget de sommets est GLOBAL et réparti entre les parcelles : à 1/5000 un
// pixel vaut 0,6 m, donc une tolérance d'un demi-pixel est visuellement sans
// perte, et l'on desserre par paliers jusqu'à tenir dans le budget.
// CE LIEN EST RÉSERVÉ À L'ÉCRAN : un contour d'unité peut représenter plusieurs
// milliers de caractères, ce qu'un navigateur accepte mais qu'Excel plafonne
// autour de deux mille. Le classeur garde donc ses liens par parcelle.
// ----------------------------------------------------------------------
// ⚠ `canal` = le CANAL de transport du lien : budget de sommets et plafond de
// par le canal de transport (voir CANAL_EXCEL / CANAL_URL / CANAL_MESSAGE).
// caractères. Par défaut CANAL_URL : la plupart des appelants sont des <a href>
// ou un window.open direct, qui n'ont aucun repli si l'URL déborde. Les deux
// chemins qui passent par ouvrirPaint (plan à la carte, dossier complet)
// demandent CANAL_MESSAGE ; l'Excel demande CANAL_EXCEL.
// Fond du bouton « Colorier » d'une parcelle à locaux seuls : les mêmes bandes
// carmin et violet que sur le plan.
const FOND_HACHURE = {
  backgroundColor: '#A01040',
  backgroundImage: 'repeating-linear-gradient(45deg, #A01040 0 6px, #7a6fd3 6px 12px)',
  textShadow: '0 0 2px rgba(0,0,0,0.55)',
};

// `motif` (29/09/2026) : 'locaux' pour une assiette où la société ne détient que
// des LOCAUX — PAINT colorie alors en HACHURES carmin et violet. On laisse
// `couleur` au carmin : un PAINT antérieur ignorerait `motif` et retomberait sur
// l'ancien comportement.
const lienPaintUnite = (membres, parParcelle, contours, nomCommune, adressePar, canal = CANAL_URL, motif = null) => {
  if (!membres || membres.length < 2 || !contours) return null;
  if (membres.filter((r) => contours.get(r)).length < 2) return null;

  let zone = null, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const dep = departementDe(membres[0]);
  // ⚠⚠ UN EMPLACEMENT PAR MEMBRE, contour ou non — correctif du 03/09/2026.
  // PAINT apparie poly, pp et tab PAR POSITION. L'ancien `filter(Boolean)`
  // retirait ici les parcelles sans contour (2,7 % du relevé) alors que
  // suffixePP et tab les conservent : à partir du premier trou, chaque parcelle
  // recevait le POLYGONE de la précédente — donc un polygone hors cadre, un
  // overlay vide et AUCUNE colorisation — et la dernière parcelle tombait du
  // document, la boucle de PAINT tournant blocs.length fois. Tout cela en
  // silence. Un membre sans contour émet désormais un bloc VIDE, qui garde sa
  // place ; PAINT ne filtre plus les blocs vides et sort un extrait brut marqué.
  const projetes = [];
  for (const ref of membres) {
    const g = contours.get(ref);
    const exts = g ? anneauxExterieursDe(g) : [];
    if (!exts.length) { projetes.push(null); continue; }
    const anneaux = [];
    for (const ext of exts) {
      const pts = [];
      let ok = true;
      for (const [lo, la] of ext) {
        const q = versConiqueConforme(la, lo, dep);
        if (!q) { ok = false; break; }
        if (zone === null) zone = q.zone;
        if (q.zone !== zone) return null;      // unité à cheval sur deux zones
        pts.push([q.X, q.Y]);
        if (q.X < minX) minX = q.X;
        if (q.X > maxX) maxX = q.X;
        if (q.Y < minY) minY = q.Y;
        if (q.Y > maxY) maxY = q.Y;
      }
      if (ok && pts.length >= 4) anneaux.push(pts);
    }
    projetes.push(anneaux.length ? anneaux : null);
  }
  if (projetes.filter(Boolean).length < 2) return null;
  const largeur = Math.round((maxX - minX) * 10) / 10;
  const hauteur = Math.round((maxY - minY) * 10) / 10;
  const ef = choisirEchelle(largeur, hauteur);

  const mParPixel = (/paysage/.test(ef.format) ? 0.297 : 0.210) * Number(ef.echelle) / 1700;
  // ⚠ SIMPLIFICATION PAR POLYGONE, plus jamais globale — défaut du 01/08 : le
  // budget GLOBAL de 250 sommets, hérité des liens Excel (~2 000 caractères),
  // affamait chaque contour du Dossier complet de Watten (150 parcelles → moins
  // de 2 sommets par polygone). Tout ce qui dérive des contours mourait EN
  // SILENCE : croix des cartes de situation, anneaux des vues aériennes,
  // colorisation des plans de section. Le budget est donc un TOTAL réparti sur
  // les ANNEAUX réellement émis — une parcelle en trois morceaux consomme trois
  // anneaux —, et il est réparti AU PRORATA de leurs besoins depuis le
  // 04/09/2026 : la part égale donnait le même compte à un quadrilatère et à un
  // contour dentelé de trois cents sommets. Le PLAFOND PAR ANNEAU A DISPARU :
  // c'était lui, à 40, qui bornait la fidélité d'une unité de deux parcelles
  // alors que le canal en autorise dix fois plus. Plancher de 5 conservé
  // (échantillonnage uniforme de secours si la simplification descend trop bas).
  // ⚠ CONTREPARTIE DITE, PAS TUE : sur un dossier de 150 parcelles, le prorata
  // ramène chaque contour vers une vingtaine de sommets — repères JUSTES
  // (centres exacts) et colorisation FIDÈLE au mètre, mais plus au décimètre.
  // C'est le canal postMessage qui a repoussé la limite, pas un réglage.
  const tolDepart = Math.max(0.2, mParPixel / 2);
  const tailles = [];
  projetes.forEach((anneaux) => { if (anneaux) anneaux.forEach((pts) => tailles.push(pts.length)); });

  const membre = membres.find((r) => contours.get(r)) || membres[0];
  const r = String(membre);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

  // COMPOSITION À BUDGET DONNÉ, isolée pour pouvoir être REFAITE. C'est la
  // longueur MESURÉE du lien qui décide, jamais une arithmétique de coin de
  // table : l'encodage d'URL transforme « , » en %2C et « ; » en %3B, un sommet
  // coûte donc VINGT-QUATRE caractères et non vingt, et le tableau de
  // désignation (tab) pèse une quarantaine de caractères PAR PARCELLE — sur
  // cent cinquante parcelles il fait à lui seul six mille caractères, ce
  // qu'aucun budget de sommets ne peut rattraper.
  const composer = (total, avecPoly) => {
    const qs = new URLSearchParams({
      commune: r.slice(0, 5),
      nomCommune: nomCommune || '',
      prefixe: r.slice(5, 8),
      section: r.slice(8, 10),
      parcelle: r.slice(10, 14),
      // ⚠ LA SENTINELLE 25000 NE DOIT JAMAIS FUIR DANS UNE URL — constaté le
      // 01/08 sur le Dossier complet de Watten : le sélecteur d'échelle de PAINT
      // arrivait VIDE (aucune option 25000). Le garde-fou de fin juillet
      // l'arrêtait à l'écran du panier, pas dans le lien. Au débordement, on
      // émet la meilleure échelle RÉELLE du service ; auto reste retiré, et le
      // mode « plans par section » de PAINT recalcule de toute façon les siennes.
      echelle: ef.deborde ? '5000' : ef.echelle,
      format: ef.deborde ? 'A3|paysage' : ef.format,
      couleur: '#A01040',
      ...(motif ? { motif } : {}),
      x: cx.toFixed(1),
      y: cy.toFixed(1),
      pt: `${cx.toFixed(1)},${cy.toFixed(1)}`,
      crs: `CC${zone}`,
      dim: `${largeur}x${hauteur}`,
    });
    if (avecPoly) {
      const parts = repartirBudget(tailles, total);
      // ⚠ reduireAnneau REFERME l'anneau. L'ancien rééchantillonnage de secours
      // s'arrêtait au dernier sommet échantillonné sans revenir au premier : le
      // tour restait OUVERT et PAINT le fermait par une corde, laissant un lobe
      // blanc.
      // ⚠ `k` avance dans le MÊME ORDRE que la construction de `tailles` : c'est
      // ce qui apparie chaque anneau à sa part. Ne pas réordonner l'un sans
      // l'autre.
      let k = 0;
      const reduits = projetes.map((anneaux) => (anneaux
        ? anneaux.map((pts) => reduireAnneau(pts, parts[k++], tolDepart)).filter(Boolean)
        : null));
      qs.set('poly', reduits.map((anneaux) => (anneaux ? blocPoly(anneaux) : '')).join('|'));
    }
    if (!ef.deborde) qs.set('auto', '1');

    const rangs = [];
    let somme = 0;
    membres.forEach((ref) => {
      const sn = sectionEtNumero(ref);
      if (!sn) return;
      const m2 = Number(parParcelle.get(ref)) || 0;
      somme += m2;
      rangs.push(`${sn.section},${sn.numero},${m2 > 0 ? contenanceNotariale(m2) : ''},${adresseM1(adressePar && adressePar.get ? adressePar.get(ref) : '')}`);
    });
    if (rangs.length) {
      qs.set('tab', rangs.join(';'));
      if (somme > 0) qs.set('total', contenanceNotariale(somme));
    }
    return `${PAINT_URL}/?${qs.toString()}`;
  };

  // AJUSTEMENT AU CANAL. On compose au budget demandé, puis on RESSERRE tant que
  // le lien ne tient pas.
  // ⚠ RESSERREMENT DOUX — 15 % par palier, et non 40 %. Mesuré le 04/09 : à
  // 40 %, une unité de six parcelles dont le lien pesait 1 896 caractères pour
  // un plafond de 1 900 retombait d'un coup de neuf sommets par parcelle à
  // cinq. Un palier fin coûte quelques compositions de plus — quelques
  // microsecondes — et rend un tracé au ras du plafond.
  // Le plancher est 5 sommets par anneau : en dessous, repartirBudget ne sait
  // plus rétrécir, la boucle tournerait à vide.
  let total = Math.max(PLANCHER_SOMMETS, canal.sommets);
  let url = composer(total, true);
  if (canal.cars > 0) {
    const minimum = PLANCHER_SOMMETS * Math.max(1, tailles.length);
    let garde = 0;
    while (url.length > canal.cars && total > minimum && garde < 40) {
      total = Math.max(minimum, Math.floor(total * 0.85) - 1);
      url = composer(total, true);
      garde += 1;
    }
    // DERNIER RECOURS. Le tableau de désignation à lui seul peut dépasser le
    // canal — quarante caractères par parcelle, six mille sur cent cinquante —
    // et alors aucun budget de sommets ne sauve le lien. Plutôt qu'une URL
    // refusée par Vercel (URI_TOO_LONG, écran d'erreur au clic), on émet selon
    // le canal : l'extrait brut à l'écran, rien du tout dans un classeur.
    if (url.length > canal.cars) url = canal.sansPoly ? composer(0, false) : null;
  }
  return url;
};

// ----------------------------------------------------------------------
// APERÇU D'UNE SÉLECTION MANUELLE — « plan à la carte »
// Mesure l'emprise réelle de l'union des parcelles cochées et en déduit
// l'échelle et le format, AVANT de générer quoi que ce soit. C'est ce qui permet
// à l'utilisateur de voir tout de suite qu'il déborde, plutôt que de découvrir un
// plan illisible après coup.
// Trois réserves sont remontées telles quelles, jamais masquées :
//  — les parcelles SANS CONTOUR, qui ne pourront pas être coloriées ;
//  — la sélection à cheval sur DEUX ZONES coniques conformes, que lienPaintUnite
//    refuse (elle rendrait null), cas des communes en limite de zone ;
//  — le DÉBORDEMENT au-delà du 1/5000, plafond de la liste du service.
// ----------------------------------------------------------------------
const mesurerSelection = (refs, contours) => {
  if (!contours || !refs || !refs.length) return null;
  let zone = null, horsZone = false, sansContour = 0;
  const dep = departementDe(refs[0]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  // Plus petite dimension de CHAQUE parcelle, pour dépister celles qui seront
  // invisibles à l'échelle retenue (voir plus bas).
  const cotes = [];
  for (const r of refs) {
    const g = contours.get(r);
    const anneaux = g ? anneauxDe(g) : [];
    if (!anneaux.length) { sansContour++; continue; }
    const ext = anneaux.reduce((m, a) => (a.length > m.length ? a : m));
    let ax = Infinity, bx = -Infinity, ay = Infinity, by = -Infinity;
    for (const [lo, la] of ext) {
      const q = versConiqueConforme(la, lo, dep);
      if (!q) { horsZone = true; continue; }
      if (zone === null) zone = q.zone;
      else if (q.zone !== zone) horsZone = true;
      if (q.X < minX) minX = q.X;
      if (q.X > maxX) maxX = q.X;
      if (q.Y < minY) minY = q.Y;
      if (q.Y > maxY) maxY = q.Y;
      if (q.X < ax) ax = q.X;
      if (q.X > bx) bx = q.X;
      if (q.Y < ay) ay = q.Y;
      if (q.Y > by) by = q.Y;
    }
    // La PLUS PETITE dimension, et non le côté d'un carré équivalent : une
    // lanière de 40 m² fait peut-être 40 × 1 m, et c'est le mètre qui décide de
    // sa visibilité. Le carré équivalent en donnerait six, et rassurerait à tort.
    if (isFinite(ax)) cotes.push({ ref: r, cote: Math.min(bx - ax, by - ay) });
  }
  if (!isFinite(minX)) return { mesurable: false, sansContour, horsZone, zone };
  const largeur = Math.round((maxX - minX) * 10) / 10;
  const hauteur = Math.round((maxY - minY) * 10) / 10;
  const ef = choisirEchelle(largeur, hauteur);
  // PARCELLES INVISIBLES À L'ÉCHELLE RETENUE. Une parcelle de 10 ca mesure
  // environ 3 m de côté ; au 1/2500 cela fait 1,2 mm sur le papier, invisible
  // même coloriée. Elle figurera pourtant au tableau d'annotation, ce qui rend
  // la pièce difficile à lire pour son destinataire. Seuil retenu : 2 mm, en
  // deçà desquels un aplat de couleur ne se distingue plus du trait de limite.
  // On AVERTIT sans bloquer : c'est un jugement de lisibilité, qui appartient au
  // rédacteur de l'acte, non une erreur.
  // ⚠ EN CAS DE DÉBORDEMENT, ON NE DÉPISTE RIEN. choisirEchelle rend alors la
  // SENTINELLE 25000, qui n'est pas une échelle du service : une demande à
  // 1/25000 est silencieusement servie à 1/1000. Calculer des millimètres
  // dessus produirait des tailles cinq fois trop petites et signalerait des
  // parcelles qui, à l'échelle réellement retenue après scission, tiendraient
  // largement au-dessus du seuil. Constaté le 29/07/2026 sur Saint-Omer : ZH 186
  // annoncée à 0,4 mm alors qu'elle en fait 2,0 au 1/5000. L'utilisateur doit
  // d'abord scinder ; le dépistage reprendra sur une échelle vraie.
  const SEUIL_MM = 2;
  const minuscules = ef.deborde ? [] : cotes
    .filter((c) => c.cote / Number(ef.echelle) * 1000 < SEUIL_MM)
    .map((c) => ({ ...c, mm: c.cote / Number(ef.echelle) * 1000 }));
  return { mesurable: true, largeur, hauteur, sansContour, horsZone, zone, minuscules, seuilMm: SEUIL_MM, ...ef };
};

// ----------------------------------------------------------------------
// REGROUPEMENT COMMUNE → SECTION pour le sélecteur du plan à la carte.
// Porte sur les parcelles DISTINCTES du relevé filtré par titre de droit, et
// JAMAIS sur le filtre de lecture : celui-ci ne touche ni les agrégats, ni la
// carte, ni les livrables, faute de quoi un filtre de confort fausserait un plan
// de dossier.
// La COMMUNE est verrouillante — le service ne sert qu'une emprise, donc un plan
// ne peut porter que sur une commune. La SECTION ne l'est pas : ce n'est qu'un
// accordéon de navigation, parce qu'une unité foncière enjambe volontiers une
// limite de section, qui suit souvent une voie ou un cours d'eau.
// ----------------------------------------------------------------------
const grouperPourCarte = (liste) => {
  const communes = new Map();
  for (const o of liste || []) {
    const r = String(o.codeParcelle || '');
    if (r.length !== 14) continue;
    const insee = r.slice(0, 5);
    let c = communes.get(insee);
    if (!c) {
      c = { insee, nom: o.commune || insee, departement: o.departement || '', vues: new Set(), sections: new Map(), nb: 0, surface: 0 };
      communes.set(insee, c);
    }
    if (c.vues.has(r)) continue;
    c.vues.add(r);
    const m2 = Number(o.contenance) || 0;
    c.nb += 1;
    // Une ASSIETTE de copropriété (la société n'y détient que des lots) compte
    // comme parcelle à dessiner, pas comme surface détenue (v11 § 5).
    c.surface += o._assiette ? 0 : m2;
    const sn = sectionEtNumero(r);
    const cle = sn ? sn.section : '—';
    let s = c.sections.get(cle);
    if (!s) { s = { cle, lignes: [], surface: 0 }; c.sections.set(cle, s); }
    s.lignes.push({ ref: r, numero: sn ? sn.numero : '', m2, adresse: o.adresse || '', assiette: !!o._assiette });
    s.surface += o._assiette ? 0 : m2;
  }
  for (const c of communes.values()) {
    c.sectionsTriees = [...c.sections.values()]
      .map((s) => ({ ...s, lignes: s.lignes.sort((a, b) => (Number(a.numero) || 0) - (Number(b.numero) || 0) || a.ref.localeCompare(b.ref)) }))
      // Sections par ORDRE ALPHABÉTIQUE (préfixe puis section) — décision JFD du
      // 29/09/2026, même motif que pour les communes : on cherche une section
      // par son nom, pas par son effectif. Tri « naturel » : 0A avant AB, 9 avant 10.
      .sort((a, b) => a.cle.localeCompare(b.cle, 'fr', { numeric: true, sensitivity: 'base' }));
  }
  // Communes par ORDRE ALPHABÉTIQUE — décision JFD du 29/09/2026 : le tri par
  // nombre de parcelles « n'a pas de sens » pour retrouver une commune. Le code
  // INSEE départage les homonymes.
  return [...communes.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || String(a.insee).localeCompare(String(b.insee)));
};

const lienPaintColorise = (codeParcelle, nomCommune, geom, annotations, motif = null) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return null;
  const qs = new URLSearchParams({
    commune: r.slice(0, 5),
    nomCommune: nomCommune || '',
    prefixe: r.slice(5, 8),
    section: r.slice(8, 10),
    parcelle: r.slice(10, 14),
    // Valeurs par défaut, remplacées plus bas dès que les dimensions de la
    // parcelle sont connues (voir choisirEchelle).
    echelle: '1000',
    format: 'A4|portrait',
    // Carmin profond, et non l'orange : sur l'extrait cadastral le bâti est
    // lui-même figuré en orange, ce qui rendrait la parcelle retenue
    // indistinguable des constructions. Teinte choisie par mesure de l'écart au
    // pêche du bâti composé à 45 % d'opacité — le rouge doux de la palette, lui,
    // tombe dans la zone de confusion. Détail dans le code de PAINT.
    couleur: '#A01040',
    auto: '1',
  });
  // Parcelle à LOCAUX SEULS : hachures carmin et violet (voir lienPaintUnite).
  if (motif) qs.set('motif', motif);
  // Dimensions réelles de la parcelle, en mètres, quand le contour est connu :
  // PAINT en déduit la taille attendue en pixels et cesse de deviner.
  const f = descripteursForme(geom, departementDe(r));
  if (f) {
    const ef = choisirEchelle(f.largeur, f.hauteur);
    qs.set('echelle', ef.echelle);
    qs.set('format', ef.format);
    // Parcelle plus grande que ce qu'un extrait peut montrer : on retire le
    // déclenchement automatique. Colorier une parcelle dont les limites sortent
    // du cadre n'aurait pas de sens — le remplissage s'arrêterait au bord de la
    // carte, donnant une emprise fausse sur une pièce de dossier.
    if (ef.deborde) qs.delete('auto');
    qs.set('dim', `${f.largeur}x${f.hauteur}`);
    qs.set('surface', String(f.aire));
    qs.set('remplissage', String(f.remplissage));
    // Point intérieur en coordonnées projetées : PAINT le confronte au
    // géoréférencement qu'il lit en marge de l'extrait, et sait alors
    // exactement où amorcer le remplissage.
    if (f.cc) {
      qs.set('pt', `${f.cc.X.toFixed(1)},${f.cc.Y.toFixed(1)}`);
      qs.set('crs', `CC${f.cc.zone}`);
      // Contour projeté : PAINT peint le polygone plutôt que de le tracer par
      // remplissage, ce qui le rend insensible aux traits de limite interrompus.
      if (f.poly) {
        qs.set('poly', blocPoly(f.polys || [f.poly]));
      }
    }
  }
  // Annotations à porter sous le titre de l'extrait, séparées par une barre.
  if (annotations && annotations.length) {
    qs.set('annot', annotations.filter(Boolean).join('|'));
  }
  return `${PAINT_URL}/?${qs.toString()}`;
};

// Variante annotée : mêmes traitements, plus un TABLEAU porté sous le titre de
// l'extrait — une ligne par parcelle avec section, numéro et contenance, et une
// ligne de total quand il y en a plusieurs.
// Signature prévue pour les UNITÉS FONCIÈRES : elle accepte déjà une liste de
// parcelles, même si l'interface n'en passe qu'une pour l'instant.
const lienPaintAnnote = (codeParcelle, nomCommune, geom, contenance, autres, adresse) => {
  const liste = (autres && autres.length ? autres
    : [{ codeParcelle, contenance }]).filter((o) => o && o.codeParcelle);
  const rangs = [];
  let somme = 0;
  liste.forEach((o) => {
    const sn = sectionEtNumero(o.codeParcelle);
    if (!sn) return;
    const m2 = Number(o.contenance) || 0;
    somme += m2;
    // 4e champ : le LIEUDIT en langage d'acte. Vide s'il est inconnu — PAINT
    // supprime alors la colonne au lieu de l'imprimer creuse.
    rangs.push(`${sn.section},${sn.numero},${m2 > 0 ? contenanceNotariale(m2) : ''},${adresseM1(o.adresse || adresse || '')}`);
  });
  if (!rangs.length) return lienPaintColorise(codeParcelle, nomCommune, geom);
  const sup = new URLSearchParams();
  sup.set('tab', rangs.join(';'));
  // Pas de ligne de total pour une parcelle seule : elle ferait doublon.
  if (rangs.length > 1 && somme > 0) sup.set('total', contenanceNotariale(somme));
  const base = lienPaintColorise(codeParcelle, nomCommune, geom);
  return base + '&' + sup.toString();
};

// ----------------------------------------------------------------------
// VUE AÉRIENNE IGN — pièce ILLUSTRATIVE, via PAINT (31/07/2026)
// REMPLACE le lien Google Maps satellite, décision JFD du 31/07/2026. Les deux
// ne faisaient pas le même métier : Google sert à REGARDER, et son imagerie
// n'est pas reproductible dans un livrable — ses conditions d'utilisation
// l'interdisent. L'ortho IGN est en licence ouverte, donc annexable à un acte,
// et PAINT en fait une pièce annotée et exportable.
//
// GÉORÉFÉRENCEMENT ANALYTIQUE côté PAINT : il commande l'image au WMS, donc il
// connaît la bbox et n'a RIEN à lire — ni étiquette, ni OCR. Voir l'addendum
// PAINT v3 du 31/07/2026.
//
// ⚠ PAS DE ROTATION sur ce lien, pour la raison du § 5 de l'addendum v4 : le
// repère est calculé dans le repère de la page non tournée.
//
// ⚠ REPLI SUR GOOGLE QUAND LE CONTOUR MANQUE. Cette fonction rend null sans
// contour : les 2,7 % de parcelles sans contour garderaient sinon aucune vue du
// ciel, alors que le lien Google ne demande que des coordonnées. Le remplacement
// est donc total sur les 97,3 % où l'on sait faire mieux, et nul ailleurs.
const lienVueAerienne = (codeParcelle, nomCommune, geom, contenance, autres, adresse) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return null;
  const f = descripteursForme(geom, departementDe(r));
  if (!f || !f.cc || !f.poly) return null;      // sans contour : repli appelant
  const qs = new URLSearchParams({
    commune: r.slice(0, 5),
    nomCommune: nomCommune || '',
    prefixe: r.slice(5, 8),
    section: r.slice(8, 10),
    parcelle: r.slice(10, 14),
    fond: 'ortho',
    trace: 'rond',        // repère qui DÉSIGNE sans délimiter
    // CADRAGE DE CONTEXTE (×3 le repère), décision JFD du 31/07/2026 après
    // comparaison à l'écran de trois cadrages. Arbitrage chiffré : lisibilité du
    // repère et finesse d'impression tirent en sens OPPOSÉ. En demi-page, ×3
    // laisse un repère à 33 % de la largeur pour 180 dpi réels ; le cadrage
    // cadastral donnait 276 dpi mais un repère à 22 %, jugé trop discret.
    // ⚠ Si l'image devait passer en PLEINE LARGEUR A4, ×3 tomberait à 83 dpi et
    // il faudrait repasser à 'plan' — la largeur d'insertion commande le choix.
    cadre: 'contexte',
    couleur: '#A01040',
    auto: '1',
  });
  qs.set('pt', `${f.cc.X.toFixed(1)},${f.cc.Y.toFixed(1)}`);
  qs.set('poly', blocPoly(f.polys || [f.poly]));
  // EMPRISE AU SOL DU CADRE DU PLAN CADASTRAL, en mètres. C'est ELLE qui rend les
  // deux pièces superposables : PAINT connaît le format et l'échelle, mais pas
  // les dimensions utiles du cadre à l'intérieur de la page — CARTES les porte en
  // millimètres, et l'échelle les convertit. Sans ce paramètre, PAINT retombe sur
  // un cadrage serré EN L'ANNONÇANT, plutôt que de livrer une pièce faussement
  // superposable.
  // emp reste ÉMIS bien qu'inutilisé par le cadrage de contexte : il suffit alors
  // de remplacer 'contexte' par 'plan' dans l'URL pour obtenir la pièce
  // superposable au plan cadastral, sans rien recalculer. Coût nul, option
  // conservée. Si la parcelle déborde du plus grand format, il n'existe aucun
  // cadre cadastral cohérent à reprendre et emp est simplement absent.
  const ef = choisirEchelle(f.largeur, f.hauteur);
  const c = CARTES[ef.format];
  if (c && !ef.deborde) {
    const e = Number(ef.echelle);
    qs.set('emp', `${(c.l * e / 1000).toFixed(1)}x${(c.h * e / 1000).toFixed(1)}`);
  }
  // Tableau d'annotation, même convention que lienPaintAnnote.
  const liste = (autres && autres.length ? autres
    : [{ codeParcelle, contenance }]).filter((o) => o && o.codeParcelle);
  const rangs = [];
  let somme = 0;
  liste.forEach((o) => {
    const sn = sectionEtNumero(o.codeParcelle);
    if (!sn) return;
    const m2 = Number(o.contenance) || 0;
    somme += m2;
    // 4e champ : le LIEUDIT en langage d'acte. Vide s'il est inconnu — PAINT
    // supprime alors la colonne au lieu de l'imprimer creuse.
    rangs.push(`${sn.section},${sn.numero},${m2 > 0 ? contenanceNotariale(m2) : ''},${adresseM1(o.adresse || adresse || '')}`);
  });
  if (rangs.length) {
    qs.set('tab', rangs.join(';'));
    if (rangs.length > 1 && somme > 0) qs.set('total', contenanceNotariale(somme));
  }
  return `${PAINT_URL}/?${qs.toString()}`;
};

// DOCUMENT À DEUX PAGES — plan cadastral colorié et annoté, puis vue aérienne.
// Demandé par JFD le 31/07/2026. C'est le lien « Annoté » PLUS doc=1 : rien de
// nouveau à calculer, les paramètres de la vue aérienne (poly, pt, tab) sont déjà
// tous portés par ce lien, et PAINT retient ses propres défauts pour le reste.
//
// ⚠ CE LIEN N'EXPORTE RIEN. Il ouvre PAINT sur le plan cadastral et y révèle un
// bouton « Document 2 pages ». L'export reste donc sous l'œil de l'utilisateur,
// et ce n'est pas une timidité : la colorisation cadastrale est semi-automatique
// par conception — OCR des numéros, filtre de vraisemblance, repli manuel — alors
// que la vue aérienne est déterministe. Un export lancé sans regard livrerait
// parfois un document dont la PREMIÈRE page est mal coloriée, au dossier.
/* ⚠ PLAFOND DE LOTS DANS L'URL — 400, et non 40 comme dans la première version.
   Les 40 initiaux étaient une limite TECHNIQUE DÉGUISÉE EN LIMITE ÉDITORIALE,
   ce qui était un mauvais raisonnement : PAINT lit location.search côté
   navigateur, sans serveur intermédiaire, donc on tient sans peine 7 000
   caractères, soit environ 400 lots à quatorze caractères encodés chacun.
   PAINT pagine désormais sur autant de pages de continuation qu'il faut
   (décision JFD du 31/07), donc le plafond ne borne plus l'affichage, seulement
   le transport. Au-delà, seule la synthèse « n bâtiments, m lots » est émise.
   ⚠ Un portefeuille réel peut dépasser largement : 15 451 locaux sur le cas de
   contrôle LOGIS METROPOLE. Le plafond n'est donc pas théorique.
   ⚠ AUCUNE SUPERFICIE : le volet bâti IDENTIFIE les locaux (bâtiment, entrée,
   niveau, porte), il ne les MESURE pas. Ne pas chercher de surface bâtie. */
// Ramené de 400 à 300 le 01/08 : chaque rang porte désormais aussi la section et
// le numéro, soit environ 24 caractères encodés au lieu de 14. 300 rangs font
// ~7 200 caractères, ce qui laisse de la marge dans une URL.
const LOTS_MAX_URL = 300;
const suffixeBati = (refs, batiPar) => {
  if (!batiPar || !refs || !refs.length) return '';
  const bats = new Set();
  let lots = [];
  // ⚠ CHAQUE LOT PORTE SA PARCELLE. Sans section ni numéro, la grille des locaux
  // d'un document multi-parcelles est AMBIGUË : le lecteur ne peut rattacher
  // aucun lot à son fonds. Défaut relevé par JFD le 01/08.
  refs.forEach((r) => {
    const e = batiPar.get(r);
    if (!e) return;
    const sn = sectionEtNumero(r);
    // ⚠ LE BÂTIMENT EST UN CODE RELATIF À SA PARCELLE — correctif du 03/09/2026.
    // « A » sur AI 576 et « A » sur 248 AB 617 sont DEUX bâtiments distincts.
    // L'ensemble de simples lettres les confondait : DUNKERQUE annonçait
    // « 17 bâtiments » (les lettres A à Q) pour 27 bâtiments réels.
    e.bats.forEach((b) => bats.add(r + '|' + b));
    e.lots.forEach((t) => lots.push([
      sn ? sn.section : '', sn ? sn.numero : '', t[0], t[1], t[2], t[3]]));
  });
  if (!lots.length) return '';
  const q = new URLSearchParams();
  // Un local sans code bâtiment appartient tout de même à un bâtiment : on ne
  // veut pas imprimer « 0 bâtiment, 15 lots ».
  q.set('bati', `${Math.max(1, bats.size)},${lots.length}`);
  if (lots.length <= LOTS_MAX_URL) {
    q.set('lots', lots.map((t) => t
      .map((c) => String(c == null ? '' : c).replace(/[;,]/g, ' ').trim())
      .join(',')).join(';'));
  }
  return '&' + q.toString();
};

/* PARAMÈTRES PAR PARCELLE, pour l'extrait cadastral BRUT de chaque page.
   ⚠ INDISPENSABLE : sans échelle ni format propres, PAINT sortirait chaque
   extrait à l'échelle de l'ENSEMBLE, où une petite parcelle est illisible.
   Format d'un rang : prefixe,section,parcelle,echelle,format — le « | » du format
   ne gêne pas, on découpe sur la virgule.
   ⚠ PAS DE « dim » : l'extrait est BRUT, sans colorisation, donc PAINT n'a besoin
   ni de dimension attendue ni de géoréférencement. C'est ce qui rend cette page
   possible sans toucher à la chaîne OCR. */
const suffixePP = (refs, contoursMap) => {
  const rangs = [];
  (refs || []).forEach((r) => {
    const c = String(r || '');
    if (c.length !== 14) return;
    const f = descripteursForme(contoursMap && contoursMap.get ? contoursMap.get(r) : null, departementDe(c));
    const ef = f ? choisirEchelle(f.largeur, f.hauteur) : null;
    rangs.push([c.slice(5, 8), c.slice(8, 10), c.slice(10, 14),
                ef ? ef.echelle : '', ef ? ef.format : ''].join(','));
  });
  return rangs.length ? '&' + new URLSearchParams({ pp: rangs.join(';') }).toString() : '';
};

const lienDocument = (codeParcelle, nomCommune, geom, contenance, autres, adresse, batiPar, contoursMap) => {
  const base = lienPaintAnnote(codeParcelle, nomCommune, geom, contenance, autres, adresse);
  if (!base) return null;
  const refs = (autres && autres.length) ? autres.map((o) => o.codeParcelle) : [codeParcelle];
  return `${base}&doc=1${suffixeBati(refs, batiPar)}${suffixePP(refs, contoursMap)}`;
};

// EXTRAIT DGFiP — le PDF brut, pièce autonome à joindre à un dossier.
// Il ne passe par aucun traitement d'image : c'est donc le seul des trois liens
// qui puisse porter une ROTATION de la zone d'impression sans risque (voir la
// réserve au paragraphe sur la rotation). Quand le contour est connu, l'échelle,
// le format ET l'angle sont choisis ensemble ; à défaut on retombe sur l'A4
// portrait au 1/1000 d'origine.
const lienExtraitCadastral = (codeParcelle, geom) => {
  const r = String(codeParcelle || '');
  if (r.length !== 14) return null;
  const qs = new URLSearchParams({
    commune: r.slice(0, 5),
    prefixe: r.slice(5, 8),
    section: r.slice(8, 10),
    parcelle: r.slice(10, 14),
    echelle: '1000',
    taille: 'A4',
  });
  const o = orientationDe(descripteursForme(geom, departementDe(r)));
  if (o && o.ef && !o.ef.deborde) {
    const [taille, sens] = o.ef.format.split('|');
    qs.set('echelle', o.ef.echelle);
    qs.set('taille', taille);
    // api/extrait.js n'attend « paysage » qu'en minuscules, et retombe sur le
    // portrait pour toute autre valeur.
    if (sens === 'paysage') qs.set('orientation', 'paysage');
    if (o.rotation) qs.set('rotation', String(o.rotation));
  }
  return `${PAINT_URL}/api/extrait?${qs.toString()}`;
};

// Formatage des nombres pour le PDF (espace simple compatible avec les polices PDF)
const formatNumberForPdf = (n) => {
  if (n === null || n === undefined || n === '') return '';
  return Math.round(Number(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};

const FidalLogo = () => (
  <div className="flex-shrink-0">
    <img src="/logo-fidal.png" alt="FIDAL Notaires" style={{ height: '105px', width: 'auto', display: 'block' }} />
  </div>
);

const buildSatelliteLink = (coords) => {
  if (!coords) return null;
  const [lat, lng] = coords.split(',').map(s => s.trim());
  if (!lat || !lng) return null;
  return `https://www.google.com/maps/@${lat},${lng},19z/data=!3m1!1e3`;
};

const parseCoords = (coords) => {
  if (!coords) return null;
  const [lat, lng] = coords.split(',').map(s => parseFloat(s.trim()));
  if (isNaN(lat) || isNaN(lng)) return null;
  return [lat, lng];
};

// Surface : sommer sur les PARCELLES DISTINCTES, jamais sur les lignes. Une
// parcelle figure autant de fois qu'elle a de titulaires de droits
// (propriétaire, gérant, syndic, usufruitier...) ; sommer les lignes la compte
// plusieurs fois. Écart mesuré au niveau national : +41 %.
// Fonction déclarée hors du composant : hissée, donc utilisable avant sa
// position dans le fichier, et pure, donc sans raison d'être recréée à chaque
// rendu.
// ----------------------------------------------------------------------
// RECHERCHE ET TRI DES TABLEAUX
// Un relevé de quinze mille lots sans filtre ni tri est inexploitable : on
// cherche « la parcelle de la rue Jean-Jaurès » ou « les plus grandes
// surfaces », pas la ligne numéro 8 412.
// ----------------------------------------------------------------------
const normTexte = (v) => String(v ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Tous les mots saisis doivent être présents, dans n'importe quel ordre et
// n'importe quelle colonne : « jaures anstaing » trouve la ligne.
function filtrerTexte(liste, q, champs) {
  const t = normTexte(q).trim();
  if (!t) return liste;
  const mots = t.split(/\s+/);
  return liste.filter((o) => {
    const blob = champs.map((c) => normTexte(o[c])).join(' ');
    return mots.every((m) => blob.includes(m));
  });
}

function trierListe(liste, tri) {
  if (!tri || !tri.champ) return liste;
  const sens = tri.sens === 'desc' ? -1 : 1;
  return [...liste].sort((a, b) => {
    const va = a[tri.champ], vb = b[tri.champ];
    const na = Number(va), nb = Number(vb);
    if (Number.isFinite(na) && Number.isFinite(nb)) return sens * (na - nb);
    return sens * String(va ?? '').localeCompare(String(vb ?? ''), 'fr', { numeric: true });
  });
}

// En-tête cliquable : premier clic croissant, deuxième décroissant.
function EnTete({ label, champ, tri, onTri, align = 'text-left' }) {
  const actif = tri.champ === champ;
  return (
    <th className={`px-4 py-3 ${align} text-xs font-semibold uppercase select-none ${champ ? 'cursor-pointer hover:text-blue-900' : ''} ${actif ? 'text-blue-900' : 'text-stone-600'}`}
      onClick={champ ? () => onTri({ champ, sens: actif && tri.sens === 'asc' ? 'desc' : 'asc' }) : undefined}>
      {label}{actif ? (tri.sens === 'asc' ? ' ▲' : ' ▼') : ''}
    </th>
  );
}

// ----------------------------------------------------------------------
// UNITÉS FONCIÈRES
// Au sens de la jurisprudence administrative, l'unité foncière est l'îlot de
// propriété D'UN SEUL TENANT appartenant au même propriétaire. Deux exigences en
// découlent : une LIMITE COMMUNE, et non un simple contact par un angle ; et une
// identité de propriétaire.
//
// MÉTHODE. Dans le plan cadastral informatisé, deux parcelles mitoyennes
// partagent des sommets IDENTIQUES. On indexe donc tous les sommets, et deux
// parcelles partageant au moins DEUX sommets ont une limite commune — un seul
// sommet n'étant qu'un contact par un angle, qui ne fait pas l'unité foncière.
// Le regroupement se fait ensuite par union-find. Coût mesuré : 80 ms pour
// 1 636 parcelles, sans comparaison de paires puisque l'index de sommets donne
// directement les candidats.
//
// ⚠ LIMITE À ANNONCER DANS TOUT LIVRABLE. REDPAR ne voit que les parcelles de la
// société interrogée. Une parcelle voisine appartenant au même propriétaire mais
// détenue sous un autre SIREN, ou par une personne physique, sera manquée.
// L'unité calculée est donc l'unité AU SEIN DU PORTEFEUILLE, ce qui est déjà très
// utile mais n'est pas tout à fait la notion juridique.
// ----------------------------------------------------------------------
const CLE_SOMMET = 1e7;   // arrondi à 1e-7 degré, environ un centimètre
const cleSommet = ([lo, la]) =>
  Math.round(lo * CLE_SOMMET) + ':' + Math.round(la * CLE_SOMMET);

const anneauxDe = (geom) => {
  if (!geom) return [];
  if (geom.type === 'Polygon') return geom.coordinates;
  if (geom.type === 'MultiPolygon') return geom.coordinates.flat();
  return [];
};

const calculerUnites = (liste, contours) => {
  const refs = [...new Set(liste.map((o) => o.codeParcelle).filter(Boolean))];
  if (!contours || !contours.size || !refs.length) return null;

  const parSommet = new Map();
  let sansContour = 0;
  refs.forEach((ref) => {
    const g = contours.get(ref);
    if (!g) { sansContour++; return; }
    const vus = new Set();
    anneauxDe(g).forEach((a) => a.forEach((pt) => {
      const k = cleSommet(pt);
      if (vus.has(k)) return;
      vus.add(k);
      if (!parSommet.has(k)) parSommet.set(k, []);
      parSommet.get(k).push(ref);
    }));
  });

  const paires = new Map();
  parSommet.forEach((l) => {
    if (l.length < 2) return;
    for (let i = 0; i < l.length; i++) {
      for (let j = i + 1; j < l.length; j++) {
        const k = l[i] < l[j] ? `${l[i]}|${l[j]}` : `${l[j]}|${l[i]}`;
        paires.set(k, (paires.get(k) || 0) + 1);
      }
    }
  });

  const parent = new Map(refs.map((r) => [r, r]));
  const trouver = (x) => {
    while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
    return x;
  };
  let mitoyennetes = 0;
  paires.forEach((n, k) => {
    if (n < 2) return;              // un seul sommet = contact par un angle
    mitoyennetes++;
    const [a, b] = k.split('|');
    const ra = trouver(a), rb = trouver(b);
    if (ra !== rb) parent.set(ra, rb);
  });

  // Surface par parcelle distincte, pour classer les unités.
  const surfaceRef = new Map();
  liste.forEach((o) => {
    if (o.codeParcelle && !surfaceRef.has(o.codeParcelle)) {
      surfaceRef.set(o.codeParcelle, Number(o.contenance) || 0);
    }
  });

  const parRacine = new Map();
  refs.forEach((r) => {
    const g = trouver(r);
    if (!parRacine.has(g)) parRacine.set(g, []);
    parRacine.get(g).push(r);
  });
  // Numérotées par surface décroissante : l'unité 1 est la plus vaste.
  const unites = [...parRacine.values()]
    .map((membres) => ({
      membres: membres.sort(),
      surface: membres.reduce((t, r) => t + (surfaceRef.get(r) || 0), 0),
    }))
    .sort((a, b) => b.surface - a.surface || b.membres.length - a.membres.length);

  const numero = new Map();
  unites.forEach((u, i) => u.membres.forEach((r) => numero.set(r, i + 1)));
  return {
    unites, numero, mitoyennetes, sansContour,
    groupees: unites.filter((u) => u.membres.length > 1).length,
    isolees: unites.filter((u) => u.membres.length === 1).length,
  };
};

function surfaceDistincte(liste) {
  const vues = new Set();
  let m2 = 0;
  liste.forEach((p) => {
    if (!p.codeParcelle || vues.has(p.codeParcelle)) return;
    vues.add(p.codeParcelle);
    m2 += (p.contenance || 0);
  });
  return m2;
}

// Conversion GeoJSON -> Leaflet. Les GeoJSON du cadastre sont en WGS84 avec
// l'ordre [longitude, latitude] ; Leaflet attend [latitude, longitude].
// Inverser est l'erreur classique : on se retrouve au large de la Somalie.
function anneauxLeaflet(geom) {
  if (!geom) return [];
  const inverse = (anneau) => anneau.map(([lng, lat]) => [lat, lng]);
  if (geom.type === 'Polygon') return [geom.coordinates.map(inverse)];
  if (geom.type === 'MultiPolygon') return geom.coordinates.map((p) => p.map(inverse));
  return [];
}

function ParcellesMap({ parcelles, locaux = [], contours = null, companyName }) {
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  // Plein écran. La carte reste LE MÊME noeud du DOM : on ne déplace que son
  // conteneur. Recréer la carte ferait perdre le zoom, le centrage et les
  // couches décochées, ce qui est exactement ce qu'on vient chercher en
  // agrandissant.
  const [plein, setPlein] = useState(false);

  useEffect(() => {
    if (!window.L || !mapRef.current) return;
    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }
    const L = window.L;
    const validParcelles = parcelles.filter(p => parseCoords(p.coordonnees));
    // Les locaux sont regroupés par parcelle : plusieurs milliers de lots sur
    // le même immeuble donneraient autant de marqueurs superposés, illisibles.
    const immeublesMap = new Map();
    locaux.forEach((l) => {
      if (!parseCoords(l.coordonnees) || !l.codeParcelle) return;
      if (!immeublesMap.has(l.codeParcelle)) immeublesMap.set(l.codeParcelle, { ...l, lots: 0 });
      immeublesMap.get(l.codeParcelle).lots += 1;
    });
    const validImmeubles = [...immeublesMap.values()];
    if (validParcelles.length === 0 && validImmeubles.length === 0) return;

    const map = L.map(mapRef.current).setView([46.5, 2.5], 6);
    mapInstanceRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(map);

    const fidalIcon = L.divIcon({
      className: 'custom-fidal-icon',
      html: '<div style="background:#1e2952;color:#fbbf24;width:24px;height:24px;border-radius:50%;border:2px solid white;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;box-shadow:0 2px 4px rgba(0,0,0,0.3)">●</div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    // Bâti en bleu canard de la charte, non bâti en navy : la distinction doit
    // être lisible sans cliquer.
    const batiIcon = L.divIcon({
      className: 'custom-bati-icon',
      html: '<div style="background:#33838B;color:#fff;width:24px;height:24px;border-radius:4px;border:2px solid white;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;box-shadow:0 2px 4px rgba(0,0,0,0.3)">■</div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    const markers = L.markerClusterGroup({
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        return L.divIcon({
          html: `<div style="background:#1e2952;color:#fbbf24;width:40px;height:40px;border-radius:50%;border:3px solid #fbbf24;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;box-shadow:0 2px 6px rgba(0,0,0,0.3)">${count}</div>`,
          className: 'custom-cluster-icon',
          iconSize: [40, 40],
        });
      },
    });

    const bounds = [];
    validParcelles.forEach((p, i) => {
      const coords = parseCoords(p.coordonnees);
      if (!coords) return;
      bounds.push(coords);
      const satLink = lienVueAerienne(p.codeParcelle, p.commune,
          contours?.get(p.codeParcelle), p.contenance, null, p.adresse)
        || buildSatelliteLink(p.coordonnees);
      const marker = L.marker(coords, { icon: fidalIcon });
      const popupContent = `
        <div style="font-family:system-ui;min-width:220px">
          <div style="font-weight:700;color:#1e2952;margin-bottom:6px;border-bottom:2px solid #fbbf24;padding-bottom:4px">Parcelle ${i + 1}</div>
          <div style="font-size:12px;color:#1e2952;margin-bottom:3px"><strong>📍 ${p.adresse || ''}</strong></div>
          <div style="font-size:12px;color:#475569;margin-bottom:3px">${p.commune || ''} (${p.departement || ''})</div>
          <div style="font-size:12px;color:#475569;margin-bottom:3px">📐 ${(p.contenance || 0).toLocaleString('fr-FR')} m² • ${p.natureCulture || ''}</div>
          <div style="font-family:monospace;font-size:10px;color:#94a3b8;margin-bottom:6px">${p.codeParcelle || ''}</div>
          ${satLink ? `<a href="${satLink}" target="_blank" rel="noreferrer" style="display:inline-block;background:#1e2952;color:#fbbf24;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:600;text-decoration:none">Vue aérienne ↗</a>` : ''}
        </div>
      `;
      marker.bindPopup(popupContent);
      markers.addLayer(marker);
    });
    map.addLayer(markers);

    // ---- Contours de parcelles ----------------------------------------------
    // Tracés par-dessus le fond, sous les marqueurs. Carmin de la charte de
    // colorisation, pour que l'écran et le plan colorié parlent la même langue.
    let groupeContours = null;
    if (contours && contours.size > 0) {
      groupeContours = L.layerGroup();
      let tracees = 0;
      parcelles.forEach((p) => {
        const geom = contours.get(p.codeParcelle);
        if (!geom) return;
        anneauxLeaflet(geom).forEach((anneaux) => {
          const poly = L.polygon(anneaux, {
            color: '#A01040', weight: 2, opacity: 0.9,
            fillColor: '#A01040', fillOpacity: 0.25,
          });
          poly.bindPopup(`
            <div style="font-family:system-ui;min-width:200px">
              <div style="font-weight:700;color:#A01040;margin-bottom:6px;border-bottom:2px solid #A01040;padding-bottom:4px">Contour cadastral</div>
              <div style="font-family:monospace;font-size:11px;color:#1e2952">${p.codeParcelle || ''}</div>
              <div style="font-size:12px;color:#475569;margin-top:3px">${p.commune || ''} — ${(p.contenance || 0).toLocaleString('fr-FR')} m²</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:3px">${p.adresse || ''}</div>
            </div>`);
          groupeContours.addLayer(poly);
          anneaux[0].forEach((pt) => bounds.push(pt));
          tracees++;
        });
      });
      if (tracees > 0) map.addLayer(groupeContours);
    }

    if (validImmeubles.length > 0) {
      const groupeBati = L.markerClusterGroup({
        chunkedLoading: true,
        iconCreateFunction: (cluster) => L.divIcon({
          html: `<div style="background:#33838B;color:#fff;width:40px;height:40px;border-radius:6px;border:3px solid #6DD5DC;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;box-shadow:0 2px 6px rgba(0,0,0,0.3)">${cluster.getChildCount()}</div>`,
          className: 'custom-cluster-bati',
          iconSize: [40, 40],
        }),
      });
      validImmeubles.forEach((im) => {
        const c = parseCoords(im.coordonnees);
        if (!c) return;
        bounds.push(c);
        const m = L.marker(c, { icon: batiIcon });
        m.bindPopup(`
          <div style="font-family:system-ui;min-width:220px">
            <div style="font-weight:700;color:#33838B;margin-bottom:6px;border-bottom:2px solid #6DD5DC;padding-bottom:4px">Immeuble bâti</div>
            <div style="font-size:12px;color:#1e2952;margin-bottom:3px"><strong>📍 ${im.adresse || ''}</strong></div>
            <div style="font-size:12px;color:#475569;margin-bottom:3px">${im.commune || ''} (${im.departement || ''})</div>
            <div style="font-size:12px;color:#475569;margin-bottom:3px">🏢 ${im.lots.toLocaleString('fr-FR')} ${im.lots > 1 ? 'locaux' : 'local'} au nom de la société</div>
            <div style="font-family:monospace;font-size:10px;color:#94a3b8">${im.codeParcelle || ''}</div>
          </div>`);
        groupeBati.addLayer(m);
      });
      map.addLayer(groupeBati);
      const couches = { 'Parcelles (non bâti)': markers, 'Immeubles (bâti)': groupeBati };
      if (groupeContours) couches['Contours cadastraux'] = groupeContours;
      L.control.layers(null, couches, { collapsed: false }).addTo(map);
    } else if (groupeContours) {
      L.control.layers(null, {
        'Parcelles (non bâti)': markers,
        'Contours cadastraux': groupeContours,
      }, { collapsed: false }).addTo(map);
    }

    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [parcelles, locaux, contours, companyName]);

  // Leaflet mesure son conteneur une seule fois, à la création. Après tout
  // changement de taille il faut le lui redire : sinon les tuiles restent
  // calées sur l'ancien cadre (bandes grises à droite et en bas, clics
  // décalés par rapport aux marqueurs). Le petit délai laisse au navigateur
  // le temps d'appliquer la nouvelle géométrie avant la mesure.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const t = setTimeout(() => map.invalidateSize({ animate: false }), 60);
    return () => clearTimeout(t);
  }, [plein]);

  // Échap pour sortir, et page figée derrière l'overlay : sans cela la molette
  // en bord de carte fait défiler le relevé sous le plein écran.
  useEffect(() => {
    if (!plein) return;
    const onKey = (e) => { if (e.key === 'Escape') setPlein(false); };
    window.addEventListener('keydown', onKey);
    const scrollAvant = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = scrollAvant;
    };
  }, [plein]);

  // Pas de bouton s'il n'y a rien à voir : sans coordonnée exploitable
  // l'effet ci-dessus sort avant de créer la carte.
  const aDesPoints = parcelles.some((p) => parseCoords(p.coordonnees))
    || locaux.some((l) => parseCoords(l.coordonnees));

  const styleConteneur = plein
    ? { position: 'fixed', inset: 0, zIndex: 3000, background: '#fff' }
    : { position: 'relative', height: '500px', width: '100%' };

  return (
    <div style={styleConteneur}>
      <div ref={mapRef} style={{ height: '100%', width: '100%' }} />
      {aDesPoints && (
        <button
          type="button"
          onClick={() => setPlein((v) => !v)}
          title={plein ? 'Quitter le plein écran (Échap)' : 'Afficher la carte en plein écran'}
          style={{
            // Sous le contrôle de zoom de Leaflet (deux boutons de 30 px plus
            // sa marge de 10 px), et sous le sélecteur de couches qui occupe
            // le coin haut droit.
            position: 'absolute', top: 84, left: 10, zIndex: 1200,
            display: 'flex', alignItems: 'center', gap: 6,
            background: '#1e2952', color: '#fbbf24',
            border: '2px solid #fff', borderRadius: 6,
            padding: '6px 10px', fontSize: 12, fontWeight: 600,
            fontFamily: 'system-ui', lineHeight: 1.2, cursor: 'pointer',
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
          }}
        >
          {plein ? '✕ Réduire' : '⤢ Plein écran'}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------
// BÉNÉFICIAIRES EFFECTIFS (09/12/2026, arbitrage JFD : relais unique dans VITIS, connexion CARNET pour REDPAR)
// REDPAR reste sans connexion ; SEUL ce bloc l'exige. La connexion passe par PLATEFORME (connexion unique), qui renvoie ici
// avec « #acces=<jeton> » ; le jeton est gardé sur le poste (dix heures). VITIS demande à CARNET si la personne a accès à
// REDPAR avant de lire le registre. Données d'accès réservé : rien dans l'export Excel ni dans le PDF.
// ------------------------------------------------------------------------
const RBE_RELAIS = 'https://vitis-pi.vercel.app/api/rne?be=';
const RBE_CLE = 'redpar.acces';
const RBE_PLATEFORME = 'https://phare-ashy.vercel.app/';
(function lireJetonRetour() {
  try {
    const m = /[#&]acces=([^&]+)/.exec(window.location.hash || '');
    if (!m) return;
    localStorage.setItem(RBE_CLE, JSON.stringify({ jeton: decodeURIComponent(m[1]), le: Date.now() }));
    window.history.replaceState(null, '', window.location.pathname + window.location.search);   // le jeton ne reste pas dans l'adresse
  } catch (e) { /* rien */ }
})();
function rbeJeton() {
  try { const g = JSON.parse(localStorage.getItem(RBE_CLE) || 'null'); const m = g && /^p\.\d+\.(\d+)\./.exec(g.jeton || ''); return m && Number(m[1]) > Date.now() ? g.jeton : ''; }
  catch (e) { return ''; }
}
function BeneficiairesEffectifs({ siren }) {
  const [etat, setEtat] = useState({ charge: false, erreur: null, d: null });
  const [jeton, setJeton] = useState(rbeJeton());
  useEffect(() => { setEtat({ charge: false, erreur: null, d: null }); }, [siren]);
  const connecter = () => {
    window.location.href = RBE_PLATEFORME + '?retour=' + encodeURIComponent(window.location.origin + window.location.pathname);
  };
  const lire = async () => {
    setEtat({ charge: true, erreur: null, d: null });
    try {
      const r = await fetch(RBE_RELAIS + encodeURIComponent(siren), { headers: { 'X-Carnet-Jeton': jeton, 'X-Fidal-Outil': 'redpar' }, cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { try { localStorage.removeItem(RBE_CLE); } catch (e) {} setJeton(''); throw new Error(d.erreur || 'connexion expirée, reconnectez-vous'); }
      if (!r.ok) throw new Error(d.erreur || ('VITIS ' + r.status));
      setEtat({ charge: false, erreur: null, d });
    } catch (e) { setEtat({ charge: false, erreur: e.message || String(e), d: null }); }
  };
  const pc = (v) => (v == null ? '—' : Number(v).toLocaleString('fr-FR') + ' %');
  const dt = (d) => (!d ? '—' : d.length === 7 ? d.slice(5, 7) + '/' + d.slice(0, 4) : d.split('-').reverse().join('/'));
  const Tableau = ({ liste }) => (
    <div className="overflow-x-auto"><table className="w-full text-xs mt-2">
      <thead><tr className="text-left text-stone-500 border-b border-stone-200">
        <th className="py-1 pr-2">Bénéficiaire</th><th className="py-1 pr-2">Mode de contrôle</th><th className="py-1 pr-2 text-right">Capital</th><th className="py-1 pr-2 text-right">Droits de vote</th>
        <th className="py-1 pr-2">Nationalité</th><th className="py-1 pr-2">Pays de résidence</th><th className="py-1 pr-2">Représentant légal</th><th className="py-1">Déclaré le</th></tr></thead>
      <tbody>{liste.map((x, i) => (
        <tr key={i} className="border-b border-stone-100 align-top">
          <td className="py-1 pr-2"><b>{[x.prenoms, x.nom].filter(Boolean).join(' ') || '—'}</b>{x.naissance && <div className="text-stone-500">né(e) en {x.naissance}</div>}</td>
          <td className="py-1 pr-2">{x.modes.length ? x.modes.map((m, j) => <div key={j}>{m}</div>) : 'non précisé'}</td>
          <td className="py-1 pr-2 text-right">{pc(x.capital_pct)}</td><td className="py-1 pr-2 text-right">{pc(x.votes_pct)}</td>
          <td className="py-1 pr-2">{x.nationalite || '—'}</td><td className="py-1 pr-2">{x.pays_residence || '—'}</td>
          <td className="py-1 pr-2">{x.representant_legal ? 'oui' : 'non'}</td>
          <td className="py-1">{dt(x.declare_le)}{x.fin_le && <div className="text-stone-500">fin le {dt(x.fin_le)}</div>}</td>
        </tr>))}</tbody></table></div>
  );
  const d = etat.d, actifs = d ? d.beneficiaires.filter((x) => x.actif) : [], anciens = d ? d.beneficiaires.filter((x) => !x.actif) : [];
  return (
    <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-sm">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-sm font-semibold text-blue-950">Bénéficiaires effectifs</div>
        {jeton
          ? <button onClick={lire} disabled={etat.charge} className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-950 text-amber-400 rounded-lg hover:bg-blue-900 disabled:opacity-50">{etat.charge && <Loader2 className="w-4 h-4 animate-spin" />}Lire au registre</button>
          : <button onClick={connecter} className="px-3 py-1.5 text-sm border border-blue-950 text-blue-950 rounded-lg hover:bg-stone-100">Se connecter par PLATEFORME</button>}
      </div>
      <p className="text-xs text-stone-500 mt-1">Accès réservé à l’étude (vigilance, lutte contre le blanchiment) : ces données ne vont ni dans l’export Excel ni dans le PDF, et ne se transmettent pas.{!jeton && ' La lecture demande votre connexion personnelle (initiales et mot de passe de PLATEFORME) ; au retour, relancez la recherche de la société.'}</p>
      {etat.erreur && <div className="text-xs text-red-700 mt-2">Bénéficiaires effectifs indisponibles : {etat.erreur}</div>}
      {d && (<div className="mt-2 text-xs">
        <div>{actifs.length} bénéficiaire(s) effectif(s) actif(s), registre interrogé le {new Date(d.interroge_le).toLocaleString('fr-FR')}.
          {d.nombre_actifs_annonce != null && d.nombre_actifs_annonce !== actifs.length && <b> Le registre en annonce {d.nombre_actifs_annonce} : vérifier sur data.inpi.fr.</b>}</div>
        {actifs.length ? <Tableau liste={actifs} /> : <div className="text-stone-500 mt-1">{d.fiches_lues ? 'Aucun bénéficiaire effectif actif dans la déclaration.' : 'Aucune déclaration de bénéficiaires effectifs au registre.'}</div>}
        {anciens.length > 0 && <details className="mt-2"><summary className="cursor-pointer">Déclarations antérieures ({anciens.length})</summary><Tableau liste={anciens} /></details>}
        <div className="text-stone-500 mt-2">{d.source}. Déclaration de la société, non contrôlée sur le fond : la confronter aux statuts et au registre des mouvements de titres.</div>
      </div>)}
    </div>
  );
}

export default function App() {
  const [step, setStep] = useState(1);
  /* 13/12/2026 — FIDAL Test : nom d'exemple reçu du lanceur (?essai={"societe":"…"}) ; rien n'est lancé à la place de l'utilisateur */
  const [companyName, setCompanyName] = useState(() => {
    try { const v = JSON.parse(new URLSearchParams(window.location.search).get('essai') || 'null'); return (v && typeof v.societe === 'string') ? v.societe.slice(0, 200) : ''; } catch (e) { return ''; }
  });
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [pappersResults, setPappersResults] = useState([]);
  const [selectedCompany, setSelectedCompany] = useState(null);
  // Étape 2 : une fois la société choisie, les autres se replient (comme dans VITIS) — demande JFD du 03/12/2026.
  const [autresSocietesOuvertes, setAutresSocietesOuvertes] = useState(false);
  const [pappersLoading, setPappersLoading] = useState(false);
  const [pappersError, setPappersError] = useState(null);
  const [parcellesLoading, setParcellesLoading] = useState(false);
  const [parcellesError, setParcellesError] = useState(null);
  const [parcellesBrutes, setParcellesBrutes] = useState([]);
  const [totalParcelles, setTotalParcelles] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [locauxBruts, setLocauxBruts] = useState([]);
  const [totalLocaux, setTotalLocaux] = useState(0);
  const [locauxLoading, setLocauxLoading] = useState(false);
  const [locauxError, setLocauxError] = useState(null);
  const [locauxTronque, setLocauxTronque] = useState(false);
  // 13/12/2026 (JFD) — FIDAL Test : erreurs notées au journal. Chaque erreur affichée (recherche de la société,
  // parcelles, locaux) est signalée à FIDAL Test par window.signalerErreurTest (défini dans index.html).
  useEffect(() => {
    [pappersError, parcellesError, locauxError].forEach((m) => { if (m && window.signalerErreurTest) window.signalerErreurTest(m); });
  }, [pappersError, parcellesError, locauxError]);
  const [geoStatus, setGeoStatus] = useState(null);
  // Millésime annoncé par le backend, jamais codé en dur côté interface.
  const [millesime, setMillesime] = useState('2025');
  // Le millésime doit aussi être lisible DANS geocoderTout, qui est appelé dans
  // la même passe que fetchParcelles : l'état React n'y est pas encore à jour,
  // la référence l'est.
  const millesimeRef = useRef('2025');
  // Références restées sans géométrie, et pourquoi. Deux populations à ne pas
  // confondre : celles qu'aucun millésime du plan ne connaît (irréductible, à
  // instruire) et celles dont le lot d'interrogation a échoué (réseau, à
  // relancer).
  const [sansGeo, setSansGeo] = useState(null);
  const [sansGeoOuvert, setSansGeoOuvert] = useState(false);

  // ----------------------------------------------------------------------
  // FILTRE PAR TITRE DE DROIT
  // Le fichier DGFiP ne recense pas que des propriétaires : 8,5 % des lignes
  // portent un autre titre — gérant, gestionnaire d'un bien de l'État, syndic,
  // emphytéote, nu-propriétaire, usufruitier... Confondre les deux fausse la
  // lecture : l'ONF apparaît avec 5,85 millions d'hectares alors qu'il n'en
  // possède que 216 250, et le Ministère des Armées avec 188 162 hectares pour
  // 23 parcelles en propriété. Les agrégats ne portent donc que sur les titres
  // RETENUS, la propriété étant sélectionnée par défaut.
  // Le nu-propriétaire, l'emphytéote ou le preneur à construction détiennent
  // aussi des droits réels : c'est au notaire de décider s'il les inclut, d'où
  // un sélecteur plutôt qu'une règle figée.
  // ----------------------------------------------------------------------
  const [droitsChoisis, setDroitsChoisis] = useState(null);
  const [qParcelles, setQParcelles] = useState('');
  const [triParcelles, setTriParcelles] = useState({ champ: '', sens: 'asc' });
  const [qLocaux, setQLocaux] = useState('');
  const [triLocaux, setTriLocaux] = useState({ champ: '', sens: 'asc' });
  const [locauxGroupes, setLocauxGroupes] = useState(true);
  // Contours : chargés À LA DEMANDE et non avec le relevé. Sur un portefeuille de
  // mille six cents parcelles, les géométries représentent plusieurs mégaoctets —
  // inutile de les imposer à qui veut seulement le tableau et les exports.
  const [contours, setContours] = useState(null);
  // Plan à la carte : commune verrouillée, sections dépliées, panier de parcelles.
  const [carteOuverte, setCarteOuverte] = useState(false);
  const [carteCommune, setCarteCommune] = useState(null);
  const [carteSel, setCarteSel] = useState(() => new Set());
  const [carteDepliees, setCarteDepliees] = useState(() => new Set());
  const [communesDepliees, setCommunesDepliees] = useState(false);
  // Bandeaux « Répartition par type de droits retenus » et « Répartition
  // géographique », repliés par défaut (29/09/2026).
  const [droitsOuverts, setDroitsOuverts] = useState(false);
  const [geoOuverte, setGeoOuverte] = useState(false);
  const [clesOuvertes, setClesOuvertes] = useState(false);
  const [carteVisible, setCarteVisible] = useState(true);   // carte dépliée par défaut (29/09/2026)   // bandeau « Données clés » (29/09/2026)
  // Détail des parcelles et des locaux REPLIÉS par défaut — demandé par JFD le
  // 28/09/2026 : sur un gros portefeuille les deux tableaux noyaient la page.
  // Taper dans leur champ de recherche les déplie.
  const [parcellesDepliees, setParcellesDepliees] = useState(false);
  const [locauxDeplies, setLocauxDeplies] = useState(false);
  // « Détail des locaux sans le sol » replié par défaut, comme les deux autres
  // tableaux de détail — demandé par JFD le 29/09/2026.
  const [assiettesDepliees, setAssiettesDepliees] = useState(false);
  // Communes dépliables à l'intérieur des deux tableaux de détail — demandé
  // par JFD le 28/09/2026. Toutes repliées au départ ; dépliées d'office quand
  // une recherche est tapée (on veut voir les résultats) ou quand le relevé ne
  // porte que sur une commune (le clic ne servirait à rien).
  const [communesParcOuvertes, setCommunesParcOuvertes] = useState(() => new Set());
  const [communesLocOuvertes, setCommunesLocOuvertes] = useState(() => new Set());
  // Même dépliage par commune dans « Détail des locaux sans le sol » (29/09/2026).
  const [communesAssOuvertes, setCommunesAssOuvertes] = useState(() => new Set());
  const [communesSansGeoOuvertes, setCommunesSansGeoOuvertes] = useState(() => new Set());
  // Regroupe une liste DÉJÀ FILTRÉE ET TRIÉE par commune (code INSEE en tête de
  // la référence, qui départage les homonymes) : une ligne d'en-tête cliquable
  // par commune, puis ses lignes dans l'ordre du tri choisi. Les communes sont
  // classées par ordre alphabétique. La numérotation repart à 1 par commune.
  const rangsParCommune = (liste, ouvertes, setOuvertes, forcer, compter, rendre) => {
    const groupes = new Map();
    liste.forEach((o) => {
      const r = String(o.codeParcelle || '');
      const cle = r.length === 14 ? r.slice(0, 5) : (o.commune || '—');
      if (!groupes.has(cle)) groupes.set(cle, { cle, nom: o.commune || cle, dep: o.departement || '', lignes: [] });
      groupes.get(cle).lignes.push(o);
    });
    const tries = [...groupes.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || a.cle.localeCompare(b.cle));
    const toutOuvert = forcer || tries.length === 1;
    const basculer = (cle) => setOuvertes((s) => {
      const n = new Set(s);
      if (n.has(cle)) n.delete(cle); else n.add(cle);
      return n;
    });
    return tries.flatMap((g) => {
      const ouverte = toutOuvert || ouvertes.has(g.cle);
      const tete = (
        <tr key={'commune-' + g.cle} onClick={() => basculer(g.cle)}
          className="bg-stone-100 border-b border-stone-200 cursor-pointer hover:bg-stone-200 select-none">
          <td colSpan={99} className="px-4 py-2 text-sm">
            <span className="inline-flex align-middle mr-1.5"><ChevronRight className={`w-5 h-5 text-blue-950 transition-transform ${ouverte ? 'rotate-90' : ''}`} strokeWidth={2.5} /></span>
            <span className="font-semibold text-blue-950">{g.nom}</span>
            <span className="text-xs text-stone-500"> ({g.cle}{g.dep ? ` · ${g.dep}` : ''}) — {compter(g.lignes.length)}</span>
          </td>
        </tr>
      );
      return ouverte ? [tete, ...g.lignes.map((o, i) => rendre(o, i))] : [tete];
    });
  };
  const [qCarteCommune, setQCarteCommune] = useState('');
  // Dossier complet : un document PAR COMMUNE pour TOUT le relevé (filtré),
  // communes triées alphabétiquement, parcelles triées section puis numéro.
  // Contrainte de fond (mémo PAINT) : plan d'ensemble et zone conique = UNE
  // commune ; le dossier complet est donc une SUITE de documents, pas un seul.
  const [dossierOuvert, setDossierOuvert] = useState(false);
  const [dossierFaits, setDossierFaits] = useState(() => new Set());
  const [dossierNum, setDossierNum] = useState('');
  // Archive ZIP du Dossier complet (29/09/2026) — état affiché ; la mécanique
  // vit dans lotRef, lue par le gestionnaire de messages (qui ne voit pas les
  // re-rendus).
  const [lot, setLot] = useState(null);
  const lotRef = useRef(null);
  const [archiveEnVue, setArchiveEnVue] = useState(false);   // bande de l'archive soulignée à l'ouverture
  // ASSIETTES DE COPROPRIÉTÉ — 03/09/2026 (addendum v11 § 5). Résultat de la
  // recherche inverse sur les parcelles d'assiette des lots : Map ref → état
  // ('recherche' | 'syndicat' | 'majic' | 'autre_titulaire' | 'non_recense' |
  // 'indisponible' | 'erreur'), syndicat, unité foncière reconstituée.
  const [assiettesInfo, setAssiettesInfo] = useState(null);
  // Contours des parcelles du syndicat, chargés à part : ils n'appartiennent
  // pas au portefeuille et ne doivent pas entrer dans unitesF ni la cohérence.
  const [contoursAssiette, setContoursAssiette] = useState(null);

  const droitsPresents = (() => {
    const m = new Map();
    [...parcellesBrutes, ...locauxBruts].forEach((o) => {
      const d = o.codeDroit || '(non renseigné)';
      m.set(d, (m.get(d) || 0) + 1);
    });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  })();

  const propriete = droitsPresents.filter(([d]) => d.startsWith('P')).map(([d]) => d);
  // Par défaut TOUS les titres sont retenus : un relevé de patrimoine doit
  // d'abord montrer tout ce sur quoi la société apparaît, y compris les droits
  // réels autres que la propriété — emphytéose, bail à construction, usufruit.
  // On exclut ensuite en conscience, plutôt que de risquer d'omettre un bien.
  // Contrepartie assumée : les agrégats mêlent alors propriété et gestion, d'où
  // la part de propriété affichée en permanence sous les indicateurs (voir plus
  // bas), pour que la distinction ne puisse pas passer inaperçue.
  const droitsActifs = droitsChoisis ?? droitsPresents.map(([d]) => d);

  // Part de la propriété au sein de ce qui est affiché, pour lecture immédiate.
  const estPropriete = (o) => (o.codeDroit || '').startsWith('P');
  const parcellesPropriete = parcellesBrutes.filter(estPropriete);
  const surfaceEnPropriete = surfaceDistincte(parcellesPropriete);
  const localsPropriete = locauxBruts.filter(estPropriete).length;
  // Vrai dès qu'un titre autre que la propriété est retenu : c'est là que la
  // distinction doit être rappelée à l'écran.
  const melangeDesTitres = droitsActifs.some((d) => !d.startsWith('P'));

  const retenu = (o) => droitsActifs.includes(o.codeDroit || '(non renseigné)');
  const parcelles = parcellesBrutes.filter(retenu);
  const locaux = locauxBruts.filter(retenu);
  const ecartesParcelles = parcellesBrutes.length - parcelles.length;
  const ecartesLocaux = locauxBruts.length - locaux.length;
  const filtreActif = ecartesParcelles + ecartesLocaux > 0;
  const libelleFiltre = droitsActifs.length === droitsPresents.length
    ? `tous titres de droit (${droitsPresents.length} titre(s) présent(s) dans ce relevé)`
    : `titres retenus : ${droitsActifs.join(' ; ')}`;

  // ----------------------------------------------------------------------
  // PARCELLES D'ASSIETTE — 03/09/2026 (addendum v11 § 5)
  // Une société qui ne détient que des LOTS de copropriété n'a aucune ligne au
  // fichier des parcelles : le sol n'est pas à son compte. Mais le fichier des
  // LOCAUX rattache chaque lot à sa parcelle. Ces parcelles — les assiettes —
  // alimentent désormais la chaîne des plans (panier, Colorier, Document,
  // Dossier complet), MARQUÉES comme assiettes, avec la contenance du PLAN
  // (la matrice ne la donne pas à cette société), et EXCLUES de la surface du
  // portefeuille, qui reste celle du foncier détenu.
  // ----------------------------------------------------------------------
  const refsNonBati = new Set(parcelles.map((o) => o.codeParcelle).filter(Boolean));
  const assiettes = (() => {
    const m = new Map();
    locaux.forEach((o) => {
      const r = o.codeParcelle;
      if (!r || refsNonBati.has(r)) return;
      if (!m.has(r)) {
        m.set(r, {
          codeParcelle: r, codeInsee: o.codeInsee, commune: o.commune,
          departement: o.departement, codeDepartement: o.codeDepartement, region: o.region,
          adresse: o.adresse || '',
          contenance: o.contenanceCadastre ?? null, contenanceCadastre: o.contenanceCadastre ?? null,
          coordonnees: o.coordonnees || null, codeDroit: o.codeDroit,
          _assiette: true, _planLu: o._planLu, _absenteDuPlan: o._absenteDuPlan, nbLots: 0,
        });
      }
      m.get(r).nbLots += 1;
    });
    return [...m.values()];
  })();
  // Assiette ENTIÈRE reconstituée par le syndicat (v11 § 5 c) : les parcelles
  // du syndicat situées dans la même unité foncière que l'assiette du lot,
  // hors celles déjà connues. Une parcelle du syndicat détachée (parking à
  // 300 m) n'entre pas : ce n'est pas la même unité.
  const assiettesEtendues = (() => {
    if (!assiettesInfo) return [];
    const deja = new Set([...refsNonBati, ...assiettes.map((a) => a.codeParcelle)]);
    const m = new Map();
    assiettesInfo.forEach((info, r0) => {
      (info.unite || []).forEach((o) => {
        if (!o.codeParcelle || deja.has(o.codeParcelle) || m.has(o.codeParcelle)) return;
        m.set(o.codeParcelle, { ...o, _assiette: true, _viaSyndicat: info.syndicat ? info.syndicat.siren : null, _assietteDe: r0, nbLots: 0 });
      });
    });
    return [...m.values()];
  })();
  const assietteRefs = new Set([...assiettes, ...assiettesEtendues].map((a) => a.codeParcelle));
  // ---- NATURE DU SOL — décision JFD du 28/09/2026 ------------------------
  // Le fichier des locaux ne dit pas si un local est un LOT DE COPROPRIÉTÉ : ce
  // sont des unités fiscales (appartement, commerce, garage), sans numéro de
  // lot ni tantièmes. Que la société ne détienne pas le sol ne prouve pas la
  // copropriété : bail emphytéotique, bail à construction ou division en
  // volumes donnent la même image. D'où trois qualifications, et la mention
  // « copropriété » RÉSERVÉE au sol d'un syndicat recensé :
  //   copro    sol à un syndicat (avec ou sans SIREN), ou parcelle ajoutée par
  //            la reconstitution de l'assiette du syndicat ;
  //   tiers    sol à une autre personne morale ;
  //   inconnu  aucune personne morale au sol, recherche indisponible ou en
  //            échec — on ne présume rien ;
  //   attente  recherche pas encore faite.
  const assiettesEtenduesRefs = new Set(assiettesEtendues.map((a) => a.codeParcelle));
  const natureSol = (r) => {
    if (!assietteRefs.has(r)) return null;
    if (assiettesEtenduesRefs.has(r)) return 'copro';
    const info = assiettesInfo ? assiettesInfo.get(r) : null;
    if (!info) return 'attente';
    if (info.etat === 'syndicat' || info.etat === 'majic') return 'copro';
    if (info.etat === 'autre_titulaire') return 'tiers';
    if (info.etat === 'recherche') return 'attente';
    return 'inconnu';
  };
  const LIBELLE_SOL = {
    copro: ['assiette de copropriété', 'Sol au syndicat des copropriétaires recensé au fichier des parcelles'],
    tiers: ['sol à un tiers', "Sol à une autre personne morale : bail emphytéotique, bail à construction ou division en volumes possibles — à vérifier au titre"],
    inconnu: ['sol non identifié', 'Aucune personne morale au sol, ou recherche impossible : la nature du droit reste à établir au titre'],
    attente: ['sol en recherche', 'Recherche du titulaire du sol en cours'],
  };
  // UNION pour la chaîne des plans. ⚠ unitesF, coherence et les indicateurs de
  // surface restent sur `parcelles` : le foncier DÉTENU.
  const parcellesPlan = [...parcelles, ...assiettes, ...assiettesEtendues];
  const contoursPlan = (contours || contoursAssiette)
    ? new Map([...(contours || []), ...(contoursAssiette || [])]) : null;

  const basculerDroit = (d) => setDroitsChoisis(
    droitsActifs.includes(d) ? droitsActifs.filter((x) => x !== d) : [...droitsActifs, d]);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const recognitionRef = useRef(null);

  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setSpeechSupported(false); return; }
    const r = new SR();
    r.lang = 'fr-FR'; r.continuous = false; r.interimResults = false;
    r.onresult = (e) => { setCompanyName(e.results[0][0].transcript); setIsListening(false); };
    r.onerror = () => setIsListening(false);
    r.onend = () => setIsListening(false);
    recognitionRef.current = r;
  }, []);

  useEffect(() => {
    if (window.__fidalLogoData) return;
    fetch('/logo-fidal.png')
      .then(r => r.blob())
      .then(blob => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      }))
      .then(dataUrl => { window.__fidalLogoData = dataUrl; })
      .catch(err => console.warn('Logo non préchargé', err));
  }, []);

  const toggleMicrophone = () => {
    if (!recognitionRef.current) return;
    if (isListening) { recognitionRef.current.stop(); setIsListening(false); }
    else { setIsListening(true); try { recognitionRef.current.start(); } catch (e) { setIsListening(false); } }
  };

  const searchSiren = async () => {
    setPappersLoading(true); setPappersError(null); setPappersResults([]);
    const query = companyName.trim();
    try {
      const r = await fetch(`${BACKEND_URL}/api/search?q=${encodeURIComponent(query)}`);
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `HTTP ${r.status}`); }
      const data = await r.json();
      if (data.results && data.results.length > 0) setPappersResults(data.results);
      else setPappersError(`Aucune entreprise trouvée pour "${query}"`);
    } catch (e) { setPappersError(`Erreur : ${e.message}`); }
    finally { setPappersLoading(false); }
  };

  // ----------------------------------------------------------------------
  // SYNDICATS DE COPROPRIÉTAIRES — 03/09/2026 (addendum v11 § 5 c-d)
  // Pour chaque parcelle d'assiette (un lot de la société, pas de ligne au
  // fichier des parcelles) : QUI DÉTIENT LE SOL ? → /api/proprietaires (index
  // inverse). Si c'est un syndicat (groupe de personne 7) avec un vrai SIREN,
  // on relit ses parcelles par le chemin NORMAL (/api/parcelles), on charge
  // leurs contours, et calculerUnites donne l'unité foncière qui contient
  // l'assiette du lot : c'est l'assiette ENTIÈRE de la copropriété. Une
  // parcelle du syndicat détachée reste dehors, ce qui est juste.
  // États rendus, tous DITS à l'écran et à l'Excel :
  //   syndicat        assiette reconstituée (SIREN)
  //   majic           syndicat sans SIREN réel : identifié, non reconstitué
  //                   (le balayage des voisines par n° MAJIC est un chantier)
  //   autre_titulaire le sol est à une autre personne morale (bailleur…)
  //   non_recense     aucune personne morale au sol : copropriétaires
  //                   personnes physiques — le cas le plus fréquent
  //   indisponible    index inverse absent de la release FPMU (< 2026)
  //   erreur          appel en échec
  // ----------------------------------------------------------------------
  const rechercherSyndicats = async (refsAssiette, listeLocaux, geometries) => {
    const info = new Map();
    const communeDe = (r) => {
      const l = listeLocaux.find((o) => o.codeParcelle === r);
      return l ? { codeInsee: l.codeInsee, commune: l.commune } : {};
    };
    refsAssiette.forEach((r) => info.set(r, { etat: 'recherche', ...communeDe(r) }));
    setAssiettesInfo(new Map(info));

    // 1. Titulaires du sol, par lots de 400.
    const titulairesPar = new Map();
    let indisponible = null;
    for (let i = 0; i < refsAssiette.length && !indisponible; i += 400) {
      const lot = refsAssiette.slice(i, i + 400);
      try {
        const r = await fetch(`${BACKEND_URL}/api/proprietaires?ids=${lot.join(',')}`);
        if (r.status === 503) {
          const e = await r.json().catch(() => ({}));
          indisponible = e.erreur || 'Index inverse indisponible sur cette release FPMU.';
          break;
        }
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.erreur || e.error || `HTTP ${r.status}`); }
        const d = await r.json();
        (d.results || []).forEach((p) => titulairesPar.set(p.code_parcelle, p));
        (d.manquants || []).forEach((c) => titulairesPar.set(c, null));
      } catch (e) {
        lot.forEach((c) => info.set(c, { ...info.get(c), etat: 'erreur', motif: e.message }));
      }
    }
    if (indisponible) {
      refsAssiette.forEach((r) => info.set(r, { ...info.get(r), etat: 'indisponible', motif: indisponible }));
      setAssiettesInfo(new Map(info));
      return;
    }

    // 2. Qualification.
    const parSyndicat = new Map();
    refsAssiette.forEach((r) => {
      const cur = info.get(r);
      if (cur.etat === 'erreur') return;
      const p = titulairesPar.get(r);
      if (!p) { info.set(r, { ...cur, etat: 'non_recense' }); return; }
      const tit = p.titulaires || [];
      // Le syndicat reconnu par le GROUPE de personne l'emporte sur celui reconnu
      // par sa dénomination ; à égalité, celui qui a un identifiant recherchable.
      const rang = (t) => (t.syndicat_par === 'groupe' ? 0 : 1) + (t.siren_recherchable ? 0 : 2);
      const synd = tit.filter((t) => t.syndicat).sort((a, b) => rang(a) - rang(b))[0];
      if (!synd) { info.set(r, { ...cur, etat: 'autre_titulaire', titulaires: tit, contenanceSol: p.contenance }); return; }
      // ⚠ Un identifiant FICTIF MAJIC (U21440362) est recherchable comme un vrai
      // SIREN : les parquets sont triés sur le texte (§ 5 f). Constaté à
      // Dunkerque le 03/09/2026 : « SYNDICAT DES COPROPRIETAIRES LA BATELLERIE »,
      // groupe 0, U21440362, DEUX parcelles sous le même identifiant.
      const sy = { siren: synd.numero_siren, denomination: synd.denomination, majic: synd.numero_majic,
                   par: synd.syndicat_par, sirenReel: !!synd.siren_reel, recherchable: !!synd.siren_recherchable };
      if (sy.recherchable) {
        info.set(r, { ...cur, etat: 'syndicat', syndicat: sy, titulaires: tit, contenanceSol: p.contenance });
        if (!parSyndicat.has(sy.siren)) parSyndicat.set(sy.siren, []);
        parSyndicat.get(sy.siren).push(r);
      } else {
        info.set(r, { ...cur, etat: 'majic', syndicat: sy, titulaires: tit, contenanceSol: p.contenance });
      }
    });
    setAssiettesInfo(new Map(info));

    // 3. Parcelles de chaque syndicat, contours, unité foncière de l'assiette.
    const geoms = new Map();
    for (const [siren, refs] of parSyndicat) {
      try {
        const r = await fetch(`${BACKEND_URL}/api/parcelles?siren=${encodeURIComponent(siren)}&maxResults=2000`);
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.erreur || e.error || `HTTP ${r.status}`); }
        const d = await r.json();
        const liste = d.parcelles || [];
        const parCommune = new Map();
        liste.forEach((o) => {
          if (!o.codeInsee || !o.codeParcelle) return;
          if (!parCommune.has(o.codeInsee)) parCommune.set(o.codeInsee, new Set());
          parCommune.get(o.codeInsee).add(o.codeParcelle);
        });
        for (const [insee, set] of parCommune) {
          const ids = [...set];
          for (let i = 0; i < ids.length; i += 400) {
            const suffixes = ids.slice(i, i + 400).map((x) => x.slice(5)).join(',');
            try {
              // Même repli millésime que le géocodage principal : l'assiette
              // d'une copropriété est tout aussi susceptible d'avoir bougé.
              const g = await fetch(`${BACKEND_URL}/api/geo?insee=${insee}`
                + `&ids=${suffixes}&contours=1&repli=${millesimeRef.current}-01-01`);
              if (!g.ok) continue;
              const dg = await g.json();
              Object.entries(dg.geo || {}).forEach(([ref, gg]) => { if (gg.contour) geoms.set(ref, gg.contour); });
            } catch { /* une commune absente du plan ne bloque pas les autres */ }
          }
        }
        // L'assiette du lot a déjà son contour dans le géocodage du relevé.
        refs.forEach((r0) => { const c = geometries && geometries.get(r0); if (c && !geoms.has(r0)) geoms.set(r0, c); });
        const u = calculerUnites(liste, geoms);
        refs.forEach((r0) => {
          const cur = info.get(r0);
          const n = u ? u.numero.get(r0) : null;
          const membres = n ? u.unites[n - 1].membres : null;
          const vus = new Set();
          const unite = membres
            ? liste.filter((o) => membres.includes(o.codeParcelle) && !vus.has(o.codeParcelle) && vus.add(o.codeParcelle))
            : [];
          info.set(r0, {
            ...cur,
            parcellesSyndicat: liste.length,
            totalSyndicat: Number(d.total) || liste.length,
            uniteTrouvee: !!membres,
            unite,
            // Sans contour sur l'assiette, l'unité ne peut pas être calculée :
            // on le dit, on ne devine pas.
            motif: membres ? null : (geoms.has(r0)
              ? 'assiette isolée dans le portefeuille du syndicat'
              : 'contour de l\'assiette absent du plan : unité non calculable'),
          });
        });
      } catch (e) {
        refs.forEach((r0) => info.set(r0, { ...info.get(r0), motif: `parcelles du syndicat : ${e.message}` }));
      }
    }
    setContoursAssiette(new Map(geoms));
    setAssiettesInfo(new Map(info));
  };

  // Géocodage à la parcelle. Les fichiers DGFiP ne portent aucune coordonnée :
  // on les obtient du plan cadastral via /api/geo, commune par commune.
  // Une SEULE passe couvre les deux volets : un local et une parcelle peuvent
  // partager la même référence cadastrale, il serait absurde de la demander
  // deux fois. Les listes s'affichent d'abord, la carte se remplit ensuite.
  const geocoderTout = async (listeParcelles, listeLocaux) => {
    const parCommune = new Map();
    [...listeParcelles, ...listeLocaux].forEach((o) => {
      if (!o.codeInsee || !o.codeParcelle) return;
      if (!parCommune.has(o.codeInsee)) parCommune.set(o.codeInsee, new Set());
      parCommune.get(o.codeInsee).add(o.codeParcelle);
    });
    if (parCommune.size === 0) return;

    const taches = [];
    for (const [insee, refs] of parCommune) {
      const liste = [...refs];
      for (let i = 0; i < liste.length; i += 400) taches.push([insee, liste.slice(i, i + 400)]);
    }
    setGeoStatus({ communes: parCommune.size, faites: 0, trouvees: 0, demandees: 0 });
    setSansGeo(null); setSansGeoOuvert(false);

    // On mémorise aussi la contenance renvoyée par le PLAN cadastral : comparée
    // à celle de la MATRICE, elle alimente le contrôle de cohérence. Les deux
    // sources sont mises à jour par des chaînes distinctes, un écart signale
    // donc une parcelle qui a bougé — division, réunion, remembrement,
    // arpentage — et qu'il faut instruire.
    const infos = new Map();
    const geometries = new Map();
    const absentesDuPlan = [];   // qu'aucun millésime du plan ne connaît
    const refsEchouees = [];     // dont le lot d'interrogation a échoué
    let faites = 0, trouvees = 0, demandees = 0;
    let curseur = 0;

    // MILLÉSIME. « latest » est le plan d'aujourd'hui, la matrice décrit le
    // 1er janvier de son millésime : toute parcelle divisée, réunie ou
    // remembrée depuis a disparu du plan courant sous son ancienne référence,
    // et se retrouvait « sans géométrie ». On passe donc au backend la DATE DE
    // LA MATRICE, à charge pour lui de retenir les millésimes réellement
    // publiés les plus proches — Etalab les conserve tous, mais à des dates
    // irrégulières qu'il ne faut surtout pas deviner ici.
    const cible = `${millesimeRef.current}-01-01`;
    let millesimesUtilises = [];

    // Un lot perdu, c'est jusqu'à quatre cents références déclarées « sans
    // géométrie » pour une cause qui n'a rien de cadastral. On réessaie donc,
    // avec un délai croissant, avant de conclure quoi que ce soit.
    const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
    const interroger = async (insee, suffixes) => {
      for (let essai = 0; essai < 3; essai++) {
        if (essai) await attendre(400 * (2 ** (essai - 1)));
        try {
          // contours=1 : la géométrie voyage AVEC le géocodage. Les deux
          // interrogeaient le même endpoint, les mêmes communes, les mêmes
          // références — c'était deux séries d'appels pour rien.
          const r = await fetch(`${BACKEND_URL}/api/geo?insee=${insee}`
            + `&ids=${suffixes}&contours=1&cible=${cible}`);
          if (r.ok) return await r.json();
        } catch { /* réseau : on retente, sans casser la carte */ }
      }
      return null;
    };

    const travailleur = async () => {
      while (curseur < taches.length) {
        const [insee, refs] = taches[curseur++];
        demandees += refs.length;
        const d = await interroger(insee, refs.map((r) => r.slice(5)).join(','));
        if (!d) {
          refs.forEach((ref) => refsEchouees.push(ref));
        } else {
          if (!millesimesUtilises.length && Array.isArray(d.millesimes_essayes)) {
            millesimesUtilises = d.millesimes_essayes;
          }
          Object.entries(d.geo || {}).forEach(([ref, g]) => {
            infos.set(ref, {
              coordonnees: `${g.lat}, ${g.lng}`,
              contenanceCadastre: g.contenance_cadastre ?? null,
              millesimePlan: g.millesime_plan || null,
            });
            if (g.contour) geometries.set(ref, g.contour);
            trouvees++;
          });
          (d.manquants || []).forEach((ref) => absentesDuPlan.push(ref));
        }
        faites++;
        setGeoStatus({ communes: parCommune.size, faites, trouvees, demandees });
        setContours(new Map(geometries));   // tracé progressif : la carte se garnit
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, taches.length) }, travailleur));

    const echouees = new Set(refsEchouees);
    const poser = (o) => (infos.has(o.codeParcelle)
      ? { ...o, ...infos.get(o.codeParcelle), _planLu: true }
      : {
        ...o, _planLu: true, _absenteDuPlan: true,
        ...(echouees.has(o.codeParcelle) ? { _lotEchoue: true } : {}),
      });
    setParcellesBrutes((prev) => prev.map(poser));
    setLocauxBruts((prev) => prev.map(poser));
    setContours(new Map(geometries));
    setGeoStatus({ communes: parCommune.size, faites, trouvees, demandees, termine: true });

    // Bilan nominatif : sans la liste, impossible de savoir si le reliquat est
    // irréductible ou s'il faut relancer.
    const nomsCommunes = new Map();
    [...listeParcelles, ...listeLocaux].forEach((o) => {
      if (o.codeParcelle && o.commune) nomsCommunes.set(o.codeParcelle, o.commune);
    });
    const decorer = (ref) => ({ ref, commune: nomsCommunes.get(ref) || '' });
    setSansGeo({
      millesimes: millesimesUtilises.filter((m) => m !== 'latest'),
      absentes: [...new Set(absentesDuPlan)].sort().map(decorer),
      echouees: [...echouees].sort().map(decorer),
    });

    // Assiettes : les parcelles des locaux absentes du non bâti. La recherche
    // du syndicat part APRÈS le géocodage, dont elle réutilise les contours.
    const refsNB = new Set(listeParcelles.map((o) => o.codeParcelle).filter(Boolean));
    const refsAssiette = [...new Set(listeLocaux.map((o) => o.codeParcelle).filter((r) => r && !refsNB.has(r)))];
    if (refsAssiette.length) rechercherSyndicats(refsAssiette, listeLocaux, geometries);
    else setAssiettesInfo(new Map());
  };

  // Relance du géocodage sur le relevé déjà chargé. On repart de TOUT plutôt
  // que des seules manquantes : le cache du backend rend la seconde passe
  // rapide, et un recollement partiel serait la porte ouverte aux incohérences
  // entre contours, unités foncières et assiettes de copropriété.
  const relancerGeocodage = () => {
    if (geoStatus && !geoStatus.termine) return;
    if (!parcellesBrutes.length && !locauxBruts.length) return;
    geocoderTout(parcellesBrutes, locauxBruts);
  };

  const fetchParcelles = async (siren) => {
    setParcellesLoading(true); setParcellesError(null); setParcellesBrutes([]); setTotalParcelles(0); setTruncated(false); setGeoStatus(null);
    try {
      const r = await fetch(`${BACKEND_URL}/api/parcelles?siren=${encodeURIComponent(siren)}&maxResults=10000`);
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.erreur || e.error || `HTTP ${r.status}`); }
      const data = await r.json();
      const liste = data.parcelles || [];
      setParcellesBrutes(liste);
      setTotalParcelles(data.total || 0);
      setTruncated(data.truncated || false);
      setMillesime(data.millesime || '2025');
      millesimeRef.current = data.millesime || '2025';
      setParcellesLoading(false);
      return liste;
    } catch (e) {
      setParcellesError(`Erreur : ${e.message}`); setParcellesLoading(false); return [];
    }
  };

  // Volet bâti, inexistant avant le passage aux fichiers DGFiP 2025.
  const fetchLocaux = async (siren) => {
    setLocauxLoading(true); setLocauxError(null); setLocauxBruts([]); setTotalLocaux(0);
    try {
      const r = await fetch(`${BACKEND_URL}/api/locaux?siren=${encodeURIComponent(siren)}&maxResults=20000`);
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.erreur || e.error || `HTTP ${r.status}`); }
      const data = await r.json();
      const liste = data.locaux || [];
      setLocauxBruts(liste);
      setTotalLocaux(data.total || 0);
      setLocauxTronque(!!data.tronque);
      return liste;
    } catch (e) { setLocauxError(`Erreur : ${e.message}`); return []; }
    finally { setLocauxLoading(false); }
  };

  const goToStep1 = () => setStep(1);
  const goToStep2 = () => { if (companyName.trim().length < 2) return; setStep(2); searchSiren(); };
  const selectCompany = (c) => { setSelectedCompany(c); setAutresSocietesOuvertes(false); };
  const confirmCompany = () => {
    if (!selectedCompany) return;
    setStep(3);
    setDroitsChoisis(null);
    setQParcelles(''); setQLocaux('');
    setContours(null);
    setAssiettesInfo(null); setContoursAssiette(null);
    setDossierFaits(new Set()); setDossierOuvert(false);
    setTriParcelles({ champ: '', sens: 'asc' }); setTriLocaux({ champ: '', sens: 'asc' });
    // Les deux relevés partent ensemble ; le géocodage attend les deux pour
    // n'interroger chaque commune qu'une fois.
    Promise.all([
      fetchParcelles(selectedCompany.siren),
      fetchLocaux(selectedCompany.siren),
    ]).then(([lp, ll]) => geocoderTout(lp, ll));
  };

  const resetAll = () => {
    setStep(1); setCompanyName(''); setPappersResults([]); setSelectedCompany(null);
    setPappersError(null); setParcellesBrutes([]); setTotalParcelles(0); setParcellesError(null); setTruncated(false);
    setLocauxBruts([]); setTotalLocaux(0); setLocauxError(null); setGeoStatus(null); setLocauxTronque(false);
    setSansGeo(null); setSansGeoOuvert(false);
    setDroitsChoisis(null);
    setAssiettesInfo(null); setContoursAssiette(null);
  };

  // ----------------------------------------------------------------------
  // CONTRÔLE DE COHÉRENCE MATRICE / PLAN CADASTRAL
  // La contenance figure dans deux produits DGFiP distincts : la matrice, qui
  // porte la propriété, et le plan, qui porte la géométrie. Ils sont mis à jour
  // par des chaînes différentes et à des rythmes différents. Un écart sur une
  // même référence signale donc que la parcelle a bougé — division, réunion,
  // remembrement, document d'arpentage — et que la désignation qu'on s'apprête
  // à reprendre ne décrit peut-être plus le même objet.
  // Utilité : sur un portefeuille de mille six cents parcelles, personne ne
  // demande mille six cents relevés de propriété. Ce contrôle produit la liste
  // COURTE de celles qui méritent qu'on s'y arrête.
  // ----------------------------------------------------------------------
  const TOLERANCE_M2 = 2;          // en deçà, arrondi ou précision géométrique
  const TOLERANCE_PCT = 0.01;      // 1 %

  const ecartDe = (o) => {
    if (o.contenanceCadastre == null || o.contenance == null) return null;
    return Number(o.contenance) - Number(o.contenanceCadastre);
  };

  const classerEcart = (o) => {
    if (!o._planLu) return 'attente';
    // Un lot d'interrogation en échec n'est PAS une parcelle absente du plan :
    // on n'en sait rien. La ranger parmi les absentes gonflait le contrôle de
    // cohérence d'un chiffre qui ne veut rien dire.
    if (o._lotEchoue) return 'echec';
    if (o._absenteDuPlan || o.contenanceCadastre == null) return 'absente';
    const m = Number(o.contenance || 0);
    const pl = Number(o.contenanceCadastre);
    const e = m - pl;
    if (e === 0) return 'concordante';
    return Math.abs(e) <= Math.max(TOLERANCE_M2, m * TOLERANCE_PCT) ? 'mineur' : 'notable';
  };

  // Une parcelle détenue à deux titres apparaît deux fois : on ne la contrôle
  // et ne la compte qu'une seule fois.
  const coherence = (() => {
    const vues = new Map();
    parcelles.forEach((o) => {
      if (!o.codeParcelle || vues.has(o.codeParcelle)) return;
      vues.set(o.codeParcelle, { ...o, _classe: classerEcart(o) });
    });
    const tout = [...vues.values()];
    const parClasse = (c) => tout.filter((o) => o._classe === c);
    const ecarts = [...parClasse('notable'), ...parClasse('mineur')]
      .map((o) => ({ ...o, _ecart: Number(o.contenance || 0) - Number(o.contenanceCadastre) }))
      .sort((a, b) => Math.abs(b._ecart) - Math.abs(a._ecart));
    return {
      controlees: tout.length,
      concordantes: parClasse('concordante').length,
      mineurs: parClasse('mineur').length,
      notables: parClasse('notable').length,
      absentes: parClasse('absente').length,
      echecs: parClasse('echec').length,
      attente: parClasse('attente').length,
      ecarts,
    };
  })();

  // Unités foncières, calculées sur les parcelles AFFICHÉES — donc dans le
  // périmètre des titres de droit retenus, ce qui est cohérent avec l'exigence
  // d'identité de propriétaire.
  // DÉCLARÉE ICI, ET NON PLUS BAS : les vues des tableaux joignent le numéro
  // d'unité à chaque ligne, donc elles la consomment. Une constante lue avant son
  // initialisation lève une exception et laisse un écran blanc.
  const unitesF = calculerUnites(parcelles, contours);
  // Contenance de la matrice par référence : alimente le tableau de l'unité.
  const surfaceParRef = (() => {
    const m = new Map();
    // parcellesPlan et non parcelles : les assiettes portent la contenance du
    // plan, nécessaire au tableau de désignation de PAINT.
    parcellesPlan.forEach((o) => {
      if (o.codeParcelle && !m.has(o.codeParcelle)) m.set(o.codeParcelle, Number(o.contenance) || 0);
    });
    return m;
  })();

  // Adresse cadastrale par référence : alimente le 4e champ de « tab », donc la
  // colonne « Lieudit » de la désignation. Même construction que ci-dessus, la
  // première occurrence gagne — une parcelle détenue à deux titres apparaît
  // deux fois mais porte la même adresse.
  const adresseParRef = (() => {
    const m = new Map();
    // Le marqueur d'assiette voyage dans le 4e champ de « tab » (colonne
    // Lieudit de la désignation PAINT) : le lecteur du document voit que la
    // société n'y détient que des lots. adresseM1 le passe en capitales.
    parcellesPlan.forEach((o) => {
      if (o.codeParcelle && !m.has(o.codeParcelle)) {
        // ⚠ 28/09/2026 : plus de « LOTS SEULS » ni de copropriété présumée —
        // la mention suit la nature du sol (voir natureSol).
        const ns = o._assiette ? natureSol(o.codeParcelle) : null;
        const marque = !ns ? ''
          : ns === 'copro' ? ' · ASSIETTE DE COPROPRIÉTÉ (LOCAUX SEULS)'
          : ns === 'tiers' ? ' · SOL À UN TIERS (LOCAUX SEULS)'
          : ' · LOCAUX SEULS, SOL NON IDENTIFIÉ';
        m.set(o.codeParcelle, (o.adresse || '') + marque);
      }
    });
    return m;
  })();

  // Sélecteur du plan à la carte. Calculé seulement quand le panneau est ouvert :
  // inutile de regrouper mille six cents parcelles à chaque frappe au clavier.
  const carteGroupes = carteOuverte ? grouperPourCarte(parcellesPlan) : null;
  const carteCommuneObj = (carteGroupes && carteCommune) ? carteGroupes.find((c) => c.insee === carteCommune) : null;
  const carteRefs = [...carteSel];
  const carteApercu = (carteOuverte && carteRefs.length) ? mesurerSelection(carteRefs, contoursPlan) : null;
  // Les assiettes ne comptent pas dans la surface : la société n'en détient pas le sol.
  const carteSurface = carteRefs.reduce((t, r) => t + (assietteRefs.has(r) ? 0 : (Number(surfaceParRef.get(r)) || 0)), 0);

  const basculerParcelleCarte = (r) => setCarteSel((s) => {
    const n = new Set(s);
    if (n.has(r)) n.delete(r); else n.add(r);
    return n;
  });
  const basculerSectionCarte = (cle) => setCarteDepliees((d) => {
    const n = new Set(d);
    if (n.has(cle)) n.delete(cle); else n.add(cle);
    return n;
  });
  const cocherSectionCarte = (s, on) => setCarteSel((sel) => {
    const n = new Set(sel);
    s.lignes.forEach((l) => { if (on) n.add(l.ref); else n.delete(l.ref); });
    return n;
  });
  // Une ou deux sections seulement : on les déplie d'office. La plupart des
  // dossiers n'en concernent qu'une, autant ne pas imposer un clic pour rien.
  const choisirCommuneCarte = (c) => {
    setCarteCommune(c.insee);
    setCarteSel(new Set());
    setCarteDepliees(new Set(c.sectionsTriees.length <= 2 ? c.sectionsTriees.map((s) => s.cle) : []));
  };
  const ouvrirCarte = () => {
    setCarteOuverte(true);
    setQCarteCommune('');
    const g = grouperPourCarte(parcellesPlan);
    // Une seule commune au relevé : la question ne se pose pas, on entre direct.
    if (g.length === 1) choisirCommuneCarte(g[0]); else { setCarteCommune(null); setCarteSel(new Set()); }
  };
  /* ⚠ TROU COMBLÉ LE 31/07/2026 : le plan à la carte ne produisait QUE le plan
     cadastral, alors que le tableau de détail offrait déjà vue aérienne et
     document. Une sélection de plusieurs parcelles n'avait donc accès à aucune
     des deux — c'était l'usage le plus utile qui en était privé.
     Réparation sans duplication : lienPaintUnite fabrique déjà le poly
     multi-parcelles et le pt de l'ensemble ; il suffit de lui adjoindre les
     suffixes. Les paramètres cadastraux qu'il émet (echelle, format, dim) sont
     sans effet en mode ortho, c'est acquis au contrat. */
  // OUVERTURE D'UN LIEN PAINT — un seul chemin pour les deux usages qui portent
  // des contours en nombre.
  // ⚠ VERCEL REFUSE LES URL AU-DELÀ DE ~14 ko (URI_TOO_LONG, constaté le
  // 01/08 sur Watten, 152 parcelles). Au-delà de 7 000 caractères — marge
  // large —, les paramètres partent par postMessage : PAINT s'ouvre sur une
  // URL LÉGÈRE (charge=message), envoie « paint-pret » dès qu'il écoute, et
  // reçoit la chaîne complète qu'il pose lui-même dans sa barre d'adresse
  // (history.replaceState, aucune requête). ⚠ PAS de 'noreferrer' sur ce
  // chemin : il couperait window.opener, donc le canal.
  // ⚠ LE 04/09/2026 CE GARDE-FOU N'EXISTAIT QUE POUR LE DOSSIER COMPLET. Le
  // plan à la carte faisait un window.open direct : avec l'ancienne
  // sur-simplification il ne dépassait jamais, mais un panier de 150 parcelles
  // à 5 sommets valait déjà 15 ko — la panne était là, en sommeil. Mutualisé.
  const ouvrirPaint = (lien) => {
    if (!lien) return;
    if (lien.length > 7000) {
      const u = new URL(lien);
      const w = window.open(u.origin + u.pathname + '?charge=message&cb=' + Date.now(), '_blank');
      if (w) {
        const qs = u.search.slice(1);
        const h = (e) => {
          if (e.source !== w || !e.data || e.data.type !== 'paint-pret') return;
          w.postMessage({ type: 'paint-params', qs }, u.origin);
          window.removeEventListener('message', h);
        };
        window.addEventListener('message', h);
        setTimeout(() => window.removeEventListener('message', h), 30000);
      }
    } else {
      window.open(lien, '_blank', 'noreferrer');
    }
  };

  const genererCarte = (mode = 'plan') => {
    if (!carteRefs.length) return;
    const nom = carteCommuneObj ? carteCommuneObj.nom : '';
    const avecContour = carteRefs.filter((r) => contoursPlan?.get(r));
    let lien = avecContour.length >= 2
      ? lienPaintUnite(carteRefs, surfaceParRef, contoursPlan, nom, adresseParRef, CANAL_MESSAGE)
      : null;
    // Repli : une seule parcelle coloriable, ou lienPaintUnite qui refuse. Le plan
    // est alors centré sur elle, mais le TABLEAU porte toute la sélection — on ne
    // perd pas la désignation des parcelles restées sans contour.
    if (!lien) {
      const pivot = avecContour[0] || carteRefs[0];
      const autres = carteRefs.map((r) => ({ codeParcelle: r, contenance: surfaceParRef.get(r), adresse: adresseParRef.get(r) }));
      lien = lienPaintAnnote(pivot, nom, contoursPlan?.get(pivot), surfaceParRef.get(pivot), autres, adresseParRef.get(pivot));
    }
    if (!lien) return;
    // trace=rond pose UN repère sur l'ensemble : une sélection est une propriété,
    // pas une collection. PAINT avertit de lui-même si les parcelles sont trop
    // dispersées pour qu'un repère unique ait du sens.
    if (mode === 'ortho') lien += '&fond=ortho&trace=rond&cadre=contexte';
    else if (mode === 'doc') lien += '&doc=1' + suffixeDossier
      + suffixeBati(carteRefs, batiParRef) + suffixePP(carteRefs, contoursPlan);
    ouvrirPaint(lien);
  };

  // ---- DOSSIER COMPLET — demandé par JFD le 01/08/2026 --------------------
  // Même chemin que le panier du plan à la carte (lienPaintUnite + doc=1 +
  // suffixes), appliqué commune par commune à TOUT le relevé filtré : ZÉRO
  // machinerie nouvelle, uniquement de l'orchestration. Chaque « Générer »
  // ouvre PAINT prérempli ; le clic « Document » y reste volontaire (contrat
  // doc=1). PAS DE PLAFOND de parcelles — décision JFD — mais un AVERTISSEMENT
  // de délai : chaque parcelle coûte un extrait SCPC (~6 s) plus les vues IGN.
  // ⚠ DÉCOUPAGE EN VOLUMES — décision JFD du 01/08 : au-delà de 50 parcelles,
  // une commune se livre en PLUSIEURS documents. Règle hybride : des SECTIONS
  // ENTIÈRES regroupées tant que le volume tient sous 50 (on ne coupe jamais
  // une section qui tient), et une section qui dépasse 50 se TRANCHE en
  // volumes successifs. Bénéfices en cascade : ~7 min par volume, ~20 Mo par
  // PDF, et 14 sommets par contour (au lieu de 5 à 150 parcelles) — les vraies
  // limites reviennent sur les plans de section.
  const TAILLE_VOLUME = 50;
  // Tri section puis numéro À L'INTÉRIEUR de la commune : le préfixe précède la
  // section dans la clé de tri (communes fusionnées : deux sections « A » de
  // préfixes différents ne doivent pas s'entremêler). ⚠ DÉCLARÉ AVANT volumesDe
  // qui l'appelle AU RENDU : le 01/08, sa déclaration laissée plus bas a fait
  // une zone morte temporelle — ReferenceError, page blanche à l'ouverture du
  // panneau. L'ordre des const d'un composant est un ordre d'EXÉCUTION.
  const refsTrieesDe = (c) => [...c.vues].sort((a, b) =>
    a.slice(5, 10).localeCompare(b.slice(5, 10)) ||
    ((Number(a.slice(10, 14)) || 0) - (Number(b.slice(10, 14)) || 0)));
  const volumesDe = (c) => {
    const refs = refsTrieesDe(c);
    const sections = [];
    refs.forEach((r) => {
      const k = r.slice(5, 10);
      const d = sections[sections.length - 1];
      if (d && d.k === k) d.refs.push(r); else sections.push({ k, refs: [r] });
    });
    const vols = []; let cur = [];
    sections.forEach((s) => {
      if (s.refs.length > TAILLE_VOLUME) {
        if (cur.length) { vols.push(cur); cur = []; }
        for (let i = 0; i < s.refs.length; i += TAILLE_VOLUME) vols.push(s.refs.slice(i, i + TAILLE_VOLUME));
      } else if (cur.length + s.refs.length > TAILLE_VOLUME) { vols.push(cur); cur = [...s.refs]; }
      else cur.push(...s.refs);
    });
    if (cur.length) vols.push(cur);
    return vols;
  };
  const dossierLignes = dossierOuvert
    ? grouperPourCarte(parcellesPlan).slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
        .flatMap((c) => {
          const vols = volumesDe(c);
          return vols.map((refs, i) => ({
            cle: c.insee + '_' + (i + 1), insee: c.insee, nom: c.nom,
            volume: vols.length > 1 ? (i + 1) + '/' + vols.length : '',
            refs, nb: refs.length,
            nbAssiettes: refs.filter((r) => assietteRefs.has(r)).length,
            // Surface du foncier DÉTENU : les assiettes n'y entrent pas.
            surface: refs.reduce((t, r) => t + (assietteRefs.has(r) ? 0 : (Number(surfaceParRef.get(r)) || 0)), 0),
          }));
        })
    : null;
  const lienDossierCommune = (lg) => {
    const refs = lg.refs;   // déjà triées et tranchées en volume
    const avecContour = refs.filter((r) => contoursPlan?.get(r));
    let lien = avecContour.length >= 2
      ? lienPaintUnite(refs, surfaceParRef, contoursPlan, lg.nom, adresseParRef, CANAL_MESSAGE)
      : null;
    // Repli identique à genererCarte : une seule parcelle coloriable, ou
    // lienPaintUnite qui refuse — le tableau porte alors tout le volume.
    if (!lien) {
      const pivot = avecContour[0] || refs[0];
      const autres = refs.map((r) => ({ codeParcelle: r, contenance: surfaceParRef.get(r), adresse: adresseParRef.get(r) }));
      lien = lienPaintAnnote(pivot, lg.nom, contoursPlan?.get(pivot), surfaceParRef.get(pivot), autres, adresseParRef.get(pivot));
    }
    if (!lien) return null;
    return lien + '&doc=1&docauto=1' + suffixeDossier
      + (lg.volume ? '&vol=' + encodeURIComponent(lg.volume) : '')
      + suffixeBati(refs, batiParRef) + suffixePP(refs, contoursPlan);
  };
  const genererDossierCommune = (lg) => {
    const lien = lienDossierCommune(lg);
    if (!lien) return;
    ouvrirPaint(lien);   // garde-fou des 7 000 caractères, mutualisé
    setDossierFaits((s) => new Set(s).add(lg.cle));
  };

  // ---- DOSSIER COMPLET EN ARCHIVE ZIP — décision JFD du 29/09/2026 ----------
  // Un clic enchaîne TOUS les volumes dans UN SEUL onglet PAINT (le navigateur
  // bloquerait des dizaines d'ouvertures par script). Protocole, par le canal
  // postMessage déjà ouvert pour les liens longs :
  //   PAINT « paint-pret » → REDPAR envoie les paramètres du volume suivant
  //   (lot=1) → PAINT génère, NE TÉLÉCHARGE PAS, renvoie « paint-document »
  //   (ou « paint-echec ») → PAINT se recharge à neuf et redemande → … →
  //   REDPAR répond « paint-fin », l'onglet se ferme.
  // Chaque document est rangé tel quel (compression STORE : un PDF d'images ne
  // se comprime plus, et on épargne la mémoire) ; un sommaire général ouvre
  // l'archive. Un échec, un délai dépassé ou l'onglet refermé ne bloquent
  // jamais la série : la commune est notée au sommaire, à relancer seule.
  // Tous les liens sont calculés AU LANCEMENT : le gestionnaire ne dépend
  // d'aucun état React.
  const lancerArchive = () => {
    if (lotRef.current || !dossierLignes || !window.JSZip) {
      if (!window.JSZip) alert("Bibliothèque d'archive (JSZip) non chargée : rechargez la page (Ctrl + Maj + R).");
      return;
    }
    const lignes = dossierLignes
      .map((lg) => ({ lg, lien: lienDossierCommune(lg) }))
      .filter((o) => o.lien);
    if (!lignes.length) return;
    const u0 = new URL(lignes[0].lien);
    const base = u0.origin + u0.pathname;
    const w = window.open(base + '?charge=message&lot=1&cb=' + Date.now(), 'paint-archive');
    if (!w) {
      alert("Le navigateur a bloqué l'ouverture de PAINT : autorisez les fenêtres pour REDPAR, puis relancez.");
      return;
    }
    const jour = new Date();
    const et = {
      w, base, origine: u0.origin, lignes, i: -1, enCours: false, fini: false,
      zip: new window.JSZip(), resultats: [], minuteur: null, veille: null,
      meta: {
        societe: selectedCompany?.nom || '', siren: selectedCompany?.siren || '',
        dossier: dossierNum.trim(), jour,
        aaaammjj: String(jour.getFullYear() * 10000 + (jour.getMonth() + 1) * 100 + jour.getDate()),
      },
    };
    lotRef.current = et;
    const publier = () => setLot({
      total: et.lignes.length, faits: et.resultats.length,
      courant: et.enCours ? et.lignes[et.i].lg : null,
      echecs: et.resultats.filter((r) => r.etat === 'echec').length,
      reserves: et.resultats.filter((r) => r.etat === 'reserves').length,
      fini: et.fini, archive: et.archive || null,
    });
    const noter = (etat, d) => {
      const { lg } = et.lignes[et.i];
      clearTimeout(et.minuteur);
      et.enCours = false;
      et.resultats.push({
        lg, etat, fichier: d.nom || '', pages: d.pages || 0,
        octets: d.pdf ? d.pdf.byteLength : 0,
        motif: d.message || '', reserves: d.reserves || [],
      });
      if (d.pdf) et.zip.file(d.nom, d.pdf, { binary: true, compression: 'STORE' });
      if (etat !== 'echec') setDossierFaits((s) => new Set(s).add(lg.cle));
      publier();
    };
    const suivant = () => {
      et.i += 1;
      if (et.i >= et.lignes.length) { terminer(); return; }
      const { lg, lien } = et.lignes[et.i];
      const qs = new URL(lien + '&lot=1').search.slice(1);
      et.enCours = true;
      publier();
      et.w.postMessage({ type: 'paint-params', qs }, et.origine);
      // Délai de garde : deux fois l'estimation, plus trois minutes de marge.
      clearTimeout(et.minuteur);
      et.minuteur = setTimeout(() => {
        if (!et.enCours || et.fini) return;
        noter('echec', { message: 'délai dépassé — PAINT ne s\u2019est pas manifesté' });
        try { et.w.location.href = et.base + '?charge=message&lot=1&cb=' + Date.now(); } catch (e) { /* onglet fermé */ }
      }, (lg.nb * 36 + 180) * 1000);
    };
    const ecoute = (e) => {
      if (e.source !== et.w || !e.data || et.fini) return;
      const d = e.data;
      if (d.type === 'paint-pret') { if (!et.enCours) suivant(); }
      else if (d.type === 'paint-document' && et.enCours) noter(d.reserves && d.reserves.length ? 'reserves' : 'ok', d);
      else if (d.type === 'paint-echec' && et.enCours) noter('echec', d);
    };
    const terminer = async (interrompu) => {
      if (et.fini) return;
      et.fini = true;
      clearTimeout(et.minuteur); clearInterval(et.veille);
      window.removeEventListener('message', ecoute);
      try { if (!et.w.closed) et.w.postMessage({ type: 'paint-fin' }, et.origine); } catch (e) { /* rien */ }
      // Volumes jamais traités (interruption, onglet fermé) : notés tels quels.
      for (let k = et.resultats.length; k < et.lignes.length; k++) {
        et.resultats.push({ lg: et.lignes[k].lg, etat: 'echec', fichier: '', pages: 0, octets: 0,
          motif: interrompu || 'non traité', reserves: [] });
      }
      publier();
      try {
        const nomSommaire = `${et.meta.aaaammjj} ${et.meta.dossier ? 'Dossier ' + et.meta.dossier + ' — ' : ''}00 Sommaire général.pdf`.replace(/[\\/:*?"<>|]/g, '-');
        et.zip.file(nomSommaire, sommaireArchive(et), { binary: true });
        const blob = await et.zip.generateAsync({ type: 'blob', compression: 'STORE' });
        const nom = `${et.meta.aaaammjj} ${et.meta.dossier ? 'Dossier ' + et.meta.dossier + ' — ' : ''}${et.meta.societe || 'REDPAR'} — dossier complet.zip`
          .replace(/[\\/:*?"<>|]/g, '-');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = nom; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        et.archive = { nom, octets: blob.size };
      } catch (err) {
        console.error('Archive du dossier complet', err);
        alert("L'archive n'a pas pu être assemblée : " + (err && err.message ? err.message : err));
      }
      et.zip = null;   // libère la mémoire des documents
      publier();
      lotRef.current = null;
    };
    et.terminer = terminer;
    window.addEventListener('message', ecoute);
    // Onglet PAINT refermé à la main : on clôt avec ce qui est arrivé.
    et.veille = setInterval(() => { if (et.w.closed && !et.fini) terminer('onglet PAINT refermé'); }, 2000);
    publier();
  };
  const interrompreArchive = () => {
    const et = lotRef.current;
    if (!et) return;
    try { et.w.close(); } catch (e) { /* rien */ }
    et.terminer('interrompu');
  };
  // Sommaire général de l'archive : un tableau par volume — commune, INSEE,
  // sections (préfixe + section, nombre de parcelles), pages, fichier, état.
  const sommaireArchive = (et) => {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const m = et.meta;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(15, 34, 56);
    doc.text('Dossier complet — sommaire général', 14, 18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
    doc.text(`${m.societe}${m.siren ? '  |  SIREN ' + m.siren : ''}${m.dossier ? '  |  Dossier ' + m.dossier : ''}`, 14, 25);
    const ok = et.resultats.filter((r) => r.etat !== 'echec');
    const nbParc = et.resultats.reduce((t, r) => t + r.lg.nb, 0);
    doc.text(`Généré le ${m.jour.toLocaleDateString('fr-FR')} — ${et.resultats.length} document(s) prévu(s), `
      + `${ok.length} produit(s), ${et.resultats.length - ok.length} en échec — ${nbParc.toLocaleString('fr-FR')} parcelle(s) — `
      + `${ok.reduce((t, r) => t + r.pages, 0).toLocaleString('fr-FR')} page(s) au total`, 14, 31);
    const sections = (refs) => {
      const c = new Map();
      refs.forEach((r) => { const k = r.slice(5, 8) + ' ' + r.slice(8, 10); c.set(k, (c.get(k) || 0) + 1); });
      return [...c.entries()].map(([k, n]) => `${k} (${n})`).join(', ');
    };
    doc.autoTable({
      startY: 36,
      head: [['#', 'Commune', 'Sections — préfixe, section (parcelles)', 'Parc.', 'Pages', 'Fichier', 'État']],
      body: et.resultats.map((r, i) => [
        String(i + 1),
        `${r.lg.nom} (${r.lg.insee})${r.lg.volume ? '\nvolume ' + r.lg.volume.replace('/', ' de ') : ''}`,
        sections(r.lg.refs),
        String(r.lg.nb),
        r.pages ? String(r.pages) : '—',
        r.fichier || '—',
        r.etat === 'ok' ? 'produit'
          : r.etat === 'reserves' ? 'produit, avec réserves : ' + r.reserves.join(' ; ')
          : 'ÉCHEC : ' + r.motif + ' — à relancer seul depuis le panneau Dossier complet',
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.6, valign: 'top', overflow: 'linebreak' },
      headStyles: { fillColor: [15, 34, 56], textColor: [255, 255, 255] },
      columnStyles: { 0: { cellWidth: 8 }, 1: { cellWidth: 38 }, 2: { cellWidth: 70 }, 3: { cellWidth: 12, halign: 'right' },
        4: { cellWidth: 12, halign: 'right' }, 5: { cellWidth: 70 }, 6: { cellWidth: 57 } },
      didParseCell: (h) => {
        if (h.section === 'body' && h.column.index === 6) {
          const t = String(h.cell.raw || '');
          if (t.startsWith('ÉCHEC')) h.cell.styles.textColor = [160, 16, 64];
          else if (t.includes('réserves')) h.cell.styles.textColor = [146, 64, 14];
        }
      },
    });
    const n = doc.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(101, 125, 150);
      doc.text('FIDAL Notaires — REDPAR — chaque document de l\u2019archive porte son propre sommaire, parcelle par parcelle.', 14, 203);
      doc.text(`${i} / ${n}`, 283, 203, { align: 'right' });
    }
    return doc.output('arraybuffer');
  };
  const basculerDossierFait = (insee) => setDossierFaits((s) => {
    const n = new Set(s);
    if (n.has(insee)) n.delete(insee); else n.add(insee);
    return n;
  });
  // N° de dossier — 01/08 : saisi dans le panneau Dossier complet, il vaut pour
  // TOUS les documents (liens unitaires, unités foncières, panier, dossier
  // complet) : mêmes pièces, même pied de page.
  const suffixeDossier = dossierNum.trim()
    ? '&dossier=' + encodeURIComponent(dossierNum.trim()) : '';
  const dureeDossier = (nb) => {
    // ~18 s par parcelle depuis les extraits COLORIÉS (01/08 au soir) :
    // extrait recentré + calage OCR + peinture, par iframe, pour chaque fiche.
    const s = nb * 18;
    if (s < 60) return `≈ ${s} s`;
    if (s < 3600) return `≈ ${Math.round(s / 60)} min`;
    return `≈ ${(s / 3600).toFixed(1)} h`;
  };

  // Vues des tableaux : filtrées puis triées. Les agrégats, la carte et les
  // exports continuent de porter sur l'ensemble — seul l'affichage est réduit,
  // sans quoi un filtre de lecture fausserait un livrable.
  // Le numéro d'unité est joint aux lignes affichées pour que le tri de la
  // colonne fonctionne comme les autres.
  const parcellesAffichees = trierListe(
    filtrerTexte(parcelles.map((o) => ({ ...o, _unite: unitesF?.numero.get(o.codeParcelle) || 0 })), qParcelles,
      ['codeParcelle', 'commune', 'departement', 'region', 'adresse', 'natureCulture', 'codeDroit']),
    triParcelles);

  // Vue par immeuble : un lot par ligne devient illisible passé quelques
  // centaines. On regroupe par parcelle en comptant les lots.
  const immeublesListe = (() => {
    const m = new Map();
    locaux.forEach((l) => {
      const k = l.codeParcelle || '(sans référence)';
      if (!m.has(k)) {
        m.set(k, { ...l, nbLots: 0, titres: new Set(), batiments: new Set() });
      }
      const e = m.get(k);
      e.nbLots += 1;
      if (l.codeDroit) e.titres.add(l.codeDroit);
      if (l.batiment) e.batiments.add(l.batiment);
      return e;
    });
    return [...m.values()].map((e) => ({
      ...e,
      titresTxt: [...e.titres].join(' ; '),
      batimentsTxt: [...e.batiments].sort().join(', '),
    }));
  })();

  // Locaux par parcelle, pour le bloc « LOCAUX BÂTIS » de la page 2 du document.
  // Même source que la vue par immeuble, structurée pour l'URL.
  const batiParRef = (() => {
    const m = new Map();
    locaux.forEach((l) => {
      if (!l.codeParcelle) return;
      if (!m.has(l.codeParcelle)) m.set(l.codeParcelle, { bats: new Set(), lots: [] });
      const e = m.get(l.codeParcelle);
      if (l.batiment) e.bats.add(l.batiment);
      e.lots.push([l.batiment, l.entree, l.niveau, l.porte]);
    });
    return m;
  })();

  // ---- BÂTI DANS LE PLAN À LA CARTE — demandé par JFD le 28/09/2026 --------
  // Le document transmettait déjà la grille des locaux, mais on cochait à
  // l'aveugle : rien ne disait quelle parcelle porte des lots. Même comptage que
  // suffixeBati, pour que l'écran annonce ce que le document imprimera :
  // bâtiments comptés PAR PARCELLE (le code bâtiment est relatif à sa parcelle,
  // correctif du 03/09), et au moins un bâtiment dès qu'il y a un lot.
  const batiDeRef = (r) => {
    const e = batiParRef.get(r);
    if (!e || !e.lots.length) return null;
    return { bats: Math.max(1, e.bats.size), lots: e.lots.length };
  };
  const carteBati = carteRefs.reduce((t, r) => {
    const b = batiDeRef(r);
    if (b) { t.parcelles += 1; t.bats += b.bats; t.lots += b.lots; }
    return t;
  }, { parcelles: 0, bats: 0, lots: 0 });
  const refsBatiesCommune = carteCommuneObj
    ? carteCommuneObj.sectionsTriees.flatMap((s) => s.lignes.filter((l) => batiDeRef(l.ref)).map((l) => l.ref))
    : [];
  // Coche d'un geste les parcelles bâties de la commune, SANS décocher le reste
  // (le panier est additif), et déplie les sections concernées pour qu'on voie
  // ce qui vient d'être coché.
  const cocherBatiesCarte = () => {
    if (!carteCommuneObj || !refsBatiesCommune.length) return;
    setCarteSel((sel) => new Set([...sel, ...refsBatiesCommune]));
    const cles = carteCommuneObj.sectionsTriees
      .filter((s) => s.lignes.some((l) => batiDeRef(l.ref))).map((s) => s.cle);
    setCarteDepliees((d) => new Set([...d, ...cles]));
  };

  const locauxAffiches = trierListe(
    filtrerTexte(locaux, qLocaux,
      ['codeParcelle', 'commune', 'departement', 'adresse', 'batiment', 'entree', 'niveau', 'porte', 'codeDroit']),
    triLocaux);
  const immeublesAffiches = trierListe(
    filtrerTexte(immeublesListe, qLocaux,
      ['codeParcelle', 'commune', 'departement', 'adresse', 'batimentsTxt', 'titresTxt']),
    triLocaux);

  // Nombre d'immeubles distincts : un même lot peut apparaître deux fois à des
  // titres différents (propriétaire ET gérant), ce ne sont pas des doublons.
  const immeubles = new Set(locaux.map((l) => l.codeParcelle).filter(Boolean)).size;

  // Forme juridique affichable, une seule fois pour l'interface et les exports.
  // ⚠ L'API Recherche d'Entreprises renvoie la CHAÎNE « N/C » quand elle ne la
  // connaît pas : un repli par « || » ne se déclenche donc pas. Il faut tester
  // la valeur, pas seulement sa présence.
  const formeJuridiqueAffichee = () => {
    const api = (selectedCompany?.formeJuridique || '').trim();
    if (api && api.toUpperCase() !== 'N/C') return api;
    const src = parcelles[0] || locaux[0] || {};
    return src.formeJuridiqueLibelle
      ? `${src.formeJuridiqueLibelle} (${src.formeJuridique})`
      : 'forme juridique non communiquée';
  };

  const computeStats = () => {
    const byDept = {};
    const byCommune = {};
    const vuesDept = new Set(), vuesComm = new Set();
    parcelles.forEach(p => {
      const dept = p.departement || 'N/C';
      const comm = p.commune || 'N/C';
      // Les surfaces ne s'additionnent qu'une fois par parcelle (cf. surfaceDistincte).
      const cleD = dept + '|' + p.codeParcelle, cleC = comm + '|' + p.codeParcelle;
      const neufD = p.codeParcelle && !vuesDept.has(cleD);
      const neufC = p.codeParcelle && !vuesComm.has(cleC);
      if (neufD) vuesDept.add(cleD);
      if (neufC) vuesComm.add(cleC);
      if (!byDept[dept]) byDept[dept] = { count: 0, surface: 0 };
      byDept[dept].count++;
      if (neufD) byDept[dept].surface += (p.contenance || 0);
      if (!byCommune[comm]) byCommune[comm] = { count: 0, surface: 0, departement: dept };
      byCommune[comm].count++;
      if (neufC) byCommune[comm].surface += (p.contenance || 0);
    });
    const totalCount = parcelles.length;
    const depts = Object.entries(byDept)
      .map(([nom, d]) => ({ nom, ...d, pct: Math.round((d.count / totalCount) * 100) }))
      .sort((a, b) => b.count - a.count);
    const communes = Object.entries(byCommune)
      .map(([nom, c]) => ({ nom, ...c, pct: Math.round((c.count / totalCount) * 100) }))
      .sort((a, b) => b.count - a.count);
    return { depts, communes };
  };

  // Dessine le bandeau de marque sur un canvas et renvoie un PNG (dataURL)
  const drawBannerDataUrl = (wPx, hPx) => {
    const scale = 2;
    const cv = document.createElement('canvas');
    cv.width = wPx * scale;
    cv.height = hPx * scale;
    const ctx = cv.getContext('2d');
    ctx.scale(scale, scale);
    const drawSpaced = (text, x, y, gap) => {
      let cx = x;
      for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + gap; }
      return cx;
    };
    ctx.fillStyle = '#0F2238';
    ctx.fillRect(0, 0, wPx, hPx);
    ctx.fillStyle = '#E3CC7A';
    ctx.fillRect(0, hPx - 3, wPx, 3);
    ctx.textBaseline = 'middle';
    let x = 40;
    ctx.fillStyle = '#ffffff';
    ctx.font = "bold 34px Georgia, 'Times New Roman', serif";
    ctx.fillText('FIDAL', x, 70);
    x += ctx.measureText('FIDAL').width + 10;
    ctx.fillStyle = '#E3CC7A';
    ctx.font = "bold 40px Georgia, 'Times New Roman', serif";
    ctx.fillText('/', x, 70);
    x += ctx.measureText('/').width + 12;
    ctx.fillStyle = '#ffffff';
    ctx.font = "15px 'Segoe UI', Arial, sans-serif";
    x = drawSpaced('NOTAIRES', x, 70, 3) + 22;
    ctx.strokeStyle = 'rgba(101,125,150,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 42); ctx.lineTo(x, 108); ctx.stroke();
    x += 26;
    ctx.fillStyle = '#ffffff';
    ctx.font = "bold 46px Georgia, 'Times New Roman', serif";
    ctx.fillText('REDPAR', x, 62);
    ctx.fillStyle = '#6DD5DC';
    ctx.font = "14px 'Segoe UI', Arial, sans-serif";
    drawSpaced('PATRIMOINE FONCIER DES PERSONNES MORALES', x + 2, 98, 3);
    const ps = 54, px = wPx - 40 - ps, py = 48;
    const poly = [[5, 4], [19, 7], [20, 17], [8, 20], [4, 11]].map(([a, b]) => [px + (a / 24) * ps, py + (b / 24) * ps]);
    ctx.strokeStyle = '#33838B';
    ctx.fillStyle = '#33838B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    poly.forEach((pt, i) => (i ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1])));
    ctx.closePath(); ctx.stroke();
    poly.forEach(pt => { ctx.beginPath(); ctx.arc(pt[0], pt[1], 2.4, 0, Math.PI * 2); ctx.fill(); });
    return cv.toDataURL('image/png');
  };

  // Fabrique d'onglet à la charte FIDAL, partagée par les deux volets : même
  // bandeau, même ligne de sujet, mêmes en-têtes navy et or, même filtre
  // automatique. Un seul endroit à corriger le jour où la charte bouge.
  // ⚠ DEUX PLAFONDS D'EXCEL SUR LES LIENS HYPERTEXTE (23/09/2026). Excel refuse
  // d'ouvrir — ou « répare » en vidant la feuille de ses liens — un classeur qui
  // dépasse l'un des deux :
  //  1. 65 530 liens hypertexte PAR FEUILLE. « Tous les biens » empile parcelles
  //     et locaux avec QUATRE colonnes de liens : au-delà de 16 380 lignes, le
  //     plafond est crevé (17 087 lignes × 4 = 68 348). C'est ce qui a rendu
  //     l'export « tout » inouvrable depuis l'ajout de la colonne « Plan annoté ».
  //  2. ~2 080 caractères par lien. Un lien PAINT avec contour peut s'en approcher
  //     (l'onglet des assiettes se protégeait déjà, pas les autres).
  // Les liens en trop deviennent du TEXTE « voir à l'écran », colonne par colonne
  // dans l'ordre de sacrifice indiqué par l'appelant (la moins utile d'abord),
  // jamais ligne par ligne : toutes les lignes gardent les mêmes colonnes actives.
  const EXCEL_MAX_LIENS_FEUILLE = 65000;   // marge sous le plafond de 65 530
  const EXCEL_MAX_CARS_LIEN = 2000;        // marge sous le plafond de ~2 080
  const VOIR_ECRAN = 'voir à l\'écran';
  const POLICE_VOIR_ECRAN = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF6B7280' } };

  const ajouterOnglet = (wb, { nom, headers, widths, sujet, lignes, remplir, aligner, ordreSacrifice }) => {
    const numCols = headers.length;
    const ws = wb.addWorksheet(nom, { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.columns = widths.map((w) => ({ width: w }));

    // Largeur du bandeau = largeur RÉELLE du tableau, et non une valeur fixe.
    // Une colonne Excel de largeur w (en caractères) mesure environ w × 7 + 5
    // pixels avec Calibri 11. Les deux onglets n'ayant pas les mêmes colonnes
    // (190 unités pour les parcelles, 200 pour les locaux), un bandeau figé à
    // 1 240 px s'arrêtait avant le bord droit du tableau, différemment sur
    // chacun. L'ancrage « br » sur la dernière colonne verrouille le bord.
    const bannerW = widths.reduce((t, w) => t + Math.round(w * 7) + 5, 0);
    const bannerH = 150;
    ws.getRow(1).height = bannerH * 0.75;   // px -> points
    const imgId = wb.addImage({ base64: drawBannerDataUrl(bannerW, bannerH), extension: 'png' });
    // editAs: 'twoCell' est INDISPENSABLE. Par défaut ExcelJS écrit
    // editAs="oneCell", qui signifie « déplacer l'image avec les cellules mais
    // ne pas la redimensionner » : Excel conserve alors la taille propre de
    // l'image et ignore le coin inférieur droit de l'ancrage, si bien que le
    // bandeau s'arrêtait avant le bord du tableau. Avec 'twoCell', l'image est
    // dimensionnée sur la zone ancrée, donc de A1 au bord de la dernière
    // colonne, quelles que soient les largeurs choisies.
    ws.addImage(imgId, {
      tl: { col: 0, row: 0 },
      br: { col: numCols, row: 1 },
      editAs: 'twoCell',
    });

    ws.mergeCells(2, 1, 2, numCols);
    const sujetCell = ws.getCell(2, 1);
    sujetCell.value = sujet;
    sujetCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF0F2238' } };
    sujetCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F4E0' } };
    sujetCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 18;

    // Hauteur de l'en-tête calculée depuis le repli de chaque intitulé dans sa
    // colonne : à 24 points figés, « Nature culture » ou « Lot (bât./entrée/
    // niv./porte) » se renvoyaient à la ligne puis se faisaient rogner.
    const lignesEntete = Math.max(...headers.map((h, i) =>
      Math.ceil(String(h).length / Math.max(widths[i] - 1, 4))));
    const headerRow = ws.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFE3CC7A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2238' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'medium', color: { argb: 'FFE3CC7A' } } };
    });
    headerRow.height = Math.max(24, lignesEntete * 14 + 10);

    const navy = { name: 'Calibri', size: 10, color: { argb: 'FF0F2238' } };
    const estLien = (v) => v && typeof v === 'object' && typeof v.hyperlink === 'string';
    const enTexte = (cell) => {
      cell.value = VOIR_ECRAN;
      cell.font = POLICE_VOIR_ECRAN;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    };
    const liensParColonne = new Array(numCols + 1).fill(0);
    let liensTropLongs = 0;
    lignes.forEach((item, i) => {
      const row = ws.getRow(i + 4);
      remplir(row, item, i);
      for (let c = 1; c <= numCols; c++) {
        const cell = row.getCell(c);
        const a = aligner(c);
        if (!a.styleLibre) cell.font = navy;
        if (a.nombre) { cell.alignment = { horizontal: 'right', vertical: 'middle' }; cell.numFmt = '#,##0'; }
        else if (a.centre) cell.alignment = { horizontal: 'center', vertical: 'middle' };
        else cell.alignment = { vertical: 'middle' };
        // Plafond 2 : un lien trop long ferait « réparer » le classeur.
        if (estLien(cell.value)) {
          if (cell.value.hyperlink.length > EXCEL_MAX_CARS_LIEN) { enTexte(cell); liensTropLongs++; }
          else liensParColonne[c]++;
        }
      }
    });

    // Plafond 1 : trop de liens sur la feuille. On retire des colonnes ENTIÈRES,
    // dans l'ordre de sacrifice, jusqu'à repasser sous la marge.
    let total = liensParColonne.reduce((t, n) => t + n, 0);
    const sacrifiees = [];
    if (total > EXCEL_MAX_LIENS_FEUILLE) {
      const ordre = (ordreSacrifice && ordreSacrifice.length)
        ? ordreSacrifice
        : headers.map((_, k) => numCols - k);   // défaut : dernière colonne d'abord
      for (const c of ordre) {
        if (total <= EXCEL_MAX_LIENS_FEUILLE) break;
        if (!liensParColonne[c]) continue;
        for (let i = 0; i < lignes.length; i++) {
          const cell = ws.getRow(i + 4).getCell(c);
          if (estLien(cell.value)) enTexte(cell);
        }
        total -= liensParColonne[c];
        liensParColonne[c] = 0;
        sacrifiees.push(headers[c - 1]);
      }
    }
    if (sacrifiees.length || liensTropLongs) {
      const avert = [];
      if (sacrifiees.length) avert.push(`Excel plafonne à 65 530 liens par feuille : colonne(s) « ${sacrifiees.join(' », « ')} » livrée(s) sans lien (voir à l'écran)`);
      if (liensTropLongs) avert.push(`${liensTropLongs} lien(s) trop long(s) pour Excel remplacé(s) par « voir à l'écran »`);
      sujetCell.value = `${sujet}  |  ⚠ ${avert.join('  |  ')}`;
    }

    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + lignes.length, column: numCols } };
    return ws;
  };

  // Lien cartographique : par coordonnées si la parcelle est géocodée, sinon
  // par adresse. Sans repli, la colonne resterait vide pour les 3 % de
  // parcelles absentes du plan cadastral.
  // Distinguer « sans objet » de « non renseigné » : un local n'a pas de nature
  // de culture, une parcelle n'a pas de numéro de lot. Un blanc laisserait
  // croire à une donnée manquante.
  const SANS_OBJET = '—';

  // VUE AÉRIENNE IGN d'abord, Google en repli. Le repli n'est pas un confort :
  // sans contour, lienVueAerienne rend null, et une colonne vide priverait la
  // parcelle de toute vue du ciel.
  const lienCarte = (o) => lienVueAerienne(o.codeParcelle, o.commune,
      contours?.get(o.codeParcelle), o.contenance, null, o.adresse)
    || buildSatelliteLink(o.coordonnees)
    || (o.adresse && o.commune
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${o.adresse} ${o.commune}`)}`
      : null);

  const exportExcel = async () => {
    if (!parcelles.length || !window.ExcelJS) {
      if (!window.ExcelJS) alert("Librairie Excel (ExcelJS) non chargée");
      return;
    }
    setExportingExcel(true);
    try {
      const ExcelJS = window.ExcelJS;
      const wb = new ExcelJS.Workbook();
      const fj = formeJuridiqueAffichee();
      const sujet = (quoi, n) => `${selectedCompany?.nom || ''}  |  SIREN : ${selectedCompany?.siren || ''}`
        + `  |  ${selectedCompany?.statut === 'Cessée' ? 'SOCIÉTÉ CESSÉE' : 'société active'}`
        + `  |  ${fj}  |  ${n.toLocaleString('fr-FR')} ${quoi}`
        + `  |  Source : fichiers des personnes morales (DGFiP), situation au 1er janvier ${millesime}`
        + ` — Licence Ouverte 2.0  |  ${libelleFiltre}`
        + `  |  Généré le ${new Date().toLocaleDateString('fr-FR')}`;

      // --- Onglet 1 : tous les biens, bâti et non bâti confondus ---
      // Placé EN PREMIER : c'est la vue d'ensemble, celle qu'on ouvre pour
      // instruire un dossier. Les deux onglets de détail suivent.
      // Tri par commune puis référence cadastrale : l'ordre dans lequel on
      // instruit un dossier. Le code INSEE départage les communes homonymes de
      // départements différents.
      const tousBiens = [
        ...parcelles.map((o) => ({ ...o, _bati: false })),
        ...locaux.map((o) => ({ ...o, _bati: true })),
      ].sort((a, b) =>
        (a.commune || '').localeCompare(b.commune || '', 'fr')
        || (a.codeInsee || '').localeCompare(b.codeInsee || '')
        || (a.codeParcelle || '').localeCompare(b.codeParcelle || '')
        || (a._bati ? 1 : 0) - (b._bati ? 1 : 0)
        || `${a.batiment || ''}${a.entree || ''}${a.niveau || ''}${a.porte || ''}`
          .localeCompare(`${b.batiment || ''}${b.entree || ''}${b.niveau || ''}${b.porte || ''}`));

      // Surface à sommer : renseignée UNE SEULE FOIS par parcelle. Une parcelle
      // revient autant de fois qu'elle a de titulaires de droits — la SNCF
      // compte 315 234 lignes pour 159 723 parcelles — donc totaliser la
      // contenance répétée surévaluerait la surface de près du double.
      const dejaComptee = new Set();
      tousBiens.forEach((o) => {
        o._surfaceASommer = (!o._bati && o.codeParcelle && !dejaComptee.has(o.codeParcelle)
          && o.contenance) ? o.contenance : null;
        if (o._surfaceASommer) dejaComptee.add(o.codeParcelle);
      });

      if (tousBiens.length) {
        // Fonds CLAIRS : sur un dossier où 15 451 lignes sur 17 087 sont du
        // bâti, des aplats saturés écrasent la lecture. Le beige et le cyan
        // pâle de la charte suffisent, le symbole et le mot portant le reste.
        const BEIGE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5EDD3' } };
        const CYAN_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDFF1F3' } };
        const NAVY_TEXTE = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2238' } };

        // ⚠ UNE FEUILLE PAR COMMUNE (décision JFD du 23/09/2026). L'ancienne
        // feuille unique « Tous les biens » crevait le plafond Excel de 65 530
        // liens par feuille dès 16 380 lignes (quatre colonnes de liens), et le
        // classeur ne s'ouvrait plus. Répartir par commune garde les quatre
        // liens partout ; la vue d'ensemble passe dans une feuille « Sommaire »
        // en tête, une ligne par commune, avec un lien interne vers son onglet.
        const cleCommune = (o) => o.codeInsee || (o.commune || '').toUpperCase() || '?';
        const groupes = new Map();
        tousBiens.forEach((o) => {
          const k = cleCommune(o);
          if (!groupes.has(k)) groupes.set(k, { cle: k, commune: o.commune || '', codeInsee: o.codeInsee || '',
            departement: o.departement || '', region: o.region || '', lignes: [] });
          groupes.get(k).lignes.push(o);
        });
        const communes = [...groupes.values()].sort((a, b) =>
          a.departement.localeCompare(b.departement, 'fr') || a.commune.localeCompare(b.commune, 'fr')
          || a.codeInsee.localeCompare(b.codeInsee));

        // Nom d'onglet Excel : 31 caractères au plus, sans [ ] : * ? / \ ni
        // apostrophe en tête ou en queue, unique dans le classeur. En cas
        // d'homonymie (communes de départements différents), suffixe INSEE.
        const nomsPris = new Set(['Sommaire', 'Écarts de contenance', 'Parcelles', 'Locaux',
          'Locaux sans le sol', 'Sources et limites']);
        const nomOnglet = (g) => {
          const propre = (s) => String(s || '').replace(/[\[\]:*?\/\\"]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '');
          let base = propre(g.commune) || propre(g.codeInsee) || 'Commune';
          let nom = base.slice(0, 31);
          if (nomsPris.has(nom)) {
            const suf = ` ${g.codeInsee || nomsPris.size}`;
            nom = base.slice(0, 31 - suf.length) + suf;
          }
          let n = 2;
          while (nomsPris.has(nom)) { const suf = ` (${n++})`; nom = base.slice(0, 31 - suf.length) + suf; }
          nomsPris.add(nom);
          return nom;
        };
        communes.forEach((g) => { g.onglet = nomOnglet(g); });

        // --- Feuille 1 : SOMMAIRE, une ligne par commune ---
        const ecartsDe = (g) => coherence.ecarts.filter((e) => cleCommune(e) === g.cle).length;
        communes.forEach((g) => {
          g.nbParcelles = g.lignes.filter((o) => !o._bati).length;
          g.nbLocaux = g.lignes.filter((o) => o._bati).length;
          g.surface = g.lignes.reduce((t, o) => t + (o._surfaceASommer || 0), 0);
          g.nbEcarts = ecartsDe(g);
        });
        const wsS = ajouterOnglet(wb, {
          nom: 'Sommaire',
          headers: ['#', 'Commune', 'Code INSEE', 'Département', 'Région',
            'Lignes non bâti', 'Lignes bâti', 'Surface à sommer (m²)', 'Écarts de contenance', 'Feuille'],
          widths: [5, 30, 12, 20, 22, 14, 12, 20, 18, 16],
          sujet: sujet(`bien(s) répartis sur ${communes.length} commune(s) — une feuille par commune, ● non bâti, ■ bâti`, tousBiens.length),
          lignes: communes,
          aligner: (c) => ({ centre: c === 1 || c === 3, nombre: c >= 6 && c <= 9, styleLibre: c === 10 }),
          remplir: (row, g, i) => {
            row.getCell(1).value = i + 1;
            row.getCell(2).value = g.commune;
            row.getCell(3).value = g.codeInsee;
            row.getCell(4).value = g.departement;
            row.getCell(5).value = g.region;
            row.getCell(6).value = g.nbParcelles;
            row.getCell(7).value = g.nbLocaux;
            row.getCell(8).value = g.surface || '';
            row.getCell(9).value = g.nbEcarts;
            // Lien INTERNE vers l'onglet, par la FORMULE LIEN_HYPERTEXTE et non par
            // un objet { text, hyperlink } : pour une cible « #'Feuille'!A4 »,
            // ExcelJS écrit une relation externe dont la cible n'est pas une URI,
            // et Excel « répare » le classeur en supprimant tous les liens de la
            // feuille (constaté le 23/09/2026). La formule ne crée aucune relation.
            // L'apostrophe se double dans la référence de feuille.
            const cell = row.getCell(10);
            cell.value = { formula: `HYPERLINK("#'${g.onglet.replace(/'/g, "''")}'!A4","Ouvrir")`, result: 'Ouvrir' };
            cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF33838B' } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          },
        });
        // Ligne de total sous le sommaire.
        const rT = wsS.getRow(4 + communes.length);
        const gras = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2238' } };
        rT.getCell(2).value = 'TOTAL';
        rT.getCell(6).value = communes.reduce((t, g) => t + g.nbParcelles, 0);
        rT.getCell(7).value = communes.reduce((t, g) => t + g.nbLocaux, 0);
        rT.getCell(8).value = communes.reduce((t, g) => t + g.surface, 0);
        rT.getCell(9).value = communes.reduce((t, g) => t + g.nbEcarts, 0);
        for (let c = 1; c <= 10; c++) {
          const cell = rT.getCell(c);
          cell.font = gras;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5EDD3' } };
          cell.border = { top: { style: 'medium', color: { argb: 'FF0F2238' } } };
          if (c >= 6 && c <= 9) { cell.alignment = { horizontal: 'right', vertical: 'middle' }; cell.numFmt = '#,##0'; }
        }

        // --- Feuilles suivantes : UNE PAR COMMUNE, colonnes de l'ancienne
        // feuille « Tous les biens », tri par référence cadastrale ---
        communes.forEach((g) => ajouterOnglet(wb, {
          nom: g.onglet,
          // ⚠ ORDRE ALIGNÉ SUR L'ÉCRAN — décision JFD du 28/09/2026 : Commune,
          // Adresse, puis référence courte (préfixe, section, numéro), puis la
          // NATURE DU SOL des locaux détenus sans le sol. La référence complète à
          // 14 caractères est gardée en DERNIÈRE colonne : d'autres outils du
          // cabinet (FUSION, acte de TUP) relisent ces exports et s'y appuient.
          headers: ['#', 'Nature', 'Commune', 'Adresse', 'Référence (préfixe section numéro)', 'Sol',
            'Département', 'Région',
            'Surface parcelle (m²)', 'Surface à sommer (m²)', 'Surface plan (m²)',
            'Écart (m²)', 'Nature culture', 'Local bât./ent./niv./porte', 'Droit',
            'Unité foncière', 'Vue aérienne', 'Extrait DGFiP', 'Plan colorisé', 'Plan annoté',
            'Référence complète'],
          widths: [5, 16, 22, 32, 20, 24, 18, 20, 16, 17, 15, 13, 16, 27, 26, 15, 16, 16, 16, 16, 18],
          sujet: sujet(`bien(s) à ${g.commune}${g.codeInsee ? ` (INSEE ${g.codeInsee})` : ''}${g.departement ? ` — ${g.departement}` : ''} — ● non bâti, ■ bâti`, g.lignes.length),
          lignes: g.lignes,
          // Au-delà du plafond Excel (improbable sur une seule commune), on lâche
          // d'abord la vue aérienne, puis le plan annoté, puis l'extrait brut ;
          // « Colorier » — l'outil de travail — est le dernier à céder.
          ordreSacrifice: [17, 20, 18, 19],
          aligner: (c) => ({ centre: c === 1 || c === 5 || c === 13 || c === 14 || c === 16,
            nombre: c >= 9 && c <= 12, styleLibre: c === 2 || (c >= 17 && c <= 20) }),
          remplir: (row, o, i) => {
            row.getCell(1).value = i + 1;
            // Trois marqueurs redondants : couleur, symbole et mot. Le tableau
            // reste lisible imprimé en noir et blanc, ou par un daltonien.
            const nat = row.getCell(2);
            nat.value = o._bati ? '■ BÂTI' : '● NON BÂTI';
            nat.fill = o._bati ? CYAN_FILL : BEIGE_FILL;
            nat.font = NAVY_TEXTE;
            nat.alignment = { horizontal: 'center', vertical: 'middle' };
            row.getCell(3).value = o.commune || '';
            row.getCell(4).value = o.adresse || '';
            row.getCell(5).value = refCourte(o.codeParcelle);
            // Nature du sol, seulement là où la société détient des locaux sans
            // le sol ; même qualification qu'à l'écran et dans le document.
            const ns = natureSol(o.codeParcelle);
            row.getCell(6).value = ns ? LIBELLE_SOL[ns][0] : SANS_OBJET;
            row.getCell(7).value = o.departement || '';
            row.getCell(8).value = o.region || '';
            row.getCell(21).value = o.codeParcelle || '';
            // Un tiret marque le SANS OBJET ; une cellule vide en colonne 9
            // signifie « surface déjà comptée sur une ligne précédente ».
            row.getCell(9).value = o._bati ? SANS_OBJET : (o.contenance || 0);
            row.getCell(10).value = o._bati ? SANS_OBJET : (o._surfaceASommer || '');
            // Contrôle de cohérence : contenance du PLAN et écart avec la matrice.
            const ec = o._bati ? null : ecartDe(o);
            row.getCell(11).value = o._bati ? SANS_OBJET
              : (o.contenanceCadastre != null ? Number(o.contenanceCadastre) : '');
            row.getCell(12).value = ec == null ? (o._bati ? SANS_OBJET : '') : ec;
            row.getCell(13).value = o._bati ? SANS_OBJET : (o.natureCulture || '');
            row.getCell(14).value = o._bati
              ? [o.batiment, o.entree, o.niveau, o.porte].filter(Boolean).join(' / ')
              : SANS_OBJET;
            row.getCell(15).value = o.codeDroit || '';
            // Unité foncière : numéro, et nombre de parcelles quand il y en a
            // plusieurs d'un seul tenant. Un tiret pour le bâti et pour les
            // parcelles sans contour, qui n'ont pas pu être regroupées.
            const nU = unitesF?.numero.get(o.codeParcelle);
            const uu = nU ? unitesF.unites[nU - 1] : null;
            row.getCell(16).value = !uu ? SANS_OBJET
              : uu.membres.length > 1 ? `${nU} (${uu.membres.length} parcelles)` : String(nU);
            const lien = lienCarte(o);
            const cell = row.getCell(17);
            if (lien) {
              cell.value = { text: o.coordonnees ? 'Voir (parcelle)' : 'Voir (adresse)', hyperlink: lien };
              cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF33838B' } };
              cell.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cell.value = '';
            // Deux liens, deux usages. « Extrait DGFiP » livre le PDF brut, pièce
            // autonome qu'on peut joindre à un dossier. « Plan colorisé » ouvre
            // PAINT, qui génère l'extrait ET colorie la parcelle en carmin — c'est
            // l'outil de travail, et c'est de là que part l'utilisateur en pratique.
            const extrait = lienExtraitCadastral(o.codeParcelle, contours?.get(o.codeParcelle));
            const cellEx = row.getCell(18);
            if (extrait) {
              cellEx.value = { text: 'Extrait DGFiP', hyperlink: extrait };
              cellEx.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF0F2238' } };
              cellEx.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellEx.value = '';
            const colorise = lienPaintColorise(o.codeParcelle, o.commune, contours?.get(o.codeParcelle));
            const cellCo = row.getCell(19);
            if (colorise) {
              cellCo.value = { text: 'Colorier', hyperlink: colorise };
              cellCo.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FFA01040' } };
              cellCo.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellCo.value = '';
            // Plan colorié ET annoté : désignation cadastrale et contenance en
            // hectares, ares, centiares, portées sous le titre de l'extrait.
            const annote = lienPaintAnnote(o.codeParcelle, o.commune, contours?.get(o.codeParcelle), o.contenance, null, o.adresse);
            const cellAn = row.getCell(20);
            if (annote) {
              cellAn.value = { text: 'Annoté', hyperlink: annote };
              cellAn.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF0F2238' } };
              cellAn.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellAn.value = '';
          },
        }));
      }

      // --- Onglet 2 : la liste courte des écarts de contenance ---
      // C'est la feuille qu'on emporte : les parcelles à instruire, et elles
      // seules. Absente du classeur s'il n'y a rien à signaler.
      if (coherence.ecarts.length) {
        ajouterOnglet(wb, {
          nom: 'Écarts de contenance',
          headers: ['#', 'Ampleur', 'Référence cadastrale', 'Commune', 'Département',
            'Adresse', 'Matrice (m²)', 'Plan (m²)', 'Écart (m²)', 'Écart (%)', 'Droit', 'Vue aérienne',
            'Extrait DGFiP', 'Plan colorisé', 'Plan annoté'],
          widths: [5, 12, 19, 22, 18, 32, 14, 13, 13, 12, 26, 16, 16, 16, 16],
          sujet: `${selectedCompany?.nom || ''}  |  ${coherence.ecarts.length} écart(s) sur `
            + `${coherence.controlees} parcelle(s) contrôlée(s)  |  ${coherence.concordantes} concordante(s)`
            + `  |  Matrice DGFiP contre plan cadastral (version Etalab)  |  Écart notable au-delà de 2 m² ou 1 %`,
          lignes: coherence.ecarts,
          ordreSacrifice: [12, 15, 13, 14],
          aligner: (c) => ({ centre: c === 1 || c === 2, nombre: c >= 7 && c <= 10, styleLibre: c >= 12 }),
          remplir: (row, o, i) => {
            row.getCell(1).value = i + 1;
            row.getCell(2).value = o._classe === 'notable' ? 'NOTABLE' : 'mineur';
            row.getCell(3).value = o.codeParcelle || '';
            row.getCell(4).value = o.commune || '';
            row.getCell(5).value = o.departement || '';
            row.getCell(6).value = o.adresse || '';
            row.getCell(7).value = Number(o.contenance || 0);
            row.getCell(8).value = Number(o.contenanceCadastre || 0);
            row.getCell(9).value = o._ecart;
            row.getCell(10).value = o.contenance
              ? Math.round(1000 * o._ecart / Number(o.contenance)) / 10 : '';
            row.getCell(11).value = o.codeDroit || '';
            const lien = lienCarte(o);
            const cell = row.getCell(12);
            if (lien) {
              cell.value = { text: o.coordonnees ? 'Voir (parcelle)' : 'Voir (adresse)', hyperlink: lien };
              cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF33838B' } };
              cell.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cell.value = '';
            const extrait = lienExtraitCadastral(o.codeParcelle, contours?.get(o.codeParcelle));
            const cellEx = row.getCell(13);
            if (extrait) {
              cellEx.value = { text: 'Extrait DGFiP', hyperlink: extrait };
              cellEx.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF0F2238' } };
              cellEx.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellEx.value = '';
            const annote2 = lienPaintAnnote(o.codeParcelle, o.commune, contours?.get(o.codeParcelle), o.contenance, null, o.adresse);
            const cellAn2 = row.getCell(15);
            if (annote2) {
              cellAn2.value = { text: 'Annoté', hyperlink: annote2 };
              cellAn2.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF0F2238' } };
              cellAn2.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellAn2.value = '';
            const colorise = lienPaintColorise(o.codeParcelle, o.commune, contours?.get(o.codeParcelle));
            const cellCo = row.getCell(14);
            if (colorise) {
              cellCo.value = { text: 'Colorier', hyperlink: colorise };
              cellCo.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FFA01040' } };
              cellCo.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cellCo.value = '';
          },
        });
      }

      // --- Onglet 3 : le non bâti seul ---
      ajouterOnglet(wb, {
        nom: 'Parcelles',
        headers: ['#', 'Référence cadastrale', 'Commune', 'Département', 'Région', 'Adresse', 'Surface (m²)', 'Nature culture', 'Droit', 'Vue aérienne'],
        widths: [5, 18, 22, 18, 22, 35, 12, 14, 26, 18],
        sujet: sujet('parcelle(s)', totalParcelles),
        lignes: parcelles,
        aligner: (c) => ({ centre: c === 1 || c === 8, nombre: c === 7, styleLibre: c === 10 }),
        remplir: (row, p, i) => {
          row.getCell(1).value = i + 1;
          row.getCell(2).value = p.codeParcelle || '';
          row.getCell(3).value = p.commune || '';
          row.getCell(4).value = p.departement || '';
          row.getCell(5).value = p.region || '';
          row.getCell(6).value = p.adresse || '';
          row.getCell(7).value = p.contenance || 0;
          row.getCell(8).value = p.natureCulture || '';
          row.getCell(9).value = p.codeDroit || '';
          const lien = lienCarte(p);
          const cell = row.getCell(10);
          if (lien) {
            cell.value = { text: p.coordonnees ? 'Voir (parcelle)' : 'Voir (adresse)', hyperlink: lien };
            cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF33838B' } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          } else cell.value = '';
        },
      });

      // --- Onglet 4 : le bâti seul. Ni surface ni invariant dans la source : un lot
      // s'identifie par bâtiment / entrée / niveau / porte sur sa parcelle. ---
      if (locaux.length) {
        ajouterOnglet(wb, {
          nom: 'Locaux',
          headers: ['#', 'Référence parcelle', 'Commune', 'Département', 'Région', 'Adresse', 'Bâtiment', 'Entrée', 'Niveau', 'Porte', 'Droit', 'Vue aérienne'],
          widths: [5, 18, 22, 18, 22, 35, 10, 8, 8, 10, 26, 18],
          sujet: sujet('local(aux)', totalLocaux),
          lignes: locaux,
          aligner: (c) => ({ centre: c === 1 || (c >= 7 && c <= 10), nombre: false, styleLibre: c === 12 }),
          remplir: (row, l, i) => {
            row.getCell(1).value = i + 1;
            row.getCell(2).value = l.codeParcelle || '';
            row.getCell(3).value = l.commune || '';
            row.getCell(4).value = l.departement || '';
            row.getCell(5).value = l.region || '';
            row.getCell(6).value = l.adresse || '';
            row.getCell(7).value = l.batiment || '';
            row.getCell(8).value = l.entree || '';
            row.getCell(9).value = l.niveau || '';
            row.getCell(10).value = l.porte || '';
            row.getCell(11).value = l.codeDroit || '';
            const lien = lienCarte(l);
            const cell = row.getCell(12);
            if (lien) {
              cell.value = { text: l.coordonnees ? 'Voir (parcelle)' : 'Voir (adresse)', hyperlink: lien };
              cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FF33838B' } };
              cell.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cell.value = '';
          },
        });
      }

      // --- Onglet : ASSIETTES DE COPROPRIÉTÉ (03/09/2026, addendum v11 § 5) ---
      // Présent seulement si la société détient des lots dont le sol n'est pas
      // à son compte. Les surfaces de cet onglet ne sont PAS dans le total.
      if (assiettes.length) {
        const libelleEtat = {
          syndicat: 'Syndicat recensé — assiette reconstituée',
          majic: 'Syndicat sans identifiant recherchable — identifié, assiette non reconstituée',
          autre_titulaire: 'Sol à une autre personne morale — bail emphytéotique, bail à construction ou volumes possibles',
          non_recense: 'Aucune personne morale au sol — titulaire hors fichier, nature du droit à établir',
          indisponible: 'Recherche inverse indisponible sur cette release FPMU',
          erreur: 'Recherche en échec',
          recherche: 'Recherche en cours à l\'export',
        };
        ajouterOnglet(wb, {
          nom: 'Locaux sans le sol',
          headers: ['#', 'Parcelle', 'Commune', 'Adresse', 'Locaux de la société',
            'Contenance plan (m²)', 'État', 'Syndicat', 'SIREN syndicat', 'Assiette entière (parcelles)',
            'Contenance assiette (m²)', 'Plan colorisé'],
          widths: [5, 19, 22, 30, 12, 14, 44, 40, 14, 50, 16, 16],
          sujet: `${selectedCompany?.nom || ''}  |  ${assiettes.length} parcelle(s) — la société y détient des LOCAUX sans le sol (copropriété seulement si le sol est à un syndicat)`
            + `  |  surfaces NON comprises dans le total du portefeuille  |  ni numéro de lot d'EDD ni tantièmes dans la source`,
          lignes: assiettes,
          aligner: (c) => ({ centre: c === 1 || c === 5, nombre: c === 6 || c === 11, styleLibre: c === 12 }),
          remplir: (row, a, i) => {
            const info = assiettesInfo ? assiettesInfo.get(a.codeParcelle) : null;
            const etat = info ? info.etat : 'recherche';
            const unite = (info && info.unite) || [];
            row.getCell(1).value = i + 1;
            row.getCell(2).value = a.codeParcelle;
            row.getCell(3).value = a.commune || '';
            row.getCell(4).value = a.adresse || '';
            row.getCell(5).value = a.nbLots;
            row.getCell(6).value = a.contenance != null ? Number(a.contenance) : '';
            row.getCell(7).value = (libelleEtat[etat] || etat) + (info && info.motif ? ` — ${info.motif}` : '');
            row.getCell(8).value = info && info.syndicat ? info.syndicat.denomination || '' : '';
            row.getCell(9).value = info && info.syndicat
              ? (info.syndicat.sirenReel ? info.syndicat.siren
                : (info.syndicat.siren ? `${info.syndicat.siren} (identifiant MAJIC, sans SIREN)` : (info.syndicat.majic ? `MAJIC ${info.syndicat.majic}` : '')))
              : '';
            row.getCell(10).value = unite.length ? unite.map((o) => designationCadastrale(o.codeParcelle)).join(' ; ') : (etat === 'syndicat' ? 'non calculée' : 'limitée à la parcelle des locaux');
            row.getCell(11).value = unite.length ? unite.reduce((t, o) => t + (Number(o.contenance) || 0), 0) : '';
            const refsUnite = unite.map((o) => o.codeParcelle);
            // ⚠ CANAL_EXCEL, et non le défaut : ce lien-ci part dans un
            // CLASSEUR, dont les hyperliens plafonnent vers 2 000 caractères.
            // Calibré large, il tomberait dans le repli « voir à l'écran »
            // ci-dessous et l'assiette perdrait son lien cliquable.
            const lien = refsUnite.length >= 2
              ? lienPaintUnite(refsUnite, surfaceParRef, contoursPlan, a.commune, adresseParRef, CANAL_EXCEL)
              : lienPaintColorise(a.codeParcelle, a.commune, contoursPlan?.get(a.codeParcelle));
            const cell = row.getCell(12);
            // ⚠ Le lien d'unité peut dépasser le plafond Excel (~2 000 caractères) :
            // on ne pose que ceux qui tiennent, les autres renvoient à l'écran.
            // ⚠ DEPUIS LE 04/09, lienPaintUnite RÉPOND NULL sur CANAL_EXCEL quand
            // il ne peut pas tenir — au-delà d'une dizaine de parcelles, le seul
            // tableau de désignation remplit le plafond. Le renvoi « voir à
            // l'écran » vaut donc aussi pour ce null, sinon la cellule resterait
            // VIDE et l'assiette paraîtrait sans plan.
            if (lien && lien.length <= 2000) {
              cell.value = { text: refsUnite.length >= 2 ? 'Assiette entière' : 'Colorier', hyperlink: lien };
              cell.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: 'FFA01040' } };
              cell.alignment = { horizontal: 'center', vertical: 'middle' };
            } else cell.value = (lien || refsUnite.length >= 2) ? 'voir à l\'écran' : '';
          },
        });
      }

      // --- Onglet 5 : mentions, à conserver dans tout livrable ---
      const wsM = wb.addWorksheet('Sources et limites');
      wsM.columns = [{ width: 120 }];
      [
        ['Source', `Fichiers des locaux et des parcelles des personnes morales (DGFiP), situation au 1er janvier ${millesime}.`],
        ['Licence', 'Licence Ouverte 2.0 (Etalab). Attribution requise.'],
        ['Géolocalisation', 'Plan cadastral informatisé (DGFiP, version Etalab). Position au centroïde de la parcelle.'],
        ['Portée', "Donnée de pré-contrôle. Seul le relevé de propriété ou l'état hypothécaire fait foi."],
        ['Périmètre', 'Personnes physiques, entreprises individuelles et sociétés unipersonnelles exclues par construction du fichier. Les personnes morales simplement locataires n\'y figurent pas.'],
        ['Surfaces', "La surface totale est calculée sur les parcelles distinctes : une parcelle figure autant de fois qu'elle a de titulaires de droits (propriétaire, gérant, syndic, usufruitier...)."],
        ['Feuilles « Sommaire » et feuilles par commune', "La première feuille récapitule le portefeuille commune par commune (lignes de non bâti et de bâti, surface à sommer, écarts de contenance) et ouvre chaque onglet communal par le lien « Ouvrir ». Chaque commune a ensuite sa feuille, bâti et non bâti confondus, triée par référence cadastrale. Ses colonnes suivent l'ordre de l'écran : commune, adresse, référence réduite au préfixe, à la section et au numéro, puis la nature du sol pour les locaux détenus sans le sol (assiette de copropriété, sol à un tiers, sol non identifié) ; la référence complète à quatorze caractères figure en dernière colonne. Deux colonnes de surface : « Surface parcelle » est la contenance, répétée sur chacune des lignes de la parcelle — ne la totalisez pas ; « Surface à sommer » ne la porte qu'une fois par parcelle, c'est celle-là qui se totalise sans erreur. Un tiret (—) signale une donnée SANS OBJET : un local n'a ni surface ni nature de culture dans la source, une parcelle n'a pas de numéro de lot. Une cellule VIDE en « Surface à sommer » signifie que la contenance a déjà été comptée sur une ligne précédente de la même parcelle."],
        ['Bâti', "La source ne fournit aucune surface pour les locaux, ni de numéro invariant : un local s'identifie par bâtiment, entrée, niveau et porte. Un local est une unité fiscale (appartement, commerce, garage), pas nécessairement un lot de copropriété."],
        ['Plans cadastraux — trois liens', "La colonne « Extrait DGFiP » ouvre le PDF de l'extrait officiel du plan, pièce autonome que l'on peut joindre à un dossier. La colonne « Plan colorisé » ouvre l'application PAINT du cabinet, qui génère le même extrait ET colorie la parcelle en carmin. « Plan annoté » fait de plus porter, sous le titre de l'extrait, la désignation cadastrale et la contenance exprimée en hectares, ares et centiares ; ces mentions sont déplaçables et modifiables dans PAINT, et suivent dans les exports PNG et PDF. Le service interroge le service de consultation du plan cadastral : les liens sont à cliquer un par un, une extraction en masse serait refusée. La colorisation automatique exige que les contours aient été chargés au moment de l'export. Lorsque le contour est connu, l'échelle, le format et, s'il y a lieu, une rotation de la zone d'impression sont choisis pour que la parcelle tienne au plus près du 1/1000 ; la rotation n'est appliquée que si elle permet une échelle plus fine, et le plan porte alors sa flèche du nord inclinée d'autant. Les échelles vont du 1/1000 au 1/5000, plafond du service."],
        ['Unités foncières', `Une unité foncière est, au sens de la jurisprudence administrative, l'îlot de propriété d'un seul tenant appartenant au même propriétaire. Le regroupement est calculé sur les contours du plan cadastral : deux parcelles sont réunies lorsqu'elles partagent au moins deux sommets, donc une limite commune — un simple contact par un angle ne suffit pas. Résultat sur ce relevé : ${unitesF ? `${unitesF.unites.length} unité(s), dont ${unitesF.groupees} d'un seul tenant de plusieurs parcelles et ${unitesF.isolees} isolée(s)` : 'non calculé, faute de contours chargés'}. LIMITE ESSENTIELLE : ce relevé ne connaît que les parcelles de la société interrogée. Une parcelle voisine appartenant au même propriétaire mais détenue sous un autre SIREN, ou par une personne physique, n'y figure pas et n'a donc pas été regroupée. L'unité indiquée est l'unité au sein du portefeuille, non l'unité foncière au sens plein.`],
        ['Statut de la société', `${selectedCompany?.statut === 'Cessée'
          ? "Société CESSÉE au répertoire Sirene, et pourtant encore inscrite à la documentation cadastrale : liquidation non clôturée, biens non liquidés, ou radiation postérieure au 1er janvier " + millesime + ". À instruire avant toute reprise."
          : "Société active au répertoire Sirene à la date de génération du présent document."} Source du statut : API Recherche d'Entreprises (gouv.fr), distincte des fichiers cadastraux.`],
        ['Contrôle de cohérence', `La contenance figure dans deux produits DGFiP distincts, mis à jour par des chaînes différentes : la matrice, qui porte la propriété, et le plan cadastral, qui porte la géométrie. Résultat sur ce relevé : ${coherence.concordantes} parcelle(s) concordante(s), ${coherence.notables} écart(s) notable(s), ${coherence.mineurs} écart(s) mineur(s), ${coherence.absentes} absente(s) du plan, sur ${coherence.controlees} contrôlée(s). Un écart signale une parcelle qui a bougé — division, réunion, remembrement, document d'arpentage — donc une désignation à vérifier avant reprise. Rappel : la contenance cadastrale n'est qu'indicative, seul un arpentage fait foi.`],
        ['Titres de droit', `${libelleFiltre}. Le fichier DGFiP recense les détenteurs de droits réels, pas seulement les propriétaires : gérant, gestionnaire d'un bien de l'État, syndic de copropriété, emphytéote, nu-propriétaire, usufruitier, preneur ou bailleur à construction. Ce classeur ne contient que les lignes portant les titres retenus ci-dessus.`],
        ...(assiettes.length ? [['Locaux sans le sol', `${assiettes.length} parcelle(s) où la société détient des locaux sans le sol (onglet dédié). Seul un sol au syndicat des copropriétaires désigne une copropriété ; un sol à une autre personne morale peut relever d'un bail emphytéotique, d'un bail à construction ou d'une division en volumes, à vérifier au titre. Le sol d'une copropriété n'est pas au compte de chaque copropriétaire : il est au syndicat des copropriétaires quand celui-ci est recensé au fichier des parcelles (groupe de personne « copropriétaires »), sinon aux copropriétaires eux-mêmes, hors fichier lorsqu'ils sont des personnes physiques. La parcelle d'assiette vient du fichier des locaux ; sa contenance est celle du PLAN cadastral ; elle n'entre pas dans la surface du portefeuille. Lorsque le syndicat est recensé, l'assiette entière est reconstituée comme l'unité foncière du syndicat contenant la parcelle des locaux. La source ne donne ni numéro de lot d'EDD ni tantièmes : la désignation des lots reste au relevé de propriété ou au règlement de copropriété.`]] : []),
        ['Plafonds Excel', "Excel n'accepte pas plus de 65 530 liens hypertexte par feuille ni de lien de plus d'environ 2 080 caractères ; au-delà, le classeur ne s'ouvre pas ou se « répare » en perdant ses liens. C'est pourquoi les biens sont répartis en une feuille par commune plutôt que sur une feuille unique. Si une seule feuille dépassait encore le plafond, certaines de ses colonnes de liens seraient livrées en texte « voir à l'écran » (l'avertissement figure alors dans sa ligne de titre) ; les liens restent disponibles dans REDPAR."],
        ['Liens cartographiques', (() => {
          const tousDont = [...parcelles, ...locaux];
          const localises = tousDont.filter((o) => o.coordonnees).length;
          const base = `${localises.toLocaleString('fr-FR')} enregistrement(s) sur ${tousDont.length.toLocaleString('fr-FR')} pointent le centroïde de la parcelle ; les autres pointent l'adresse.`;
          return geoStatus && !geoStatus.termine
            ? `${base} ATTENTION : ce classeur a été produit AVANT la fin du géocodage. Réexporter une fois la localisation terminée pour obtenir des liens à la parcelle.`
            : base;
        })()],
      ].forEach(([titre, texte], i) => {
        const r = wsM.getRow(i + 1);
        r.getCell(1).value = `${titre} — ${texte}`;
        r.getCell(1).font = { name: 'Calibri', size: 10, color: { argb: 'FF0F2238' } };
        r.getCell(1).alignment = { vertical: 'top', wrapText: true };
        r.height = 30;
      });

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const dateStr = new Date().toISOString().split('T')[0];
      const cleanName = (selectedCompany?.nom || 'export').replace(/[^a-zA-Z0-9]/g, '_').substring(0, 40);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `REDPAR_${cleanName}_${dateStr}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) { alert("Erreur Excel : " + err.message); }
    finally { setExportingExcel(false); }
  };

  const exportPdf = () => {
    if (!parcelles.length || !window.jspdf || !window.jspdf.jsPDF) {
      alert("Librairie PDF non chargée");
      return;
    }
    setExportingPdf(true);
    try {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 12;
      const stats = computeStats();
      const dateStr = new Date().toLocaleDateString('fr-FR');

      // ===== Palette charte FIDAL =====
      const NAVY = [15, 34, 56];      // #0F2238
      const OCRE = [227, 204, 122];   // #E3CC7A (slash, accents)
      const CYAN = [109, 213, 220];   // #6DD5DC (sous-titre)
      const TEAL = [51, 131, 139];    // #33838B (polygone)
      const GREYBLUE = [101, 125, 150];
      const GOLD = OCRE;              // accents du corps (sections, tableaux)
      const BEIGE = [248, 244, 224];  // teinte ocre très pâle

      // ===== Bandeau marque (même identité que le web) =====
      const bandH = 26;
      doc.setFillColor(...NAVY);
      doc.rect(0, 0, pageWidth, bandH, 'F');
      doc.setFillColor(...OCRE);
      doc.rect(0, bandH, pageWidth, 1.2, 'F');

      // Lockup FIDAL / NOTAIRES
      let lx = margin;
      doc.setFont('times', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(255, 255, 255);
      doc.text('FIDAL', lx, 13);
      lx += doc.getTextWidth('FIDAL') + 2;
      doc.setTextColor(...OCRE);
      doc.setFontSize(17);
      doc.text('/', lx, 13.5);
      lx += doc.getTextWidth('/') + 3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      doc.text('NOTAIRES', lx, 12.5, { charSpace: 0.8 });
      lx += doc.getTextWidth('NOTAIRES') + 0.8 * 7 + 6;

      // Séparateur vertical
      doc.setDrawColor(...GREYBLUE);
      doc.setLineWidth(0.3);
      doc.line(lx, 5, lx, 21);
      const titleX = lx + 6;

      // REDPAR + sous-titre
      doc.setFont('times', 'bold');
      doc.setFontSize(22);
      doc.setTextColor(255, 255, 255);
      doc.text('REDPAR', titleX, 14);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...CYAN);
      doc.text('PATRIMOINE FONCIER DES PERSONNES MORALES', titleX + 0.5, 20, { charSpace: 0.7 });

      // Emblème polygone (à droite)
      try {
        const ps = 14, px = pageWidth - margin - ps, py = 6;
        const poly = [[5, 4], [19, 7], [20, 17], [8, 20], [4, 11]].map(([a, b]) => [px + (a / 24) * ps, py + (b / 24) * ps]);
        doc.setDrawColor(...TEAL);
        doc.setFillColor(...TEAL);
        doc.setLineWidth(0.5);
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          doc.line(a[0], a[1], b[0], b[1]);
        }
        poly.forEach(pt => doc.circle(pt[0], pt[1], 0.7, 'F'));
      } catch (e) { /* polygone optionnel */ }

      // ===== Sujet du rapport =====
      doc.setTextColor(...TEAL);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text('RAPPORT REDPAR', margin, bandH + 7, { charSpace: 0.5 });
      doc.setTextColor(...NAVY);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(selectedCompany?.nom || '', margin, bandH + 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...GREYBLUE);
      doc.text(`SIREN : ${selectedCompany?.siren} • ${formeJuridiqueAffichee()}`, margin, bandH + 18);
      doc.setFontSize(7.5);
      doc.text(libelleFiltre.charAt(0).toUpperCase() + libelleFiltre.slice(1)
        + (selectedCompany?.statut === 'Cessée'
          ? ' — SOCIÉTÉ CESSÉE au répertoire Sirene, encore inscrite à la documentation cadastrale'
          : ''), margin, bandH + 23);
      doc.setFontSize(9);
      doc.setTextColor(...NAVY);
      doc.text(dateStr, pageWidth - margin, bandH + 18, { align: 'right' });

      // + 31 et non + 26 : la mention des titres de droit occupe la ligne
      // bandH + 23, le cadre beige doit démarrer sous elle.
      let y = bandH + 31;

      // Le cadre doit couvrir le titre PLUS les quatre lignes de mentions, qui
      // descendent jusqu'à y + 14,5. Sous-dimensionné, il laissait les mentions
      // déborder sur le fond blanc.
      const hMentions = 26;   // cinq lignes de mentions
      doc.setFillColor(...BEIGE);
      doc.rect(margin, y - 4, pageWidth - 2 * margin, hMentions, 'F');
      doc.setDrawColor(...GOLD);
      doc.setLineWidth(1.5);
      doc.line(margin, y - 4, margin, y - 4 + hMentions);
      doc.setTextColor(...NAVY);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text(`${formatNumberForPdf(totalParcelles)} parcelle(s) au total`, margin + 3, y);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      // Accents conservés : jsPDF les rend correctement en Helvetica, comme le
      // montre la ligne « Généré par REDPAR » du pied de page. Un document
      // remis à un client ne se lit pas en texte désaccentué.
      doc.text(`Source : fichiers des personnes morales (DGFiP), situation au 1er janvier ${millesime} • Licence Ouverte 2.0`, margin + 3, y + 4);
      doc.text('Géolocalisation : plan cadastral informatisé (DGFiP, version Etalab), position au centroïde de la parcelle.', margin + 3, y + 7.5);
      doc.text('Donnée de pré-contrôle : seul le relevé de propriété ou l\'état hypothécaire fait foi. Personnes physiques,', margin + 3, y + 11);
      doc.text('entreprises individuelles et sociétés unipersonnelles hors périmètre ; simples locataires absents.', margin + 3, y + 14.5);
      doc.text(`Cohérence matrice / plan cadastral : ${coherence.concordantes} concordante(s), `
        + `${coherence.notables} écart(s) notable(s), ${coherence.mineurs} mineur(s), `
        + `${coherence.absentes} absente(s) du plan, sur ${coherence.controlees} contrôlée(s).`,
        margin + 3, y + 18);
      y += 21;   // le bloc de mentions compte désormais cinq lignes

      const cellW = (pageWidth - 2 * margin - 8) / 3;
      const totalSurfaceCalc = surfaceDistincte(parcelles);
      const stats3 = [
        { label: 'PARCELLES', value: formatNumberForPdf(totalParcelles) },
        { label: 'SURFACE TOTALE', value: formatNumberForPdf(totalSurfaceCalc) + ' m2' },
        { label: 'COMMUNES', value: formatNumberForPdf(stats.communes.length) },
      ];
      stats3.forEach((s, i) => {
        const x = margin + i * (cellW + 4);
        doc.setDrawColor(...NAVY);
        doc.setLineWidth(0.3);
        doc.rect(x, y, cellW, 16);
        doc.setFillColor(...NAVY);
        doc.rect(x, y, cellW, 5, 'F');
        doc.setTextColor(...GOLD);
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.text(s.label, x + cellW / 2, y + 3.5, { align: 'center' });
        doc.setTextColor(...NAVY);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text(s.value, x + cellW / 2, y + 12, { align: 'center' });
      });
      y += 22;

      doc.setFillColor(...NAVY);
      doc.rect(margin, y, pageWidth - 2 * margin, 6, 'F');
      doc.setTextColor(...GOLD);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text(stats.depts.length > 1 ? `REPARTITION PAR DEPARTEMENT (${stats.depts.length})` : 'DEPARTEMENT', margin + 2, y + 4);
      y += 8;

      doc.autoTable({
        startY: y,
        head: [['Département', 'Parcelles', 'Surface (m2)', '%']],
        body: stats.depts.map(d => [d.nom, formatNumberForPdf(d.count), formatNumberForPdf(d.surface), d.pct + '%']),
        theme: 'grid',
        headStyles: { fillColor: NAVY, textColor: GOLD, fontStyle: 'bold', fontSize: 8 },
        bodyStyles: { fontSize: 8, textColor: NAVY },
        alternateRowStyles: { fillColor: [250, 250, 249] },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
        margin: { left: margin, right: margin },
      });
      y = doc.lastAutoTable.finalY + 6;

      const showCommunes = stats.communes.length <= 10 ? stats.communes : stats.communes.slice(0, 10);
      const communeTitle = stats.communes.length <= 10
        ? `REPARTITION PAR COMMUNE (${stats.communes.length})`
        : `TOP 10 COMMUNES (sur ${stats.communes.length})`;

      if (y > pageHeight - 50) { doc.addPage(); y = margin; }
      doc.setFillColor(...NAVY);
      doc.rect(margin, y, pageWidth - 2 * margin, 6, 'F');
      doc.setTextColor(...GOLD);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text(communeTitle, margin + 2, y + 4);
      y += 8;

      doc.autoTable({
        startY: y,
        head: [['Commune', 'Département', 'Parcelles', 'Surface (m2)', '%']],
        body: showCommunes.map(c => [c.nom, c.departement, formatNumberForPdf(c.count), formatNumberForPdf(c.surface), c.pct + '%']),
        theme: 'grid',
        headStyles: { fillColor: NAVY, textColor: GOLD, fontStyle: 'bold', fontSize: 8 },
        bodyStyles: { fontSize: 8, textColor: NAVY },
        alternateRowStyles: { fillColor: [250, 250, 249] },
        columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
        margin: { left: margin, right: margin },
      });
      y = doc.lastAutoTable.finalY + 8;

      doc.addPage();
      y = margin;
      doc.setFillColor(...NAVY);
      doc.rect(margin, y, pageWidth - 2 * margin, 6, 'F');
      doc.setTextColor(...GOLD);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text(`DETAIL DES PARCELLES (${formatNumberForPdf(parcelles.length)})`, margin + 2, y + 4);
      y += 8;

      doc.autoTable({
        startY: y,
        head: [['#', 'Référence', 'Commune', 'Département', 'Adresse', 'Surface', 'Nat.']],
        body: parcelles.map((p, i) => [
          i + 1,
          p.codeParcelle || '',
          p.commune || '',
          p.departement || '',
          p.adresse || '',
          formatNumberForPdf(p.contenance || 0) + ' m2',
          p.natureCulture || '',
        ]),
        theme: 'grid',
        headStyles: { fillColor: NAVY, textColor: GOLD, fontStyle: 'bold', fontSize: 7 },
        bodyStyles: { fontSize: 7, textColor: NAVY },
        alternateRowStyles: { fillColor: [250, 250, 249] },
        columnStyles: {
          0: { halign: 'center', cellWidth: 8 },
          1: { cellWidth: 28, font: 'courier', fontSize: 6 },
          2: { cellWidth: 30 },
          3: { cellWidth: 25 },
          4: { cellWidth: 'auto' },
          5: { halign: 'right', cellWidth: 18 },
          6: { halign: 'center', cellWidth: 10 },
        },
        margin: { left: margin, right: margin, top: 14 },
        didDrawPage: () => {
          const ph = doc.internal.pageSize.getHeight();
          doc.setFontSize(7);
          doc.setTextColor(...NAVY);
          doc.text(`REDPAR — ${selectedCompany?.nom} — SIREN ${selectedCompany?.siren}`, margin, 8);
          doc.text(`Page ${doc.internal.getCurrentPageInfo().pageNumber}`, pageWidth - margin, 8, { align: 'right' });
          doc.setDrawColor(...GOLD);
          doc.setLineWidth(0.5);
          doc.line(margin, ph - 8, pageWidth - margin, ph - 8);
          doc.setTextColor(100);
          doc.setFontSize(6);
          doc.text(`Généré par REDPAR — FIDAL Notaires — ${dateStr}`, pageWidth / 2, ph - 4, { align: 'center' });
        },
      });

      const cleanName = (selectedCompany?.nom || 'export').replace(/[^a-zA-Z0-9]/g, '_').substring(0, 40);
      const isoDate = new Date().toISOString().split('T')[0];
      doc.save(`REDPAR_${cleanName}_${isoDate}.pdf`);
    } catch (err) {
      alert("Erreur PDF : " + err.message);
    } finally {
      setExportingPdf(false);
    }
  };

  const totalSurface = surfaceDistincte(parcelles);
  const parcellesDistinctes = new Set(parcelles.map((p) => p.codeParcelle).filter(Boolean)).size;
  const stats = parcelles.length > 0 ? computeStats() : { depts: [], communes: [] };
  // Palmarès des communes : 5 lignes, dépliable sur la liste entière — demandé
  // par JFD le 28/09/2026 (le top 10 prenait trop de hauteur). N'affecte que
  // l'écran : l'export PDF garde son propre top 10.
  const COMMUNES_REPLIEES = 5;
  const showAllCommunes = stats.communes.length <= COMMUNES_REPLIEES || communesDepliees;
  const displayedCommunes = showAllCommunes ? stats.communes : stats.communes.slice(0, COMMUNES_REPLIEES);

  return (
    <div className="min-h-screen bg-stone-50 p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        {/* ===== En-tête REDPAR — charte FIDAL ===== */}
        <div className="mb-8">
          <header className="redpar-header">
            <style>{`
              .redpar-header{background:#0F2238;border-radius:12px;height:120px;display:flex;align-items:center;gap:26px;padding:0 30px;color:#fff;box-sizing:border-box;font-family:'Segoe UI',system-ui,-apple-system,sans-serif;animation:redpar-rise .5s ease both;}
              @keyframes redpar-rise{from{opacity:0;transform:translateY(-6px);}to{opacity:1;transform:none;}}
              @media (prefers-reduced-motion:reduce){.redpar-header{animation:none;}}
              .redpar-lockup{display:flex;align-items:baseline;gap:6px;}
              .redpar-divider{width:1px;height:52px;background:#657D96;opacity:.55;}
              .redpar-wordmark{font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1;}
              .redpar-subtitle{font-size:12px;letter-spacing:4px;color:#6DD5DC;margin-top:7px;}
              @media (max-width:640px){.redpar-header{gap:16px;padding:0 18px;}.redpar-wordmark{font-size:26px;}.redpar-subtitle{font-size:10px;letter-spacing:2.5px;}.redpar-divider,.redpar-mark{display:none;}}
            `}</style>
            <div className="redpar-lockup" aria-label="FIDAL Notaires">
              <span style={{ fontFamily: "Georgia, serif", fontSize: 26, letterSpacing: ".5px" }}>FIDAL</span>
              <span style={{ fontFamily: "Georgia, serif", fontSize: 30, color: "#E3CC7A" }}>/</span>
              <span style={{ fontSize: 11, letterSpacing: "3px" }}>NOTAIRES</span>
            </div>
            <div className="redpar-divider" aria-hidden="true" />
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span className="redpar-wordmark">REDPAR</span>
              <span className="redpar-subtitle">PATRIMOINE FONCIER DES PERSONNES MORALES</span>
            </div>
            <div style={{ flex: 1 }} />
            <svg className="redpar-mark" width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#33838B" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
              <polygon points="5,4 19,7 20,17 8,20 4,11" />
              <circle cx="5" cy="4" r="1.7" fill="#33838B" stroke="none" />
              <circle cx="19" cy="7" r="1.7" fill="#33838B" stroke="none" />
              <circle cx="20" cy="17" r="1.7" fill="#33838B" stroke="none" />
              <circle cx="8" cy="20" r="1.7" fill="#33838B" stroke="none" />
              <circle cx="4" cy="11" r="1.7" fill="#33838B" stroke="none" />
            </svg>
          </header>
        </div>

        {step < 3 && (
          <div className="mb-8">
            <div className="flex items-center justify-between">
              {['Entreprise', 'Vérification SIREN', 'Parcelles'].map((label, i) => {
                const n = i + 1, active = step === n, done = step > n;
                return (
                  <React.Fragment key={label}>
                    <div className="flex items-center gap-2">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${done ? 'bg-blue-950 text-amber-400' : active ? 'bg-blue-900 text-white' : 'bg-white border border-stone-300 text-stone-400'}`}>
                        {done ? <CheckCircle2 className="w-4 h-4" /> : n}
                      </div>
                      <span className={`text-sm font-medium hidden md:block ${active ? 'text-blue-950' : done ? 'text-blue-900' : 'text-stone-400'}`}>{label}</span>
                    </div>
                    {i < 2 && <div className={`flex-1 h-px mx-2 ${step > n ? 'bg-blue-950' : 'bg-stone-200'}`} />}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="bg-white rounded-xl border border-stone-200 p-6 md:p-8 shadow-sm">
            <h2 className="text-lg font-semibold text-blue-950 mb-1">Nom ou SIREN de l'entreprise</h2>
            <p className="text-sm text-stone-500 mb-6">Saisissez le nom ou le SIREN au clavier ou utilisez le micro</p>
            <div className="relative">
              <input type="text" value={companyName} onChange={(e) => setCompanyName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && goToStep2()} placeholder="Ex : LOGIS METROPOLE" className="w-full px-4 py-4 pr-14 border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-blue-950 text-lg" autoFocus />
              {speechSupported && (
                <button onClick={toggleMicrophone} className={`absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center ${isListening ? 'bg-red-500 text-white animate-pulse' : 'bg-blue-950 text-amber-400 hover:bg-blue-900'}`}>
                  {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>
              )}
            </div>
            {isListening && <div className="mt-3 flex items-center gap-2 text-sm text-red-600"><div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />Écoute en cours...</div>}
            <div className="flex justify-end mt-6">
              <button onClick={goToStep2} disabled={companyName.trim().length < 2} className="flex items-center gap-2 px-5 py-2.5 bg-blue-950 text-white rounded-lg font-medium hover:bg-blue-900 disabled:bg-stone-300">Rechercher <ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="bg-white rounded-xl border border-stone-200 p-6 md:p-8 shadow-sm">
            <h2 className="text-lg font-semibold text-blue-950 mb-1">Vérification SIREN</h2>
            <p className="text-sm text-stone-500 mb-2">Recherche pour : <span className="font-medium text-blue-950">{companyName}</span></p>
            <div className="mb-6 inline-flex items-center gap-1.5 px-2 py-1 bg-green-50 border border-green-200 rounded text-xs text-green-800">
              <CheckCircle2 className="w-3.5 h-3.5" />Source : API officielle gouv.fr
            </div>
            {pappersLoading && <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 text-amber-500 animate-spin" /><span className="ml-3 text-stone-600">Recherche en cours...</span></div>}
            {pappersError && <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3"><AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" /><div><div className="font-medium text-red-900">Erreur</div><div className="text-sm text-red-700">{pappersError}</div></div></div>}
            {!pappersLoading && pappersResults.length > 0 && (
              <>
                <div className="mb-4 text-sm text-stone-600"><CheckCircle2 className="w-4 h-4 text-blue-950 inline" /> {pappersResults.length} entreprises trouvées</div>
                <div className="space-y-3">
                  {(selectedCompany && !autresSocietesOuvertes && pappersResults.some((x) => x.siren === selectedCompany.siren)
                    ? pappersResults.filter((x) => x.siren === selectedCompany.siren)
                    : pappersResults).map((c) => {
                    const sel = selectedCompany?.siren === c.siren;
                    return (
                      <button key={c.siren} onClick={() => selectCompany(c)} className={`w-full text-left p-4 rounded-lg border-2 ${sel ? 'border-blue-950 bg-blue-50' : 'border-stone-200 hover:border-blue-900'}`}>
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-2 flex-wrap">
                              <Building2 className="w-4 h-4 text-blue-950" />
                              <div className="font-semibold text-blue-950">{c.nom}</div>
                              <span className="text-xs px-2 py-0.5 bg-stone-100 text-stone-700 rounded">{c.formeJuridique}</span>
                              <span className={`text-xs px-2 py-0.5 rounded border ${c.statut === 'Active' ? 'bg-green-50 text-green-700 border-green-200' : 'bg-stone-100 text-stone-600 border-stone-200'}`}>{c.statut}</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-sm">
                              <div><span className="text-stone-500">SIREN : </span><span className="text-blue-950 font-mono">{c.siren}</span></div>
                              <div><span className="text-stone-500">Créée : </span><span className="text-blue-950">{c.dateCreation}</span></div>
                              <div className="md:col-span-2"><span className="text-stone-500">Adresse : </span><span className="text-blue-950">{c.adresse}</span></div>
                              <div className="md:col-span-2"><span className="text-stone-500">APE : </span><span className="text-blue-950">{c.codeApe}</span></div>
                              <div className="md:col-span-2"><span className="text-stone-500">Dirigeants : </span><span className="text-blue-950">{c.dirigeants.join(', ')}</span></div>
                            </div>
                          </div>
                          {sel && <CheckCircle2 className="w-6 h-6 text-blue-950 flex-shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {selectedCompany && pappersResults.length > 1 && pappersResults.some((x) => x.siren === selectedCompany.siren) && (
                  <button onClick={() => setAutresSocietesOuvertes((v) => !v)}
                    className="mt-3 flex items-center gap-2 px-3 py-2 text-sm text-blue-950 rounded-lg border border-stone-300 hover:bg-stone-100">
                    <ChevronRight className={`w-5 h-5 transition-transform ${autresSocietesOuvertes ? '-rotate-90' : 'rotate-90'}`} />
                    {autresSocietesOuvertes
                      ? 'Replier les autres sociétés'
                      : `Afficher les ${pappersResults.length - 1} autre${pappersResults.length - 1 > 1 ? 's' : ''} société${pappersResults.length - 1 > 1 ? 's' : ''}`}
                  </button>
                )}
              </>
            )}
            <div className="flex justify-between mt-8">
              <button onClick={goToStep1} className="flex items-center gap-2 px-5 py-2.5 text-blue-950 rounded-lg font-medium hover:bg-stone-100"><ChevronLeft className="w-4 h-4" />Retour</button>
              <button onClick={confirmCompany} disabled={!selectedCompany} className="flex items-center gap-2 px-5 py-2.5 bg-blue-950 text-white rounded-lg font-medium hover:bg-blue-900 disabled:bg-stone-300">Rechercher parcelles <ArrowRight className="w-4 h-4" /></button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-sm flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-sm text-blue-950">
                {parcellesLoading ? <Loader2 className="w-4 h-4 text-amber-500 animate-spin" /> : <CheckCircle2 className="w-4 h-4 text-amber-500" />}
                {parcellesLoading ? 'Recherche dans les fichiers DGFiP...' : `${totalParcelles.toLocaleString('fr-FR')} parcelle${totalParcelles > 1 ? 's' : ''} • ${parcelles.length.toLocaleString('fr-FR')} affichée${parcelles.length > 1 ? 's' : ''}`}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={resetAll} className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-blue-950 rounded-lg hover:bg-stone-100"><RotateCcw className="w-4 h-4" />Nouvelle recherche</button>
              </div>
            </div>

            <div className="bg-blue-950 text-white rounded-xl shadow-sm overflow-hidden relative">
              <div className="absolute top-0 left-0 w-full h-1 bg-amber-400" />
              <div className="p-6">
                <div className="flex items-center gap-2 text-xs text-amber-400 mb-2"><FileText className="w-3.5 h-3.5" />RAPPORT REDPAR</div>
                <h2 className="text-2xl font-semibold mb-1">{selectedCompany?.nom}</h2>
                <div className="text-sm text-blue-200 flex items-center gap-2 flex-wrap">
                  <span>SIREN : <span className="font-mono text-white">{selectedCompany?.siren}</span></span>
                  {selectedCompany?.statut && (
                    <span className={`text-xs px-2 py-0.5 rounded border ${selectedCompany.statut === 'Active'
                      ? 'bg-green-900/40 text-green-200 border-green-700'
                      : 'bg-amber-400 text-blue-950 border-amber-300 font-semibold'}`}>
                      {selectedCompany.statut}
                    </span>
                  )}
                  <span>{' • '}</span>
                  {/* L'API Recherche d'Entreprises ne renvoie pas toujours la forme
                      juridique (« N/C ») : on retombe alors sur celle des fichiers
                      DGFiP, avec son code entre parenthèses pour rester vérifiable. */}
                  <span>{formeJuridiqueAffichee()}</span>
                </div>
                {selectedCompany?.statut === 'Cessée' && (
                  <div className="mt-3 text-xs bg-amber-400 text-blue-950 rounded-lg px-3 py-2">
                    <strong>Société cessée</strong> au répertoire Sirene, et pourtant encore inscrite à la
                    documentation cadastrale : liquidation non clôturée, biens non liquidés, ou radiation
                    postérieure au 1er janvier {millesime}. À instruire avant toute reprise.
                  </div>
                )}
              </div>
            </div>

            {/* 09/12/2026 : bénéficiaires effectifs, connexion CARNET réservée à ce bloc */}
            {selectedCompany?.siren && <BeneficiairesEffectifs siren={selectedCompany.siren} />}

            {parcellesLoading && (
              <div className="bg-white rounded-xl border border-stone-200 p-12 shadow-sm flex flex-col items-center gap-3">
                <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
                <span className="text-stone-600">Interrogation des fichiers des personnes morales (DGFiP, millésime 2025)...</span>
              </div>
            )}

            {!parcellesLoading && parcellesError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                <div><div className="font-medium text-red-900">Erreur</div><div className="text-sm text-red-700">{parcellesError}</div></div>
              </div>
            )}

            {!parcellesLoading && !parcellesError && parcelles.length === 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-6 text-center">
                <AlertCircle className="w-8 h-8 text-amber-600 mx-auto mb-2" />
                <div className="font-semibold text-amber-900 mb-1">Aucune parcelle trouvée</div>
                <div className="text-sm text-amber-800">Cette personne morale n'apparaît pas dans les fichiers DGFiP des personnes morales (situation au 1er janvier 2025). Rappel : les personnes physiques, les entreprises individuelles et les sociétés unipersonnelles en sont absentes par construction.</div>
              </div>
            )}

            {/* ------------------------------------------------------------
                PLANS ET RELEVÉS — un seul bandeau, décision JFD du 29/09/2026
                (« Exports » renommé « Relevés » le même jour : l'Excel est le relevé
                complet, le PDF sa synthèse ; « Listes » écarté, le PDF n'en est pas une)
                (il y en avait deux, Plans puis Exports). Tout ce qui produit
                une pièce est réuni au même endroit, au-dessus de la carte, sur
                deux lignes : les plans, puis les relevés. Non repliable : ce
                sont les boutons d'action de la page.
                ------------------------------------------------------------ */}
            {!parcellesLoading && parcelles.length > 0 && (
              <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                <div className="px-6 py-3 border-b border-stone-200 flex items-center gap-3 flex-wrap">
                  <MapIcon className="w-5 h-5 text-blue-950" />
                  <h3 className="font-semibold text-blue-950">Plans et relevés</h3>
                  {lot && !lot.fini && (
                    <span className="text-xs font-semibold" style={{ color: '#33838B' }}>
                      Archive du dossier complet en cours : {lot.faits} / {lot.total}
                    </span>
                  )}
                  {geoStatus && !geoStatus.termine && (
                    <span className="ml-auto flex items-center gap-1.5 text-xs text-amber-700">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      localisation en cours — attendez pour des liens à la parcelle
                    </span>
                  )}
                </div>
                <div className="px-6 py-3 flex items-center gap-2 flex-wrap border-b border-stone-100">
                  <span className="w-20 text-xs font-semibold uppercase text-stone-500">Plans</span>
                  <button onClick={ouvrirCarte} disabled={!parcelles.length}
                    title="Choisir librement les parcelles à faire figurer sur un même plan colorié et annoté"
                    className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40 hover:opacity-90"
                    style={{ backgroundColor: '#A01040' }}>
                    Plan à la carte
                  </button>
                  <button onClick={() => { setArchiveEnVue(false); setDossierOuvert(true); }} disabled={!parcelles.length}
                    title="Un document PAINT par commune, pour tout le relevé : désignation, une page par parcelle, plan d'ensemble"
                    className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40 hover:opacity-90"
                    style={{ backgroundColor: '#33838B' }}>
                    Dossier complet
                  </button>
                  {/* Accès direct à l'archive : ouvre la fenêtre du dossier complet,
                      bande de l'archive mise en évidence — le n° de dossier se
                      vérifie avant de lancer. */}
                  <button onClick={() => { setArchiveEnVue(true); setDossierOuvert(true); }} disabled={!parcelles.length}
                    title="Tous les documents du dossier complet d'un coup, dans une archive ZIP ouverte par un sommaire général"
                    className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40 hover:opacity-90"
                    style={{ backgroundColor: '#0F2238' }}>
                    Dossier compilé (ZIP)
                  </button>
                  <span className="text-xs text-stone-500 flex-1 min-w-[16rem] ml-2">
                    les parcelles de votre choix sur un plan · un document par commune · tous les documents dans une archive
                  </span>
                </div>
                <div className="px-6 py-3 flex items-center gap-2 flex-wrap">
                  <span className="w-20 text-xs font-semibold uppercase text-stone-500">Relevés</span>
                  <button onClick={exportExcel} disabled={exportingExcel}
                    title="Le relevé complet, une feuille par commune"
                    className="flex items-center gap-1.5 px-4 py-2 text-sm bg-blue-950 text-amber-400 rounded-lg hover:bg-blue-900 font-medium shadow-sm disabled:opacity-50">
                    {exportingExcel ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}Excel
                  </button>
                  <button onClick={exportPdf} disabled={exportingPdf}
                    title="Le rapport de synthèse"
                    className="flex items-center gap-1.5 px-4 py-2 text-sm bg-amber-400 text-blue-950 rounded-lg hover:bg-amber-500 font-medium shadow-sm disabled:opacity-50">
                    {exportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}PDF
                  </button>
                  <span className="text-xs text-stone-500 flex-1 min-w-[16rem] ml-2">
                    Excel : le relevé complet, une feuille par commune · PDF : le rapport de synthèse
                  </span>
                </div>
              </div>
            )}

            {/* CARTE — remontée juste au-dessus de « Répartition par type de
                droits retenus » : décision JFD du 29/09/2026. */}
            {!parcellesLoading && parcelles.length > 0 && (
              <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                {/* Carte REPLIABLE mais DÉPLIÉE par défaut — décision JFD du
                    29/09/2026. Repliée, la carte est démontée (et non masquée) :
                    au redépliage, Leaflet repart d'un conteneur visible et recadre
                    proprement, sans le gris d'une carte dessinée à taille nulle. */}
                <div className={`px-6 py-4 ${carteVisible ? 'border-b border-stone-200' : ''} flex items-center gap-2 flex-wrap`}>
                  <button onClick={() => setCarteVisible((v) => !v)} title={carteVisible ? "Replier" : "Déplier"}
                    className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                    <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${carteVisible ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                  </button>
                  <MapIcon className="w-4 h-4 text-blue-950" />
                  <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setCarteVisible((v) => !v)}>Carte interactive</h3>
                  <span className="text-xs text-stone-500">{carteVisible ? '— cliquez sur un marqueur pour les détails' : '— cliquer pour déplier'}</span>
                  <div className="ml-auto flex items-center gap-3">
                    {geoStatus && !geoStatus.termine && (
                      <span className="flex items-center gap-1.5 text-xs text-amber-700">
                        <Loader2 className="w-3 h-3 animate-spin" />localisation en cours
                      </span>
                    )}
                    {/* Les contours arrivent AVEC le géocodage : même endpoint,
                        mêmes communes, mêmes références. Ne pas les redissocier. */}
                    {contours && contours.size > 0 && (
                      <span className="flex items-center gap-2 text-xs text-stone-600">
                        <span className="inline-block w-3 h-3 rounded-sm" style={{ backgroundColor: '#A01040', opacity: 0.55 }} />
                        {contours.size.toLocaleString('fr-FR')} contour(s) tracé(s)
                        <span className="text-stone-400">— décochez la couche pour les masquer</span>
                      </span>
                    )}
                  </div>
                </div>
                {carteVisible && (<>
                <ParcellesMap parcelles={parcelles} locaux={locaux} contours={contours} companyName={selectedCompany?.nom} />
                <div className="px-6 py-3 border-t border-stone-200 text-xs text-stone-500">
                  Position au centroïde de la parcelle, d'après le plan cadastral (DGFiP, version Etalab).
                  {' '}Le bâti est regroupé par immeuble : un marqueur porte tous les locaux détenus sur la parcelle.
                  {contours && " Les contours proviennent du plan cadastral et sont tracés en carmin, la couleur retenue pour la colorisation des extraits."}
                  {unitesF && unitesF.groupees > 0 && " Dans le tableau des parcelles, la pastille de la colonne Unité est cliquable lorsque l'unité compte plusieurs parcelles : elle édite un plan unique où toutes sont coloriées, avec leur désignation et le total au cartouche."}
                  {sansGeo && (sansGeo.absentes.length + sansGeo.echouees.length) > 0 && (
                    <span className="text-amber-700"> {(sansGeo.absentes.length + sansGeo.echouees.length).toLocaleString('fr-FR')} référence(s) sans géométrie — voir « Références inconnues du plan », plus bas.</span>
                  )}
                </div>
                </>)}
              </div>
            )}

            {!parcellesLoading && parcelles.length > 0 && (
              <>
                {/* DONNÉES CLÉS — bandeau dépliable, décision JFD du 29/09/2026,
                    placé juste sous la carte le même jour.
                    Replié par défaut ; l'en-tête garde l'essentiel en une ligne. */}
                <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                  <div className="px-4 py-4 flex items-center gap-2 flex-wrap">
                    <button onClick={() => setClesOuvertes((v) => !v)} title={clesOuvertes ? "Replier" : "Déplier"}
                      className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                      <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${clesOuvertes ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                    </button>
                    <BarChart3 className="w-4 h-4 text-blue-950" />
                    <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setClesOuvertes((v) => !v)}>Données clés</h3>
                    <span className="text-xs text-stone-500">
                      {parcelles.length.toLocaleString('fr-FR')} parcelle(s) · {totalSurface.toLocaleString('fr-FR')} m² · {locaux.length.toLocaleString('fr-FR')} local(aux){!clesOuvertes ? ' — cliquer pour déplier' : ''}
                    </span>
                  </div>
                  {clesOuvertes && (
                    <div className="px-4 pb-4">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Parcelles</div>
                        <div className="text-2xl font-semibold text-blue-950">{parcelles.length.toLocaleString('fr-FR')}</div>
                        {ecartesParcelles > 0 && (
                          <div className="text-xs text-stone-500 mt-1">sur {parcellesBrutes.length.toLocaleString('fr-FR')} tous titres confondus</div>
                        )}
                        {melangeDesTitres && (
                          <div className="text-xs text-blue-900 mt-1">dont {parcellesPropriete.length.toLocaleString('fr-FR')} au titre de la propriété</div>
                        )}
                        {truncated && <div className="text-xs text-amber-700 mt-1">⚠ {parcelles.length.toLocaleString('fr-FR')} récupérées sur {totalParcelles.toLocaleString('fr-FR')}</div>}
                      </div>
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Surface totale</div>
                        <div className="text-2xl font-semibold text-blue-950">{totalSurface.toLocaleString('fr-FR')} m²</div>
                        {melangeDesTitres && (
                          <div className="text-xs text-blue-900 mt-1">dont {surfaceEnPropriete.toLocaleString('fr-FR')} m² en propriété</div>
                        )}
                        {parcellesDistinctes < parcelles.length && (
                          <div className="text-xs text-stone-500 mt-1">sur {parcellesDistinctes.toLocaleString('fr-FR')} parcelles distinctes — {(parcelles.length - parcellesDistinctes).toLocaleString('fr-FR')} ligne(s) en double titre de droit</div>
                        )}
                      </div>
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Communes</div>
                        <div className="text-2xl font-semibold text-blue-950">{stats.communes.length}</div>
                      </div>
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Locaux (bâti)</div>
                        <div className="text-2xl font-semibold text-blue-950">
                          {locauxLoading ? <Loader2 className="w-5 h-5 text-amber-500 animate-spin" /> : locaux.length.toLocaleString('fr-FR')}
                        </div>
                        {!locauxLoading && totalLocaux > 0 && (
                          <div className="text-xs text-stone-500 mt-1">{immeubles.toLocaleString('fr-FR')} immeuble{immeubles > 1 ? 's' : ''}</div>
                        )}
                        {ecartesLocaux > 0 && (
                          <div className="text-xs text-stone-500 mt-1">sur {locauxBruts.length.toLocaleString('fr-FR')} tous titres confondus</div>
                        )}
                        {melangeDesTitres && !locauxLoading && (
                          <div className="text-xs text-blue-900 mt-1">dont {localsPropriete.toLocaleString('fr-FR')} au titre de la propriété</div>
                        )}
                        {locauxTronque && (
                          <div className="text-xs text-amber-700 mt-1">⚠ {locaux.length.toLocaleString('fr-FR')} récupérés sur {totalLocaux.toLocaleString('fr-FR')}</div>
                        )}
                      </div>
                      {unitesF && (
                        <div className="bg-white border border-stone-200 rounded-lg p-4">
                          <div className="text-xs text-stone-500 mb-1">Unités foncières</div>
                          <div className="text-2xl font-semibold text-blue-950">
                            {unitesF.unites.length.toLocaleString('fr-FR')}
                          </div>
                          <div className="text-xs text-stone-500 mt-1">
                            {unitesF.groupees.toLocaleString('fr-FR')} d'un seul tenant de plusieurs parcelles,
                            {' '}{unitesF.isolees.toLocaleString('fr-FR')} isolée(s)
                          </div>
                          {unitesF.sansContour > 0 && (
                            <div className="text-xs text-stone-500">{unitesF.sansContour.toLocaleString('fr-FR')} sans contour, donc non regroupée(s)</div>
                          )}
                        </div>
                      )}
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Cohérence matrice / plan</div>
                        <div className="text-2xl font-semibold text-blue-950">
                          {coherence.attente > 0 ? '—' : (coherence.notables + coherence.mineurs).toLocaleString('fr-FR')}
                        </div>
                        <div className="text-xs text-stone-500 mt-1">
                          {coherence.attente > 0
                            ? 'en attente du géocodage'
                            : `écart(s) sur ${coherence.controlees.toLocaleString('fr-FR')} parcelles · ${coherence.concordantes.toLocaleString('fr-FR')} concordantes`}
                        </div>
                        {coherence.absentes > 0 && coherence.attente === 0 && (
                          <div className="text-xs text-stone-500">{coherence.absentes.toLocaleString('fr-FR')} absente(s) du plan</div>
                        )}
                        {coherence.echecs > 0 && coherence.attente === 0 && (
                          <div className="text-xs text-amber-700">{coherence.echecs.toLocaleString('fr-FR')} non contrôlée(s) : lot en échec, à relancer</div>
                        )}
                      </div>
                      <div className="bg-white border border-stone-200 rounded-lg p-4">
                        <div className="text-xs text-stone-500 mb-1">Géocodage</div>
                        <div className="text-2xl font-semibold text-blue-950">
                          {!geoStatus ? '—' : `${geoStatus.trouvees.toLocaleString('fr-FR')}`}
                        </div>
                        <div className="text-xs text-stone-500 mt-1">
                          {!geoStatus ? 'en attente'
                            : geoStatus.termine
                              ? `références localisées sur ${(geoStatus.demandees || 0).toLocaleString('fr-FR')} (bâti et non bâti confondus)`
                              : `commune ${geoStatus.faites}/${geoStatus.communes} en cours...`}
                        </div>
                      </div>
                    </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {!parcellesLoading && droitsPresents.length > 0 && (
              <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-sm">
                {/* Renommé et rendu DÉPLIABLE le 29/09/2026 (décision JFD). Replié,
                    l'en-tête dit quand même quels titres sont retenus : un filtre
                    actif ne doit jamais passer inaperçu. */}
                <div className={`flex items-center gap-2 flex-wrap ${droitsOuverts ? 'mb-3' : ''}`}>
                  <button onClick={() => setDroitsOuverts((v) => !v)} title={droitsOuverts ? "Replier" : "Déplier"}
                    className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                    <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${droitsOuverts ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                  </button>
                  <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setDroitsOuverts((v) => !v)}>Répartition par type de droits retenus</h3>
                  {droitsOuverts ? (
                    <span className="text-xs text-stone-500">
                      les indicateurs, la carte et les exports ne portent que sur les titres cochés
                    </span>
                  ) : (
                    <span className={`text-xs ${droitsActifs.length === 0 ? 'text-red-700' : droitsActifs.length < droitsPresents.length ? 'text-amber-800' : 'text-stone-500'}`}>
                      {droitsActifs.length === 0
                        ? 'aucun titre retenu — dépliez pour en cocher'
                        : `${droitsActifs.length} titre(s) retenu(s) sur ${droitsPresents.length} : ${droitsActifs.map((d) => String(d).split(' ')[0]).join(', ')}`}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-3">
                    {propriete.length > 0 && propriete.length < droitsPresents.length && (
                      <button onClick={() => setDroitsChoisis(propriete)} className="text-xs text-blue-900 underline hover:text-blue-700">
                        propriété seule
                      </button>
                    )}
                    {droitsActifs.length < droitsPresents.length && (
                      <button onClick={() => setDroitsChoisis(null)} className="text-xs text-blue-900 underline hover:text-blue-700">
                        tous les titres
                      </button>
                    )}
                  </div>
                </div>
                {droitsOuverts && (<>
                <div className="flex flex-wrap gap-2">
                  {droitsPresents.map(([d, n]) => {
                    const actif = droitsActifs.includes(d);
                    return (
                      <button key={d} onClick={() => basculerDroit(d)}
                        className={`px-2.5 py-1 rounded-lg text-xs border transition ${actif
                          ? 'bg-blue-950 text-amber-400 border-blue-950 font-medium'
                          : 'bg-white text-stone-500 border-stone-300 hover:border-stone-400'}`}>
                        {actif ? '✓ ' : ''}{d} <span className="opacity-70">({n.toLocaleString('fr-FR')})</span>
                      </button>
                    );
                  })}
                </div>
                {filtreActif && (
                  <div className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    {ecartesParcelles.toLocaleString('fr-FR')} parcelle(s) et {ecartesLocaux.toLocaleString('fr-FR')} local(aux) écartés par ce filtre : la société y figure à un autre titre que ceux retenus.
                  </div>
                )}
                {melangeDesTitres && (
                  <div className="mt-3 text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                    Titres autres que la propriété retenus : les totaux mêlent donc les biens détenus en propriété et ceux sur lesquels la société n'a qu'un autre droit réel ou une mission de gestion. La part de propriété est rappelée sous chaque indicateur.
                  </div>
                )}
                {droitsActifs.length === 0 && (
                  <div className="mt-3 text-xs text-red-700">Aucun titre retenu : cochez-en au moins un.</div>
                )}
                </>)}
              </div>
            )}

            {/* ------------------------------------------------------------
                RÉPARTITION GÉOGRAPHIQUE — bandeau dépliable sous la répartition
                par type de droits, décision JFD du 29/09/2026. Il réunit la
                répartition par département et le palmarès des communes, côte à
                côte dès 768 px (items-start : le palmarès déplié n'allonge pas
                le bloc voisin).
                ------------------------------------------------------------ */}
            {!parcellesLoading && parcelles.length > 0 && (
              <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                <div className="px-4 py-4 flex items-center gap-2 flex-wrap">
                  <button onClick={() => setGeoOuverte((v) => !v)} title={geoOuverte ? "Replier" : "Déplier"}
                    className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                    <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${geoOuverte ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                  </button>
                  <MapIcon className="w-4 h-4 text-blue-950" />
                  <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setGeoOuverte((v) => !v)}>Répartition géographique</h3>
                  <span className="text-xs text-stone-500">
                    {stats.depts.length.toLocaleString('fr-FR')} département(s) · {stats.communes.length.toLocaleString('fr-FR')} commune(s){!geoOuverte ? ' — cliquer pour déplier' : ''}
                  </span>
                </div>
                {geoOuverte && (
                  <div className="px-4 pb-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                      <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                        <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-blue-950" />
                          <h3 className="font-semibold text-blue-950">
                            {stats.depts.length > 1 ? `Répartition par département (${stats.depts.length})` : 'Département'}
                          </h3>
                        </div>
                        <div className="p-4 space-y-3">
                          {stats.depts.map((d) => (
                            <div key={d.nom}>
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-medium text-blue-950">{d.nom}</span>
                                <span className="text-sm text-stone-600">{d.count.toLocaleString('fr-FR')} • {d.surface.toLocaleString('fr-FR')} m²</span>
                              </div>
                              <div className="w-full bg-stone-100 rounded-full h-3 overflow-hidden">
                                <div className="h-full bg-blue-950 rounded-full" style={{ width: `${d.pct}%` }} />
                              </div>
                              <div className="text-right text-xs text-blue-950 font-medium mt-0.5">{d.pct}%</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                        <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-blue-950" />
                          <h3 className="font-semibold text-blue-950">
                            {stats.communes.length <= COMMUNES_REPLIEES
                              ? `Communes (${stats.communes.length})`
                              : communesDepliees
                                ? `Toutes les communes (${stats.communes.length})`
                                : `${COMMUNES_REPLIEES} premières communes (sur ${stats.communes.length})`}
                          </h3>
                          {stats.communes.length > COMMUNES_REPLIEES && (
                            <button onClick={() => setCommunesDepliees((v) => !v)}
                              className="ml-auto text-xs underline text-blue-900">
                              {communesDepliees ? 'replier' : `voir les ${stats.communes.length} communes`}
                            </button>
                          )}
                        </div>
                        <div className="p-4">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-stone-200">
                                <th className="text-left text-xs font-semibold text-stone-500 uppercase pb-2">Commune</th>
                                <th className="text-right text-xs font-semibold text-stone-500 uppercase pb-2">Parc.</th>
                                <th className="text-right text-xs font-semibold text-stone-500 uppercase pb-2">Surface</th>
                                <th className="text-right text-xs font-semibold text-stone-500 uppercase pb-2">%</th>
                              </tr>
                            </thead>
                            <tbody>
                              {displayedCommunes.map((c, i) => (
                                <tr key={c.nom} className="border-b border-stone-100 last:border-0">
                                  <td className="py-2 flex items-center gap-2">
                                    <div className="w-5 h-5 rounded bg-blue-950 text-amber-400 text-[10px] font-semibold flex items-center justify-center">{i + 1}</div>
                                    <span className="text-blue-950">{c.nom}</span>
                                  </td>
                                  <td className="py-2 text-right text-blue-950">{c.count}</td>
                                  <td className="py-2 text-right text-stone-600">{c.surface.toLocaleString('fr-FR')} m²</td>
                                  <td className="py-2 text-right text-blue-950 font-medium">{c.pct}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!parcellesLoading && parcelles.length > 0 && (
              <>

                {coherence.ecarts.length > 0 && (
                  <div className="bg-white border border-amber-300 rounded-xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-amber-200 bg-amber-50 flex items-center gap-2 flex-wrap">
                      <AlertCircle className="w-4 h-4 text-amber-700" />
                      <h3 className="font-semibold text-blue-950">Écarts de contenance entre matrice et plan cadastral</h3>
                      <span className="text-xs text-amber-800">— {coherence.ecarts.length.toLocaleString('fr-FR')} parcelle(s) à instruire</span>
                    </div>
                    <div className="px-6 py-3 text-xs text-stone-600 border-b border-stone-200">
                      Les deux sources DGFiP ne se synchronisent pas au même rythme. Un écart signale une parcelle qui a bougé — division, réunion, remembrement, document d'arpentage — donc une désignation à vérifier avant reprise. Écart qualifié de notable au-delà de 2 m² ou de 1 % de la contenance.
                    </div>
                    <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Référence</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Commune</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Adresse</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-stone-600 uppercase">Matrice</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-stone-600 uppercase">Plan</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-stone-600 uppercase">Écart</th>
                            <th className="px-4 py-3 text-center text-xs font-semibold text-stone-600 uppercase">Ampleur</th>
                            <th className="px-4 py-3 text-center text-xs font-semibold text-stone-600 uppercase">Colorier</th>
                          </tr>
                        </thead>
                        <tbody>
                          {coherence.ecarts.map((o) => {
                            const pct = o.contenance ? (100 * o._ecart / Number(o.contenance)) : 0;
                            return (
                              <tr key={o.codeParcelle} className="border-b border-stone-100 hover:bg-stone-50">
                                <td className="px-4 py-3 font-mono text-xs text-blue-950 whitespace-nowrap">{o.codeParcelle}</td>
                                <td className="px-4 py-3 text-blue-950">{o.commune}</td>
                                <td className="px-4 py-3 text-blue-950 text-xs">{o.adresse}</td>
                                <td className="px-4 py-3 text-right text-blue-950 whitespace-nowrap">{Number(o.contenance || 0).toLocaleString('fr-FR')} m²</td>
                                <td className="px-4 py-3 text-right text-blue-950 whitespace-nowrap">{Number(o.contenanceCadastre || 0).toLocaleString('fr-FR')} m²</td>
                                <td className={`px-4 py-3 text-right whitespace-nowrap font-medium ${o._classe === 'notable' ? 'text-amber-800' : 'text-stone-500'}`}>
                                  {o._ecart > 0 ? '+' : ''}{o._ecart.toLocaleString('fr-FR')} m²
                                </td>
                                <td className="px-4 py-3 text-center text-xs">
                                  <span className={`px-2 py-0.5 rounded border ${o._classe === 'notable'
                                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                                    : 'bg-stone-50 text-stone-600 border-stone-300'}`}>
                                    {o._classe === 'notable' ? 'notable' : 'mineur'} · {pct > 0 ? '+' : ''}{pct.toFixed(1)} %
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-center">
                                  {lienPaintColorise(o.codeParcelle, o.commune, contours?.get(o.codeParcelle)) && (
                                    <a href={lienPaintColorise(o.codeParcelle, o.commune, contours?.get(o.codeParcelle))} target="_blank" rel="noreferrer"
                                      title="Ouvre PAINT pour confronter l'écart au plan, parcelle déjà coloriée"
                                      className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#A01040' }}>Colorier</a>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {carteOuverte && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(15,34,56,0.55)' }}>
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl flex flex-col" style={{ maxHeight: '88vh' }}>

                      <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-3">
                        <MapPin className="w-4 h-4" style={{ color: '#A01040' }} />
                        <h3 className="font-semibold text-blue-950">Plan à la carte</h3>
                        {carteCommuneObj && (
                          <span className="text-sm text-stone-600">
                            {carteCommuneObj.nom} <span className="text-stone-400">({carteCommuneObj.insee})</span>
                          </span>
                        )}
                        {carteCommuneObj && carteGroupes.length > 1 && (
                          <button onClick={() => { setCarteCommune(null); setCarteSel(new Set()); }}
                            className="text-xs underline text-blue-900">changer de commune</button>
                        )}
                        <button onClick={() => setCarteOuverte(false)}
                          className="ml-auto text-stone-400 hover:text-stone-700 text-xl leading-none">×</button>
                      </div>

                      {/* ⚠ contoursPlan et non contours — correctif du 28/09/2026 : une
                          société qui ne détient que des lots n'a de contours que par ses
                          assiettes ; le test sur `contours` grisait « Générer le plan »
                          alors que Vue aérienne et Document fonctionnaient. */}
                      {!contoursPlan && (
                        <div className="px-6 py-2 text-xs text-amber-800 bg-amber-50 border-b border-amber-200">
                          ⚠ Contours non chargés : la colorisation et le choix de l'échelle en dépendent. Lancer le géocodage d'abord.
                        </div>
                      )}
                      {melangeDesTitres && (
                        <div className="px-6 py-2 text-xs text-blue-900 bg-blue-50 border-b border-blue-200">
                          Sélection prise dans le périmètre des titres de droit retenus, propriété et gestion mêlées.
                        </div>
                      )}

                      {/* ÉTAPE 1 — la commune */}
                      {!carteCommuneObj && (
                        <div className="flex-1 overflow-y-auto">
                          <div className="px-6 py-3 border-b border-stone-100">
                            <input value={qCarteCommune} onChange={(e) => setQCarteCommune(e.target.value)}
                              placeholder="Rechercher une commune..."
                              className="w-full px-3 py-1.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-blue-900" />
                            <div className="text-xs text-stone-500 mt-2">
                              {carteGroupes.length.toLocaleString('fr-FR')} commune(s) au relevé. Un plan ne peut porter que sur une seule.
                            </div>
                          </div>
                          {carteGroupes
                            .filter((c) => !qCarteCommune || normTexte(`${c.nom} ${c.insee}`).includes(normTexte(qCarteCommune)))
                            .map((c) => (
                              <button key={c.insee} onClick={() => choisirCommuneCarte(c)}
                                className="w-full text-left px-6 py-3 border-b border-stone-100 hover:bg-stone-50 flex items-baseline gap-3">
                                <span className="font-medium text-blue-950">{c.nom}</span>
                                <span className="text-xs text-stone-400">{c.insee}</span>
                                <span className="ml-auto text-xs text-stone-600">
                                  {c.nb.toLocaleString('fr-FR')} parcelle(s) · {contenanceNotariale(c.surface)}
                                </span>
                              </button>
                            ))}
                        </div>
                      )}

                      {/* ÉTAPE 2 — sections en accordéon, panier traversant */}
                      {carteCommuneObj && (
                        <div className="flex-1 overflow-y-auto">
                          <div className="px-6 py-2 flex items-center gap-3 border-b border-stone-200 text-xs text-stone-600">
                            <span>
                              {refsBatiesCommune.length
                                ? `${refsBatiesCommune.length.toLocaleString('fr-FR')} parcelle(s) bâtie(s) dans cette commune`
                                : 'Aucune parcelle bâtie dans cette commune'}
                            </span>
                            <button onClick={cocherBatiesCarte} disabled={!refsBatiesCommune.length}
                              title="Coche toutes les parcelles portant des locaux, sans décocher les autres"
                              className="ml-auto px-3 py-1 font-semibold text-white rounded-lg disabled:opacity-40"
                              style={{ backgroundColor: '#33838B' }}>
                              Parcelles bâties seulement
                            </button>
                          </div>
                          {carteCommuneObj.sectionsTriees.map((s) => {
                            const deplie = carteDepliees.has(s.cle);
                            const cochees = s.lignes.filter((l) => carteSel.has(l.ref)).length;
                            return (
                              <div key={s.cle} className="border-b border-stone-100">
                                <div className="px-6 py-2 flex items-center gap-3 bg-stone-50">
                                  <input type="checkbox" checked={cochees === s.lignes.length && cochees > 0}
                                    onChange={(e) => cocherSectionCarte(s, e.target.checked)}
                                    title="Toute la section" />
                                  <button onClick={() => basculerSectionCarte(s.cle)}
                                    className="flex-1 text-left flex items-baseline gap-2">
                                    <span className="inline-flex self-center"><ChevronRight className={`w-5 h-5 text-blue-950 transition-transform ${deplie ? 'rotate-90' : ''}`} strokeWidth={2.5} /></span>
                                    <span className="font-medium text-blue-950">Section {s.cle}</span>
                                    <span className="text-xs text-stone-500">
                                      {s.lignes.length.toLocaleString('fr-FR')} parcelle(s) · {contenanceNotariale(s.surface)}
                                    </span>
                                    {cochees > 0 && (
                                      <span className="ml-auto text-xs font-semibold" style={{ color: '#A01040' }}>
                                        {cochees} cochée(s)
                                      </span>
                                    )}
                                  </button>
                                </div>
                                {deplie && s.lignes.map((l) => (
                                  <label key={l.ref}
                                    className="px-6 py-1.5 flex items-center gap-3 text-sm hover:bg-stone-50 cursor-pointer">
                                    <input type="checkbox" checked={carteSel.has(l.ref)}
                                      onChange={() => basculerParcelleCarte(l.ref)} />
                                    <span className="font-medium text-blue-950 w-16">n° {l.numero}</span>
                                    <span className="text-xs text-stone-500 flex-1 truncate">{l.adresse || '—'}</span>
                                    {batiDeRef(l.ref) && (
                                      <span className="text-xs font-semibold whitespace-nowrap" style={{ color: '#33838B' }}
                                        title="Locaux bâtis détenus sur cette parcelle">
                                        {batiDeRef(l.ref).bats.toLocaleString('fr-FR')} bât. · {batiDeRef(l.ref).lots.toLocaleString('fr-FR')} {batiDeRef(l.ref).lots > 1 ? 'locaux' : 'local'}
                                      </span>
                                    )}
                                    {l.assiette && (() => {
                                      const [txt, bulle] = LIBELLE_SOL[natureSol(l.ref) || 'attente'];
                                      return (
                                        <span className="text-xs px-1.5 rounded border border-stone-300 text-stone-600 whitespace-nowrap"
                                          title={bulle + ' — hors surface du portefeuille'}>{txt}</span>
                                      );
                                    })()}
                                    {!contoursPlan?.get(l.ref) && (
                                      <span className="text-xs text-amber-700">sans contour</span>
                                    )}
                                    <span className="text-xs text-stone-600">{contenanceNotariale(l.m2)}</span>
                                  </label>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* LE PANIER — visible en permanence, échelle prévisionnelle comprise */}
                      {carteCommuneObj && (
                        <div className="px-6 py-3 border-t border-stone-200 bg-white rounded-b-xl">
                          <div className="flex items-center gap-3 flex-wrap text-sm">
                            <span className="font-semibold text-blue-950">
                              {carteRefs.length.toLocaleString('fr-FR')} parcelle(s)
                            </span>
                            <span className="text-stone-600">{contenanceNotariale(carteSurface)}</span>
                            {carteBati.lots > 0 && (
                              <span className="text-xs font-semibold" style={{ color: '#33838B' }}>
                                {carteBati.bats.toLocaleString('fr-FR')} bâtiment(s) · {carteBati.lots.toLocaleString('fr-FR')} local(aux) sur {carteBati.parcelles.toLocaleString('fr-FR')} parcelle(s)
                              </span>
                            )}
                            {carteApercu && carteApercu.mesurable && (
                              <span className="text-xs px-2 py-0.5 rounded border"
                                style={carteApercu.deborde
                                  ? { color: '#92400e', backgroundColor: '#fffbeb', borderColor: '#fde68a' }
                                  : { color: '#0F2238', backgroundColor: '#f5f5f4', borderColor: '#e7e5e4' }}>
                                {carteApercu.deborde
                                  ? `emprise ${carteApercu.largeur} × ${carteApercu.hauteur} m — ne tient pas au 1/5000`
                                  : `1/${carteApercu.echelle} · ${carteApercu.format.replace('|', ' ')} · ${carteApercu.largeur} × ${carteApercu.hauteur} m`}
                              </span>
                            )}
                            {carteRefs.length > 0 && (
                              <button onClick={() => setCarteSel(new Set())}
                                className="text-xs underline text-stone-500">tout décocher</button>
                            )}
                            <button onClick={() => genererCarte('plan')}
                              disabled={!carteRefs.length || !contoursPlan || (carteApercu && carteApercu.horsZone)}
                              className="ml-auto px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40"
                              style={{ backgroundColor: '#A01040' }}>
                              Générer le plan
                            </button>
                            {/* ⚠ Ces deux boutons exigent AU MOINS UN CONTOUR : sans poly ni pt,
                                la vue aérienne n'a pas d'emprise à commander et PAINT ne
                                pourrait qu'afficher un message d'échec. */}
                            <button onClick={() => genererCarte('ortho')}
                              disabled={!carteRefs.length || !contoursPlan || !carteRefs.some((r) => contoursPlan?.get(r))}
                              title="Vue aérienne IGN de la sélection, avec un repère sur l'ensemble"
                              className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40"
                              style={{ backgroundColor: '#0F2238' }}>
                              Vue aérienne
                            </button>
                            <button onClick={() => genererCarte('doc')}
                              disabled={!carteRefs.length || !contoursPlan || !carteRefs.some((r) => contoursPlan?.get(r))}
                              title="Un seul PDF : le plan cadastral de la sélection, puis la vue aérienne et la carte de situation"
                              className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40"
                              style={{ backgroundColor: '#33838B' }}>
                              Document
                            </button>
                          </div>
                          {carteApercu && carteApercu.horsZone && (
                            <div className="text-xs text-amber-800 mt-2">
                              ⚠ Sélection hors métropole ou à cheval sur deux zones coniques conformes : le plan ne peut pas être calé. Restreindre la sélection.
                            </div>
                          )}
                          {carteApercu && carteApercu.sansContour > 0 && (
                            <div className="text-xs text-amber-800 mt-2">
                              ⚠ {carteApercu.sansContour} parcelle(s) sans contour au plan : elles figureront au tableau mais ne seront pas coloriées.
                            </div>
                          )}
                          {carteApercu && carteApercu.minuscules && carteApercu.minuscules.length > 0 && (
                            <div className="text-xs text-amber-800 mt-2">
                              ⚠ {carteApercu.minuscules.length} parcelle(s) sous {carteApercu.seuilMm} mm au 1/{carteApercu.echelle} —{' '}
                              {carteApercu.minuscules.slice(0, 6).map((c) => {
                                const sn = sectionEtNumero(c.ref);
                                return (sn ? sn.section + ' ' + sn.numero : c.ref) + ' (' + c.mm.toFixed(1) + ' mm)';
                              }).join(', ')}
                              {carteApercu.minuscules.length > 6 ? '…' : ''}. Elles figureront au tableau mais seront
                              indiscernables sur le plan. Envisager un plan séparé à plus grande échelle.
                            </div>
                          )}
                          {carteApercu && carteApercu.deborde && (
                            <div className="text-xs text-amber-800 mt-2">
                              ⚠ Au-delà du 1/5000, plafond du service : l'extrait cadastral n'est plus le bon document. Scinder la sélection en deux plans.
                            </div>
                          )}
                          <div className="text-xs text-stone-500 mt-2">
                            Contenances tirées de la matrice, jamais de l'aire mesurée sur le contour. Ligne de total à partir de deux parcelles.
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ------------------------------------------------------------
                    COPROPRIÉTÉS — PARCELLES D'ASSIETTE (03/09/2026, v11 § 5)
                    ------------------------------------------------------------ */}
                {assiettes.length > 0 && (
                  <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 bg-stone-50 flex items-center gap-2 flex-wrap">
                      <button onClick={() => setAssiettesDepliees((v) => !v)} title={assiettesDepliees ? "Replier" : "Déplier"}
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                        <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${assiettesDepliees ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                      </button>
                      <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setAssiettesDepliees((v) => !v)}>Détail des locaux sans le sol (copropriétés et sols d'un tiers)</h3>
                      <span className="text-xs text-stone-600">
                        — {assiettes.length.toLocaleString('fr-FR')} parcelle(s) où la société détient des locaux sans le sol
                        {assiettesEtendues.length > 0 && ` · assiette entière : +${assiettesEtendues.length.toLocaleString('fr-FR')} parcelle(s) du syndicat`}
                      </span>
                    </div>
                    {assiettesDepliees && (<>
                    <div className="px-6 py-3 text-xs text-stone-600 border-b border-stone-200">
                      Le fichier des locaux rattache chaque local à sa parcelle ; le sol, lui, n'est pas au compte de la société. <b>Un local n'est pas forcément un lot de copropriété</b> : c'est une unité fiscale (appartement, commerce, garage). La mention « assiette de copropriété » est réservée au sol d'un syndicat recensé ; un sol à une autre personne morale peut relever d'un bail emphytéotique, d'un bail à construction ou d'une division en volumes, à vérifier au titre. Ces parcelles entrent dans les plans et le Dossier complet, qualifiées de même dans la désignation, avec la contenance du plan, et <b>ne comptent pas</b> dans la surface du portefeuille. Quand le syndicat des copropriétaires est recensé au fichier des parcelles (groupe de personne « copropriétaires »), son SIREN permet de reconstituer l'assiette entière — l'unité foncière du syndicat qui contient la parcelle des locaux. Sinon la parcelle reste seule. Rappel : la source ne donne ni numéro de lot d'EDD ni tantièmes ; la désignation des lots reste au relevé de propriété et au règlement de copropriété.
                    </div>
                    <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Commune</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Assiette</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-stone-600 uppercase">Locaux</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-stone-600 uppercase">Plan</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Sol</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Assiette entière</th>
                            <th className="px-4 py-3 text-center text-xs font-semibold text-stone-600 uppercase">Plan colorisé</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rangsParCommune(assiettes, communesAssOuvertes, setCommunesAssOuvertes, false, (n) => `${n.toLocaleString('fr-FR')} parcelle${n > 1 ? 's' : ''}`, (a) => {
                            const info = assiettesInfo ? assiettesInfo.get(a.codeParcelle) : null;
                            const etat = info ? info.etat : (geoStatus && geoStatus.termine ? 'recherche' : 'attente');
                            const unite = (info && info.unite) || [];
                            const refsUnite = unite.map((o) => o.codeParcelle);
                            const surfaceUnite = unite.reduce((t, o) => t + (Number(o.contenance) || 0), 0);
                            const lienUnite = refsUnite.length >= 2
                              ? lienPaintUnite(refsUnite, surfaceParRef, contoursPlan, a.commune, adresseParRef, CANAL_URL, 'locaux')
                              : lienPaintColorise(a.codeParcelle, a.commune, contoursPlan?.get(a.codeParcelle), null, 'locaux');
                            const pastille = {
                              attente: ['bg-stone-50 text-stone-500 border-stone-300', 'en attente du géocodage'],
                              recherche: ['bg-stone-50 text-stone-500 border-stone-300', 'recherche du titulaire du sol…'],
                              syndicat: ['bg-emerald-50 text-emerald-800 border-emerald-300', 'syndicat recensé'],
                              majic: ['bg-amber-50 text-amber-800 border-amber-300', 'syndicat sans identifiant'],
                              autre_titulaire: ['bg-amber-50 text-amber-800 border-amber-300', 'sol à une autre personne morale'],
                              non_recense: ['bg-stone-50 text-stone-600 border-stone-300', 'syndicat non recensé'],
                              indisponible: ['bg-stone-50 text-stone-500 border-stone-300', 'recherche inverse indisponible'],
                              erreur: ['bg-red-50 text-red-800 border-red-300', 'erreur'],
                            }[etat] || ['bg-stone-50 text-stone-500 border-stone-300', etat];
                            return (
                              <tr key={a.codeParcelle} className="border-b border-stone-100 hover:bg-stone-50 align-top">
                                <td className="px-4 py-3 text-blue-950">{a.commune}<div className="text-xs text-stone-500">{a.adresse}</div></td>
                                <td className="px-4 py-3 font-mono text-xs text-blue-950 whitespace-nowrap">
                                  {a.codeParcelle}
                                  <div className="font-sans text-stone-500">{designationCadastrale(a.codeParcelle)}</div>
                                </td>
                                <td className="px-4 py-3 text-right text-blue-950">{a.nbLots.toLocaleString('fr-FR')}</td>
                                <td className="px-4 py-3 text-right text-blue-950 whitespace-nowrap">{a.contenance != null ? `${Number(a.contenance).toLocaleString('fr-FR')} m²` : '—'}</td>
                                <td className="px-4 py-3 text-xs">
                                  <span className={`px-2 py-0.5 rounded border ${pastille[0]}`}>{pastille[1]}</span>
                                  {info && info.syndicat && (
                                    <div className="mt-1 text-blue-950">
                                      {info.syndicat.denomination}
                                      <span className="text-stone-500"> · {info.syndicat.sirenReel ? `SIREN ${info.syndicat.siren}`
                                        : (info.syndicat.siren ? `identifiant MAJIC ${info.syndicat.siren} (sans SIREN)` : `n° MAJIC ${info.syndicat.majic || '?'}`)}</span>
                                      {info.syndicat.par && info.syndicat.par !== 'groupe' && (
                                        <span className="text-amber-800"> · reconnu par {info.syndicat.par === 'denomination' ? 'sa dénomination' : 'le droit S (syndic)'}, pas par le groupe de personne</span>
                                      )}
                                    </div>
                                  )}
                                  {info && etat === 'autre_titulaire' && (info.titulaires || []).slice(0, 3).map((t, i) => (
                                    <div key={i} className="mt-1 text-blue-950">{t.denomination} <span className="text-stone-500">· droit {t.code_droit}{t.siren_reel ? ` · SIREN ${t.numero_siren}` : ''}</span></div>
                                  ))}
                                  {info && etat === 'non_recense' && (
                                    <div className="mt-1 text-stone-500">aucune personne morale au sol : titulaire hors fichier (personnes physiques), nature du droit à établir</div>
                                  )}
                                  {info && info.motif && <div className="mt-1 text-stone-500">{info.motif}</div>}
                                </td>
                                <td className="px-4 py-3 text-xs text-blue-950">
                                  {etat === 'syndicat' && info.uniteTrouvee ? (
                                    <>
                                      <div className="font-medium">{unite.length.toLocaleString('fr-FR')} parcelle(s) · {contenanceNotariale(surfaceUnite)}</div>
                                      <div className="font-mono text-stone-600 break-words">{refsUnite.map((r) => designationCadastrale(r).replace('Section ', '').replace(' — Parcelle n° ', ' ')).join(' · ')}</div>
                                      {info.totalSyndicat > unite.length && (
                                        <div className="text-stone-500">le syndicat détient {info.totalSyndicat.toLocaleString('fr-FR')} parcelle(s) au total ; seules celles d'un seul tenant avec la parcelle des locaux sont retenues</div>
                                      )}
                                    </>
                                  ) : (etat === 'syndicat' ? <span className="text-stone-500">unité foncière non calculée{info && info.motif ? '' : '…'}</span>
                                    : <span className="text-stone-500">limitée à la parcelle des locaux</span>)}
                                </td>
                                <td className="px-4 py-3 text-center">
                                  {lienUnite && (
                                    <a href={lienUnite} target="_blank" rel="noreferrer"
                                      title={refsUnite.length >= 2 ? "Plan de l'assiette entière, toutes parcelles hachurées carmin et violet (locaux seuls)" : 'Plan de la parcelle d\'assiette, hachurée carmin et violet (locaux seuls)'}
                                      className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={FOND_HACHURE}>Colorier</a>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>)}
                  </div>
                )}

                {/* ------------------------------------------------------------
                    PLAN À LA CARTE — commune, puis sections en accordéon.
                    La commune est VERROUILLANTE : le service ne sert qu'une
                    emprise, donc un plan ne porte que sur une commune. Le code
                    INSEE est affiché parce qu'il départage les homonymes, comme
                    dans le classeur. Les sections ne sont qu'un accordéon de
                    navigation : le panier traverse les sections, une unité
                    foncière enjambant volontiers une limite de section.
                    ------------------------------------------------------------ */}
                {dossierOuvert && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(15,34,56,0.55)' }}>
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl flex flex-col" style={{ maxHeight: '88vh' }}>
                      <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-3">
                        <MapPin className="w-4 h-4" style={{ color: '#33838B' }} />
                        <h3 className="font-semibold text-blue-950">Dossier complet</h3>
                        <span className="text-sm text-stone-600">
                          {dossierLignes ? dossierLignes.length : 0} document(s) · {parcelles.length.toLocaleString('fr-FR')} parcelle(s)
                        </span>
                        <button onClick={() => setDossierOuvert(false)}
                          className="ml-auto text-stone-400 hover:text-stone-700 text-xl leading-none">×</button>
                      </div>
                      <div className="px-6 py-3 text-xs text-amber-800 bg-amber-50 border-b border-amber-100">
                        Un document par volume — sections entières regroupées par 50 parcelles. Chaque parcelle
                        coûte un extrait officiel colorié (~18 s : service du cadastre à débit limité, calage et
                        peinture) plus ses vues : la durée estimée figure par ligne. Le document se génère et se
                        télécharge tout seul dans l'onglet PAINT — la coche suit votre avancement.
                      </div>
                      <div className="px-6 py-3 border-b border-stone-200 flex items-center gap-3">
                        <label className="text-xs text-stone-600 whitespace-nowrap" htmlFor="dossierNum">N° de dossier</label>
                        <input id="dossierNum" type="text" value={dossierNum}
                          onChange={(e) => setDossierNum(e.target.value)}
                          placeholder="porté au pied de page de tous les documents (dossier complet, panier, liens unitaires)"
                          className="flex-1 px-3 py-1.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-blue-900" />
                      </div>
                      {/* Archive ZIP — 29/09/2026 */}
                      <div className={`px-6 py-3 border-b border-stone-200 flex items-center gap-3 flex-wrap ${archiveEnVue ? 'ring-2 ring-inset ring-blue-900' : ''}`} style={{ backgroundColor: '#F2F7F7' }}>
                        {!lot || lot.fini ? (
                          <>
                            <button onClick={lancerArchive} disabled={!contours || !dossierLignes || !dossierLignes.length || !!lotRef.current}
                              className="px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-40 hover:opacity-90"
                              style={{ backgroundColor: '#0F2238' }}>
                              Tout générer en archive ZIP
                            </button>
                            <span className="text-xs text-stone-600 flex-1 min-w-[16rem]">
                              Un seul onglet PAINT enchaîne tous les documents ; ils arrivent ici et partent dans une archive
                              unique, ouverte par un sommaire général. Laissez l'onglet PAINT ouvert jusqu'au bout.
                              {dossierLignes && ` Durée estimée : ${dureeDossier(dossierLignes.reduce((t, lg) => t + lg.nb, 0))}.`}
                            </span>
                          </>
                        ) : (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" style={{ color: '#33838B' }} />
                            <span className="text-sm text-blue-950 font-medium">
                              Archive en cours : {lot.faits} / {lot.total} document(s)
                              {lot.courant && <span className="font-normal text-stone-600"> — {lot.courant.nom}{lot.courant.volume ? ` (volume ${lot.courant.volume.replace('/', ' de ')})` : ''}</span>}
                            </span>
                            {(lot.echecs > 0 || lot.reserves > 0) && (
                              <span className="text-xs" style={{ color: '#A01040' }}>
                                {lot.echecs > 0 && `${lot.echecs} échec(s)`}{lot.echecs > 0 && lot.reserves > 0 && ' · '}{lot.reserves > 0 && `${lot.reserves} avec réserves`}
                              </span>
                            )}
                            <button onClick={interrompreArchive}
                              className="ml-auto px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 text-blue-950 hover:bg-stone-100">
                              Interrompre et archiver l'acquis
                            </button>
                          </>
                        )}
                        {lot && lot.fini && lot.archive && (
                          <div className="w-full text-xs" style={{ color: '#33838B' }}>
                            ✓ Archive téléchargée : {lot.archive.nom} ({(lot.archive.octets / 1e6).toFixed(0)} Mo)
                            {lot.echecs > 0 && <span style={{ color: '#A01040' }}> — {lot.echecs} document(s) en échec, listés au sommaire : relancez-les avec leur bouton « Générer ».</span>}
                          </div>
                        )}
                      </div>
                      <div className="overflow-y-auto px-6 py-3">
                        {(dossierLignes || []).map((lg) => {
                          const lienOk = !!lienDossierCommune(lg);
                          const aContour = lg.refs.some((r) => contoursPlan?.get(r));
                          return (
                            <div key={lg.cle} className="flex items-center gap-3 py-2 border-b border-stone-100">
                              <input type="checkbox" checked={dossierFaits.has(lg.cle)}
                                onChange={() => basculerDossierFait(lg.cle)}
                                title="Fait / à faire" className="accent-teal-700" />
                              <div className="flex-1 min-w-0">
                                <span className={dossierFaits.has(lg.cle) ? 'text-stone-400' : 'text-blue-950 font-medium'}>
                                  {dossierFaits.has(lg.cle) && <span style={{ color: '#33838B' }}>✓ </span>}{lg.nom}
                                  {lg.volume && <span className="font-normal text-stone-500"> — volume {lg.volume.replace('/', ' de ')}</span>}
                                </span>
                                <span className="text-stone-400 text-xs ml-2">({lg.insee})</span>
                                {!aContour && contours && (
                                  <div className="text-xs" style={{ color: '#A01040' }}>Aucun contour pour ce volume — plan centré sur une parcelle, sans colorisation.</div>
                                )}
                                {!lienOk && contours && aContour && (
                                  <div className="text-xs" style={{ color: '#A01040' }}>Volume à cheval sur deux zones coniques conformes : document impossible d'un tenant.</div>
                                )}
                              </div>
                              <span className="text-xs text-stone-600 whitespace-nowrap">{lg.nb.toLocaleString('fr-FR')} parc.{lg.nbAssiettes ? ` (dont ${lg.nbAssiettes} assiette${lg.nbAssiettes > 1 ? 's' : ''})` : ''} · {contenanceNotariale(lg.surface)}</span>
                              <span className="text-xs text-stone-500 whitespace-nowrap">{dureeDossier(lg.nb)}</span>
                              <button onClick={() => genererDossierCommune(lg)}
                                disabled={!contours || !lienOk}
                                className="px-3 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-40"
                                style={{ backgroundColor: '#33838B' }}>
                                Générer
                              </button>
                            </div>
                          );
                        })}
                        {!contours && (
                          <div className="text-xs text-stone-500 py-3">Les contours se chargent avec le relevé — patientez, les boutons s'activeront d'eux-mêmes.</div>
                        )}
                      </div>
                      <div className="px-6 py-3 border-t border-stone-200 text-xs text-stone-500">
                        {dossierFaits.size} / {dossierLignes ? dossierLignes.length : 0} document(s) généré(s)
                      </div>
                    </div>
                  </div>
                )}

                <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                  <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-2 flex-wrap">
                    <button onClick={() => setParcellesDepliees((v) => !v)} title={parcellesDepliees ? "Replier" : "Déplier"}
                      className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                      <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${parcellesDepliees ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                    </button>
                    <MapPin className="w-4 h-4 text-blue-950" />
                    <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setParcellesDepliees((v) => !v)}>Détail des parcelles</h3>
                    {!parcellesDepliees && <span className="text-xs text-stone-500">({parcelles.length.toLocaleString('fr-FR')} ligne(s) — cliquer pour déplier)</span>}
                    <input value={qParcelles} onChange={(e) => { setQParcelles(e.target.value); setParcellesDepliees(true); }}
                      placeholder="Rechercher : commune, adresse, référence, droit..."
                      className="ml-2 px-3 py-1.5 text-sm border border-stone-300 rounded-lg w-72 focus:outline-none focus:border-blue-900" />
                    {qParcelles && (
                      <span className="text-xs text-stone-500">{parcellesAffichees.length.toLocaleString('fr-FR')} sur {parcelles.length.toLocaleString('fr-FR')}</span>
                    )}
                    <span className="ml-2 text-xs px-2 py-0.5 bg-green-50 text-green-700 rounded border border-green-200">Fichiers DGFiP des personnes morales — millésime 2025</span>
                  </div>
                  {parcellesDepliees && (
                  <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                        <tr>
                          <EnTete label="#" champ="" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Commune" champ="commune" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Adresse" champ="adresse" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Référence" champ="codeParcelle" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Département" champ="departement" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Surface" champ="contenance" tri={triParcelles} onTri={setTriParcelles} align="text-right" />
                          <EnTete label="Nature" champ="natureCulture" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                          <EnTete label="Droit" champ="codeDroit" tri={triParcelles} onTri={setTriParcelles} />
                          <EnTete label="Unité" champ="_unite" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                          <EnTete label="Vue aérienne" champ="" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                          <EnTete label="Colorier" champ="" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                          <EnTete label="Annoté" champ="" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                          <EnTete label="Document" champ="" tri={triParcelles} onTri={setTriParcelles} align="text-center" />
                        </tr>
                      </thead>
                      <tbody>
                        {rangsParCommune(parcellesAffichees, communesParcOuvertes, setCommunesParcOuvertes, !!qParcelles, (n) => `${n.toLocaleString('fr-FR')} ligne${n > 1 ? 's' : ''}`, (p, i) => {
                          const link = lienVueAerienne(p.codeParcelle, p.commune,
                              contours?.get(p.codeParcelle), p.contenance, null, p.adresse)
                            || buildSatelliteLink(p.coordonnees);
                          return (
                            <tr key={p.codeParcelle + '-' + i} className="border-b border-stone-100 hover:bg-stone-50">
                              <td className="px-4 py-3"><div className="w-6 h-6 rounded-full bg-blue-950 text-amber-400 text-xs font-semibold flex items-center justify-center">{i + 1}</div></td>
                              <td className="px-4 py-3 text-blue-950">{p.commune}</td>
                              <td className="px-4 py-3 text-blue-950 text-xs">{p.adresse}</td>
                              <td className="px-4 py-3 font-mono text-xs text-blue-950 whitespace-nowrap" title={p.codeParcelle}>{refCourte(p.codeParcelle)}</td>
                              <td className="px-4 py-3 text-stone-600">{p.departement}</td>
                              <td className="px-4 py-3 text-right text-blue-950 whitespace-nowrap">{(p.contenance || 0).toLocaleString('fr-FR')} m²</td>
                              <td className="px-4 py-3 text-center text-blue-950">{p.natureCulture}</td>
                              <td className="px-4 py-3 text-stone-600 text-xs">{p.codeDroit}</td>
                              <td className="px-4 py-3 text-center text-xs">
                                {(() => {
                                  const n = unitesF?.numero.get(p.codeParcelle);
                                  if (!n) return <span className="text-stone-400">—</span>;
                                  const u = unitesF.unites[n - 1];
                                  const groupe = u.membres.length > 1;
                                  const lienU = groupe
                                    ? lienPaintUnite(u.membres, surfaceParRef, contours, p.commune, adresseParRef)
                                    : null;
                                  const pastille = (
                                    <span className={groupe ? 'px-1.5 py-0.5 rounded border font-medium' : 'text-stone-500'}
                                      style={groupe ? { backgroundColor: '#FDF2F6', color: '#A01040', borderColor: '#E8B9CB' } : undefined}>
                                      {n}{groupe ? ` · ${u.membres.length} p.` : ''}
                                    </span>
                                  );
                                  if (!lienU) {
                                    return (
                                      <span title={groupe
                                        ? `Unité de ${u.membres.length} parcelles : ${u.membres.join(', ')}`
                                        : 'Parcelle isolée, sans mitoyenneté dans ce portefeuille'}>
                                        {pastille}
                                      </span>
                                    );
                                  }
                                  return (
                                    <>
                                      <a href={lienU} target="_blank" rel="noreferrer"
                                        title={`Éditer le plan de l'unité entière : ${u.membres.length} parcelles coloriées, `
                                          + `désignation et total au cartouche — ${u.membres.join(', ')}`}>
                                        {pastille}
                                      </a>
                                      {/* ⚠ TROU COMBLÉ : la cellule n'offrait QUE le plan cadastral, alors que
                                        la ligne par parcelle porte quatre liens. L'entrée la plus
                                        naturelle vers le multi-parcelles était donc la plus pauvre.
                                        Mêmes suffixes que le plan à la carte, aucun calcul nouveau. */}
                                      <div className="mt-1 flex gap-1 justify-center">
                                        <a href={`${lienU}&fond=ortho&trace=rond&cadre=contexte`} target="_blank" rel="noreferrer"
                                          title="Vue aérienne de l'unité entière, un repère sur l'ensemble"
                                          className="inline-block px-1.5 py-0.5 text-[10px] font-semibold text-white rounded whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#1E3A8A' }}>aérienne</a>
                                        <a href={`${lienU}&doc=1${suffixeDossier}${suffixeBati(u.membres, batiParRef)}${suffixePP(u.membres, contours)}`} target="_blank" rel="noreferrer"
                                          title="Document deux pages de l'unité entière"
                                          className="inline-block px-1.5 py-0.5 text-[10px] font-semibold text-white rounded whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#33838B' }}>doc</a>
                                      </div>
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {link && (
                                  <a href={link} target="_blank" rel="noreferrer" className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#1E3A8A' }}>Voir</a>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {lienPaintColorise(p.codeParcelle, p.commune, contours?.get(p.codeParcelle)) && (
                                  <a href={lienPaintColorise(p.codeParcelle, p.commune, contours?.get(p.codeParcelle))} target="_blank" rel="noreferrer"
                                    title="Ouvre PAINT : extrait cadastral officiel généré et parcelle coloriée"
                                    className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#A01040' }}>Colorier</a>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {lienPaintAnnote(p.codeParcelle, p.commune, contours?.get(p.codeParcelle), p.contenance, null, p.adresse) && (
                                  <a href={lienPaintAnnote(p.codeParcelle, p.commune, contours?.get(p.codeParcelle), p.contenance, null, p.adresse)} target="_blank" rel="noreferrer"
                                    title="Plan colorié ET annoté : désignation cadastrale et contenance en hectares, ares, centiares portées sous le titre"
                                    className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#0F2238' }}>Annoté</a>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {lienDocument(p.codeParcelle, p.commune, contours?.get(p.codeParcelle), p.contenance, null, p.adresse, batiParRef, contours) && (
                                  <a href={lienDocument(p.codeParcelle, p.commune, contours?.get(p.codeParcelle), p.contenance, null, p.adresse, batiParRef, contours) + suffixeDossier} target="_blank" rel="noreferrer"
                                    title="Un seul PDF en deux pages : le plan cadastral colorié et annoté, puis la vue aérienne. Ouvre PAINT, contrôlez le plan, puis cliquez « Document 2 pages »."
                                    className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={{ backgroundColor: '#33838B' }}>Document</a>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  )}
                </div>

                <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                  <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-2 flex-wrap">
                    <button onClick={() => setLocauxDeplies((v) => !v)} title={locauxDeplies ? "Replier" : "Déplier"}
                      className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                      <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${locauxDeplies ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                    </button>
                    <Building2 className="w-4 h-4 text-blue-950" />
                    <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setLocauxDeplies((v) => !v)}>Détail des locaux</h3>
                    {!locauxDeplies && !locauxLoading && <span className="text-xs text-stone-500">({locaux.length.toLocaleString('fr-FR')} ligne(s) — cliquer pour déplier)</span>}
                    <span className="text-xs px-2 py-0.5 bg-green-50 text-green-700 rounded border border-green-200">Volet bâti — millésime {millesime}</span>
                    <input value={qLocaux} onChange={(e) => { setQLocaux(e.target.value); setLocauxDeplies(true); }}
                      placeholder="Rechercher : commune, adresse, référence..."
                      className="ml-2 px-3 py-1.5 text-sm border border-stone-300 rounded-lg w-64 focus:outline-none focus:border-blue-900" />
                    <div className="flex rounded-lg overflow-hidden border border-stone-300 text-xs">
                      <button onClick={() => setLocauxGroupes(true)}
                        className={`px-3 py-1.5 ${locauxGroupes ? 'bg-blue-950 text-amber-400 font-medium' : 'bg-white text-stone-600'}`}>
                        par immeuble
                      </button>
                      <button onClick={() => setLocauxGroupes(false)}
                        className={`px-3 py-1.5 ${!locauxGroupes ? 'bg-blue-950 text-amber-400 font-medium' : 'bg-white text-stone-600'}`}>
                        local par local
                      </button>
                    </div>
                    {!locauxLoading && locaux.length > 0 && (
                      <span className="ml-auto text-xs text-stone-500">Inclus dans l'export Excel, onglet « Locaux »</span>
                    )}
                  </div>

                  {locauxDeplies && (<>
                  {locauxLoading && (
                    <div className="px-6 py-8 flex items-center justify-center gap-2 text-sm text-blue-950">
                      <Loader2 className="w-4 h-4 text-amber-500 animate-spin" />Relevé du bâti en cours...
                    </div>
                  )}

                  {locauxError && (
                    <div className="px-6 py-6 text-sm text-red-700">{locauxError}</div>
                  )}

                  {!locauxLoading && !locauxError && locaux.length === 0 && (
                    <div className="px-6 py-8 text-center text-sm text-stone-600">
                      Aucun local bâti au nom de cette personne morale.
                      <div className="text-xs text-stone-500 mt-1">Le fichier des locaux ne comporte ni surface ni numéro invariant : un local s'identifie par bâtiment, entrée, niveau et porte. Ce n'est pas nécessairement un lot de copropriété.</div>
                    </div>
                  )}

                  {!locauxLoading && locaux.length > 0 && (
                    <>
                      <div className="px-6 py-3 border-b border-stone-200 text-xs text-stone-500">
                        {locaux.length.toLocaleString('fr-FR')} {locaux.length > 1 ? 'locaux' : 'local'} sur {immeubles.toLocaleString('fr-FR')} parcelle{immeubles > 1 ? 's' : ''} bâtie{immeubles > 1 ? 's' : ''}.
                        {qLocaux && ` Filtre actif : ${(locauxGroupes ? immeublesAffiches.length : locauxAffiches.length).toLocaleString('fr-FR')} ligne(s) affichée(s).`}
                        {' '}Un même local peut figurer deux fois à des titres de droit différents. Un local est une unité fiscale, pas nécessairement un lot de copropriété.
                      </div>
                      <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                            {locauxGroupes ? (
                              <tr>
                                <EnTete label="#" champ="" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Commune" champ="commune" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Adresse" champ="adresse" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Parcelle" champ="codeParcelle" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Locaux" champ="nbLots" tri={triLocaux} onTri={setTriLocaux} align="text-right" />
                                <EnTete label="Bâtiments" champ="batimentsTxt" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                                <EnTete label="Titres" champ="titresTxt" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Extrait" champ="" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                              </tr>
                            ) : (
                              <tr>
                                <EnTete label="#" champ="" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Commune" champ="commune" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Adresse" champ="adresse" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Parcelle" champ="codeParcelle" tri={triLocaux} onTri={setTriLocaux} />
                                <EnTete label="Bât." champ="batiment" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                                <EnTete label="Entrée" champ="entree" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                                <EnTete label="Niv." champ="niveau" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                                <EnTete label="Porte" champ="porte" tri={triLocaux} onTri={setTriLocaux} align="text-center" />
                                <EnTete label="Droit" champ="codeDroit" tri={triLocaux} onTri={setTriLocaux} />
                              </tr>
                            )}
                          </thead>
                          <tbody>
                            {locauxGroupes
                              ? rangsParCommune(immeublesAffiches, communesLocOuvertes, setCommunesLocOuvertes, !!qLocaux, (n) => `${n.toLocaleString('fr-FR')} immeuble${n > 1 ? 's' : ''}`, (im, i) => (
                                <tr key={(im.codeParcelle || '') + '-g' + i} className="border-b border-stone-100 hover:bg-stone-50">
                                  <td className="px-4 py-3"><div className="w-6 h-6 rounded-full bg-blue-950 text-amber-400 text-xs font-semibold flex items-center justify-center">{i + 1}</div></td>
                                  <td className="px-4 py-3 text-blue-950">{im.commune}</td>
                                  <td className="px-4 py-3 text-blue-950 text-xs">{im.adresse}</td>
                                  <td className="px-4 py-3 font-mono text-xs text-blue-950 whitespace-nowrap" title={im.codeParcelle}>{refCourte(im.codeParcelle)}</td>
                                  <td className="px-4 py-3 text-right text-blue-950 font-medium whitespace-nowrap">{im.nbLots.toLocaleString('fr-FR')}</td>
                                  <td className="px-4 py-3 text-center text-blue-950 text-xs">{im.batimentsTxt}</td>
                                  <td className="px-4 py-3 text-stone-600 text-xs">{im.titresTxt}</td>
                                  <td className="px-4 py-3 text-center">
                                    {(() => {
                                      // Sol non détenu par la société (29/09/2026) : hachures.
                                      const seul = !refsNonBati.has(im.codeParcelle);
                                      const lien = lienPaintColorise(im.codeParcelle, im.commune, contours?.get(im.codeParcelle), null, seul ? 'locaux' : null);
                                      return lien && (
                                      <a href={lien} target="_blank" rel="noreferrer"
                                        title={seul ? 'Ouvre PAINT : extrait généré, parcelle hachurée carmin et violet (locaux seuls, sol non détenu)' : 'Ouvre PAINT : extrait généré et parcelle coloriée'}
                                        className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90" style={seul ? FOND_HACHURE : { backgroundColor: '#A01040' }}>Colorier</a>
                                      );
                                    })()}
                                  </td>
                                </tr>
                              ))
                              : rangsParCommune(locauxAffiches, communesLocOuvertes, setCommunesLocOuvertes, !!qLocaux, (n) => `${n.toLocaleString('fr-FR')} ${n > 1 ? 'locaux' : 'local'}`, (l, i) => (
                                <tr key={(l.codeParcelle || '') + '-' + i} className="border-b border-stone-100 hover:bg-stone-50">
                                  <td className="px-4 py-3"><div className="w-6 h-6 rounded-full bg-blue-950 text-amber-400 text-xs font-semibold flex items-center justify-center">{i + 1}</div></td>
                                  <td className="px-4 py-3 text-blue-950">{l.commune}</td>
                                  <td className="px-4 py-3 text-blue-950 text-xs">{l.adresse}</td>
                                  <td className="px-4 py-3 font-mono text-xs text-blue-950 whitespace-nowrap" title={l.codeParcelle}>{refCourte(l.codeParcelle)}</td>
                                  <td className="px-4 py-3 text-center text-blue-950">{l.batiment}</td>
                                  <td className="px-4 py-3 text-center text-blue-950">{l.entree}</td>
                                  <td className="px-4 py-3 text-center text-blue-950">{l.niveau}</td>
                                  <td className="px-4 py-3 text-center text-blue-950">{l.porte}</td>
                                  <td className="px-4 py-3 text-stone-600 text-xs">{l.codeDroit}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                  </>)}
                </div>

                {/* ------------------------------------------------------------
                    RÉFÉRENCES INCONNUES DU PLAN — tableau dépliable à part,
                    décision JFD du 29/09/2026 (il logeait au pied de la carte).
                    Replié par défaut ; une fois déplié, les communes, dépliables
                    à leur tour. Deux motifs à ne pas confondre : ce que le plan ne
                    connaît à aucun millésime (à instruire) et ce qui n'a pas pu
                    être interrogé (à relancer).
                    ------------------------------------------------------------ */}
                {sansGeo && (sansGeo.absentes.length + sansGeo.echouees.length) > 0 && (
                  <div className="bg-white border border-stone-200 rounded-xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex items-center gap-2 flex-wrap">
                      <button onClick={() => setSansGeoOuvert((v) => !v)} title={sansGeoOuvert ? "Replier" : "Déplier"}
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-stone-300 hover:bg-stone-100">
                        <ChevronRight className={`w-6 h-6 text-blue-950 transition-transform ${sansGeoOuvert ? 'rotate-90' : ''}`} strokeWidth={2.5} />
                      </button>
                      <AlertCircle className="w-4 h-4 text-amber-700" />
                      <h3 className="font-semibold text-blue-950 cursor-pointer select-none" onClick={() => setSansGeoOuvert((v) => !v)}>Références inconnues du plan</h3>
                      <span className="text-xs text-stone-500">
                        ({(sansGeo.absentes.length + sansGeo.echouees.length).toLocaleString('fr-FR')} référence(s){!sansGeoOuvert ? ' — cliquer pour déplier' : ''})
                      </span>
                      {sansGeo.echouees.length > 0 && (
                        <button
                          type="button"
                          onClick={relancerGeocodage}
                          disabled={!!geoStatus && !geoStatus.termine}
                          className="ml-auto flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded bg-blue-950 text-amber-400 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />Relancer le géocodage
                        </button>
                      )}
                    </div>
                    {sansGeoOuvert && (<>
                    <div className="px-6 py-3 text-xs text-amber-900 bg-amber-50 border-b border-amber-200">
                      {sansGeo.absentes.length > 0 && (
                        <>
                          <strong>{sansGeo.absentes.length.toLocaleString('fr-FR')}</strong>
                          {' '}référence(s) inconnue(s) du plan, ni au millésime courant
                          {sansGeo.millesimes.length ? ` ni au${sansGeo.millesimes.length > 1 ? 'x' : ''} millésime${sansGeo.millesimes.length > 1 ? 's' : ''} ${sansGeo.millesimes.join(' et ')}` : ''}
                          {' '}: parcelles divisées, réunies ou remembrées, à instruire au relevé
                          {' '}de propriété.
                        </>
                      )}
                      {sansGeo.absentes.length > 0 && sansGeo.echouees.length > 0 && ' '}
                      {sansGeo.echouees.length > 0 && (
                        <>
                          <strong>{sansGeo.echouees.length.toLocaleString('fr-FR')}</strong>
                          {' '}référence(s) non interrogée(s) : le lot a échoué après trois
                          {' '}tentatives, rien ne dit qu'elles manquent au plan.
                        </>
                      )}
                      {' '}L'extrait est édité au 1/1000 sur A4 et sans colorisation : faute de
                      {' '}contour, PAINT ne peut ni choisir l'échelle ni peindre la parcelle. À ouvrir
                      {' '}une référence à la fois — le service de consultation du plan est limité en
                      {' '}débit et refuserait une édition en masse.
                    </div>
                    <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">#</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Commune</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Référence</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Motif</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-stone-600 uppercase">Vérifier</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rangsParCommune([
                            ...sansGeo.absentes.map((o) => ({ ...o, codeParcelle: o.ref, motif: 'absente du plan' })),
                            ...sansGeo.echouees.map((o) => ({ ...o, codeParcelle: o.ref, motif: 'lot en échec' })),
                          ], communesSansGeoOuvertes, setCommunesSansGeoOuvertes, false,
                          (n) => `${n.toLocaleString('fr-FR')} référence${n > 1 ? 's' : ''}`, (o, i) => {
                            // Sans contour, PAINT ne peut ni recentrer ni colorier : on
                            // pointe l'extrait officiel au 1/1000 A4, qui s'ouvre quand
                            // même et permet de lever la référence sur pièce.
                            const extrait = lienExtraitCadastral(o.ref, null);
                            return (
                              <tr key={`${o.motif}-${o.ref}`} className="border-b border-stone-100 hover:bg-stone-50">
                                <td className="px-4 py-2 text-stone-400 text-xs">{i + 1}</td>
                                <td className="px-4 py-2 text-blue-950">{o.commune}</td>
                                <td className="px-4 py-2 font-mono text-xs text-blue-950 whitespace-nowrap" title={o.ref}>{refCourte(o.ref)}</td>
                                <td className="px-4 py-2 text-xs text-stone-500">{o.motif}</td>
                                <td className="px-4 py-2">
                                  {extrait && (
                                    <a href={extrait} target="_blank" rel="noreferrer"
                                      className="inline-block px-2.5 py-1 text-xs font-semibold text-white rounded-md whitespace-nowrap hover:opacity-90"
                                      style={{ backgroundColor: '#0F2238' }}>
                                      Extrait DGFiP ↗
                                    </a>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>)}
                  </div>
                )}

              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
