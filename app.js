/* ============================================================
   Générateur de factures — logique applicative

   Trois principes de conception :
   1. Les montants sont calculés en centimes (entiers). Additionner des
      flottants sur des euros finit toujours par produire un 0,01 € d'écart
      entre le total TTC et la somme des lignes.
   2. Les lignes vivent dans le DOM, pas dans un état JavaScript recopié.
      Re-rendre la liste à chaque frappe ferait perdre le focus du champ.
      L'aperçu, lui, est reconstruit intégralement — il ne contient rien
      de saisissable.
   3. Toute valeur saisie est échappée avant d'être injectée dans l'aperçu.
   ============================================================ */

const CLE_STOCKAGE = "receiptmaker.emetteur.v1";
const TAUX_TVA = [20, 10, 5.5, 2.1, 0];

const form = document.getElementById("form");
const conteneurLignes = document.getElementById("lignes");
const apercu = document.getElementById("apercu");
const boiteAlertes = document.getElementById("alertes");

/* ------------------------------------------------------------
   Utilitaires
   ------------------------------------------------------------ */

/** Neutralise le HTML d'une valeur saisie avant injection dans l'aperçu. */
function ech(valeur) {
  return String(valeur ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/** Convertit un texte saisi en nombre, en tolérant la virgule décimale. */
function nombre(valeur) {
  const n = parseFloat(String(valeur ?? "").replace(",", ".").replace(/\s/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Arrondi commercial : 0,5 s'éloigne de zéro (et non vers le pair). */
function arrondi(n) {
  return n < 0 ? -Math.round(-n) : Math.round(n);
}

/** Formate des centimes en euros français : 154440 -> « 1 544,40 € ». */
function euros(centimes) {
  return (centimes / 100).toLocaleString("fr-FR", {
    style: "currency",
    currency: "EUR",
  });
}

/** Formate un taux sans décimale inutile : 5.5 -> « 5,5 % », 20 -> « 20 % ». */
function pourcent(taux) {
  return String(taux).replace(".", ",") + " %";
}

/** « 2026-03-14 » -> « 14/03/2026 ». Chaîne vide si la date est absente. */
function dateFr(iso) {
  if (!iso) return "";
  const [a, m, j] = iso.split("-");
  return `${j}/${m}/${a}`;
}

/** Retourne les valeurs du formulaire sous forme d'objet plat. */
function lireFormulaire() {
  const donnees = {};
  for (const champ of form.elements) {
    if (!champ.name) continue;
    donnees[champ.name] = champ.type === "checkbox" ? champ.checked : champ.value;
  }
  return donnees;
}

/* ------------------------------------------------------------
   Lignes de facturation
   ------------------------------------------------------------ */

function ajouterLigne(valeurs = {}) {
  const bloc = document.createElement("div");
  bloc.className = "ligne";
  bloc.innerHTML = `
    <div class="ligne-entete">
      <span>Ligne</span>
      <button type="button" class="ligne-supprimer">Supprimer</button>
    </div>
    <label>Désignation
      <input class="l-designation" placeholder="Formation géobiologie — module 1" />
    </label>
    <div class="ligne-champs">
      <label>Quantité
        <input class="l-quantite" type="text" inputmode="decimal" value="1" />
      </label>
      <label>Unité
        <input class="l-unite" placeholder="h, j, u" />
      </label>
      <label>P.U. HT (€)
        <input class="l-prix" type="text" inputmode="decimal" value="0" />
      </label>
      <label>TVA
        <select class="l-tva">
          ${TAUX_TVA.map((t) => `<option value="${t}">${pourcent(t)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="ligne-champs" style="grid-template-columns: 1fr 3fr;">
      <label>Remise (%)
        <input class="l-remise" type="text" inputmode="decimal" value="0" />
      </label>
    </div>
  `;

  bloc.querySelector(".l-designation").value = valeurs.designation ?? "";
  bloc.querySelector(".l-quantite").value = valeurs.quantite ?? 1;
  bloc.querySelector(".l-unite").value = valeurs.unite ?? "";
  bloc.querySelector(".l-prix").value = valeurs.prix ?? 0;
  bloc.querySelector(".l-tva").value = valeurs.tva ?? 20;
  bloc.querySelector(".l-remise").value = valeurs.remise ?? 0;

  bloc.querySelector(".ligne-supprimer").addEventListener("click", () => {
    bloc.remove();
    rendre();
  });

  conteneurLignes.appendChild(bloc);
}

function lireLignes() {
  return [...conteneurLignes.querySelectorAll(".ligne")].map((bloc) => ({
    designation: bloc.querySelector(".l-designation").value,
    quantite: nombre(bloc.querySelector(".l-quantite").value),
    unite: bloc.querySelector(".l-unite").value,
    prix: nombre(bloc.querySelector(".l-prix").value),
    tva: nombre(bloc.querySelector(".l-tva").value),
    remise: nombre(bloc.querySelector(".l-remise").value),
  }));
}

/* ------------------------------------------------------------
   Calculs
   ------------------------------------------------------------ */

function calculer(donnees, lignes) {
  // Hors régime normal, aucune TVA n'est facturée quel que soit le taux
  // sélectionné sur les lignes.
  const tvaApplicable = donnees.fa_regime === "normal";
  const remiseGlobale = Math.min(Math.max(nombre(donnees.fa_remise_globale), 0), 100);
  const facteurRemise = 1 - remiseGlobale / 100;

  const parTaux = new Map();
  let totalHT = 0;

  const detail = lignes.map((brute) => {
    // On reconvertit systématiquement : un NaN qui se glisserait ici
    // contaminerait tous les totaux et afficherait « NaN € » sur la facture.
    const ligne = {
      ...brute,
      quantite: nombre(brute.quantite),
      prix: nombre(brute.prix),
      tva: nombre(brute.tva),
      remise: Math.min(Math.max(nombre(brute.remise), 0), 100),
    };

    const brutHT = arrondi(ligne.quantite * ligne.prix * 100);
    const apresRemiseLigne = arrondi(brutHT * (1 - ligne.remise / 100));
    const netHT = arrondi(apresRemiseLigne * facteurRemise);
    const taux = tvaApplicable ? ligne.tva : 0;

    totalHT += netHT;
    const cumul = parTaux.get(taux) ?? { base: 0, tva: 0 };
    cumul.base += netHT;
    parTaux.set(taux, cumul);

    return { ...ligne, brutHT, netHT, taux };
  });

  // La TVA se calcule sur la base totale de chaque taux, pas ligne par ligne :
  // additionner des TVA déjà arrondies dérive de quelques centimes.
  let totalTVA = 0;
  for (const [taux, cumul] of parTaux) {
    cumul.tva = arrondi(cumul.base * taux / 100);
    totalTVA += cumul.tva;
  }

  const totalTTC = totalHT + totalTVA;
  const acompte = arrondi(nombre(donnees.fa_acompte) * 100);

  return {
    tvaApplicable,
    remiseGlobale,
    detail,
    parTaux: [...parTaux.entries()]
      .map(([taux, c]) => ({ taux, ...c }))
      .sort((a, b) => b.taux - a.taux),
    totalHT,
    totalTVA,
    totalTTC,
    acompte,
    netAPayer: totalTTC - acompte,
  };
}

/* ------------------------------------------------------------
   Contrôles de conformité
   ------------------------------------------------------------ */

function verifier(donnees, lignes, totaux) {
  const manques = [];
  const societes = ["EURL", "SARL", "SAS", "SASU", "SA", "SNC"];

  if (!donnees.em_nom) manques.push("La dénomination de l'émetteur est absente.");
  if (!donnees.em_siret) manques.push("Le numéro SIREN ou SIRET est absent.");
  if (!donnees.em_adresse) manques.push("L'adresse du siège social est absente.");
  if (!donnees.cl_nom) manques.push("Le nom du client est absent.");
  if (!donnees.cl_adresse) manques.push("L'adresse du client est absente.");
  if (!donnees.fa_numero) manques.push("Le numéro de facture est absent.");
  if (!donnees.fa_date_emission) manques.push("La date d'émission est absente.");
  if (!donnees.fa_date_operation) manques.push("La date de la vente ou de fin de prestation est absente.");
  if (!donnees.fa_date_echeance) manques.push("La date d'échéance du règlement est absente.");
  if (!donnees.pa_escompte) manques.push("La mention sur l'escompte est obligatoire, même pour indiquer « néant ».");
  if (!donnees.pa_penalites) manques.push("La mention sur les pénalités de retard est absente.");

  if (societes.includes(donnees.em_forme) && !donnees.em_capital) {
    manques.push("Le capital social est obligatoire pour une " + donnees.em_forme + ".");
  }
  if (donnees.em_registre_type === "RCS" && !donnees.em_registre_lieu) {
    manques.push("La ville du greffe doit accompagner le numéro RCS.");
  }
  if (donnees.fa_regime === "normal" && !donnees.em_tva) {
    manques.push("En régime normal de TVA, le numéro de TVA intracommunautaire de l'émetteur est obligatoire.");
  }
  if ((donnees.fa_regime === "autoliquidation" || donnees.fa_regime === "intracom") && !donnees.cl_tva) {
    manques.push("Ce régime impose de faire figurer le numéro de TVA intracommunautaire du client.");
  }
  if (donnees.cl_type === "pro" && !donnees.pa_indemnite) {
    manques.push("Entre professionnels, l'indemnité forfaitaire de 40 € pour frais de recouvrement est obligatoire.");
  }
  if (!lignes.length || lignes.every((l) => !l.designation)) {
    manques.push("Aucune prestation n'est désignée.");
  }
  if (totaux.netAPayer < 0) {
    manques.push("L'acompte dépasse le total TTC : le net à payer est négatif.");
  }

  return manques;
}

/* ------------------------------------------------------------
   Rendu de l'aperçu
   ------------------------------------------------------------ */

/** Nom de l'émetteur, complété de la mention « EI » quand elle s'impose. */
function nomEmetteur(donnees) {
  const nom = donnees.em_nom || "";
  if (donnees.em_forme === "Entrepreneur individuel (EI)" && !/\bEI\b/i.test(nom)) {
    return nom + " (EI)";
  }
  return nom;
}

/**
 * Mentions légales de l'émetteur, en texte brut, une entrée par information.
 * Partagé par l'aperçu HTML et le générateur PDF : deux rendus, une seule
 * source de vérité.
 */
function mentionsLegalesEmetteur(d) {
  const parts = [];
  if (d.em_forme) parts.push(d.em_forme + (d.em_capital ? ` au capital de ${d.em_capital} €` : ""));
  if (d.em_siret) parts.push("SIRET " + d.em_siret);
  if (d.em_registre_type === "RCS") parts.push(`RCS ${d.em_registre_lieu}`);
  if (d.em_registre_type === "RM") parts.push(`Répertoire des métiers ${d.em_registre_lieu}`);
  if (d.em_registre_type === "DISPENSE") parts.push("Dispensé d'immatriculation au RCS et au RM");
  if (d.em_ape) parts.push("APE " + d.em_ape);
  if (d.em_tva) parts.push("TVA " + d.em_tva);
  return parts;
}

/** Contact de l'émetteur en texte brut, ou chaîne vide. */
function contactEmetteur(d) {
  return [d.em_tel, d.em_email].filter(Boolean).join(" — ");
}

function blocLegalEmetteur(d) {
  const contact = contactEmetteur(d);
  return mentionsLegalesEmetteur(d).map(ech).join(" · ")
    + (contact ? "<br>" + ech(contact) : "");
}

/**
 * Bloc « Conditions de règlement » en texte brut, une entrée par paragraphe.
 * Destiné au PDF, qui ne peut pas reprendre la mise en forme HTML.
 * Reflète les mêmes champs que le bloc `.f-conditions` de l'aperçu : toute
 * condition ajoutée à l'un doit l'être à l'autre.
 */
function lignesConditions(d) {
  const lignes = [];
  lignes.push(`Échéance : ${dateFr(d.fa_date_echeance)}` + (d.pa_moyen ? ` — ${d.pa_moyen}` : ""));
  if (d.pa_iban) lignes.push(`IBAN : ${d.pa_iban}`);
  if (d.pa_bic) lignes.push(`BIC : ${d.pa_bic}`);
  if (d.pa_escompte) lignes.push(d.pa_escompte);
  if (d.pa_penalites) lignes.push(d.pa_penalites);
  if (d.pa_indemnite) {
    lignes.push("Indemnité forfaitaire pour frais de recouvrement en cas de retard : 40 € (art. D441-5 du code de commerce).");
  }
  if (d.me_association) {
    lignes.push("Membre d'une association agréée, le règlement des honoraires par chèque est accepté.");
  }
  if (d.me_assurance) lignes.push("Assurance professionnelle : " + d.me_assurance.replace(/\n/g, " "));
  if (d.me_notes) lignes.push(d.me_notes.replace(/\n/g, " "));
  return lignes;
}

const MENTIONS_REGIME = {
  franchise: "TVA non applicable, article 293 B du CGI.",
  autoliquidation: "Autoliquidation de la TVA par le preneur — article 283-2 du CGI.",
  intracom: "Exonération de TVA — article 262 ter I du Code général des impôts (livraison intracommunautaire).",
  export: "Exonération de TVA — article 262 I du Code général des impôts (exportation hors Union européenne).",
};

function rendreApercu(d, totaux) {
  const tvaApplicable = totaux.tvaApplicable;

  const lignesHtml = totaux.detail
    .filter((l) => l.designation || l.netHT)
    .map((l) => `
      <tr>
        <td>
          ${ech(l.designation)}
          ${l.remise ? `<div class="f-remise-ligne">Remise de ${pourcent(l.remise)}</div>` : ""}
        </td>
        <td>${l.quantite.toLocaleString("fr-FR")}${l.unite ? " " + ech(l.unite) : ""}</td>
        <td>${euros(arrondi(l.prix * 100))}</td>
        ${tvaApplicable ? `<td>${pourcent(l.taux)}</td>` : ""}
        <td>${euros(l.netHT)}</td>
      </tr>`)
    .join("");

  if (!lignesHtml && !d.em_nom && !d.cl_nom) {
    apercu.innerHTML = `<div class="f-vide">Remplissez le formulaire : la facture apparaît ici.</div>`;
    return;
  }

  const adresseFacturation = d.em_adresse_facturation
    ? `<div class="f-legal">Adresse de facturation : ${ech(d.em_adresse_facturation).replace(/\n/g, ", ")}</div>`
    : "";

  const mentionRegime = MENTIONS_REGIME[d.fa_regime]
    ? `<div class="f-mention-regime">${ech(MENTIONS_REGIME[d.fa_regime])}</div>`
    : "";

  const tableauTva = tvaApplicable && totaux.parTaux.length
    ? `<div class="f-tva-detail">
         <table>
           <tr><th>Taux</th><th>Base HT</th><th>Montant TVA</th></tr>
           ${totaux.parTaux.map((t) => `
             <tr><td>${pourcent(t.taux)}</td><td>${euros(t.base)}</td><td>${euros(t.tva)}</td></tr>`).join("")}
         </table>
       </div>`
    : "<div></div>";

  apercu.innerHTML = `
    <div class="f-entete">
      <div class="f-emetteur">
        <div class="f-nom">${ech(nomEmetteur(d))}</div>
        <div>${ech(d.em_adresse).replace(/\n/g, "<br>")}</div>
        ${adresseFacturation}
        <div class="f-legal">${blocLegalEmetteur(d)}</div>
      </div>
      <div class="f-titre">
        <h2>Facture</h2>
        <div class="f-numero">${ech(d.fa_numero)}</div>
        <div class="f-dates">
          <div>Émise le ${dateFr(d.fa_date_emission)}</div>
          <div>Opération du ${dateFr(d.fa_date_operation)}</div>
          <div><strong>Échéance : ${dateFr(d.fa_date_echeance)}</strong></div>
        </div>
      </div>
    </div>

    <div class="f-client">
      <h3>Facturé à</h3>
      <div class="f-nom">${ech(d.cl_nom)}</div>
      <div class="f-detail">${ech(d.cl_adresse).replace(/\n/g, "<br>")}</div>
      ${d.cl_adresse_livraison ? `<div class="f-detail">Livraison : ${ech(d.cl_adresse_livraison).replace(/\n/g, ", ")}</div>` : ""}
      ${d.cl_siret ? `<div class="f-detail">SIRET ${ech(d.cl_siret)}</div>` : ""}
      ${d.cl_tva ? `<div class="f-detail">TVA ${ech(d.cl_tva)}</div>` : ""}
      ${d.cl_bon_commande ? `<div class="f-detail">Bon de commande n° ${ech(d.cl_bon_commande)}</div>` : ""}
    </div>

    ${d.fa_objet ? `<div class="f-objet"><strong>Objet :</strong> ${ech(d.fa_objet)}</div>` : ""}

    <table class="f-lignes">
      <thead>
        <tr>
          <th>Désignation</th>
          <th>Qté</th>
          <th>P.U. HT</th>
          ${tvaApplicable ? "<th>TVA</th>" : ""}
          <th>Total HT</th>
        </tr>
      </thead>
      <tbody>${lignesHtml}</tbody>
    </table>

    ${mentionRegime}

    <div class="f-bas">
      ${tableauTva}
      <div class="f-totaux">
        <table>
          ${totaux.remiseGlobale ? `<tr><td>Remise globale</td><td>${pourcent(totaux.remiseGlobale)}</td></tr>` : ""}
          <tr><td>Total HT</td><td>${euros(totaux.totalHT)}</td></tr>
          ${tvaApplicable ? `<tr><td>Total TVA</td><td>${euros(totaux.totalTVA)}</td></tr>` : ""}
          <tr class="f-ligne-forte"><td>Total TTC</td><td>${euros(totaux.totalTTC)}</td></tr>
          ${totaux.acompte ? `
            <tr><td>Acompte versé</td><td>− ${euros(totaux.acompte)}</td></tr>
            <tr class="f-net"><td>Net à payer</td><td>${euros(totaux.netAPayer)}</td></tr>` : ""}
        </table>
      </div>
    </div>

    <div class="f-conditions">
      <h4>Conditions de règlement</h4>
      <p><strong>Échéance :</strong> ${dateFr(d.fa_date_echeance)}${d.pa_moyen ? ` — ${ech(d.pa_moyen)}` : ""}</p>
      ${d.pa_iban ? `<p><strong>IBAN :</strong> ${ech(d.pa_iban)}</p>` : ""}
      ${d.pa_bic ? `<p><strong>BIC :</strong> ${ech(d.pa_bic)}</p>` : ""}
      ${d.pa_escompte ? `<p>${ech(d.pa_escompte)}</p>` : ""}
      ${d.pa_penalites ? `<p>${ech(d.pa_penalites)}</p>` : ""}
      ${d.pa_indemnite ? `<p>Indemnité forfaitaire pour frais de recouvrement en cas de retard : 40 € (art. D441-5 du code de commerce).</p>` : ""}
      ${d.me_association ? `<p>Membre d'une association agréée, le règlement des honoraires par chèque est accepté.</p>` : ""}
      ${d.me_assurance ? `<p><strong>Assurance professionnelle :</strong> ${ech(d.me_assurance).replace(/\n/g, " ")}</p>` : ""}
      ${d.me_notes ? `<p>${ech(d.me_notes).replace(/\n/g, "<br>")}</p>` : ""}
    </div>
  `;
}

function rendreAlertes(manques) {
  if (!manques.length) {
    boiteAlertes.hidden = true;
    return;
  }
  boiteAlertes.hidden = false;
  boiteAlertes.innerHTML =
    `<strong>${manques.length} mention${manques.length > 1 ? "s" : ""} obligatoire${manques.length > 1 ? "s" : ""} à compléter</strong>` +
    `<ul>${manques.map((m) => `<li>${ech(m)}</li>`).join("")}</ul>`;
}

const AIDES_REGIME = {
  normal: "La TVA est facturée aux taux choisis sur chaque ligne.",
  franchise: "Aucune TVA n'est facturée. La mention légale est ajoutée automatiquement à la facture.",
  autoliquidation: "La TVA est due par le client. Son numéro de TVA intracommunautaire devient obligatoire.",
  intracom: "Vente à un professionnel établi dans un autre État membre. Son numéro de TVA est obligatoire.",
  export: "Vente hors Union européenne, exonérée de TVA.",
};

/* ------------------------------------------------------------
   Orchestration
   ------------------------------------------------------------ */

function rendre() {
  const donnees = lireFormulaire();
  const lignes = lireLignes();
  const totaux = calculer(donnees, lignes);

  rendreApercu(donnees, totaux);
  rendreAlertes(verifier(donnees, lignes, totaux));

  document.getElementById("aide-regime").textContent = AIDES_REGIME[donnees.fa_regime] ?? "";
  document.getElementById("aide-ei").hidden =
    donnees.em_forme !== "Entrepreneur individuel (EI)";

  sauverEmetteur(donnees);
}

/* ------------------------------------------------------------
   Persistance et échange de données
   ------------------------------------------------------------ */

function sauverEmetteur(donnees) {
  const emetteur = {};
  for (const [cle, valeur] of Object.entries(donnees)) {
    if (cle.startsWith("em_")) emetteur[cle] = valeur;
  }
  try {
    localStorage.setItem(CLE_STOCKAGE, JSON.stringify(emetteur));
  } catch {
    // Navigation privée ou stockage saturé : la mémorisation est un confort,
    // son échec ne doit pas empêcher d'établir une facture.
  }
}

function chargerEmetteur() {
  try {
    const brut = localStorage.getItem(CLE_STOCKAGE);
    if (brut) appliquer(JSON.parse(brut));
  } catch {
    /* Données corrompues : on repart d'un formulaire vierge. */
  }
}

function appliquer(donnees) {
  for (const [cle, valeur] of Object.entries(donnees)) {
    const champ = form.elements[cle];
    if (!champ) continue;
    if (champ.type === "checkbox") champ.checked = Boolean(valeur);
    else champ.value = valeur;
  }
}

function exporter() {
  const contenu = { ...lireFormulaire(), lignes: lireLignes() };
  const blob = new Blob([JSON.stringify(contenu, null, 2)], { type: "application/json" });
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(blob);
  lien.download = `facture-${contenu.fa_numero || "sans-numero"}.json`;
  lien.click();
  URL.revokeObjectURL(lien.href);
}

function importer(fichier) {
  const lecteur = new FileReader();
  lecteur.onload = () => {
    try {
      const contenu = JSON.parse(lecteur.result);
      appliquer(contenu);
      conteneurLignes.innerHTML = "";
      (contenu.lignes ?? []).forEach(ajouterLigne);
      if (!conteneurLignes.children.length) ajouterLigne();
      rendre();
    } catch {
      alert("Ce fichier n'est pas une facture exportée par cet outil.");
    }
  };
  lecteur.readAsText(fichier);
}

/* ------------------------------------------------------------
   Démarrage
   ------------------------------------------------------------ */

document.getElementById("btn-ajouter-ligne").addEventListener("click", () => {
  ajouterLigne();
  rendre();
});

document.getElementById("btn-imprimer").addEventListener("click", () => window.print());
document.getElementById("btn-exporter").addEventListener("click", exporter);

document.getElementById("fichier-import").addEventListener("change", (e) => {
  if (e.target.files[0]) importer(e.target.files[0]);
  e.target.value = "";
});

document.getElementById("btn-reinit").addEventListener("click", () => {
  if (!confirm("Effacer la facture en cours ? Les informations de votre entreprise sont conservées.")) return;
  const emetteur = {};
  for (const [cle, valeur] of Object.entries(lireFormulaire())) {
    if (cle.startsWith("em_")) emetteur[cle] = valeur;
  }
  form.reset();
  appliquer(emetteur);
  conteneurLignes.innerHTML = "";
  ajouterLigne();
  initialiserDates();
  rendre();
});

document.getElementById("btn-exemple").addEventListener("click", () => {
  appliquer({
    em_nom: "Ateliers Dupont", em_forme: "SARL", em_capital: "10 000",
    em_siret: "123 456 789 00012", em_adresse: "12 rue des Lilas\n49000 Angers",
    em_registre_type: "RCS", em_registre_lieu: "Angers",
    em_tva: "FR 12 123456789", em_ape: "8559A",
    em_tel: "02 41 00 00 00", em_email: "contact@ateliers-dupont.fr",
    cl_type: "pro", cl_nom: "Société Martin",
    cl_adresse: "5 avenue de la Gare\n49100 Angers",
    cl_siret: "987 654 321 00019", cl_tva: "FR 98 987654321",
    fa_numero: "2026-0001", fa_objet: "Prestation de formation — mars 2026",
    fa_regime: "normal",
  });
  conteneurLignes.innerHTML = "";
  ajouterLigne({ designation: "Formation géobiologie — module 1", quantite: 3, unite: "j", prix: 450, tva: 20 });
  ajouterLigne({ designation: "Support pédagogique imprimé", quantite: 12, unite: "u", prix: 18, tva: 5.5, remise: 10 });
  rendre();
});

/** Émission et opération au jour même, échéance à 30 jours par défaut. */
function initialiserDates() {
  const aujourdhui = new Date();
  const echeance = new Date(aujourdhui.getTime() + 30 * 24 * 60 * 60 * 1000);
  const iso = (d) => d.toISOString().slice(0, 10);
  form.elements.fa_date_emission.value = iso(aujourdhui);
  form.elements.fa_date_operation.value = iso(aujourdhui);
  form.elements.fa_date_echeance.value = iso(echeance);
}

form.addEventListener("input", rendre);
form.addEventListener("change", rendre);
form.addEventListener("submit", (e) => e.preventDefault());

chargerEmetteur();
initialiserDates();
ajouterLigne();
rendre();
