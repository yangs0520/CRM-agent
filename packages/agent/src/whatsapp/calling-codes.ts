/**
 * Country of a WhatsApp number from its calling code (whatsapp-design §7.1): the longest matching
 * prefix of the international number (wa_id digits). +1 (the North American plan, many countries)
 * gives no country; +7 is Kazakhstan for 76x / 77x, else Russia. A BSUID ("US.123…") names its
 * country before the dot, which is the fallback when there is no number.
 */
const CODES: Readonly<Record<string, string>> = {
  // CIS and neighbours
  "76": "KZ", "77": "KZ", "7": "RU", "998": "UZ", "996": "KG", "992": "TJ", "993": "TM", "994": "AZ", "995": "GE",
  "374": "AM", "375": "BY", "380": "UA", "373": "MD", "976": "MN",
  // Middle East and North Africa
  "962": "JO", "961": "LB", "963": "SY", "964": "IQ", "965": "KW", "966": "SA", "967": "YE", "968": "OM", "970": "PS",
  "971": "AE", "972": "IL", "973": "BH", "974": "QA", "98": "IR", "90": "TR", "20": "EG", "218": "LY", "212": "MA",
  "213": "DZ", "216": "TN", "249": "SD", "222": "MR",
  // Sub-Saharan Africa
  "233": "GH", "234": "NG", "254": "KE", "255": "TZ", "256": "UG", "250": "RW", "27": "ZA", "237": "CM", "225": "CI",
  "221": "SN", "243": "CD", "242": "CG", "244": "AO", "258": "MZ", "260": "ZM", "263": "ZW", "251": "ET", "252": "SO",
  "253": "DJ", "228": "TG", "229": "BJ", "226": "BF", "223": "ML", "227": "NE", "235": "TD", "241": "GA", "231": "LR",
  "232": "SL", "224": "GN", "220": "GM", "265": "MW", "261": "MG", "267": "BW", "264": "NA", "266": "LS", "268": "SZ",
  "211": "SS",
  // Asia and Oceania
  "82": "KR", "81": "JP", "86": "CN", "852": "HK", "853": "MO", "886": "TW", "84": "VN", "66": "TH", "63": "PH",
  "62": "ID", "60": "MY", "65": "SG", "91": "IN", "92": "PK", "93": "AF", "880": "BD", "94": "LK", "95": "MM",
  "855": "KH", "856": "LA", "977": "NP", "960": "MV", "61": "AU", "64": "NZ", "675": "PG", "679": "FJ",
  // Americas (without +1)
  "52": "MX", "55": "BR", "54": "AR", "56": "CL", "57": "CO", "58": "VE", "51": "PE", "591": "BO", "593": "EC",
  "595": "PY", "598": "UY", "502": "GT", "503": "SV", "504": "HN", "505": "NI", "506": "CR", "507": "PA", "53": "CU",
  "509": "HT", "592": "GY", "597": "SR",
  // Europe
  "44": "GB", "49": "DE", "33": "FR", "39": "IT", "34": "ES", "31": "NL", "32": "BE", "41": "CH", "43": "AT",
  "48": "PL", "40": "RO", "30": "GR", "351": "PT", "353": "IE", "358": "FI", "46": "SE", "47": "NO", "45": "DK",
  "420": "CZ", "421": "SK", "36": "HU", "359": "BG", "381": "RS", "385": "HR", "386": "SI", "387": "BA", "389": "MK",
  "355": "AL", "382": "ME", "383": "XK", "370": "LT", "371": "LV", "372": "EE", "357": "CY", "356": "MT", "352": "LU",
  "354": "IS",
};

/** ISO 3166 alpha-2 country of an international number (digits, with or without "+"), or null. */
export function countryFromNumber(number: string | null | undefined): string | null {
  const digits = (number ?? "").replace(/\D/gu, "");
  if (digits.length < 7 || digits.startsWith("1")) return null;
  for (let n = Math.min(4, digits.length); n >= 1; n -= 1) {
    const hit = CODES[digits.slice(0, n)];
    if (hit) return hit;
  }
  return null;
}

/** The calling code of an international number ("998" of "+998 90 …"; "1" and "7" for the shared plans), or null. */
export function callingCode(number: string | null | undefined): string | null {
  const digits = (number ?? "").replace(/\D/gu, "");
  if (digits.length < 7) return null;
  if (digits.startsWith("1") || digits.startsWith("7")) return digits[0]!;
  for (let n = Math.min(3, digits.length); n >= 1; n -= 1) if (CODES[digits.slice(0, n)]) return digits.slice(0, n);
  return null;
}

/** The ISO country prefix of a business-scoped user id ("US.1000000000000000001" → "US"), or null. */
export function countryFromBsuid(bsuid: string | null | undefined): string | null {
  const m = /^([A-Z]{2})\./u.exec(bsuid ?? "");
  return m ? m[1]! : null;
}
