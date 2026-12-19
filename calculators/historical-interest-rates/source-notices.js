/**
 * Redistribution notices for series the Historical Interest Rates tool actually publishes.
 * A link to a terms page is not itself permission. Notices below quote the conditions
 * that apply to each family. Unresolved conflicts stay flagged.
 */

export const RATE_PUBLICATION_FAMILIES = {
  boc_own: {
    id: "boc_own",
    providerEn: "Bank of Canada",
    providerFr: "Banque du Canada",
    termsUrl: "https://www.bankofcanada.ca/terms/",
    allowedUses: ["page", "json", "csv"],
    unresolved: null,
    noticeEn:
      "Source: Bank of Canada. Bank content may be copied and distributed with attribution, without implying that the Bank endorses this site, and with the figures reproduced accurately (terms of use, section 1). If these figures are incorporated in a paid service, tell the recipient that the Bank publishes them free of charge. Section 2.3 does not permit reuse of third-party content. The Valet series in this family do not name a third-party licensor. The terms page is not a separate licence for CanDeal benchmark yields.",
    noticeFr:
      "Source : Banque du Canada. Le contenu de la Banque peut être copié et diffusé avec mention de la source, sans laisser entendre que la Banque cautionne ce site, et en reproduisant les chiffres avec exactitude (conditions d'utilisation, article 1). Si ces chiffres sont intégrés à un service payant, il faut indiquer qu'ils sont publiés gratuitement par la Banque. L'article 2.3 n'autorise pas la réutilisation du contenu de tiers. Les séries Valet de cette famille ne nomment pas de concédant tiers. La page des conditions n'est pas une licence distincte pour les rendements de référence CanDeal.",
  },
  boc_tbill: {
    id: "boc_tbill",
    providerEn: "Bank of Canada",
    providerFr: "Banque du Canada",
    termsUrl: "https://www.bankofcanada.ca/terms/",
    seriesPageUrl: "https://www.bankofcanada.ca/rates/interest-rates/t-bill-yields/",
    allowedUses: ["page", "json", "csv"],
    unresolved: null,
    noticeEn:
      "Source: Bank of Canada, selected treasury bill yields. The Bank states that these yields are an average of sample secondary-market yields taken throughout the business day. Valet publishes them as weekly observations. The series detail does not describe a discount basis and does not name a third-party licensor. Attribution follows Bank of Canada terms section 1. Section 2.3 still withholds third-party content; that exception is why CanDeal bond benchmarks are not in this table.",
    noticeFr:
      "Source : Banque du Canada, rendements sélectionnés des bons du Trésor. La Banque indique que ces rendements sont une moyenne d'un échantillon de rendements du marché secondaire relevés au cours de la journée ouvrable. Valet les publie chaque semaine. La fiche de série ne parle pas d'une base escompte et ne nomme pas de concédant tiers. La mention de source suit l'article 1 des conditions de la Banque. L'article 2.3 continue d'exclure le contenu de tiers, ce qui explique l'absence des rendements obligataires CanDeal de ce tableau.",
  },
  statcan: {
    id: "statcan",
    providerEn: "Statistics Canada",
    providerFr: "Statistique Canada",
    termsUrl: "https://www.statcan.gc.ca/en/terms-conditions/open-licence",
    productEn: "Table 10-10-0122-01 Financial market statistics",
    productFr: "Tableau 10-10-0122-01 Statistiques du marché financier",
    allowedUses: ["page", "json", "csv"],
    unresolved: null,
    noticeEn:
      "Adapted from Statistics Canada, Table 10-10-0122-01 Financial market statistics. This does not constitute an endorsement by Statistics Canada of this product. Source: Statistics Canada, Table 10-10-0122-01 Financial market statistics. Reproduced and distributed on an \"as is\" basis with the permission of Statistics Canada. Where the table compiles chartered-bank or Government of Canada rates, Statistics Canada is the publisher of the extract used here; it is not relabelled as a Bank of Canada Valet file.",
    noticeFr:
      "Adapté de Statistique Canada, Tableau 10-10-0122-01 Statistiques du marché financier. Cela ne constitue pas une approbation de ce produit par Statistique Canada. Source : Statistique Canada, Tableau 10-10-0122-01 Statistiques du marché financier. Reproduit et distribué « tel quel » avec la permission de Statistique Canada. Lorsque le tableau compile des taux de banques à charte ou du gouvernement du Canada, Statistique Canada est l'éditeur de l'extrait utilisé ici; il n'est pas présenté comme un fichier Valet de la Banque du Canada.",
  },
  fred: {
    id: "fred",
    providerEn: "Federal Reserve Bank of St. Louis (FRED)",
    providerFr: "Federal Reserve Bank of St. Louis (FRED)",
    termsUrl: "https://fred.stlouisfed.org/legal/",
    allowedUses: ["page", "json", "csv"],
    unresolved: null,
    noticeEn:
      "Retrieved from FRED, Federal Reserve Bank of St. Louis. Cite the underlying source named on the series and state that the figures were obtained from FRED. This site does not imply that the Federal Reserve Bank of St. Louis endorses it. FRED's summarized terms distinguish public-domain series, copyrighted series that require citation, and copyrighted series that require the owner's prior permission. The generic FRED legal page is not a licence to every underlying series. Series in this family are the citation or public-domain policy, prime, and Treasury series used here, not the Freddie Mac mortgage survey.",
    noticeFr:
      "Données obtenues de FRED, Federal Reserve Bank of St. Louis. Citer la source sous-jacente nommée sur la série et indiquer que les chiffres proviennent de FRED. Ce site ne laisse pas entendre que la Federal Reserve Bank of St. Louis le cautionne. Les conditions résumées de FRED distinguent le domaine public, les séries protégées qui exigent une citation et celles qui exigent l'autorisation préalable du titulaire. La page juridique générale de FRED n'est pas une licence pour chaque série sous-jacente. Cette famille couvre les séries de politique monétaire, de taux préférentiel et du Trésor utilisées ici, et non l'enquête hypothécaire de Freddie Mac.",
  },
  freddie_pmms: {
    id: "freddie_pmms",
    providerEn: "Freddie Mac, via FRED",
    providerFr: "Freddie Mac, via FRED",
    termsUrl: "https://fred.stlouisfed.org/legal/",
    allowedUses: [],
    channels: {
      page: "withheld_pending_clarification",
      json: "withheld_pending_clarification",
      csv: "withheld_pending_clarification",
    },
    editorialChoice: "reversible",
    unresolved: null,
    unresolvedFr: null,
    noticeEn:
      "Source: Freddie Mac, Primary Mortgage Market Survey, retrieved from FRED, Federal Reserve Bank of St. Louis. The series note states that the data are provided “as is,” with no warranties, and: Copyright, 2016, Freddie Mac. Reprinted with permission. The citation below uses only the survey that is selected.",
    noticeFr:
      "Source : Freddie Mac, Primary Mortgage Market Survey, données obtenues de FRED, Federal Reserve Bank of St. Louis. La note de série indique que les données sont fournies « telles quelles », sans garantie, et : Copyright, 2016, Freddie Mac. Reprinted with permission. La citation ci-dessous ne vise que l'enquête sélectionnée.",
  },
};

const FRED_SERIES = {
  DFF: "Federal Funds Effective Rate",
  FEDFUNDS: "Federal Funds Effective Rate",
  DFEDTARL: "Federal Funds Target Range - Lower Limit",
  DFEDTARU: "Federal Funds Target Range - Upper Limit",
  DPRIME: "Bank Prime Loan Rate",
  MPRIME: "Bank Prime Loan Rate",
  DTB3: "3-Month Treasury Bill Secondary Market Rate, Discount Basis",
  TB3MS: "3-Month Treasury Bill Secondary Market Rate, Discount Basis",
  DGS2: "Market Yield on U.S. Treasury Securities at 2-Year Constant Maturity, Quoted on an Investment Basis",
  DGS5: "Market Yield on U.S. Treasury Securities at 5-Year Constant Maturity, Quoted on an Investment Basis",
  DGS10: "Market Yield on U.S. Treasury Securities at 10-Year Constant Maturity, Quoted on an Investment Basis",
  DGS30: "Market Yield on U.S. Treasury Securities at 30-Year Constant Maturity, Quoted on an Investment Basis",
};

const FREDDIE_SERIES = {
  MORTGAGE30US: "30-Year Fixed Rate Mortgage Average in the United States",
  MORTGAGE15US: "15-Year Fixed Rate Mortgage Average in the United States",
};

export const STATCAN_VECTOR_BY_PARENT = {
  "statcan-ca-avg-mortgage-lending-5y-monthly": "v122497",
  "statcan-ca-bank-rate-monthly": "v122530",
  "statcan-ca-goc-benchmark-10y-yield-monthly": "v122543",
  "statcan-ca-goc-benchmark-2y-yield-monthly": "v122538",
  "statcan-ca-goc-benchmark-5y-yield-monthly": "v122540",
  "statcan-ca-goc-long-benchmark-yield-monthly": "v122544",
  "statcan-ca-goc-marketable-1to3y-yield-monthly": "v122558",
  "statcan-ca-goc-marketable-3to5y-yield-monthly": "v122485",
  "statcan-ca-goc-marketable-5to10y-yield-monthly": "v122486",
  "statcan-ca-goc-marketable-over10y-yield-monthly": "v122487",
  "statcan-ca-personal-deposit-5y-fixed-monthly": "v122515",
  "statcan-ca-posted-gic-1y-monthly": "v122524",
  "statcan-ca-posted-gic-5y-monthly": "v122526",
  "statcan-ca-posted-mortgage-5y-monthly": "v122521",
  "statcan-ca-posted-savings-chequable-monthly": "v122506",
  "statcan-ca-prime-rate-monthly": "v122495",
  "statcan-ca-tbill-1y-yield-monthly": "v122533",
  "statcan-ca-tbill-3m-auction-yield-monthly": "v122541",
  "statcan-ca-tbill-3m-yield-monthly": "v122531",
  "statcan-ca-tbill-6m-yield-monthly": "v122532",
};

const FRED_PRODUCER = "Board of Governors of the Federal Reserve System (US)";

export function statcanVectorFor(parentDatasetId) {
  return STATCAN_VECTOR_BY_PARENT[parentDatasetId] || null;
}

export function seriesAttribution(spec, locale = "en") {
  const fr = String(locale).toLowerCase().startsWith("fr");
  const code = spec?.seriesCode;
  if (spec?.familyId === "fred" && FRED_SERIES[code]) {
    return `${FRED_PRODUCER}, ${FRED_SERIES[code]} [${code}], retrieved from FRED, Federal Reserve Bank of St. Louis.`;
  }
  if (spec?.familyId === "freddie_pmms" && FREDDIE_SERIES[code]) {
    return `Freddie Mac, ${FREDDIE_SERIES[code]} [${code}], retrieved from FRED, Federal Reserve Bank of St. Louis.`;
  }
  return fr ? spec?.providerFr || "" : spec?.providerEn || "";
}

function publishedPeriods(result, seriesIndex) {
  const periods = [];
  for (const row of [...(result?.rows || [])].reverse()) {
    const cell = row.cells?.[seriesIndex];
    if (cell && cell.value != null && cell.state !== "failed") periods.push(row.period);
  }
  return periods;
}

function statcanSeriesText(spec, periods, locale) {
  const fr = String(locale).toLowerCase().startsWith("fr");
  const vector = spec.statcanVector || statcanVectorFor(spec.parentDatasetId);
  const product = fr
    ? "Tableau 10-10-0122-01 Statistiques du marché financier"
    : "Table 10-10-0122-01 Financial market statistics";
  const vectorText = vector ? (fr ? `vecteur ${vector}` : `vector ${vector}`) : fr ? "vecteur non indiqué" : "vector not recorded";
  if (!periods.length) {
    return fr
      ? `Statistique Canada, ${product}, ${vectorText}. Aucune observation publiée n'est affichée pour cette série, donc aucune période de référence de la source n'est indiquée. La période demandée est une autre mention.`
      : `Statistics Canada, ${product}, ${vectorText}. No published observation is shown for this series, so no source reference period is stated. The requested range is a separate note.`;
  }
  const reference = periods.length === 1 ? periods[0] : `${periods[0]} – ${periods[periods.length - 1]}`;
  return fr
    ? `Adapté de Statistique Canada, ${product}, période de référence ${reference}, ${vectorText}. Cela ne constitue pas une approbation de ce produit par Statistique Canada. Source : Statistique Canada, ${product}, ${reference}. Reproduit et distribué « tel quel » avec la permission de Statistique Canada. La période demandée est une mention distincte de cette période de référence.`
    : `Adapted from Statistics Canada, ${product}, reference period ${reference}, ${vectorText}. This does not constitute an endorsement by Statistics Canada of this product. Source: Statistics Canada, ${product}, ${reference}. Reproduced and distributed on an "as is" basis with the permission of Statistics Canada. The requested range is a separate note from this reference period.`;
}

export function sourceParagraphs(result, locale = "en") {
  const fr = String(locale).toLowerCase().startsWith("fr");
  const paragraphs = [];
  const seenFamily = new Set();
  const seriesList = result?.series || [];
  seriesList.forEach((series, seriesIndex) => {
    const spec = series.spec || series;
    if (spec.familyId && !seenFamily.has(spec.familyId)) {
      seenFamily.add(spec.familyId);
      const notice = fr ? spec.noticeFr : spec.noticeEn;
      if (notice) paragraphs.push({ kind: "provider", familyId: spec.familyId, text: notice });
      const unresolved = fr ? spec.unresolvedFr || spec.unresolved : spec.unresolved;
      if (unresolved) paragraphs.push({ kind: "unresolved", familyId: spec.familyId, text: unresolved });
    }
    if (spec.familyId === "statcan") {
      paragraphs.push({
        kind: "series",
        seriesId: series.seriesId || spec.id,
        text: statcanSeriesText(spec, publishedPeriods(result, seriesIndex), locale),
      });
    } else if (spec.familyId === "fred" || spec.familyId === "freddie_pmms") {
      const citation = seriesAttribution(spec, locale);
      if (citation) {
        paragraphs.push({ kind: "series", seriesId: series.seriesId || spec.id, text: citation });
      }
    }
    if (spec.sourceConflictEn) {
      paragraphs.push({
        kind: "warning",
        seriesId: series.seriesId || spec.id,
        text: fr ? spec.sourceConflictFr : spec.sourceConflictEn,
      });
    }
  });
  return paragraphs;
}

export function publicationFamily(familyId) {
  return RATE_PUBLICATION_FAMILIES[familyId] || null;
}
