/**
 * Species catalogue for the mock BirdNET-Go upstream: a typical Norwegian
 * garden station (south-eastern Norway), plus one amphibian and one
 * non-bird sound class.
 *
 * `months` are relative seasonal weights Jan..Dec (0 = absent).
 * `abundance` is the expected number of detections on a peak-season day.
 */

export type SongProfile = "dawn" | "day" | "night" | "random";

export interface MockSpecies {
  sci: string;
  en: string;
  /** Norwegian Bokmål name, lowercase like BirdNET-Go's dictionary. Omitted for classes without one. */
  nb?: string;
  code: string;
  abundance: number;
  months: number[];
  profile: SongProfile;
  /** Station-local days before "today" of the first-ever detection (default: start of history). */
  firstSeenDaysAgo?: number;
  /** Irregular species: chance (0..1) that the species is present on a given day in season. */
  presence?: number;
  taxonomy?: { class: string; order: string; family: string; familyCommon: string };
  /** Colours for the generated image: back, belly, accent. */
  colors: [string, string, string];
  /** Base song frequency in Hz (synthetic audio and spectrograms). */
  pitch: number;
}

const passerine = (family: string, familyCommon: string) => ({
  class: "Aves",
  order: "Passeriformes",
  family,
  familyCommon,
});

const RESIDENT = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

export const SPECIES: MockSpecies[] = [
  {
    sci: "Parus major", en: "Great Tit", nb: "kjøttmeis", code: "gretit1", abundance: 70,
    months: [0.8, 0.9, 1, 1, 0.9, 0.7, 0.5, 0.5, 0.6, 0.7, 0.8, 0.8], profile: "dawn",
    taxonomy: passerine("Paridae", "Tits, Chickadees, and Titmice"), colors: ["#5b7d3a", "#f2d23c", "#1d1d1d"], pitch: 4200,
  },
  {
    sci: "Cyanistes caeruleus", en: "Eurasian Blue Tit", nb: "blåmeis", code: "eurbtit1", abundance: 50,
    months: [0.8, 0.9, 1, 1, 0.9, 0.7, 0.5, 0.5, 0.6, 0.7, 0.8, 0.8], profile: "dawn",
    taxonomy: passerine("Paridae", "Tits, Chickadees, and Titmice"), colors: ["#3f7fc4", "#f4dc4a", "#ffffff"], pitch: 5600,
  },
  {
    sci: "Periparus ater", en: "Coal Tit", nb: "svartmeis", code: "coatit2", abundance: 18,
    months: [0.7, 0.8, 1, 1, 0.8, 0.6, 0.4, 0.4, 0.6, 0.8, 0.8, 0.7], profile: "dawn",
    taxonomy: passerine("Paridae", "Tits, Chickadees, and Titmice"), colors: ["#6b6f74", "#e8dcc6", "#1d1d1d"], pitch: 6200,
  },
  {
    sci: "Pyrrhula pyrrhula", en: "Eurasian Bullfinch", nb: "dompap", code: "eurbul", abundance: 14,
    months: [1, 1, 0.9, 0.7, 0.5, 0.4, 0.4, 0.4, 0.5, 0.7, 0.9, 1], profile: "day",
    taxonomy: passerine("Fringillidae", "Finches, Euphonias, and Allies"), colors: ["#5f6670", "#e0553f", "#1d1d1d"], pitch: 2400,
  },
  {
    sci: "Turdus merula", en: "Eurasian Blackbird", nb: "svarttrost", code: "eurbla", abundance: 55,
    months: [0.4, 0.5, 0.9, 1, 1, 1, 0.7, 0.4, 0.4, 0.5, 0.4, 0.4], profile: "dawn",
    taxonomy: passerine("Turdidae", "Thrushes and Allies"), colors: ["#1f1f22", "#2a2a2e", "#f2a20c"], pitch: 2200,
  },
  {
    sci: "Erithacus rubecula", en: "European Robin", nb: "rødstrupe", code: "eurrob1", abundance: 45,
    months: [0.05, 0.05, 0.4, 1, 1, 0.9, 0.7, 0.6, 0.8, 0.6, 0.15, 0.05], profile: "dawn",
    taxonomy: passerine("Muscicapidae", "Old World Flycatchers"), colors: ["#7b6a4f", "#e8742c", "#efe6d8"], pitch: 3800,
  },
  {
    sci: "Sitta europaea", en: "Eurasian Nuthatch", nb: "spettmeis", code: "eurnut2", abundance: 16,
    months: [0.8, 0.9, 1, 1, 0.8, 0.6, 0.5, 0.5, 0.6, 0.7, 0.8, 0.8], profile: "day",
    taxonomy: passerine("Sittidae", "Nuthatches"), colors: ["#6f8aa3", "#e4b07a", "#1d1d1d"], pitch: 3300,
  },
  {
    sci: "Dendrocopos major", en: "Great Spotted Woodpecker", nb: "flaggspett", code: "grswoo", abundance: 12,
    months: [0.7, 0.9, 1, 1, 0.9, 0.7, 0.5, 0.5, 0.5, 0.6, 0.7, 0.7], profile: "day",
    taxonomy: { class: "Aves", order: "Piciformes", family: "Picidae", familyCommon: "Woodpeckers" },
    colors: ["#202020", "#f1efe9", "#d1262c"], pitch: 1900,
  },
  {
    sci: "Fringilla coelebs", en: "Common Chaffinch", nb: "bokfink", code: "comcha", abundance: 60,
    months: [0.1, 0.1, 0.5, 1, 1, 1, 0.8, 0.5, 0.5, 0.4, 0.1, 0.1], profile: "dawn",
    taxonomy: passerine("Fringillidae", "Finches, Euphonias, and Allies"), colors: ["#6c7f95", "#c98466", "#ffffff"], pitch: 3600,
  },
  {
    sci: "Carduelis carduelis", en: "European Goldfinch", nb: "stillits", code: "eurgol", abundance: 20,
    months: [0.6, 0.6, 0.8, 1, 1, 0.9, 0.8, 0.8, 0.8, 0.7, 0.6, 0.6], profile: "day",
    taxonomy: passerine("Fringillidae", "Finches, Euphonias, and Allies"), colors: ["#b48d5e", "#f3e9d8", "#cc2a2a"], pitch: 5000,
  },
  {
    sci: "Chloris chloris", en: "European Greenfinch", nb: "grønnfink", code: "eurgre1", abundance: 22,
    months: [0.7, 0.7, 0.8, 1, 1, 0.9, 0.7, 0.6, 0.6, 0.6, 0.7, 0.7], profile: "day",
    taxonomy: passerine("Fringillidae", "Finches, Euphonias, and Allies"), colors: ["#7c9a3c", "#c9d65a", "#f3d03a"], pitch: 3000,
  },
  {
    sci: "Spinus spinus", en: "Eurasian Siskin", nb: "grønnsisik", code: "eursis", abundance: 15,
    months: [0.6, 0.6, 0.9, 1, 0.8, 0.5, 0.4, 0.4, 0.6, 0.8, 0.7, 0.6], profile: "day",
    taxonomy: passerine("Fringillidae", "Finches, Euphonias, and Allies"), colors: ["#7f9a2e", "#e7e35a", "#1d1d1d"], pitch: 5400,
  },
  {
    sci: "Passer domesticus", en: "House Sparrow", nb: "gråspurv", code: "houspa", abundance: 35,
    months: RESIDENT, profile: "day",
    taxonomy: passerine("Passeridae", "Old World Sparrows"), colors: ["#8a6a48", "#cfc6b8", "#4a4a4a"], pitch: 3100,
  },
  {
    sci: "Emberiza citrinella", en: "Yellowhammer", nb: "gulspurv", code: "yellow2", abundance: 12,
    months: [0.3, 0.3, 0.6, 1, 1, 1, 0.8, 0.5, 0.4, 0.3, 0.3, 0.3], profile: "dawn", firstSeenDaysAgo: 20,
    taxonomy: passerine("Emberizidae", "Old World Buntings"), colors: ["#a8803a", "#f2d23a", "#7b5a2a"], pitch: 4600,
  },
  {
    sci: "Pica pica", en: "Eurasian Magpie", nb: "skjære", code: "eurmag1", abundance: 18,
    months: RESIDENT, profile: "day",
    taxonomy: passerine("Corvidae", "Crows, Jays, and Magpies"), colors: ["#141820", "#f4f4f2", "#2c4a7a"], pitch: 1600,
  },
  {
    sci: "Corvus cornix", en: "Hooded Crow", nb: "kråke", code: "hoocro1", abundance: 16,
    months: RESIDENT, profile: "day",
    taxonomy: passerine("Corvidae", "Crows, Jays, and Magpies"), colors: ["#3a3a3c", "#9a9a9e", "#1d1d1d"], pitch: 1200,
  },
  {
    sci: "Garrulus glandarius", en: "Eurasian Jay", nb: "nøtteskrike", code: "eurjay1", abundance: 8,
    months: [0.6, 0.6, 0.7, 0.8, 0.7, 0.6, 0.6, 0.7, 1, 1, 0.8, 0.6], profile: "day",
    taxonomy: passerine("Corvidae", "Crows, Jays, and Magpies"), colors: ["#c4a08a", "#e9d8cc", "#3b74c7"], pitch: 1700,
  },
  {
    sci: "Aegithalos caudatus", en: "Long-tailed Tit", nb: "stjertmeis", code: "lottit1", abundance: 9,
    months: [0.9, 0.9, 0.8, 0.6, 0.4, 0.4, 0.5, 0.6, 0.8, 1, 1, 0.9], profile: "day", presence: 0.6,
    taxonomy: passerine("Aegithalidae", "Long-tailed Tits"), colors: ["#3a3436", "#f0e4e6", "#d79aa8"], pitch: 6500,
  },
  {
    sci: "Troglodytes troglodytes", en: "Eurasian Wren", nb: "gjerdesmett", code: "winwre4", abundance: 25,
    months: [0.2, 0.2, 0.6, 1, 1, 0.9, 0.7, 0.5, 0.5, 0.4, 0.3, 0.2], profile: "dawn",
    taxonomy: passerine("Troglodytidae", "Wrens"), colors: ["#7a5636", "#b48a62", "#4b3420"], pitch: 5900,
  },
  {
    sci: "Prunella modularis", en: "Dunnock", nb: "jernspurv", code: "dunnoc1", abundance: 14,
    months: [0.02, 0.02, 0.3, 1, 1, 0.9, 0.7, 0.5, 0.4, 0.2, 0.05, 0.02], profile: "dawn",
    taxonomy: passerine("Prunellidae", "Accentors"), colors: ["#6e5a48", "#8c8c96", "#3a2e24"], pitch: 5200,
  },
  {
    sci: "Turdus pilaris", en: "Fieldfare", nb: "gråtrost", code: "fieldf", abundance: 20,
    months: [0.4, 0.4, 0.6, 1, 1, 0.9, 0.7, 0.5, 0.5, 0.7, 0.6, 0.4], profile: "day", presence: 0.8,
    taxonomy: passerine("Turdidae", "Thrushes and Allies"), colors: ["#8a6a4a", "#e9d9b8", "#7a8794"], pitch: 2600,
  },
  {
    sci: "Turdus iliacus", en: "Redwing", nb: "rødvingetrost", code: "redwin", abundance: 12,
    months: [0, 0, 0.2, 1, 0.8, 0.4, 0.3, 0.3, 0.6, 1, 0.3, 0], profile: "night", presence: 0.7,
    taxonomy: passerine("Turdidae", "Thrushes and Allies"), colors: ["#7a634c", "#efe6d6", "#c4462e"], pitch: 7200,
  },
  {
    sci: "Bombycilla garrulus", en: "Bohemian Waxwing", nb: "sidensvans", code: "bohwax", abundance: 25,
    months: [1, 0.9, 0.6, 0.2, 0, 0, 0, 0, 0, 0.3, 0.8, 1], profile: "day", presence: 0.5, firstSeenDaysAgo: 3,
    taxonomy: passerine("Bombycillidae", "Waxwings"), colors: ["#b8957a", "#d9c2ae", "#e6c12a"], pitch: 6800,
  },
  {
    sci: "Columba palumbus", en: "Common Wood-Pigeon", nb: "ringdue", code: "cowpig1", abundance: 18,
    months: [0.05, 0.05, 0.5, 1, 1, 1, 0.9, 0.8, 0.7, 0.4, 0.1, 0.05], profile: "dawn",
    taxonomy: { class: "Aves", order: "Columbiformes", family: "Columbidae", familyCommon: "Pigeons and Doves" },
    colors: ["#8a8e9c", "#c9a9ac", "#f2f2f2"], pitch: 650,
  },
  {
    sci: "Phylloscopus trochilus", en: "Willow Warbler", nb: "løvsanger", code: "wlwwar", abundance: 40,
    months: [0, 0, 0, 0.3, 1, 1, 0.8, 0.4, 0.1, 0, 0, 0], profile: "dawn",
    taxonomy: passerine("Phylloscopidae", "Leaf Warblers"), colors: ["#8a9a5a", "#efecc8", "#c9c46a"], pitch: 4800,
  },
  {
    sci: "Sylvia atricapilla", en: "Eurasian Blackcap", nb: "munk", code: "blackc1", abundance: 22,
    months: [0, 0, 0, 0.3, 1, 1, 0.8, 0.5, 0.3, 0, 0, 0], profile: "dawn",
    taxonomy: passerine("Sylviidae", "Sylviid Warblers"), colors: ["#7c7a6e", "#cfcbc0", "#1d1d1d"], pitch: 3400,
  },
  {
    sci: "Ficedula hypoleuca", en: "European Pied Flycatcher", nb: "svarthvit fluesnapper", code: "eupfly1", abundance: 14,
    months: [0, 0, 0, 0, 1, 1, 0.6, 0.2, 0, 0, 0, 0], profile: "dawn",
    taxonomy: passerine("Muscicapidae", "Old World Flycatchers"), colors: ["#1f1f1f", "#f6f6f4", "#2a2a2a"], pitch: 5100,
  },
  {
    sci: "Hirundo rustica", en: "Barn Swallow", nb: "låvesvale", code: "barswa", abundance: 18,
    months: [0, 0, 0, 0, 0.8, 1, 1, 0.8, 0.3, 0, 0, 0], profile: "day",
    taxonomy: passerine("Hirundinidae", "Swallows"), colors: ["#1f3a6a", "#f1e6dc", "#b9452c"], pitch: 4400,
  },
  {
    sci: "Apus apus", en: "Common Swift", nb: "tårnseiler", code: "comswi", abundance: 16,
    months: [0, 0, 0, 0, 0.3, 1, 1, 0.4, 0, 0, 0, 0], profile: "day",
    taxonomy: { class: "Aves", order: "Apodiformes", family: "Apodidae", familyCommon: "Swifts" },
    colors: ["#2f2a28", "#4a4442", "#dddddd"], pitch: 7600,
  },
  {
    sci: "Rana temporaria", en: "European Common Frog", nb: "buttsnutefrosk", code: "", abundance: 25,
    months: [0, 0, 0.2, 1, 0.6, 0.1, 0, 0, 0, 0, 0, 0], profile: "night",
    taxonomy: { class: "Amphibia", order: "Anura", family: "Ranidae", familyCommon: "True Frogs" },
    colors: ["#6f7a3a", "#c9b87a", "#3a3a1a"], pitch: 900,
  },
  {
    // BirdNET sound-event class: no taxonomy tree, no image, no Norwegian dictionary entry.
    sci: "Dog", en: "Dog", code: "", abundance: 3, months: RESIDENT, profile: "random", presence: 0.5,
    colors: ["#8a6a4a", "#c9a77a", "#3a2a1a"], pitch: 700,
  },
];

/**
 * Extra dictionary entries for species that the station has never detected.
 * Lets tests check that the gateway refuses to look up images for species
 * that are only "known" (exist in the dictionary) but were never heard here.
 */
export const DICTIONARY_ONLY: Array<{ sci: string; en: string; nb: string }> = [
  { sci: "Strix aluco", en: "Tawny Owl", nb: "kattugle" },
  { sci: "Bubo bubo", en: "Eurasian Eagle-Owl", nb: "hubro" },
  { sci: "Cuculus canorus", en: "Common Cuckoo", nb: "gjøk" },
  { sci: "Grus grus", en: "Common Crane", nb: "trane" },
  { sci: "Picus viridis", en: "Eurasian Green Woodpecker", nb: "grønnspett" },
];

export const SPECIES_BY_SCI = new Map(SPECIES.map((s) => [s.sci, s]));

/** Station locale is Norwegian: upstream "common_name" fields use the lowercase nb names (English fallback). */
export const stationCommonName = (s: MockSpecies) => s.nb ?? s.en;
