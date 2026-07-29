/* ============================================================
   Génération du PDF (jsPDF)

   Pourquoi un rendu dédié plutôt qu'une capture de l'aperçu :
   une facture doit rester du texte sélectionnable, cherchable et léger —
   elle se conserve dix ans. Une image de page perdrait tout cela.

   Les *données* ne sont pas dupliquées : ce fichier consomme les mêmes
   `donnees` et `totaux` que l'aperçu, ainsi que les fonctions partagées
   d'app.js (euros, pourcent, dateFr, nomEmetteur, mentionsLegalesEmetteur,
   lignesConditions, MENTIONS_REGIME). Seule la mise en page est propre au PDF.
   ============================================================ */

const PAGE_L = 210;          // largeur A4 en mm
const PAGE_H = 297;
const MARGE = 15;
const UTILE = PAGE_L - 2 * MARGE;
const BAS_DE_PAGE = PAGE_H - 18;

/**
 * Les polices standard du PDF utilisent l'encodage WinAnsi, qui ignore les
 * espaces insécables fines produites par Intl (U+202F, U+00A0). Sans ce
 * nettoyage, « 1 544,40 € » sort tronqué ou parsemé de caractères parasites.
 */
function txt(valeur) {
  return String(valeur ?? "").replace(/[   ]/g, " ");
}

/** Ajoute une page et renvoie l'ordonnée de reprise. */
function nouvellePage(doc) {
  doc.addPage();
  return MARGE + 6;
}

function construirePdf(d, totaux) {
  const doc = new jspdf.jsPDF({ unit: "mm", format: "a4" });
  const tvaApplicable = totaux.tvaApplicable;

  /* ---------- En-tête : émetteur à gauche, facture à droite ---------- */

  let y = MARGE + 6;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(txt(nomEmetteur(d)), MARGE, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  let yG = y + 5;
  for (const ligne of String(d.em_adresse ?? "").split("\n").filter(Boolean)) {
    doc.text(txt(ligne), MARGE, yG);
    yG += 4.2;
  }
  if (d.em_adresse_facturation) {
    doc.setFontSize(8);
    doc.setTextColor(70);
    const adr = doc.splitTextToSize(
      txt("Adresse de facturation : " + d.em_adresse_facturation.replace(/\n/g, ", ")), 88);
    doc.text(adr, MARGE, yG);
    yG += adr.length * 3.4;
    doc.setTextColor(0);
  }

  doc.setFontSize(7.6);
  doc.setTextColor(60);
  const legales = doc.splitTextToSize(txt(mentionsLegalesEmetteur(d).join(" · ")), 90);
  doc.text(legales, MARGE, yG + 1);
  yG += legales.length * 3.2 + 1;
  const contact = contactEmetteur(d);
  if (contact) {
    doc.text(txt(contact), MARGE, yG + 1);
    yG += 4;
  }
  doc.setTextColor(0);

  const droite = PAGE_L - MARGE;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("FACTURE", droite, y + 1, { align: "right" });
  doc.setFontSize(11);
  doc.text(txt(d.fa_numero), droite, y + 8, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(txt("Émise le " + dateFr(d.fa_date_emission)), droite, y + 15, { align: "right" });
  doc.text(txt("Opération du " + dateFr(d.fa_date_operation)), droite, y + 19.5, { align: "right" });
  doc.setFont("helvetica", "bold");
  doc.text(txt("Échéance : " + dateFr(d.fa_date_echeance)), droite, y + 24, { align: "right" });

  y = Math.max(yG, y + 30) + 6;

  /* ---------- Encadré client ---------- */

  const boiteL = 85;
  const boiteX = PAGE_L - MARGE - boiteL;
  const clientLignes = [];
  String(d.cl_adresse ?? "").split("\n").filter(Boolean).forEach((l) => clientLignes.push(l));
  if (d.cl_adresse_livraison) clientLignes.push("Livraison : " + d.cl_adresse_livraison.replace(/\n/g, ", "));
  if (d.cl_siret) clientLignes.push("SIRET " + d.cl_siret);
  if (d.cl_tva) clientLignes.push("TVA " + d.cl_tva);
  if (d.cl_bon_commande) clientLignes.push("Bon de commande n° " + d.cl_bon_commande);

  const boiteH = 12 + clientLignes.length * 4;
  doc.setDrawColor(150);
  doc.rect(boiteX, y, boiteL, boiteH);

  doc.setFontSize(7);
  doc.setTextColor(90);
  doc.text("FACTURÉ À", boiteX + 3, y + 4.5);
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(txt(d.cl_nom), boiteX + 3, y + 9.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  clientLignes.forEach((l, i) => doc.text(txt(l), boiteX + 3, y + 14 + i * 4));

  y += boiteH + 8;

  /* ---------- Objet ---------- */

  if (d.fa_objet) {
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Objet : ", MARGE, y);
    doc.setFont("helvetica", "normal");
    doc.text(txt(d.fa_objet), MARGE + doc.getTextWidth("Objet : "), y);
    y += 7;
  }

  /* ---------- Tableau des lignes ---------- */

  // Colonnes calées à droite, sauf la désignation. Sans colonne TVA, la
  // désignation récupère la largeur libérée.
  const xTotal = PAGE_L - MARGE;
  const xTva = tvaApplicable ? xTotal - 26 : null;
  const xPu = (xTva ?? xTotal) - 20;
  const xQte = xPu - 24;
  const largeurDesignation = xQte - MARGE - 22;

  function enteteTableau(yy) {
    doc.setFillColor(240, 242, 246);
    doc.rect(MARGE, yy - 4.6, UTILE, 6.6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.8);
    doc.text("DÉSIGNATION", MARGE + 1, yy);
    doc.text("QTÉ", xQte, yy, { align: "right" });
    doc.text("P.U. HT", xPu, yy, { align: "right" });
    if (xTva) doc.text("TVA", xTva, yy, { align: "right" });
    doc.text("TOTAL HT", xTotal, yy, { align: "right" });
    doc.setDrawColor(150);
    doc.line(MARGE, yy + 2, PAGE_L - MARGE, yy + 2);
    doc.setFont("helvetica", "normal");
    return yy + 7;
  }

  y = enteteTableau(y + 4.6);

  doc.setFontSize(9);
  for (const l of totaux.detail) {
    if (!l.designation && !l.netHT) continue;

    const design = doc.splitTextToSize(txt(l.designation), largeurDesignation);

    // Géométrie d'une ligne, en partant de la ligne de base du texte (jsPDF
    // positionne le texte par sa base, pas par son sommet) :
    //   base de la 1re ligne … bases suivantes … [remise] … trait … ligne suivante
    const INTERLIGNE = 4;      // entre deux lignes d'une désignation repliée
    const AVANT_TRAIT = 2.2;   // sous la dernière base, avant le trait
    const APRES_TRAIT = 4.6;   // du trait à la base de la ligne suivante
    const hauteurRemise = l.remise ? 3.4 : 0;
    const hauteur = (design.length - 1) * INTERLIGNE + hauteurRemise + AVANT_TRAIT + APRES_TRAIT;

    if (y + hauteur > BAS_DE_PAGE) {
      y = enteteTableau(nouvellePage(doc) + 4.6);
      doc.setFontSize(9);
    }

    const yBase = y;
    doc.text(design, MARGE + 1, yBase);
    doc.text(txt(l.quantite.toLocaleString("fr-FR") + (l.unite ? " " + l.unite : "")), xQte, yBase, { align: "right" });
    doc.text(txt(euros(arrondi(l.prix * 100))), xPu, yBase, { align: "right" });
    if (xTva) doc.text(txt(pourcent(l.taux)), xTva, yBase, { align: "right" });
    doc.text(txt(euros(l.netHT)), xTotal, yBase, { align: "right" });

    // Base du dernier élément textuel de la ligne : dernière ligne de la
    // désignation repliée, ou la mention de remise si elle existe.
    let yDerniereBase = yBase + (design.length - 1) * INTERLIGNE;
    if (l.remise) {
      yDerniereBase += hauteurRemise;
      doc.setFontSize(7.5);
      doc.setTextColor(110);
      doc.text(txt("Remise de " + pourcent(l.remise)), MARGE + 1, yDerniereBase);
      doc.setTextColor(0);
      doc.setFontSize(9);
    }

    const yTrait = yDerniereBase + AVANT_TRAIT;
    doc.setDrawColor(225);
    doc.line(MARGE, yTrait, PAGE_L - MARGE, yTrait);
    y = yTrait + APRES_TRAIT;
  }

  y += 4;

  /* ---------- Mention de régime ---------- */

  if (MENTIONS_REGIME[d.fa_regime]) {
    if (y + 12 > BAS_DE_PAGE) y = nouvellePage(doc);
    doc.setFillColor(247, 248, 250);
    doc.rect(MARGE, y, UTILE, 9, "F");
    doc.setDrawColor(85);
    doc.setLineWidth(0.8);
    doc.line(MARGE, y, MARGE, y + 9);
    doc.setLineWidth(0.2);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(txt(MENTIONS_REGIME[d.fa_regime]), MARGE + 4, y + 5.8);
    doc.setFont("helvetica", "normal");
    y += 14;
  }

  /* ---------- Ventilation TVA + totaux ---------- */

  const hauteurBloc = 8 + (tvaApplicable ? totaux.parTaux.length * 5 : 0)
    + (totaux.acompte ? 10 : 0) + 22;
  if (y + hauteurBloc > BAS_DE_PAGE) y = nouvellePage(doc);

  const yBloc = y;

  if (tvaApplicable && totaux.parTaux.length) {
    doc.setFontSize(7.4);
    doc.setDrawColor(190);
    const cols = [MARGE, MARGE + 18, MARGE + 46, MARGE + 74];
    doc.setFillColor(246, 247, 250);
    doc.rect(cols[0], y, 74, 5, "F");
    doc.setFont("helvetica", "bold");
    doc.text("TAUX", cols[1] - 2, y + 3.5, { align: "right" });
    doc.text("BASE HT", cols[2] - 2, y + 3.5, { align: "right" });
    doc.text("MONTANT TVA", cols[3] - 2, y + 3.5, { align: "right" });
    doc.rect(cols[0], y, 74, 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    let yT = y + 5;
    for (const t of totaux.parTaux) {
      doc.text(txt(pourcent(t.taux)), cols[1] - 2, yT + 3.6, { align: "right" });
      doc.text(txt(euros(t.base)), cols[2] - 2, yT + 3.6, { align: "right" });
      doc.text(txt(euros(t.tva)), cols[3] - 2, yT + 3.6, { align: "right" });
      doc.rect(cols[0], yT, 74, 5);
      yT += 5;
    }
  }

  // Colonne des totaux, alignée à droite.
  const xLib = PAGE_L - MARGE - 70;
  let yTot = yBloc;
  doc.setFontSize(9.5);

  function ligneTotal(libelle, valeur, gras = false) {
    doc.setFont("helvetica", gras ? "bold" : "normal");
    doc.text(txt(libelle), xLib, yTot);
    doc.text(txt(valeur), PAGE_L - MARGE, yTot, { align: "right" });
    yTot += 5.4;
  }

  if (totaux.remiseGlobale) ligneTotal("Remise globale", pourcent(totaux.remiseGlobale));
  ligneTotal("Total HT", euros(totaux.totalHT));
  if (tvaApplicable) ligneTotal("Total TVA", euros(totaux.totalTVA));

  doc.setDrawColor(60);
  doc.setLineWidth(0.5);
  doc.line(xLib, yTot - 3.4, PAGE_L - MARGE, yTot - 3.4);
  doc.setLineWidth(0.2);
  yTot += 1.5;
  doc.setFontSize(12);
  ligneTotal("Total TTC", euros(totaux.totalTTC), true);
  doc.setFontSize(9.5);

  if (totaux.acompte) {
    ligneTotal("Acompte versé", "- " + euros(totaux.acompte));
    doc.setDrawColor(140);
    doc.line(xLib, yTot - 3.4, PAGE_L - MARGE, yTot - 3.4);
    yTot += 1;
    ligneTotal("Net à payer", euros(totaux.netAPayer), true);
  }

  y = Math.max(yTot, yBloc + (tvaApplicable ? totaux.parTaux.length * 5 + 5 : 0)) + 8;

  /* ---------- Conditions de règlement ---------- */

  const conditions = lignesConditions(d);
  const enveloppees = conditions.map((c) => doc.splitTextToSize(txt(c), UTILE));
  const hauteurConditions = 8 + enveloppees.reduce((s, e) => s + e.length * 3.4 + 1.4, 0);

  if (y + hauteurConditions > BAS_DE_PAGE) y = nouvellePage(doc);

  doc.setDrawColor(190);
  doc.line(MARGE, y, PAGE_L - MARGE, y);
  y += 5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.text("CONDITIONS DE RÈGLEMENT", MARGE, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(45);
  y += 4.5;
  for (const bloc of enveloppees) {
    doc.text(bloc, MARGE, y);
    y += bloc.length * 3.4 + 1.4;
  }
  doc.setTextColor(0);

  /* ---------- Pagination (seulement si plusieurs pages) ---------- */

  const pages = doc.getNumberOfPages();
  if (pages > 1) {
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFontSize(7.5);
      doc.setTextColor(120);
      doc.text(`Page ${p} / ${pages}`, PAGE_L - MARGE, PAGE_H - 10, { align: "right" });
      doc.text(txt("Facture " + (d.fa_numero || "")), MARGE, PAGE_H - 10);
    }
    doc.setTextColor(0);
  }

  return doc;
}

/** Nom de fichier sûr, dérivé du numéro de facture. */
function nomFichierPdf(numero) {
  const base = String(numero || "sans-numero").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `facture-${base}.pdf`;
}

function telechargerPdf() {
  try {
    const donnees = lireFormulaire();
    const totaux = calculer(donnees, lireLignes());
    construirePdf(donnees, totaux).save(nomFichierPdf(donnees.fa_numero));
  } catch (erreur) {
    // Un échec silencieux serait le pire des cas : l'utilisateur croirait avoir
    // téléchargé sa facture.
    console.error(erreur);
    alert("La génération du PDF a échoué :\n" + erreur.message);
  }
}

// Le bouton est câblé ici plutôt que dans app.js : pdf.js est le dernier
// script chargé, ce qui garantit que jsPDF est disponible.
document.getElementById("btn-pdf").addEventListener("click", telechargerPdf);
