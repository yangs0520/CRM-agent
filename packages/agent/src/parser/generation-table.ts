/**
 * The generation table of the 차종·세대 scope (AAA_SEARCH_CONTRACT §2.3, table version gen-table-0.1-draft): per collector family
 * (차종) its generations with the public code, ordinal and names, the approximate Korean-market years (only used to
 * settle an ambiguous name and to keep a lot of unknown 세대 for review), and per phase (base, facelift, variant) the
 * public marketing names and the 세대 strings the collector writes for it. Public names only - no lot, count or
 * observed range. `families` are the CRM canonical models (MODEL_ALIASES) a generation belongs to, `names` the
 * canonicals that name the collector family as a whole. Generated from the round-3 table; edit both together.
 */
import type { GenerationTableFamily } from "./generations.js";

export const GENERATION_TABLE_VERSION = "gen-table-0.1-draft";

export const GENERATION_TABLE: readonly GenerationTableFamily[] = [
  {
    maker: "기아", family: "쏘렌토", family_en: "SORENTO", names: ["sorento"], short: ["BL", "XM", "UM"],
    generations: [
      {
        code: "BL", alt: [], ordinal: 1, families: ["sorento"],
        name_ko: "쏘렌토 1세대", name_en: "Sorento (1st gen, BL)", years: [2002, 2009],
        phases: [
          { id: "BL.base", years: [2002, 2009], ko: ["쏘렌토"], en: ["Sorento"], lot: [] },
        ],
      },
      {
        code: "XM", alt: [], ordinal: 2, families: ["sorento"],
        name_ko: "쏘렌토 R", name_en: "Sorento R (2nd gen, XM)", years: [2009, 2014],
        phases: [
          { id: "XM.base", years: [2009, 2012], ko: ["쏘렌토 R"], en: ["Sorento R"], lot: ["쏘렌토 R"] },
          { id: "XM.FL1", years: [2012, 2014], ko: ["뉴 쏘렌토 R"], en: ["New Sorento R"], lot: ["뉴쏘렌토 R"] },
        ],
      },
      {
        code: "UM", alt: [], ordinal: 3, families: ["sorento"],
        name_ko: "올 뉴 쏘렌토", name_en: "All New Sorento (3rd gen, UM)", years: [2014, 2020],
        phases: [
          { id: "UM.base", years: [2014, 2017], ko: ["올 뉴 쏘렌토"], en: ["All New Sorento"], lot: ["올 뉴쏘렌토"] },
          { id: "UM.FL1", years: [2017, 2020], ko: ["더 뉴 쏘렌토"], en: ["The New Sorento"], lot: ["더 뉴쏘렌토"] },
        ],
      },
      {
        code: "MQ4", alt: [], ordinal: 4, families: ["sorento"],
        name_ko: "4세대 쏘렌토", name_en: "Sorento (4th gen, MQ4)", years: [2020, null],
        phases: [
          { id: "MQ4.base", years: [2020, 2023], ko: ["쏘렌토", "4세대 쏘렌토", "신형 쏘렌토"], en: ["Sorento"], lot: ["신형쏘렌토(MQ4)", "신형쏘렌토 하이브리드(MQ4)"] },
          { id: "MQ4.FL1", years: [2023, null], ko: ["더 뉴 쏘렌토"], en: ["The New Sorento"], lot: ["더 뉴쏘렌토(MQ4)", "더 뉴쏘렌토 하이브리드(MQ4)"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "K5", family_en: "K5 / OPTIMA", names: ["k5"], short: ["TF", "JF"],
    generations: [
      {
        code: "TF", alt: [], ordinal: 1, families: ["k5"],
        name_ko: "K5 1세대", name_en: "K5 (1st gen, TF)", years: [2010, 2015],
        phases: [
          { id: "TF.base", years: [2010, 2013], ko: ["K5"], en: ["K5"], lot: ["K5", "K5 하이브리드"] },
          { id: "TF.FL1", years: [2013, 2015], ko: ["더 뉴 K5"], en: ["The New K5"], lot: ["더 뉴K5"] },
        ],
      },
      {
        code: "JF", alt: [], ordinal: 2, families: ["k5"],
        name_ko: "K5 2세대", name_en: "K5 (2nd gen, JF)", years: [2015, 2019],
        phases: [
          { id: "JF.base", years: [2015, 2018], ko: ["신형 K5", "올 뉴 K5"], en: ["All New K5"], lot: ["신형 K5"] },
          { id: "JF.FL1", years: [2018, 2019], ko: ["더 뉴 K5"], en: ["The New K5"], lot: ["뉴 신형K5"] },
        ],
      },
      {
        code: "DL3", alt: [], ordinal: 3, families: ["k5"],
        name_ko: "K5 3세대", name_en: "K5 (3rd gen, DL3)", years: [2019, null],
        phases: [
          { id: "DL3.base", years: [2019, 2023], ko: ["3세대 K5", "신형 K5"], en: ["K5"], lot: ["신형 K5(DL3)", "신형 K5 하이브리드(DL3)"] },
          { id: "DL3.FL1", years: [2023, null], ko: ["더 뉴 K5"], en: ["The New K5"], lot: ["더 뉴K5(DL3)"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "카니발", family_en: "CARNIVAL / SEDONA", names: ["carnival"], short: ["VQ", "YP"],
    generations: [
      {
        code: "VQ", alt: [], ordinal: 2, families: ["carnival"],
        name_ko: "그랜드 카니발", name_en: "Grand Carnival (2nd gen, VQ)", years: [2005, 2014],
        phases: [
          { id: "VQ.base", years: [2005, 2014], ko: ["그랜드 카니발", "뉴 카니발"], en: ["Grand Carnival"], lot: [] },
        ],
      },
      {
        code: "YP", alt: [], ordinal: 3, families: ["carnival"],
        name_ko: "올 뉴 카니발", name_en: "All New Carnival (3rd gen, YP)", years: [2014, 2020],
        phases: [
          { id: "YP.base", years: [2014, 2018], ko: ["올 뉴 카니발"], en: ["All New Carnival"], lot: ["올 뉴카니발"] },
          { id: "YP.FL1", years: [2018, 2020], ko: ["더 뉴 카니발"], en: ["The New Carnival"], lot: ["더 뉴카니발(YP)"] },
        ],
      },
      {
        code: "KA4", alt: [], ordinal: 4, families: ["carnival"],
        name_ko: "4세대 카니발", name_en: "Carnival (4th gen, KA4)", years: [2020, null],
        phases: [
          { id: "KA4.base", years: [2020, 2023], ko: ["4세대 카니발", "신형 카니발"], en: ["Carnival"], lot: ["신형 카니발(KA4)"] },
          { id: "KA4.FL1", years: [2023, null], ko: ["더 뉴 카니발"], en: ["The New Carnival"], lot: ["더 뉴카니발(KA4)", "더 뉴카니발 하이브리드(KA4)"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "모닝", family_en: "MORNING / PICANTO", names: ["morning"], short: ["SA", "TA", "JA"],
    generations: [
      {
        code: "SA", alt: [], ordinal: 1, families: ["morning"],
        name_ko: "모닝 1세대", name_en: "Morning (1st gen, SA)", years: [2004, 2011],
        phases: [
          { id: "SA.base", years: [2004, 2008], ko: ["모닝"], en: ["Morning"], lot: [] },
          { id: "SA.FL1", years: [2008, 2011], ko: ["뉴 모닝"], en: ["New Morning"], lot: ["뉴모닝"] },
        ],
      },
      {
        code: "TA", alt: [], ordinal: 2, families: ["morning"],
        name_ko: "올 뉴 모닝(TA)", name_en: "All New Morning (2nd gen, TA)", years: [2011, 2017],
        phases: [
          { id: "TA.base", years: [2011, 2015], ko: ["올 뉴 모닝"], en: ["All New Morning"], lot: ["올 뉴모닝"] },
          { id: "TA.FL1", years: [2015, 2017], ko: ["더 뉴 모닝"], en: ["The New Morning"], lot: ["더 뉴모닝"] },
        ],
      },
      {
        code: "JA", alt: [], ordinal: 3, families: ["morning"],
        name_ko: "올 뉴 모닝(JA)", name_en: "All New Morning (3rd gen, JA)", years: [2017, null],
        phases: [
          { id: "JA.base", years: [2017, 2020], ko: ["올 뉴 모닝"], en: ["All New Morning"], lot: ["올 뉴모닝(JA)"] },
          { id: "JA.FL1", years: [2020, 2023], ko: ["모닝 어반"], en: ["Morning Urban"], lot: ["모닝 어반"] },
          { id: "JA.FL2", years: [2023, null], ko: ["더 뉴 모닝"], en: ["The New Morning"], lot: ["더 뉴모닝(JA)"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "스포티지", family_en: "SPORTAGE", names: ["sportage"], short: ["KM", "SL", "QL"],
    generations: [
      {
        code: "KM", alt: [], ordinal: 2, families: ["sportage"],
        name_ko: "뉴 스포티지", name_en: "New Sportage (2nd gen, KM)", years: [2004, 2010],
        phases: [
          { id: "KM.base", years: [2004, 2010], ko: ["뉴 스포티지"], en: ["New Sportage"], lot: [] },
        ],
      },
      {
        code: "SL", alt: [], ordinal: 3, families: ["sportage"],
        name_ko: "스포티지 R", name_en: "Sportage R (3rd gen, SL)", years: [2010, 2015],
        phases: [
          { id: "SL.base", years: [2010, 2013], ko: ["스포티지 R"], en: ["Sportage R"], lot: ["스포티지 R"] },
          { id: "SL.FL1", years: [2013, 2015], ko: ["더 뉴 스포티지 R"], en: ["The New Sportage R"], lot: ["더 뉴스포티지R"] },
        ],
      },
      {
        code: "QL", alt: [], ordinal: 4, families: ["sportage"],
        name_ko: "스포티지 4세대", name_en: "Sportage (4th gen, QL)", years: [2015, 2021],
        phases: [
          { id: "QL.base", years: [2015, 2018], ko: ["더 SUV 스포티지", "신형 스포티지"], en: ["The SUV Sportage"], lot: ["신형 스포티지"] },
          { id: "QL.FL1", years: [2018, 2021], ko: ["스포티지 더 볼드"], en: ["Sportage The Bold"], lot: ["스포티지 더 볼드"] },
        ],
      },
      {
        code: "NQ5", alt: [], ordinal: 5, families: ["sportage"],
        name_ko: "디 올 뉴 스포티지", name_en: "The All New Sportage (5th gen, NQ5)", years: [2021, null],
        phases: [
          { id: "NQ5.base", years: [2021, 2024], ko: ["디 올 뉴 스포티지"], en: ["The All New Sportage"], lot: ["디 올뉴스포티지", "디 올뉴스포티지 하이브리드"] },
          { id: "NQ5.FL1", years: [2024, null], ko: ["더 뉴 스포티지"], en: ["The New Sportage"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "K3", family_en: "K3 / CERATO / FORTE", names: ["k3"], short: ["YD", "BD"],
    generations: [
      {
        code: "YD", alt: [], ordinal: 1, families: ["k3"],
        name_ko: "K3 1세대", name_en: "K3 (1st gen, YD)", years: [2012, 2018],
        phases: [
          { id: "YD.base", years: [2012, 2015], ko: ["K3"], en: ["K3"], lot: ["K3"] },
          { id: "YD.FL1", years: [2015, 2018], ko: ["더 뉴 K3"], en: ["The New K3"], lot: ["더 뉴K3"] },
        ],
      },
      {
        code: "BD", alt: [], ordinal: 2, families: ["k3"],
        name_ko: "올 뉴 K3", name_en: "All New K3 (2nd gen, BD)", years: [2018, 2024],
        phases: [
          { id: "BD.base", years: [2018, 2021], ko: ["올 뉴 K3"], en: ["All New K3"], lot: ["올 뉴K3"] },
          { id: "BD.FL1", years: [2021, 2024], ko: ["더 뉴 K3"], en: ["The New K3"], lot: ["더 뉴K3"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "K7", family_en: "K7 / CADENZA", names: ["k7"], short: ["VG", "YG"],
    generations: [
      {
        code: "VG", alt: [], ordinal: 1, families: ["k7"],
        name_ko: "K7 1세대", name_en: "K7 (1st gen, VG)", years: [2009, 2016],
        phases: [
          { id: "VG.base", years: [2009, 2012], ko: ["K7"], en: ["K7"], lot: ["K7 프레스티지", "K7 하이브리드"] },
          { id: "VG.FL1", years: [2012, 2016], ko: ["더 뉴 K7"], en: ["The New K7"], lot: ["더 뉴K7"] },
        ],
      },
      {
        code: "YG", alt: [], ordinal: 2, families: ["k7"],
        name_ko: "올 뉴 K7", name_en: "All New K7 (2nd gen, YG)", years: [2016, 2021],
        phases: [
          { id: "YG.base", years: [2016, 2019], ko: ["올 뉴 K7"], en: ["All New K7"], lot: ["올 뉴K7", "올 뉴K7 하이브리드"] },
          { id: "YG.FL1", years: [2019, 2021], ko: ["K7 프리미어"], en: ["K7 Premier"], lot: ["K7 프리미어", "K7 프리미어 하이브리드"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "K8", family_en: "K8", names: ["k8"], short: [],
    generations: [
      {
        code: "GL3", alt: [], ordinal: 1, families: ["k8"],
        name_ko: "K8", name_en: "K8 (GL3)", years: [2021, null],
        phases: [
          { id: "GL3.base", years: [2021, 2024], ko: ["K8"], en: ["K8"], lot: ["K8", "K8 하이브리드"] },
          { id: "GL3.FL1", years: [2024, null], ko: ["더 뉴 K8"], en: ["The New K8"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "K9", family_en: "K9 / QUORIS / K900", names: ["k9"], short: ["KH", "RJ"],
    generations: [
      {
        code: "KH", alt: [], ordinal: 1, families: ["k9"],
        name_ko: "K9 1세대", name_en: "K9 (1st gen, KH)", years: [2012, 2018],
        phases: [
          { id: "KH.base", years: [2012, 2018], ko: ["K9"], en: ["K9"], lot: ["K9(KH)"] },
        ],
      },
      {
        code: "RJ", alt: [], ordinal: 2, families: ["k9"],
        name_ko: "더 K9", name_en: "The K9 (2nd gen, RJ)", years: [2018, null],
        phases: [
          { id: "RJ.base", years: [2018, 2021], ko: ["더 K9"], en: ["The K9"], lot: [] },
          { id: "RJ.FL1", years: [2021, null], ko: ["더 뉴 K9"], en: ["The New K9"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "레이", family_en: "RAY", names: ["ray"], short: [],
    generations: [
      {
        code: "TAM", alt: [], ordinal: 1, families: ["ray"],
        name_ko: "레이", name_en: "Ray (TAM)", years: [2011, null],
        phases: [
          { id: "TAM.base", years: [2011, 2017], ko: ["레이"], en: ["Ray"], lot: ["레이"] },
          { id: "TAM.FL1", years: [2017, 2022], ko: ["더 뉴 레이"], en: ["The New Ray"], lot: ["더 뉴레이"] },
          { id: "TAM.FL2", years: [2022, null], ko: ["더 뉴 기아 레이"], en: ["The New Kia Ray"], lot: ["더 뉴기아 레이"] },
          { id: "TAM.EV", years: [2023, null], ko: ["더 기아 레이 EV"], en: ["The Kia Ray EV"], lot: ["더 기아 레이 EV"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "니로", family_en: "NIRO", names: ["niro"], short: ["DE"],
    generations: [
      {
        code: "DE", alt: [], ordinal: 1, families: ["niro"],
        name_ko: "니로 1세대", name_en: "Niro (1st gen, DE)", years: [2016, 2022],
        phases: [
          { id: "DE.base", years: [2016, 2019], ko: ["니로"], en: ["Niro"], lot: ["니로"] },
          { id: "DE.FL1", years: [2019, 2022], ko: ["더 뉴 니로"], en: ["The New Niro"], lot: ["더 뉴니로"] },
          { id: "DE.PLUS", years: [2022, null], ko: ["니로 플러스"], en: ["Niro Plus"], lot: ["니로 플러스"] },
        ],
      },
      {
        code: "SG2", alt: [], ordinal: 2, families: ["niro"],
        name_ko: "디 올 뉴 니로", name_en: "The All New Niro (2nd gen, SG2)", years: [2022, null],
        phases: [
          { id: "SG2.base", years: [2022, null], ko: ["디 올 뉴 니로"], en: ["The All New Niro"], lot: ["디 올뉴니로"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "모하비", family_en: "MOHAVE / BORREGO", names: ["mohave"], short: ["HM"],
    generations: [
      {
        code: "HM", alt: [], ordinal: 1, families: ["mohave"],
        name_ko: "모하비", name_en: "Mohave (HM)", years: [2008, null],
        phases: [
          { id: "HM.base", years: [2008, 2016], ko: ["모하비"], en: ["Mohave"], lot: ["모하비"] },
          { id: "HM.FL1", years: [2016, 2019], ko: ["더 뉴 모하비"], en: ["The New Mohave"], lot: [] },
          { id: "HM.FL2", years: [2019, null], ko: ["모하비 더 마스터"], en: ["Mohave The Master"], lot: ["모하비 더 마스터"] },
        ],
      },
    ],
  },
  {
    maker: "기아", family: "봉고", family_en: "BONGO III / K2500 / K2700", names: ["bongo"], short: ["PU"],
    generations: [
      {
        code: "PU", alt: [], ordinal: 3, families: ["bongo"],
        name_ko: "봉고 III", name_en: "Bongo III (PU)", years: [2004, null],
        phases: [
          { id: "PU.base", years: [2004, null], ko: ["봉고3", "봉고 III"], en: ["Bongo III"], lot: ["봉고Ⅲ화물"] },
          { id: "PU.FL", years: [null, null], ko: ["더 뉴 봉고3"], en: ["The New Bongo III"], lot: ["더 뉴봉고Ⅲ화물"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "그랜저", family_en: "GRANDEUR / AZERA", names: ["grandeur"], short: ["TG", "HG", "IG"],
    generations: [
      {
        code: "TG", alt: [], ordinal: 4, families: ["grandeur"],
        name_ko: "그랜저 TG", name_en: "Grandeur (4th gen, TG)", years: [2005, 2011],
        phases: [
          { id: "TG.base", years: [2005, 2011], ko: ["그랜저 TG"], en: ["Grandeur TG"], lot: ["그랜저TG"] },
        ],
      },
      {
        code: "HG", alt: [], ordinal: 5, families: ["grandeur"],
        name_ko: "그랜저 HG", name_en: "Grandeur (5th gen, HG)", years: [2011, 2016],
        phases: [
          { id: "HG.base", years: [2011, 2016], ko: ["그랜저 HG"], en: ["Grandeur HG"], lot: ["그랜저HG"] },
        ],
      },
      {
        code: "IG", alt: [], ordinal: 6, families: ["grandeur"],
        name_ko: "그랜저 IG", name_en: "Grandeur (6th gen, IG)", years: [2016, 2022],
        phases: [
          { id: "IG.base", years: [2016, 2019], ko: ["그랜저 IG"], en: ["Grandeur IG"], lot: ["그랜저IG", "그랜저IG 하이브리드"] },
          { id: "IG.FL1", years: [2019, 2022], ko: ["더 뉴 그랜저"], en: ["The New Grandeur"], lot: ["더 뉴그랜저IG", "더 뉴그랜저IG 하이브리드"] },
        ],
      },
      {
        code: "GN7", alt: [], ordinal: 7, families: ["grandeur"],
        name_ko: "디 올 뉴 그랜저", name_en: "The All New Grandeur (7th gen, GN7)", years: [2022, null],
        phases: [
          { id: "GN7.base", years: [2022, null], ko: ["디 올 뉴 그랜저"], en: ["The All New Grandeur"], lot: ["디 올뉴그랜저 하이브리드"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "쏘나타", family_en: "SONATA", names: ["sonata"], short: ["NF", "YF", "LF"],
    generations: [
      {
        code: "NF", alt: [], ordinal: 5, families: ["sonata"],
        name_ko: "NF 쏘나타", name_en: "Sonata NF (5th gen)", years: [2004, 2009],
        phases: [
          { id: "NF.base", years: [2004, 2007], ko: ["NF 쏘나타"], en: ["Sonata NF"], lot: ["NF쏘나타"] },
          { id: "NF.FL1", years: [2007, 2009], ko: ["NF 쏘나타 트랜스폼"], en: ["Sonata Transform"], lot: ["NF쏘나타 트랜스폼"] },
        ],
      },
      {
        code: "YF", alt: [], ordinal: 6, families: ["sonata"],
        name_ko: "YF 쏘나타", name_en: "Sonata YF (6th gen)", years: [2009, 2014],
        phases: [
          { id: "YF.base", years: [2009, 2012], ko: ["YF 쏘나타"], en: ["Sonata YF"], lot: ["YF쏘나타"] },
          { id: "YF.FL1", years: [2012, 2014], ko: ["쏘나타 더 브릴리언트"], en: ["Sonata The Brilliant"], lot: ["쏘나타 더 브릴리언트"] },
        ],
      },
      {
        code: "LF", alt: [], ordinal: 7, families: ["sonata"],
        name_ko: "LF 쏘나타", name_en: "Sonata LF (7th gen)", years: [2014, 2019],
        phases: [
          { id: "LF.base", years: [2014, 2017], ko: ["LF 쏘나타"], en: ["Sonata LF"], lot: ["LF쏘나타", "LF쏘나타 하이브리드"] },
          { id: "LF.FL1", years: [2017, 2019], ko: ["쏘나타 뉴 라이즈"], en: ["Sonata New Rise"], lot: ["LF쏘나타 뉴라이즈"] },
        ],
      },
      {
        code: "DN8", alt: [], ordinal: 8, families: ["sonata"],
        name_ko: "쏘나타 8세대", name_en: "Sonata (8th gen, DN8)", years: [2019, null],
        phases: [
          { id: "DN8.base", years: [2019, 2023], ko: ["쏘나타", "8세대 쏘나타"], en: ["Sonata"], lot: ["쏘나타(DN8)"] },
          { id: "DN8.FL1", years: [2023, null], ko: ["쏘나타 디 엣지"], en: ["Sonata The Edge"], lot: ["쏘나타 디 엣지"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "아반떼", family_en: "AVANTE / ELANTRA", names: ["avante"], short: ["HD", "MD", "AD"],
    generations: [
      {
        code: "HD", alt: [], ordinal: 4, families: ["avante"],
        name_ko: "아반떼 HD", name_en: "Avante (4th gen, HD)", years: [2006, 2010],
        phases: [
          { id: "HD.base", years: [2006, 2010], ko: ["아반떼 HD"], en: ["Avante HD"], lot: ["아반떼HD"] },
        ],
      },
      {
        code: "MD", alt: [], ordinal: 5, families: ["avante"],
        name_ko: "아반떼 MD", name_en: "Avante (5th gen, MD)", years: [2010, 2015],
        phases: [
          { id: "MD.base", years: [2010, 2013], ko: ["아반떼", "신형 아반떼"], en: ["Avante MD"], lot: ["아반떼MD"] },
          { id: "MD.FL1", years: [2013, 2015], ko: ["더 뉴 아반떼"], en: ["The New Avante"], lot: ["더 뉴아반떼MD"] },
        ],
      },
      {
        code: "AD", alt: [], ordinal: 6, families: ["avante"],
        name_ko: "아반떼 AD", name_en: "Avante (6th gen, AD)", years: [2015, 2020],
        phases: [
          { id: "AD.base", years: [2015, 2018], ko: ["아반떼", "아반떼 AD"], en: ["Avante AD"], lot: ["아반떼AD"] },
          { id: "AD.FL1", years: [2018, 2020], ko: ["더 뉴 아반떼"], en: ["The New Avante"], lot: ["더 뉴아반떼AD"] },
        ],
      },
      {
        code: "CN7", alt: [], ordinal: 7, families: ["avante"],
        name_ko: "올 뉴 아반떼", name_en: "All New Avante (7th gen, CN7)", years: [2020, null],
        phases: [
          { id: "CN7.base", years: [2020, 2023], ko: ["올 뉴 아반떼"], en: ["All New Avante"], lot: ["아반떼(CN7)"] },
          { id: "CN7.FL1", years: [2023, null], ko: ["더 뉴 아반떼"], en: ["The New Avante"], lot: ["더 뉴아반떼(CN7)", "더 뉴아반떼 N"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "투싼", family_en: "TUCSON / ix35", names: ["tucson"], short: ["JM", "LM", "TL"],
    generations: [
      {
        code: "JM", alt: [], ordinal: 1, families: ["tucson"],
        name_ko: "투싼", name_en: "Tucson (1st gen, JM)", years: [2004, 2009],
        phases: [
          { id: "JM.base", years: [2004, 2009], ko: ["투싼"], en: ["Tucson"], lot: [] },
        ],
      },
      {
        code: "LM", alt: [], ordinal: 2, families: ["tucson"],
        name_ko: "투싼 ix", name_en: "Tucson ix (2nd gen, LM)", years: [2009, 2015],
        phases: [
          { id: "LM.base", years: [2009, 2013], ko: ["투싼 ix"], en: ["Tucson ix", "ix35"], lot: ["투싼 ix"] },
          { id: "LM.FL1", years: [2013, 2015], ko: ["뉴 투싼 ix"], en: ["New Tucson ix"], lot: ["뉴투싼 ix"] },
        ],
      },
      {
        code: "TL", alt: [], ordinal: 3, families: ["tucson"],
        name_ko: "올 뉴 투싼", name_en: "All New Tucson (3rd gen, TL)", years: [2015, 2020],
        phases: [
          { id: "TL.base", years: [2015, 2018], ko: ["올 뉴 투싼"], en: ["All New Tucson"], lot: ["올 뉴투싼"] },
          { id: "TL.FL1", years: [2018, 2020], ko: ["더 뉴 투싼"], en: ["The New Tucson"], lot: ["신형 투싼"] },
        ],
      },
      {
        code: "NX4", alt: [], ordinal: 4, families: ["tucson"],
        name_ko: "디 올 뉴 투싼", name_en: "The All New Tucson (4th gen, NX4)", years: [2020, null],
        phases: [
          { id: "NX4.base", years: [2020, 2023], ko: ["디 올 뉴 투싼"], en: ["The All New Tucson"], lot: ["더 올뉴투싼", "더 올뉴투싼 하이브리드"] },
          { id: "NX4.FL1", years: [2023, null], ko: ["더 뉴 투싼"], en: ["The New Tucson"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "싼타페", family_en: "SANTA FE", names: ["santa fe"], short: ["SM", "CM", "DM", "TM"],
    generations: [
      {
        code: "SM", alt: [], ordinal: 1, families: ["santa fe"],
        name_ko: "싼타페", name_en: "Santa Fe (1st gen, SM)", years: [2000, 2005],
        phases: [
          { id: "SM.base", years: [2000, 2005], ko: ["싼타페"], en: ["Santa Fe"], lot: [] },
        ],
      },
      {
        code: "CM", alt: [], ordinal: 2, families: ["santa fe"],
        name_ko: "싼타페 CM", name_en: "Santa Fe (2nd gen, CM)", years: [2005, 2012],
        phases: [
          { id: "CM.base", years: [2005, 2009], ko: ["싼타페 CM"], en: ["Santa Fe CM"], lot: ["싼타페(CM)"] },
          { id: "CM.FL1", years: [2009, 2012], ko: ["싼타페 더 스타일"], en: ["Santa Fe The Style"], lot: ["싼타페(CM)"] },
        ],
      },
      {
        code: "DM", alt: [], ordinal: 3, families: ["santa fe"],
        name_ko: "싼타페 DM", name_en: "Santa Fe (3rd gen, DM)", years: [2012, 2018],
        phases: [
          { id: "DM.base", years: [2012, 2015], ko: ["싼타페 DM"], en: ["Santa Fe DM"], lot: ["싼타페(DM)"] },
          { id: "DM.FL1", years: [2015, 2018], ko: ["싼타페 더 프라임"], en: ["Santa Fe The Prime"], lot: ["싼타페 더 프라임"] },
        ],
      },
      {
        code: "TM", alt: [], ordinal: 4, families: ["santa fe"],
        name_ko: "신형 싼타페", name_en: "Santa Fe (4th gen, TM)", years: [2018, 2023],
        phases: [
          { id: "TM.base", years: [2018, 2020], ko: ["신형 싼타페", "싼타페 TM"], en: ["Santa Fe TM"], lot: ["신형 싼타페"] },
          { id: "TM.FL1", years: [2020, 2023], ko: ["더 뉴 싼타페"], en: ["The New Santa Fe"], lot: ["더 뉴싼타페"] },
        ],
      },
      {
        code: "MX5", alt: [], ordinal: 5, families: ["santa fe"],
        name_ko: "디 올 뉴 싼타페", name_en: "The All New Santa Fe (5th gen, MX5)", years: [2023, null],
        phases: [
          { id: "MX5.base", years: [2023, null], ko: ["디 올 뉴 싼타페"], en: ["The All New Santa Fe"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "팰리세이드", family_en: "PALISADE", names: ["palisade"], short: [],
    generations: [
      {
        code: "LX2", alt: [], ordinal: 1, families: ["palisade"],
        name_ko: "팰리세이드", name_en: "Palisade (1st gen, LX2)", years: [2018, 2025],
        phases: [
          { id: "LX2.base", years: [2018, 2022], ko: ["팰리세이드"], en: ["Palisade"], lot: ["팰리세이드"] },
          { id: "LX2.FL1", years: [2022, 2025], ko: ["더 뉴 팰리세이드"], en: ["The New Palisade"], lot: ["더 뉴팰리세이드"] },
        ],
      },
      {
        code: "LX3", alt: [], ordinal: 2, families: ["palisade"],
        name_ko: "디 올 뉴 팰리세이드", name_en: "The All New Palisade (2nd gen, LX3)", years: [2025, null],
        phases: [
          { id: "LX3.base", years: [2025, null], ko: ["디 올 뉴 팰리세이드"], en: ["The All New Palisade"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "스타렉스", family_en: "GRAND STAREX / H-1", names: ["starex"], short: ["TQ"],
    generations: [
      {
        code: "TQ", alt: [], ordinal: 2, families: ["starex"],
        name_ko: "그랜드 스타렉스", name_en: "Grand Starex (TQ)", years: [2007, 2021],
        phases: [
          { id: "TQ.base", years: [2007, 2018], ko: ["그랜드 스타렉스"], en: ["Grand Starex"], lot: ["그랜드스타렉스"] },
          { id: "TQ.FL2", years: [2018, 2021], ko: ["더 뉴 그랜드 스타렉스"], en: ["The New Grand Starex"], lot: ["더 뉴그랜드스타렉스"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "스타리아", family_en: "STARIA", names: ["staria"], short: [],
    generations: [
      {
        code: "US4", alt: [], ordinal: 1, families: ["staria"],
        name_ko: "스타리아", name_en: "Staria (US4)", years: [2021, null],
        phases: [
          { id: "US4.base", years: [2021, null], ko: ["스타리아"], en: ["Staria"], lot: ["스타리아"] },
          { id: "US4.FL1", years: [null, null], ko: ["더 뉴 스타리아"], en: ["The New Staria"], lot: ["더 뉴스타리아 하이브리드"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "포터", family_en: "PORTER II / H-100", names: ["porter"], short: ["HR"],
    generations: [
      {
        code: "HR", alt: [], ordinal: 2, families: ["porter"],
        name_ko: "포터 II", name_en: "Porter II (HR)", years: [2004, null],
        phases: [
          { id: "HR.base", years: [2004, null], ko: ["포터2", "포터 II"], en: ["Porter II"], lot: ["포터II"] },
          { id: "HR.EV", years: [2019, null], ko: ["포터 II 일렉트릭"], en: ["Porter II Electric"], lot: ["포터II 일렉트릭"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "코나", family_en: "KONA", names: ["kona"], short: ["OS"],
    generations: [
      {
        code: "OS", alt: [], ordinal: 1, families: ["kona"],
        name_ko: "코나 1세대", name_en: "Kona (1st gen, OS)", years: [2017, 2023],
        phases: [
          { id: "OS.base", years: [2017, 2020], ko: ["코나"], en: ["Kona"], lot: ["코나", "코나 하이브리드"] },
          { id: "OS.FL1", years: [2020, 2023], ko: ["더 뉴 코나"], en: ["The New Kona"], lot: [] },
        ],
      },
      {
        code: "SX2", alt: [], ordinal: 2, families: ["kona"],
        name_ko: "디 올 뉴 코나", name_en: "The All New Kona (2nd gen, SX2)", years: [2023, null],
        phases: [
          { id: "SX2.base", years: [2023, null], ko: ["디 올 뉴 코나"], en: ["The All New Kona"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "맥스크루즈", family_en: "MAXCRUZ / GRAND SANTA FE", names: ["maxcruz"], short: ["NC"],
    generations: [
      {
        code: "NC", alt: [], ordinal: 1, families: ["maxcruz"],
        name_ko: "맥스크루즈", name_en: "Maxcruz (NC)", years: [2013, 2019],
        phases: [
          { id: "NC.base", years: [2013, 2015], ko: ["맥스크루즈"], en: ["Maxcruz"], lot: ["맥스크루즈"] },
          { id: "NC.FL1", years: [2015, 2019], ko: ["더 뉴 맥스크루즈"], en: ["The New Maxcruz"], lot: ["더 뉴맥스크루즈"] },
        ],
      },
    ],
  },
  {
    maker: "현대", family: "제네시스", family_en: "GENESIS (Hyundai sedan)", names: ["genesis sedan"], short: ["BH", "DH"],
    generations: [
      {
        code: "BH", alt: [], ordinal: 1, families: ["genesis sedan"],
        name_ko: "제네시스 BH", name_en: "Genesis (1st gen, BH)", years: [2008, 2013],
        phases: [
          { id: "BH.base", years: [2008, 2013], ko: ["제네시스"], en: ["Genesis"], lot: ["제네시스"] },
        ],
      },
      {
        code: "DH", alt: [], ordinal: 2, families: ["genesis sedan"],
        name_ko: "제네시스 DH", name_en: "Genesis (2nd gen, DH)", years: [2013, 2016],
        phases: [
          { id: "DH.base", years: [2013, 2016], ko: ["제네시스 DH"], en: ["Genesis DH"], lot: ["제네시스DH"] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "G80", family_en: "G80", names: ["g80"], short: [],
    generations: [
      {
        code: "DH", alt: [], ordinal: 1, families: ["g80"],
        name_ko: "G80 (DH)", name_en: "G80 (DH)", years: [2016, 2020],
        phases: [
          { id: "DH.G80", years: [2016, 2020], ko: ["G80"], en: ["G80"], lot: ["G80"] },
        ],
      },
      {
        code: "RG3", alt: [], ordinal: 2, families: ["g80"],
        name_ko: "디 올 뉴 G80", name_en: "The All New G80 (RG3)", years: [2020, null],
        phases: [
          { id: "RG3.base", years: [2020, null], ko: ["디 올 뉴 G80"], en: ["The All New G80"], lot: ["더 올뉴G80"] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "G90", family_en: "G90", names: ["g90"], short: [],
    generations: [
      {
        code: "HI", alt: [], ordinal: 1, families: ["g90"],
        name_ko: "G90 (HI)", name_en: "G90 (HI, EQ900 facelift)", years: [2018, 2022],
        phases: [
          { id: "HI.G90", years: [2018, 2022], ko: ["G90"], en: ["G90"], lot: ["G90"] },
        ],
      },
      {
        code: "RS4", alt: [], ordinal: 2, families: ["g90"],
        name_ko: "디 올 뉴 G90", name_en: "The All New G90 (RS4)", years: [2021, null],
        phases: [
          { id: "RS4.base", years: [2021, null], ko: ["디 올 뉴 G90", "신형 G90"], en: ["The All New G90"], lot: ["신형 G90"] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "EQ900", family_en: "EQ900", names: ["eq900"], short: [],
    generations: [
      {
        code: "HI", alt: [], ordinal: 1, families: ["eq900"],
        name_ko: "EQ900", name_en: "EQ900 (HI)", years: [2015, 2018],
        phases: [
          { id: "HI.base", years: [2015, 2018], ko: ["EQ900"], en: ["EQ900"], lot: ["EQ900"] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "G70", family_en: "G70", names: ["g70"], short: ["IK"],
    generations: [
      {
        code: "IK", alt: [], ordinal: 1, families: ["g70"],
        name_ko: "G70", name_en: "G70 (IK)", years: [2017, null],
        phases: [
          { id: "IK.base", years: [2017, 2020], ko: ["G70"], en: ["G70"], lot: ["G70"] },
          { id: "IK.FL1", years: [2020, null], ko: ["더 뉴 G70"], en: ["The New G70"], lot: ["더 뉴G70"] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "GV80", family_en: "GV80", names: ["gv80"], short: [],
    generations: [
      {
        code: "JX1", alt: [], ordinal: 1, families: ["gv80"],
        name_ko: "GV80", name_en: "GV80 (JX1)", years: [2020, null],
        phases: [
          { id: "JX1.base", years: [2020, 2023], ko: ["GV80"], en: ["GV80"], lot: ["GV80"] },
          { id: "JX1.FL1", years: [2023, null], ko: ["더 뉴 GV80"], en: ["The New GV80"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "제네시스", family: "GV70", family_en: "GV70", names: ["gv70"], short: [],
    generations: [
      {
        code: "JK1", alt: [], ordinal: 1, families: ["gv70"],
        name_ko: "GV70", name_en: "GV70 (JK1)", years: [2020, null],
        phases: [
          { id: "JK1.base", years: [2020, null], ko: ["GV70"], en: ["GV70"], lot: ["GV70"] },
        ],
      },
    ],
  },
  {
    maker: "KG모빌리티", family: "렉스턴", family_en: "REXTON / REXTON SPORTS", names: ["rexton"], short: [],
    generations: [
      {
        code: "Y400", alt: [], ordinal: 4, families: ["rexton"],
        name_ko: "G4 렉스턴", name_en: "G4 Rexton (Y400)", years: [2017, null],
        phases: [
          { id: "Y400.base", years: [2017, 2020], ko: ["G4 렉스턴"], en: ["G4 Rexton"], lot: ["G4 렉스턴"] },
          { id: "Y400.FL1", years: [2020, null], ko: ["올 뉴 렉스턴"], en: ["All New Rexton"], lot: ["올 뉴렉스턴"] },
        ],
      },
      {
        code: "Q200", alt: [], ordinal: 1, families: ["rexton sports", "rexton sports khan"],
        name_ko: "렉스턴 스포츠", name_en: "Rexton Sports (Q200, pickup)", years: [2018, null],
        phases: [
          { id: "Q200.base", years: [2018, 2021], ko: ["렉스턴 스포츠", "렉스턴 스포츠 칸"], en: ["Rexton Sports", "Rexton Sports Khan"], lot: ["렉스턴 스포츠", "렉스턴 스포츠 칸"] },
          { id: "Q200.FL1", years: [2021, null], ko: ["더 뉴 렉스턴 스포츠", "더 뉴 렉스턴 스포츠 칸"], en: ["The New Rexton Sports"], lot: ["더 뉴렉스턴 스포츠", "더 뉴렉스턴 스포츠 칸"] },
        ],
      },
    ],
  },
  {
    maker: "BMW", family: "5시리즈", family_en: "5 SERIES", names: ["5 series"], short: [],
    generations: [
      {
        code: "E60", alt: ["E61"], ordinal: 5, families: ["5 series"],
        name_ko: "5시리즈 5세대", name_en: "5 Series (5th gen, E60)", years: [2003, 2010],
        phases: [
          { id: "E60.base", years: [2003, 2010], ko: ["5시리즈(5세대)"], en: ["5 Series E60"], lot: [] },
        ],
      },
      {
        code: "F10", alt: ["F11"], ordinal: 6, families: ["5 series"],
        name_ko: "5시리즈 6세대", name_en: "5 Series (6th gen, F10)", years: [2010, 2017],
        phases: [
          { id: "F10.base", years: [2010, 2017], ko: ["5시리즈(6세대)"], en: ["5 Series F10"], lot: ["5시리즈(6세대)"] },
        ],
      },
      {
        code: "G30", alt: ["G31"], ordinal: 7, families: ["5 series"],
        name_ko: "5시리즈 7세대", name_en: "5 Series (7th gen, G30)", years: [2017, 2023],
        phases: [
          { id: "G30.base", years: [2017, 2023], ko: ["5시리즈(7세대)"], en: ["5 Series G30"], lot: ["5시리즈(7세대)"] },
        ],
      },
      {
        code: "G60", alt: ["G61"], ordinal: 8, families: ["5 series"],
        name_ko: "5시리즈 8세대", name_en: "5 Series (8th gen, G60)", years: [2023, null],
        phases: [
          { id: "G60.base", years: [2023, null], ko: ["5시리즈(8세대)"], en: ["5 Series G60"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "BMW", family: "3시리즈", family_en: "3 SERIES", names: ["3 series"], short: [],
    generations: [
      {
        code: "E90", alt: ["E91", "E92", "E93"], ordinal: 5, families: ["3 series"],
        name_ko: "3시리즈 5세대", name_en: "3 Series (5th gen, E90)", years: [2005, 2012],
        phases: [
          { id: "E90.base", years: [2005, 2012], ko: ["3시리즈(5세대)"], en: ["3 Series E90"], lot: ["3시리즈(5세대)"] },
        ],
      },
      {
        code: "F30", alt: ["F31"], ordinal: 6, families: ["3 series"],
        name_ko: "3시리즈 6세대", name_en: "3 Series (6th gen, F30)", years: [2012, 2019],
        phases: [
          { id: "F30.base", years: [2012, 2019], ko: ["3시리즈(6세대)"], en: ["3 Series F30"], lot: ["3시리즈(6세대)"] },
        ],
      },
      {
        code: "G20", alt: ["G21"], ordinal: 7, families: ["3 series"],
        name_ko: "3시리즈 7세대", name_en: "3 Series (7th gen, G20)", years: [2019, null],
        phases: [
          { id: "G20.base", years: [2019, null], ko: ["3시리즈(7세대)"], en: ["3 Series G20"], lot: ["3시리즈(7세대)"] },
        ],
      },
    ],
  },
  {
    maker: "BMW", family: "7시리즈", family_en: "7 SERIES", names: ["7 series"], short: [],
    generations: [
      {
        code: "F01", alt: ["F02"], ordinal: 5, families: ["7 series"],
        name_ko: "7시리즈 5세대", name_en: "7 Series (5th gen, F01/F02)", years: [2008, 2015],
        phases: [
          { id: "F01.base", years: [2008, 2015], ko: ["7시리즈(5세대)"], en: ["7 Series F01"], lot: [] },
        ],
      },
      {
        code: "G11", alt: ["G12"], ordinal: 6, families: ["7 series"],
        name_ko: "7시리즈 6세대", name_en: "7 Series (6th gen, G11/G12)", years: [2015, 2022],
        phases: [
          { id: "G11.base", years: [2015, 2022], ko: ["7시리즈(6세대)"], en: ["7 Series G11"], lot: ["7시리즈(6세대)"] },
        ],
      },
      {
        code: "G70", alt: [], ordinal: 7, families: ["7 series"],
        name_ko: "7시리즈 7세대", name_en: "7 Series (7th gen, G70)", years: [2022, null],
        phases: [
          { id: "G70.base", years: [2022, null], ko: ["7시리즈(7세대)"], en: ["7 Series G70"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "BMW", family: "X시리즈", family_en: "X SERIES", names: ["x series"], short: [],
    generations: [
      {
        code: "F48", alt: [], ordinal: 2, families: ["x1"],
        name_ko: "X1 2세대", name_en: "X1 (2nd gen, F48)", years: [2015, 2022],
        phases: [
          { id: "F48.base", years: [2015, 2022], ko: ["X1(2세대)"], en: ["X1 F48"], lot: ["X1(2세대)"] },
        ],
      },
      {
        code: "F25", alt: [], ordinal: 2, families: ["x3"],
        name_ko: "X3 2세대", name_en: "X3 (2nd gen, F25)", years: [2010, 2017],
        phases: [
          { id: "F25.base", years: [2010, 2017], ko: ["X3(2세대)"], en: ["X3 F25"], lot: ["X3(2세대)"] },
        ],
      },
      {
        code: "G01", alt: [], ordinal: 3, families: ["x3"],
        name_ko: "X3 3세대", name_en: "X3 (3rd gen, G01)", years: [2017, 2024],
        phases: [
          { id: "G01.base", years: [2017, 2024], ko: ["X3(3세대)"], en: ["X3 G01"], lot: [] },
        ],
      },
      {
        code: "F26", alt: [], ordinal: 1, families: ["x4"],
        name_ko: "X4 1세대", name_en: "X4 (1st gen, F26)", years: [2014, 2018],
        phases: [
          { id: "F26.base", years: [2014, 2018], ko: ["X4"], en: ["X4 F26"], lot: ["X4"] },
        ],
      },
      {
        code: "G02", alt: [], ordinal: 2, families: ["x4"],
        name_ko: "X4 2세대", name_en: "X4 (2nd gen, G02)", years: [2018, null],
        phases: [
          { id: "G02.base", years: [2018, null], ko: ["X4(2세대)"], en: ["X4 G02"], lot: ["X4(2세대)"] },
        ],
      },
      {
        code: "F15", alt: [], ordinal: 3, families: ["x5"],
        name_ko: "X5 3세대", name_en: "X5 (3rd gen, F15)", years: [2013, 2018],
        phases: [
          { id: "F15.base", years: [2013, 2018], ko: ["X5(3세대)"], en: ["X5 F15"], lot: ["X5(3세대)"] },
        ],
      },
      {
        code: "G05", alt: [], ordinal: 4, families: ["x5"],
        name_ko: "X5 4세대", name_en: "X5 (4th gen, G05)", years: [2018, null],
        phases: [
          { id: "G05.base", years: [2018, null], ko: ["X5(4세대)"], en: ["X5 G05"], lot: ["X5(4세대)"] },
        ],
      },
      {
        code: "G06", alt: [], ordinal: 3, families: ["x6"],
        name_ko: "X6 3세대", name_en: "X6 (3rd gen, G06)", years: [2019, null],
        phases: [
          { id: "G06.base", years: [2019, null], ko: ["X6(3세대)"], en: ["X6 G06"], lot: ["X6(3세대)"] },
        ],
      },
    ],
  },
  {
    maker: "벤츠", family: "E클래스", family_en: "E-CLASS", names: ["e-class"], short: [],
    generations: [
      {
        code: "W211", alt: ["S211"], ordinal: 3, families: ["e-class"],
        name_ko: "E클래스 3세대", name_en: "E-Class (3rd gen, W211)", years: [2002, 2009],
        phases: [
          { id: "W211.base", years: [2002, 2009], ko: ["E클래스(3세대)"], en: ["E-Class W211"], lot: [] },
        ],
      },
      {
        code: "W212", alt: ["S212", "C207", "A207"], ordinal: 4, families: ["e-class"],
        name_ko: "E클래스 4세대", name_en: "E-Class (4th gen, W212)", years: [2009, 2016],
        phases: [
          { id: "W212.base", years: [2009, 2016], ko: ["E클래스(4세대)"], en: ["E-Class W212"], lot: ["E클래스(4세대)"] },
        ],
      },
      {
        code: "W213", alt: ["S213", "C238", "A238"], ordinal: 5, families: ["e-class"],
        name_ko: "E클래스 5세대", name_en: "E-Class (5th gen, W213)", years: [2016, 2023],
        phases: [
          { id: "W213.base", years: [2016, 2023], ko: ["E클래스(5세대)"], en: ["E-Class W213"], lot: ["E클래스(5세대)"] },
        ],
      },
      {
        code: "W214", alt: ["S214"], ordinal: 6, families: ["e-class"],
        name_ko: "E클래스 6세대", name_en: "E-Class (6th gen, W214)", years: [2023, null],
        phases: [
          { id: "W214.base", years: [2023, null], ko: ["E클래스(6세대)"], en: ["E-Class W214"], lot: ["E클래스(6세대)"] },
        ],
      },
    ],
  },
  {
    maker: "벤츠", family: "C클래스", family_en: "C-CLASS", names: ["c-class"], short: [],
    generations: [
      {
        code: "W204", alt: [], ordinal: 3, families: ["c-class"],
        name_ko: "C클래스 3세대", name_en: "C-Class (3rd gen, W204)", years: [2007, 2014],
        phases: [
          { id: "W204.base", years: [2007, 2014], ko: ["C클래스(3세대)"], en: ["C-Class W204"], lot: ["C클래스(3세대)"] },
        ],
      },
      {
        code: "W205", alt: [], ordinal: 4, families: ["c-class"],
        name_ko: "C클래스 4세대", name_en: "C-Class (4th gen, W205)", years: [2014, 2021],
        phases: [
          { id: "W205.base", years: [2014, 2021], ko: ["C클래스(4세대)"], en: ["C-Class W205"], lot: ["C클래스(4세대)"] },
        ],
      },
      {
        code: "W206", alt: [], ordinal: 5, families: ["c-class"],
        name_ko: "C클래스 5세대", name_en: "C-Class (5th gen, W206)", years: [2021, null],
        phases: [
          { id: "W206.base", years: [2021, null], ko: ["C클래스(5세대)"], en: ["C-Class W206"], lot: [] },
        ],
      },
    ],
  },
  {
    maker: "벤츠", family: "S클래스", family_en: "S-CLASS", names: ["s-class"], short: [],
    generations: [
      {
        code: "W221", alt: [], ordinal: 5, families: ["s-class"],
        name_ko: "S클래스 5세대", name_en: "S-Class (5th gen, W221)", years: [2005, 2013],
        phases: [
          { id: "W221.base", years: [2005, 2013], ko: ["S클래스(5세대)"], en: ["S-Class W221"], lot: [] },
        ],
      },
      {
        code: "W222", alt: [], ordinal: 6, families: ["s-class"],
        name_ko: "S클래스 6세대", name_en: "S-Class (6th gen, W222)", years: [2013, 2020],
        phases: [
          { id: "W222.base", years: [2013, 2020], ko: ["S클래스(6세대)"], en: ["S-Class W222"], lot: ["S클래스(6세대)"] },
        ],
      },
      {
        code: "W223", alt: [], ordinal: 7, families: ["s-class"],
        name_ko: "S클래스 7세대", name_en: "S-Class (7th gen, W223)", years: [2020, null],
        phases: [
          { id: "W223.base", years: [2020, null], ko: ["S클래스(7세대)"], en: ["S-Class W223"], lot: ["S클래스(7세대)"] },
        ],
      },
    ],
  },
  {
    maker: "아우디", family: "A6", family_en: "A6", names: ["a6"], short: ["C7", "C8"],
    generations: [
      {
        code: "C7", alt: [], ordinal: 4, families: ["a6"],
        name_ko: "A6 4세대", name_en: "A6 (4th gen, C7)", years: [2011, 2018],
        phases: [
          { id: "C7.base", years: [2011, 2018], ko: ["A6(4세대)"], en: ["A6 C7"], lot: ["A6(4세대)"] },
        ],
      },
      {
        code: "C8", alt: [], ordinal: 5, families: ["a6"],
        name_ko: "A6 5세대", name_en: "A6 (5th gen, C8)", years: [2018, null],
        phases: [
          { id: "C8.base", years: [2018, null], ko: ["A6(5세대)"], en: ["A6 C8"], lot: ["A6(5세대)"] },
        ],
      },
    ],
  },
  {
    maker: "아우디", family: "A4", family_en: "A4", names: ["a4"], short: ["B8", "B9"],
    generations: [
      {
        code: "B8", alt: [], ordinal: 4, families: ["a4"],
        name_ko: "A4 4세대", name_en: "A4 (4th gen, B8)", years: [2008, 2015],
        phases: [
          { id: "B8.base", years: [2008, 2015], ko: ["A4(4세대)"], en: ["A4 B8"], lot: ["A4(4세대)"] },
        ],
      },
      {
        code: "B9", alt: [], ordinal: 5, families: ["a4"],
        name_ko: "A4 5세대", name_en: "A4 (5th gen, B9)", years: [2015, null],
        phases: [
          { id: "B9.base", years: [2015, null], ko: ["A4(5세대)"], en: ["A4 B9"], lot: ["A4(5세대)"] },
        ],
      },
    ],
  },
];
