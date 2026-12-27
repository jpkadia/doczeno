import { MEDICAL_SPECIALIZATIONS } from "@/constants/healthcare";

/**
 * Routing vocabulary for the public chatbot.
 *
 * It answers one administrative question: "which departments normally see this
 * complaint?" It never diagnoses. One appointment holds only complaints that its
 * doctor's department sees; the others are handed back so they can be booked
 * with the right doctor.
 */
export function words(input = "") {
  return input.normalize("NFKC").toLowerCase()
    .replace(/[\u093c\u0abc\u0a83\u200c\u200d]/g, "").replace(/\u0901/g, "\u0902")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

// Patients spell romanized Hindi/Gujarati in many ways (bukhar, bukhaar, dant,
// daant). The same folding is applied to the vocabulary and to the message.
const postposition: Record<string, string> = { mein: "me", main: "me", mai: "me", mei: "me", m: "me" };
export function fold(token: string) {
  if (/[\u0a80-\u0aff]/.test(token)) return token.length > 3 ? token.replace(/(?:માં|નો|ની|નું|ને|ના|થી)$/, "") : token;
  if (!/^[a-z]+$/.test(token)) return token;
  return (postposition[token] ?? token)
    .replace(/a{2,}/g, "a").replace(/e{2,}|i{2,}/g, "i").replace(/o{2,}|u{2,}/g, "u").replace(/([a-z])\1+/g, "$1")
    .replace(/chh/g, "ch").replace(/ph/g, "f").replace(/w/g, "v").replace(/z/g, "j");
}
const foldAll = (text: string) => words(text).split(" ").filter(Boolean).map(fold);
const keyOf = (text: string) => foldAll(text).join(" ");

const GP = "General Medicine", CARD = "Cardiology", ICARD = "Interventional Cardiology", CTS = "Cardiothoracic Surgery",
  PCARD = "Pediatric Cardiology", DERM = "Dermatology", DENT = "Dentistry", ENT = "ENT", EYE = "Ophthalmology",
  ENDO = "Endocrinology", NEURO = "Neurology", NSURG = "Neurosurgery", GASTRO = "Gastroenterology",
  SGASTRO = "Surgical Gastroenterology", BARI = "Bariatric & Metabolic Surgery", GYN = "Gynecology", URO = "Urology",
  NEPH = "Nephrology", PULM = "Pulmonology", PSY = "Psychiatry", PED = "Pediatrics", NEO = "Neonatology",
  PSURG = "Pediatric Surgery", ONC = "Oncology", SONC = "Surgical Oncology", RONC = "Radiation Oncology",
  GS = "General Surgery", RHEUM = "Rheumatology", PHYSIO = "Physiotherapy", RAD = "Radiology",
  IRAD = "Interventional Radiology", NUC = "Nuclear Medicine", PATH = "Pathology & Laboratory Medicine",
  ORTHO = "Orthopedics", SPINE = "Spine Surgery", PLAST = "Plastic & Reconstructive Surgery", VASC = "Vascular Surgery",
  PAIN = "Pain Management & Palliative Care", ANES = "Anesthesiology", ICU = "Critical Care Medicine (ICU)",
  EMER = "Emergency Medicine", GERI = "Geriatric Medicine", INF = "Infectious Diseases", HEM = "Clinical Hematology";

// A doctor in the first department may also see the complaints of the others.
// Used when the patient chose that doctor, never to auto-assign one.
const covers: Record<string, string[]> = {
  [GERI]: [GP], [EMER]: [GP, GS], [ICU]: [GP], [PED]: [GP], [NEO]: [PED, GP], [PSURG]: [GS, PED], [PCARD]: [CARD],
  [ICARD]: [CARD], [CTS]: [CARD], [NSURG]: [NEURO], [SPINE]: [ORTHO], [SONC]: [ONC], [RONC]: [ONC], [ONC]: [SONC, RONC],
  [SGASTRO]: [GASTRO, GS], [BARI]: [GS], [IRAD]: [RAD], [NUC]: [RAD], [INF]: [GP],
};

export interface VisitCondition {
  text: string;
  departments: string[];
  /** Set for a procedure: only a doctor whose own service list has one of these names may be booked for it. */
  serviceTitles?: string[];
}
export interface VisitReason {
  notes: string;
  conditions: VisitCondition[];
  /** Main department of the first complaint; empty for a general visit or an unrecognized complaint. */
  department: string;
  /** Free text that the vocabulary and the classifier could not place. The clinic confirms it. */
  unverified?: boolean;
  child?: boolean;
}
export type VisitRequest = {
  reason?: VisitReason;
  department?: string;
  /** The patient asked for this kind of doctor by name ("cardiologist"), not only a body part. */
  specialist?: boolean;
  /** Only the word "child" pointed to Pediatrics. */
  childOnly?: boolean;
  /** Departments for a body part that was named without a known problem ("pet me ajeeb sa"). */
  areas?: string[];
  /** A second kind of doctor asked for next to the reason ("heart checkup aur haddi ka doctor"). */
  otherDoctor?: VisitCondition;
  /** The patient named only things they do NOT have, or a doctor type that cannot match the complaint. */
  unclear?: boolean;
  emergency?: boolean;
  selfHarm?: boolean;
};

type Entry =
  | { kind: "condition"; departments: string[]; titles?: string[] }
  | { kind: "body"; departments: string[] }
  | { kind: "symptom"; departments?: string[] }
  | { kind: "specialty"; department: string }
  | { kind: "general" }
  | { kind: "child" }
  | { kind: "surgery" };
const vocabulary = new Map<string, Entry>();
const specialties = new Map<string, string>();
function add(terms: string, entry: Entry) {
  for (const term of terms.split("|")) if (term.trim()) vocabulary.set(keyOf(term), entry);
}
function specialty(department: string, aliases: string) {
  for (const name of [department, ...aliases.split("|")]) {
    if (!name) continue;
    const forms = /(?:ist|doctor|surgeon|physician|specialist|ian)$/i.test(name) ? [name, name + "s"] : [name];
    for (const form of forms) {
      specialties.set(keyOf(form), department);
      // "physiotherapy" is both a department and what the patient comes for.
      if (!vocabulary.has(keyOf(form))) vocabulary.set(keyOf(form), { kind: "specialty", department });
    }
  }
}
const condition = (departments: string[], terms: string) => add(terms, { kind: "condition", departments });
const body = (departments: string[], terms: string) => add(terms, { kind: "body", departments });
const symptom = (terms: string, departments?: string[]) => add(terms, { kind: "symptom", departments });
function procedure(departments: string[], names: string) {
  const titles = names.split("|").map(words);
  add(names, { kind: "condition", departments, titles });
}

// --- Generic visits and context ---------------------------------------------
add("checkup|check up|routine checkup|regular checkup|general checkup|full body checkup|health checkup|body checkup|follow up|followup|second opinion|report dikhana|report dikhani|report dikhane|report dikhavvo|show report|show reports|show my report|show my reports|reports dikhana|re checkup|review visit|चेकअप|चेक अप|जांच करवानी|रिपोर्ट दिखानी|रिपोर्ट दिखाना|ચેકઅપ|રિપોર્ટ બતાવવો|રિપોર્ટ બતાવવા|फॉलो अप|ફોલો અપ", { kind: "general" });
add("surgery|surgeries|operation|operations|operate|opration|oparation|operesan|sarjari|सर्जरी|ऑपरेशन|आपरेशन|शस्त्रक्रिया|સર્જરી|ઓપરેશન", { kind: "surgery" });
add("child|children|kid|kids|baby|infant|toddler|newborn|bachcha|bachche|bachchi|bacha|bache|bachi|bacche|baccha|bachcho|bachchon|balak|chhokra|navjat|shishu|बच्चा|बच्चे|बच्ची|बच्चों|शिशु|બાળક|બાળકો|બાબો|બેબી", { kind: "child" });

// --- Body areas: combined with a symptom word in any order -------------------
body([CARD, GP, PULM], "chest|chhati|chati|seena|seene|sina|sine|छाती|सीने|सीना|છાતી");
body([CARD], "heart|dil|hriday|दिल|हृदय|હૃદય|દિલ");
body([GASTRO, GP, GS, SGASTRO], "pet|stomach|stomache|abdomen|abdominal|tummy|belly|digestion|pachan|पेट|પેટ");
body([NEURO, GP], "head|sir|sar|sira|matha|mathu|maathu|सिर|सर|माथा|માથું|માથુ|માથા");
body([EYE], "eye|eyes|aankh|aankhe|aankho|aankhon|aankhein|ankh|nazar|vision|आंख|आंखे|आंखें|आंखों|नजर|આંખ|આંખો|નજર");
body([ENT, GP], "ear|ears|kaan|kan|kaano|nose|naak|nak|throat|gala|gale|gla|galu|कान|नाक|गला|गले|કાન|નાક|ગળું|ગળુ|ગળા");
body([DENT], "tooth|teeth|dental|daant|dant|daat|daanto|dadh|gum|gums|masuda|masude|masudo|jaw|jabda|दांत|दांतों|दाढ|मसूडे|मसूडों|દાંત|દાઢ|પેઢા");
body([DENT, ENT], "mouth|munh|muh|jeebh|jibh|tongue|मुंह|जीभ|મોઢા|મોં|જીભ");
body([DERM], "skin|twacha|chamdi|chamadi|chehra|chehre|face|scalp|hair|baal|baalo|nail|nails|nakhun|nakh|त्वचा|चमडी|चेहरे|बाल|बालों|नाखून|ત્વચા|ચામડી|ચહેરા|વાળ|નખ");
body([ORTHO, SPINE, PHYSIO, PAIN, GP], "back|lower back|upper back|kamar|kamer|peeth|pith|vaso|barso|tailbone|कमर|पीठ|કમર|પીઠ|વાંસો");
body([SPINE, ORTHO, NSURG, PHYSIO, PAIN], "spine|spinal|reedh|reedh ki haddi|रीढ|કરોડરજ્જુ");
body([ORTHO, PHYSIO, PAIN, GP], "neck|gardan|gardhan|shoulder|shoulders|kandha|kandhe|khabho|khabha|elbow|kohni|koni|wrist|kalai|finger|fingers|ungli|aangli|hand|hands|haath|hath|arm|arms|leg|legs|pair|pairo|paon|paav|pag|foot|feet|heel|edi|aedi|ankle|takhna|hip|kulha|kulhe|thapo|thigh|jaangh|calf|pindli|muscle|muscles|गर्दन|कंधे|कंधा|कोहनी|कलाई|उंगली|हाथ|पैर|पैरों|एडी|टखने|कूल्हे|ગરદન|ખભા|ખભો|કોણી|આંગળી|હાથ|પગ|એડી");
body([ORTHO, RHEUM, PHYSIO, PAIN, GP], "knee|knees|ghutna|ghutne|ghutno|ghutnon|ghuntan|ghutan|goothan|joint|joints|jod|jodo|jodon|sandha|sandhao|bone|bones|haddi|haddiyo|haddiyon|hadka|घुटना|घुटने|घुटनों|जोड|जोडों|हड्डी|हड्डियों|ઘૂંટણ|ઘુટણ|સાંધા|સાંધો|હાડકા|હાડકાં");
body([NEPH, URO], "kidney|kidneys|gurda|gurde|renal|किडनी|गुर्दे|કિડની");
body([URO, NEPH, GP], "urine|urinary|peshab|pesab|urination|bladder|prostate|पेशाब|मूत्र|પેશાબ");
body([GASTRO, GP, SGASTRO], "liver|jigar|yakrut|intestine|intestines|aant|pancreas|gallbladder|gall bladder|लिवर|लीवर|आंत|લીવર|આંતરડા|આંતરડું");
body([PULM, GP], "lung|lungs|fefde|fefda|phephde|respiratory|फेफडे|फेफडों|ફેફસા|ફેફસાં");
body([GS, GYN, SONC, ONC], "breast|breasts|nipple|stan|स्तन|સ્તન");
body([GYN], "uterus|uterine|womb|bachedani|bachhedani|garbhashay|vagina|vaginal|ovary|ovaries|cervix|cervical os|बच्चेदानी|गर्भाशय|ગર્ભાશય|ગર્ભાશયમાં");
body([URO, DERM], "penis|testicle|testicles|testis|andkosh|private part|private parts|gupt ang");
body([NEURO, NSURG], "brain|dimag|dimaag|nerve|nerves|naso|दिमाग|नस|नसों|મગજ|નસ");
body([VASC, GS], "vein|veins|artery|arteries");
body([GS, GASTRO], "anus|anal|rectum|guda");
body([GP, RHEUM], "body|badan|sharir|shareer|बदन|शरीर|શરીર");

symptom("pain|pains|paining|painful|hurt|hurts|hurting|ache|aches|aching|dard|dardh|dukh|dukhe|dukhta|dukhti|dukhte|dukhra|dukhvo|dukhavo|dukhava|dukhaavo|dukhai|problem|problems|issue|issues|trouble|taklif|takleef|taqleef|takalif|dikkat|pareshani|pareshan|samasya|infection|infected|swelling|swollen|sujan|soojan|sojo|sojan|jalan|burning|irritation|balatra|bartra|balvu|redness|laal|stiff|stiffness|jakdan|akdan|numb|numbness|sunn|discharge|disease|disorder|bimari|beemari|rog|kharab|cramp|cramps|spasm|tightness|heaviness|bhari|bharipan|bhari pan|bhaari|nas khichna|nas khichti|nas khichta|nas khichav|nas khich rahi|watering|blocked|test|treatment|ilaj|ilaaj|therapy|specialist checkup|दर्द|दुख|दुखता|दुखती|दुखते|दुखना|तकलीफ|समस्या|दिक्कत|परेशानी|सूजन|जलन|इन्फेक्शन|संक्रमण|खराब|बीमारी|रोग|इलाज|भारी|દુખાવો|દુખાવા|દુખે|દુખવું|દર્દ|તકલીફ|સમસ્યા|સોજો|બળતરા|ઇન્ફેક્શન|ખરાબ|બીમારી|રોગ|સારવાર");
symptom("itching|itchy|itch|khujli|khujali|kharjwa|khanjval|khanjvad|kharaj|खुजली|खाज|ખંજવાળ|ખંજવાળે", [DERM, GP]);
symptom("weakness|weak|kamjori|kamzori|kamjor|ashakti|कमजोरी|કમજોરી|નબળાઈ|અશક્તિ", [GP]);
symptom("injury|injured|chot|chott|wound|ghav|ghaav|zakhm|jakham|cut|moch|sprain|vagyu|चोट|घाव|मोच|ઈજા|ઘા|મચકોડ", [ORTHO, EMER, GS, GP]);
symptom("lump|lumps|ganth|gaanth|gath|cyst|abscess|boil|foda|phoda|गांठ|फोडा|ગાંઠ|ગૂમડું", [GS, SONC, ONC, GP]);
symptom("bleeding|khoon|khun|blood|lohi|खून|લોહી");

// --- Complaints --------------------------------------------------------------
condition([GP, INF, PED], "fever|high fever|viral|viral fever|viral infection|flu|influenza|bukhar|bukhaar|bukar|bukhaar hai|tav|taav|taav chhe|jwar|body ache|body pain|badan dard|chills|thand lag|kapkapi|बुखार|ज्वर|वायरल|બુખાર|તાવ|વાયરલ");
condition([GP, INF], "dengue|malaria|typhoid|chikungunya|covid|corona|jaundice|piliya|peeliya|kamlo|dog bite|bandar ne kata|monkey bite|billi ne kata|cat bite|vaccination|vaccine|tetanus|kutte ne kata|kutra karadyu|डेंगू|मलेरिया|टाइफाइड|पीलिया|कुत्ते ने काटा|ડેન્ગ્યુ|મેલેરિયા|ટાઇફોઇડ|કમળો");
condition([INF, GP], "hiv|aids|hepatitis|hepatitis b|hepatitis c|sepsis|swine flu|recurrent fever|fever of unknown origin|infection|infectious disease");
condition([PULM, INF, GP], "tuberculosis|tb|t b|टीबी|ટીબી|ક્ષય");
condition([GP, ENT, PULM], "common cold|cold|sardi|sardi khansi|sardi jukam|zukam|zukaam|jukam|jukham|shardi|saradi|cough|coughing|khansi|khaansi|khasi|khashi|udharas|udhras|udharasa|kaf|balgam|phlegm|सर्दी|जुकाम|खांसी|कफ|શરદી|ઉધરસ|ખાંસી|કફ");
condition([GP, NEURO, CARD], "chakkar|chakar|dizziness|dizzy|giddiness|vertigo|faint feeling|चक्कर|ચક્કર");
condition([GP, ENDO, HEM], "fatigue|tiredness|thakan|thakaan|thakavat|low energy|tabiyat kharab|tabiyat thik nahi|tabiyat theek nahi|bimar|beemar|sick|unwell|not feeling well|general weakness|vitamin deficiency|vitamin d|b12|थकान|तबीयत खराब|बीमार|થાક|તબિયત ખરાબ|બીમાર");
condition([CARD, GP], "bp|high bp|low bp|b p|blood pressure|high blood pressure|low blood pressure|hypertension|bp problem|cholesterol|high cholesterol|बीपी|ब्लड प्रेशर|બીપી|બ્લડ પ્રેશર");
condition([CARD, GP], "palpitation|palpitations|dhadkan|dil ki dhadkan|heartbeat|heart beat|fast heartbeat|irregular heartbeat|pulse|ghabrahat|gabhraman|gabhramann|धडकन|घबराहट|ધબકારા|ગભરામણ");
condition([CARD], "chest pain|chest discomfort|angina|heart problem|heart disease|heart checkup|heart failure|cardiac|cardiac problem|cardiac checkup|cardiac follow up|heart valve|valve problem|arrhythmia|blockage|heart blockage|hole in heart|ecg report|echo report|heart attack|हार्ट अटैक|हार्ट|હાર્ટ|હાર્ટ એટેક");
condition([CARD, PULM, GP], "sidi chadhne|sidhi chadhne|seedhi chadhne|sidiya chadhne|sidiyan chadhne|stairs climbing|climbing stairs");
condition([DERM, GP], "rash|rashes|skin rash|skin allergy|allergy|allergies|hives|urticaria|shitpitt|skin infection|fungal|fungal infection|fungus|ringworm|ring worm|daad|dhadhar|dadar|dhadar|scabies|heat rash|ghamori|chakatte|एलर्जी|दाद|चकत्ते|घमौरी|એલર્જી|ધાધર|દાદર|ફોલ્લી");
condition([DERM], "acne|acne treatment|pimple|pimples|pimpal|muhase|muhasa|muhanse|kheel|khil|daane|dane|eczema|white patch|white patches|chehre pe daag|daag|bal khare|bal kharva|excessive sweating|pasina bahut|bahut pasina|chamdi rog|charm rog|psoriasis|vitiligo|safed daag|safed dag|leucoderma|pigmentation|jhaiya|jhaiyan|dark spots|dark circles|melasma|wart|warts|masse|massa|mole|corn|dandruff|rusi|roosi|khodo|hair loss|hair fall|hairfall|baal jhadna|baal jhad|baal jhadte|baal girna|baal gir|baal girte|val khare|vaal kharva|vaal khare|alopecia|ganjapan|skin problem|skin treatment|dry skin|oily skin|sunburn|tanning|wrinkles|skin glow treatment|मुंहासे|मुहांसे|दाने|सफेद दाग|झाइयां|रूसी|बाल झड|बाल झडना|बाल झडते|बाल गिरना|મસા|ખીલ|સફેદ ડાઘ|ખોડો|વાળ ખરે|વાળ ખરવા|વાળ ખરતા");
condition([PLAST, DERM, GS], "scar|jalne ka nishan|scars|burn scar|keloid|scar removal|daag dhabbe");
condition([PLAST], "plastic surgery|cosmetic surgery|gynecomastia|cleft lip|cleft palate|reconstructive surgery|burn contracture");
condition([DENT], "toothache|tooth filling|dental filling|filling|tooth ache|tooth pain|cavity|cavities|dental pain|dental problem|dental checkup|teeth checkup|sensitivity|tooth sensitivity|loose tooth|broken tooth|wisdom tooth|akal daadh|akal dadh|akkal dadh|bad breath|braces|teeth whitening|crooked teeth|pyorrhea|pyria|payria|keeda lagna|daant me kida|daant me keeda|denture|dentures|दांत में कीडा|पायरिया|દાંતમાં સડો|સડો");
condition([ENT, GP], "sore throat|throat infection|tonsil|tonsils|tonsillitis|sinus|sinusitis|gala kharab|gale me kharash|kharash|nose block|blocked nose|naak band|nak bandh|runny nose|naak bahna|nosebleed|nose bleed|naksir|nakseer|awaz baithna|hoarseness|गला खराब|खराश|टॉन्सिल|साइनस|ગળું ખરાબ|કાકડા|સાયનસ");
condition([DENT, ENT, GP], "mouth ulcer|mouth ulcers|chhale|chhala|chale muh me|muh me chhale|chanda|muh me chanda|मुंह के छाले|छाले|ચાંદા");
condition([ENT], "earache|ear infection|hearing loss|hearing problem|kam sunai|sunai nahi|sunai kam|behrapan|deafness|tinnitus|kaan bahna|kaan behna|kaan band|ear wax|snoring|kharate|deviated septum|adenoid|adenoids|कम सुनाई|सुनाई नहीं|बहरापन|ઓછું સંભળાય|સંભળાતું નથી|બહેરાશ");
condition([EYE], "cataract|motiyabind|motiya|motiyo|glaucoma|kala motiya|conjunctivitis|aankh aana|eye flu|red eye|red eyes|blurred vision|blurry vision|dhundhla|dhundla|dhundhlapan|nazar kamjor|weak eyesight|eyesight|spectacles|chashma|chasma|eye checkup|eye test|retina|squint|double vision|low vision|मोतियाबिंद|धुंधला|चश्मा|आंख आना|મોતિયો|ઝાંખું|ચશ્મા");
condition([ENDO, GP], "diabetes|diabetic|sugar|sugar problem|high sugar|low sugar|blood sugar|madhumeh|diabities|diabetis|dayabitis|thyroid|thyroid problem|hypothyroidism|hyperthyroidism|goitre|goiter|hormone|hormones|hormonal|hormonal imbalance|मधुमेह|शुगर|डायबिटीज|थायराइड|થાઇરોઇડ|ડાયાબિટીસ|સુગર|મધુપ્રમેહ");
condition([BARI, ENDO, GP], "obesity|motapa|motaapa|overweight|weight problem|weight gain|weight loss|weight loss treatment|vajan badhna|vajan kam karna|vajan badh|weight badh|weight kam|weight badhna|wajan|vajan|मोटापा|वजन|વજન|જાડાપણું");
condition([BARI], "bariatric|bariatric surgery|weight loss surgery|metabolic surgery");
condition([NEURO, GP], "headache|head ache|migraine|migrane|aadha sir dard|adhashishi|aadhashishi|aadhasisi|sir dard|sar dard|memory loss|yaddasht|bhulne ki|tremor|tremors|kampan|numbness|jhunjhuni|jhanjhanahat|jhanjhanaat|khali chadhvi|tingling|sunnpan|insomnia|nas dabna|nas dab gayi|nas dabi|सिर दर्द|सिरदर्द|माइग्रेन|झुनझुनी|भूलने|માથાનો દુખાવો|માઇગ્રેન|આધાશીશી|ઝણઝણાટી|ખાલી ચઢે");
condition([NEURO], "epilepsy|mirgi|vai|parkinson|parkinsons|alzheimer|alzheimers|dementia|neuropathy|neuro problem|multiple sclerosis|मिर्गी|ખેંચ|વાઈ");
condition([NEURO, PHYSIO], "stroke|paralysis|lakwa|lakva|laqwa|facial palsy|bells palsy|seizure|seizures|fits|convulsions|लकवा|લકવો");
condition([NSURG, NEURO, ONC], "brain tumor|brain tumour|hydrocephalus|brain aneurysm|aneurysm|brain cyst|brain haemorrhage follow up");
condition([SPINE, ORTHO, NSURG, PHYSIO, PAIN], "slip disc|slipped disc|slip disk|slipdisc|disc problem|disc bulge|herniated disc|sciatica|scoliosis|spondylitis|spondylosis|cervical|cervical pain|cervical spondylosis|spinal stenosis|नस दबना|स्लिप डिस्क|सर्वाइकल|સ્લિપ ડિસ્ક|ગાદી|ગાદી ખસી|મણકા");
condition([ORTHO, PHYSIO, PAIN, GP], "nas chadh gayi|nas chadh|nas pe nas|nas khinch|muscle pull|gardan akad|kamar akad|akad gayi");
condition([ORTHO, PHYSIO, PAIN], "fracture|haddi tutna|bone fracture|ligament|ligament tear|acl|meniscus|frozen shoulder|tennis elbow|plaster|plaster removal|sports injury|dislocation|osteoporosis|flat foot|फ्रैक्चर|ફ્રેક્ચર|ફ્રેક્ચરનું");
condition([ORTHO, RHEUM, PHYSIO, PAIN, GP], "arthritis|gathiya|gathia|sandhivat|sandhiva|osteoarthritis|knee pain|joint pain|गठिया|સંધિવા");
condition([RHEUM, ORTHO, GP], "rheumatoid arthritis|rheumatoid|lupus|sle|gout|uric acid|autoimmune|ankylosing spondylitis|vasculitis|यूरिक एसिड|યુરિક એસિડ");
condition([GASTRO, GP], "acidity|acidity problem|gas|gas problem|gastric|gastritis|acid reflux|reflux|heartburn|indigestion|apach|apacho|badhajmi|badhazmi|constipation|kabj|kabz|kabaj|kabziyat|loose motion|loose motions|diarrhea|diarrhoea|dast|jhada|julab|dysentery|vomit|vomiting|vomitting|ulti|ultee|ultiyan|ulati|nausea|ji machalna|ubka|food poisoning|ulcer|stomach ulcer|bloating|afara|pet saaf nahi|pet saf nahi|pet saaf nathi|latrine nahi|motion nahi|potty nahi|no appetite|bhukh nahi|bhook nahi|loss of appetite|एसिडिटी|गैस|कब्ज|दस्त|उल्टी|अपच|भूख नहीं|જી મચલ|એસિડિટી|ગેસ|કબજિયાત|ઝાડા|ઉલટી|ઊલટી|અપચો|ભૂખ નથી");
condition([GASTRO, SGASTRO], "ibs|ibd|crohns|ulcerative colitis|colitis|fatty liver|cirrhosis|hepatology|pancreatitis|फैटी लिवर|ફેટી લીવર");
condition([SGASTRO, GS, GASTRO], "gallstone|gallstones|gall stone|gall stones|gallbladder stone|pitt ki thaili|pit ki pathri|पित्त की पथरी|પિત્તાશયની પથરી");
condition([GS, GASTRO, SGASTRO], "piles|bawasir|bavasir|babasir|haemorrhoids|hemorrhoids|fissure|fistula|bhagandar|harsa|latrine me khoon|tatti me khoon|potty me khoon|stool me khoon|motion me khoon|blood in stool|masa harsa|masas|बवासीर|भगंदर|फिशर|હરસ|મસા હરસ|ભગંદર");
condition([GS, SGASTRO, PSURG], "hernia|appendix|appendicitis|hydrocele|sarangath|lipoma|हर्निया|अपेंडिक्स|સારણગાંઠ|એપેન્ડિક્સ");
condition([URO, NEPH, GS], "pathri|kidney stone|kidney stones|kidney ki pathri|gurde ki pathri|stone|stones|stone problem|urinary stone|पथरी|પથરી");
condition([URO, GP, GYN, NEPH], "uti|urine infection|urinary infection|urine problem|peshab me jalan|bar bar peshab|baar baar peshab|frequent urination|पेशाब में जलन|પેશાબમાં બળતરા");
condition([URO], "prostate problem|enlarged prostate|erectile dysfunction|male infertility|low sperm|sperm count|varicocele|swapnadosh|sexual weakness|mardana kamjori|premature ejaculation|napunsakta|sexual problem|sex problem|gupt rog|यौन रोग|गुप्त रोग|ગુપ્ત રોગ");
condition([NEPH], "kidney failure|kidney disease|renal failure|high creatinine|creatinine|nephrotic|किडनी फेल|કિડની ફેલ");
condition([GYN], "pregnancy|pregnant|garbhwati|garbhvati|garbhavati|pregnancy checkup|prenatal|prenatal checkup|antenatal|anc checkup|sonography in pregnancy|delivery|normal delivery|caesarean|cesarean|c section|period|periods|menses|menstrual|menstruation|mahwari|mahavari|masik|maasik|masik dharm|period problem|period pain|irregular periods|missed period|period nahi|no periods|no period|periods nahi|heavy periods|white discharge|safed pani|safed paani|leucorrhoea|pcos|pcod|menopause|infertility|bachcha nahi ho|baby planning|conceive|ivf|iui|miscarriage|contraception|fibroid|fibroids|endometriosis|ovarian cyst|women problem|ladies problem|गर्भावस्था|गर्भवती|प्रेग्नेंसी|माहवारी|पीरियड|पीरियड्स|मासिक धर्म|सफेद पानी|पीसीओडी|બાંઝપન|ગર્ભાવસ્થા|ગર્ભવતી|પ્રેગ્નન્સી|માસિક|માસિક ધર્મ|સફેદ પાણી|પીસીઓડી");
condition([PULM, GP], "asthma|dama|damma|dam|copd|bronchitis|pneumonia|nimoniya|wheezing|chronic cough|lung infection|sleep apnea|अस्थमा|दमा|निमोनिया|અસ્થમા|દમ|ન્યુમોનિયા");
condition([PSY], "anxiety|depression|depressed|panic attack|panic attacks|stress|tension|tanav|mental health|mental problem|mental stress|bipolar|schizophrenia|ocd|adhd|addiction|nasha|nasha mukti|de addiction|deaddiction|alcohol addiction|udasi|gussa|anger issue|anger issues|neend nahi|no sleep|neend nathi|nind nahi|nind nathi|ungh nathi|sleep problem|sleeping problem|cant sleep|not able to sleep|चिंता|तनाव|डिप्रेशन|नींद नहीं|नशा|ડિપ્રેશન|તણાવ|ઊંઘ નથી|ઊંઘ નથી આવતી|ચિંતા");
condition([PED, GP], "child fever|baby fever|fever in child|bachche ko bukhar|bachche ko khansi|teething|height nahi badh|height nahi|short height|child not eating|child growth|growth problem|bedwetting|बच्चे को बुखार|બાળકને તાવ");
condition([PED], "pediatric checkup|child checkup|baby checkup|child vaccination|pediatric vaccination|baby vaccination|tikakaran|teekakaran|polio|autism|टीकाकरण|રસીકરણ");
condition([NEO, PED], "premature baby|preterm baby|preterm|low birth weight|newborn jaundice|newborn checkup|newborn care|nicu");
condition([PSURG, GS], "undescended testis|child hernia|hypospadias");
condition([PCARD, CARD], "congenital heart disease in children|congenital heart disease|child heart problem|baby heart problem|bachche ke dil me chhed|heart murmur in child");
condition([ONC, SONC, RONC], "cancer|kanser|kancer|canser|cancer treatment|cancer follow up|carcinoma|malignant|malignancy|metastasis|tumor|tumour|tumer|rasoli|rasauli|chemo|chemotherapy|sarcoma|कैंसर|ट्यूमर|रसौली|કેન્સર|કૅન્સર|ટ્યુમર|રસોળી|કીમો");
condition([SONC, ONC, GS], "breast lump");
condition([RONC, ONC], "radiation therapy|radiotherapy|radiation|sikai|cancer ki sikai");
condition([HEM, ONC], "leukemia|leukaemia|blood cancer|lymphoma|myeloma|ब्लड कैंसर|બ્લડ કેન્સર");
condition([HEM, GP], "anemia|anaemia|khoon ki kami|khun ki kami|lohi ni kami|low hemoglobin|low haemoglobin|hemoglobin|haemoglobin|low platelets|platelets|blood disorder|clotting problem|blood clot disorder|एनीमिया|खून की कमी|એનિમિયા|લોહીની ઉણપ|લોહીની કમી");
condition([HEM], "thalassemia|thalassaemia|sickle cell|hemophilia|haemophilia|bone marrow|थैलेसीमिया|થેલેસેમિયા");
condition([VASC, GS], "varicose|varicose vein|varicose veins|dvt|deep vein thrombosis|gangrene|diabetic foot|diabetic foot ulcer|leg ulcer|peripheral artery disease|av fistula|spider veins|carotid|वैरिकोज|વેરિકોઝ");
condition([PAIN, ANES, ORTHO, PHYSIO], "chronic pain|cancer pain|nerve pain|nerve block|palliative care|palliative|epidural|trigeminal neuralgia|fibromyalgia|long term pain|purana dard|पुराना दर्द");
condition([ANES], "anesthesia|anaesthesia|anesthesia checkup|anaesthesia checkup|pre anesthesia checkup|pre anaesthetic checkup|pac checkup|pre operative checkup|preoperative checkup|fitness for surgery|surgery fitness|epidural consultation");
condition([ICU, PULM, GP], "icu follow up|post icu|post icu care|icu recovery|ventilator|critical care consultation|sepsis follow up");
condition([EMER, GP, ORTHO, GS], "minor injury|burn|burns|burn injury|jala hua|first aid|dressing|wound dressing|stitches|tanke|taanke|minor burn|insect bite|bee sting|टांके|પાટો|ટાંકા");
condition([GERI, GP], "old age problem|old age problems|elderly care|elderly checkup|senior citizen checkup|budhape ki|old age weakness|falls in elderly|geriatric care|बुढापे");
condition([PHYSIO, ORTHO], "physical rehabilitation|rehabilitation|physio|physiotherapy|physiotherapy session|post surgery rehab|kasrat|exercise therapy|फिजियोथेरेपी|ફિઝિયોથેરાપી");
condition([IRAD, RAD, VASC], "embolization|fibroid embolization|image guided biopsy|varicose vein laser|drain placement|port insertion|radiofrequency ablation");
condition([NUC, RAD], "pet scan|pet ct|bone scan|thyroid scan|thyroid uptake|radioiodine|radioactive iodine|nuclear scan|dmsa scan|dtpa scan");
condition([PATH, GP], "blood test|blood tests|khoon ki jaanch|khoon ki janch|khoon jaanch|lab test|lab tests|cbc|cbc test|urine test|stool test|thyroid test|sugar test|lipid profile|liver function test|kidney function test|hba1c|blood report|lab report|खून की जांच|ब्लड टेस्ट|બ્લડ ટેસ્ટ|લોહીની તપાસ|લેબ ટેસ્ટ");

// --- Procedures: a doctor whose published list names one is preferred ---------
procedure([DENT], "root canal|root canal treatment|rct");
procedure([DENT], "tooth extraction|dental extraction|teeth removal|tooth removal");
procedure([DENT], "dental implant|dental implants|tooth implant");
procedure([DENT], "teeth cleaning|dental cleaning|scaling");
procedure([DERM], "laser hair removal|laser treatment");
procedure([DERM, PLAST], "hair transplant|hair transplantation");
procedure([DERM], "chemical peel|chemical peels");
procedure([DERM, PLAST], "botox|fillers|dermal fillers");
procedure([PLAST], "rhinoplasty|nose job");
procedure([PLAST], "liposuction");
procedure([PLAST], "tummy tuck");
procedure([PLAST], "breast reduction");
procedure([PLAST], "breast augmentation");
procedure([PLAST], "face lift|facelift");
procedure([BARI], "gastric bypass");
procedure([BARI], "sleeve gastrectomy|gastric sleeve");
procedure([NSURG], "brain surgery|brain operation");
procedure([SPINE, NSURG, ORTHO], "spine surgery|spine operation");
procedure([SGASTRO, GS], "pancreas surgery");
procedure([SGASTRO, GS], "liver surgery");
procedure([SGASTRO], "liver transplant");
procedure([SGASTRO, GS], "colon surgery");
procedure([NEPH, URO], "kidney transplant");
procedure([HEM], "bone marrow transplant");
procedure([GS, URO, PSURG], "circumcision");
procedure([URO], "vasectomy");
procedure([PSURG, GS], "child surgery|birth defect surgery");
procedure([SONC, GS], "cancer surgery|cancer operation|tumor surgery|tumour surgery|tumor removal|tumour removal");
procedure([SONC, GS], "mastectomy");
procedure([SONC, ONC, GS], "biopsy");
procedure([ORTHO], "knee replacement|knee replacement surgery|ghutna replacement|ghutne ka operation");
procedure([ORTHO], "hip replacement|hip replacement surgery");
procedure([ORTHO], "arthroscopy");
procedure([EYE], "cataract surgery|motiyabind ka operation|motiyabind operation");
procedure([EYE], "lasik|lasik surgery");
procedure([NEPH], "dialysis|hemodialysis|haemodialysis|डायलिसिस|ડાયાલિસિસ");
procedure([CARD], "ecg|electrocardiogram|ekg");
procedure([CARD], "echo|echocardiography|2d echo|echo test");
procedure([CARD], "tmt|treadmill test|stress test");
procedure([ICARD, CARD], "angioplasty|coronary angioplasty|stent|heart stent");
procedure([ICARD, CARD], "angiography|coronary angiography|angiogram");
procedure([CARD, ICARD], "pacemaker|pacemaker implantation");
procedure([CTS], "bypass|bypass surgery|heart bypass|cabg|open heart surgery|heart surgery|heart valve surgery|valve replacement|lung surgery|thoracic surgery|heart operation|heart ka operation|dil ka operation");
procedure([GS, SGASTRO], "hernia surgery|hernia repair|hernia operation");
procedure([GASTRO], "endoscopy|एंडोस्कोपी|એન્ડોસ્કોપી");
procedure([GASTRO], "colonoscopy");
procedure([RAD, NUC], "mri|mri scan|एमआरआई|એમઆરઆઈ");
procedure([RAD, NUC], "ct scan|cat scan|सीटी स्कैन|સીટી સ્કેન");
procedure([RAD], "x ray|xray|एक्स रे|એક્સ રે");
procedure([RAD, GYN], "ultrasound|sonography|usg|सोनोग्राफी|સોનોગ્રાફી");
procedure([RAD], "mammography|mammogram");

// --- Department names --------------------------------------------------------
for (const title of MEDICAL_SPECIALIZATIONS) specialty(title, "");
specialty(CARD, "cardiologist|heart specialist|heart doctor|cardio|हृदय रोग विशेषज्ञ|હૃદય રોગ નિષ્ણાત");
specialty(ICARD, "interventional cardiologist");
specialty(CTS, "cardiothoracic surgeon|cardiac surgeon|heart surgeon|thoracic surgeon|ctvs|cardiac surgery");
specialty(DERM, "dermatology & venereology|dermatologist|skin specialist|skin doctor|derma|cosmetologist|त्वचा विशेषज्ञ|ચામડીના ડોક્ટર");
specialty(GP, "general medicine (internal medicine)|general physician|general practitioner|family medicine|family physician|family doctor|internal medicine|physician|general doctor|gp|md medicine|mbbs|general practice|consultant physician|जनरल फिजिशियन|જનરલ ફિઝિશિયન");
specialty(ORTHO, "orthopedics & joint replacement|orthopaedics|orthopedic|orthopaedic|orthopaedic surgeon|orthopedic surgeon|orthopedist|orthopaedist|ortho|bone specialist|bone doctor|joint replacement surgeon|हड्डी रोग विशेषज्ञ|હાડકાના ડોક્ટર");
specialty(DENT, "dentistry & maxillofacial surgery|dentist|dental surgeon|dental surgery|dental clinic|orthodontist|orthodontics|endodontist|maxillofacial surgeon|दंत चिकित्सक|दंत रोग विशेषज्ञ|દાંતના ડોક્ટર");
specialty(ENT, "ent (otolaryngology)|otolaryngologist|otolaryngology|ent specialist|ent surgeon|ear nose throat|kaan naak gala");
specialty(EYE, "eye doctor|ophthalmologist|eye specialist|eye surgeon|नेत्र रोग विशेषज्ञ|આંખના ડોક્ટર");
specialty(ENDO, "endocrinology & diabetology|endocrinologist|diabetologist|diabetology|sugar specialist|diabetes specialist");
specialty(NEURO, "neurologist|neuro|neuro physician|neurophysician");
specialty(NSURG, "neurosurgeon|neuro surgeon|neuro surgery|brain surgeon");
specialty(GASTRO, "gastroenterology & hepatology|gastroenterologist|gastro|hepatologist");
specialty(SGASTRO, "gi surgeon|gastro surgeon|surgical gastroenterologist|gi surgery");
specialty(GYN, "gynecology & obstetrics|gynaecology|gynaecologist|gynecologist|obstetrics|obstetrician|gynec|gynae|obgyn|stri rog|स्त्री रोग|સ્ત્રી રોગ");
specialty(URO, "urologist|urology & andrology|andrologist");
specialty(NEPH, "nephrologist|kidney specialist");
specialty(PULM, "pulmonology & respiratory medicine|pulmonologist|respiratory medicine|chest physician|lung specialist|chest specialist");
specialty(PSY, "psychiatry & behavioral sciences|psychiatrist|psychologist|mental health specialist");
specialty(PED, "pediatrics & neonatology|pediatrician|paediatrician|paediatrics|pediatric|child specialist|child doctor|baby doctor|बाल रोग विशेषज्ञ|બાળકોના ડોક્ટર");
specialty(PCARD, "pediatric cardiologist|paediatric cardiologist|child heart specialist");
specialty(PSURG, "pediatric surgeon|paediatric surgeon|paediatric surgery");
specialty(NEO, "neonatologist|newborn specialist");
specialty(ONC, "medical oncology|oncologist|medical oncologist|cancer specialist|cancer doctor");
specialty(SONC, "surgical oncologist|onco surgeon|oncosurgeon|cancer surgeon|onco surgery");
specialty(RONC, "radiation oncologist");
specialty(GS, "general surgeon|surgeon|laparoscopic surgeon|laparoscopic surgery");
specialty(RHEUM, "rheumatology & clinical immunology|rheumatologist");
specialty(PHYSIO, "physical medicine & rehabilitation (physiotherapy)|physiotherapist|physio doctor");
specialty(RAD, "radiology & imaging|radiologist");
specialty(IRAD, "interventional radiologist");
specialty(PATH, "pathologist|pathology|pathology lab");
specialty(PLAST, "plastic surgeon|cosmetic surgeon");
specialty(VASC, "vascular surgeon|vascular specialist");
specialty(SPINE, "spine surgeon|spine specialist");
specialty(PAIN, "pain specialist|pain management|pain clinic");
specialty(ANES, "anesthetist|anaesthetist|anesthesiologist|anaesthesiologist|anaesthesiology");
specialty(ICU, "intensivist|critical care|critical care specialist");
specialty(EMER, "emergency physician");
specialty(GERI, "geriatrician|geriatrics|old age specialist");
specialty(INF, "infectious disease specialist");
specialty(HEM, "hematologist|haematologist|hematology|haematology|blood specialist");
specialty(BARI, "bariatric surgeon|obesity specialist");
export const DEPARTMENTS = [...new Set([...specialties.values()])];

const longest = Math.max(...[...vocabulary.keys()].map(k => k.split(" ").length));

export function departmentOf(specialization?: string): string | undefined {
  const tokens = foldAll(specialization || "");
  const exact = specialties.get(tokens.join(" "));
  if (exact) return exact;
  // "Consultant Dermatologist", "Dentist and Implantologist"
  for (let size = Math.min(longest, tokens.length - 1); size; size--) {
    for (let i = 0; i + size <= tokens.length; i++) {
      const found = specialties.get(tokens.slice(i, i + size).join(" "));
      if (found) return found;
    }
  }
  return undefined;
}

/** True when a doctor of this specialization belongs in a directory search for the department. */
export function servesDepartment(specialization: string | undefined, department: string) {
  const own = departmentOf(specialization);
  return !!own && (own === department || !!covers[own]?.includes(department));
}

// --- Emergencies -------------------------------------------------------------
const chest = "(?:chest|seena|seene|sine|sina|chhati|chati|chaati)";
const intense = "(?:severe|acute|sudden|crushing|unbearable|bahut|bohot|bahot|tez|tej|tezz|zor|jor|khub|asahya|asahniya|intense|extreme|zyada|jyada)";
const breath = "(?:saans|sans|saas|swas|shwas|shvas|svas)";
const selfHarm = /\b(?:suicid\w*|kill (?:my ?self|me)|end my life|want to die|wanna die|(?:hurt|harm) my ?self|marna (?:chah\w*|hai)|mar jana (?:chah\w*|hai)|mar jaana (?:chah\w*|hai)|aatmahatya|atmahatya|aatma hatya|khudkushi|khudkhushi|jee?na nahi(?:n)? chah\w*|jaan (?:de|dena) (?:du|dunga|dungi|chah\w*)|marvu (?:che|chhe)|mari javu (?:che|chhe)|jivvu nathi)\b|आत्महत्या|खुदकुशी|मरना चाह|मर जाना चाह|जीना नहीं चाह|આત્મહત્યા|મરી જવું|મરવું છે|જીવવું નથી/;
const alwaysUrgent = [
  new RegExp(`\\b${intense}(?: \\w+){0,2} ${chest}(?: \\w+){0,2} (?:pain|dard|dukh\\w*)\\b`),
  new RegExp(`\\b${chest}(?: \\w+){0,2} ${intense}(?: \\w+){0,2} (?:pain|dard|dukh\\w*)\\b`),
  new RegExp(`\\b${chest}(?: \\w+){0,2} (?:pain|dard|dukh\\w*)\\b.*\\b(?:now|sweat\\w*|pasina|paseena|pasino|left arm|baye hath|baaye haath|jaw|breath\\w*|${breath}|unbearable|very bad)\\b`),
  new RegExp(`\\b(?:sweat\\w*|pasina|paseena|breath\\w*|${breath})\\b.*\\b${chest}(?: \\w+){0,2} (?:pain|dard|dukh\\w*)\\b`),
  /\b(?:breathless\w*|gasping|choking|suffocat\w*)\b|\bshort(?:ness)? of breath\b|\b(?:can ?not|cant|can t|unable to|not able to|difficulty|trouble|problem|hard|struggling)(?: (?:in|to|with))? breath\w*|\bbreathing (?:is )?(?:problem|difficult\w*|issue|trouble|hard)\b/,
  new RegExp(`\\b${breath}\\b(?: \\w+){0,3} (?:nahi|nahin|nathi|taklif|takleef|dikkat|problem|pareshani|phool\\w*|phul\\w*|ful\\w*|fool\\w*|ruk\\w*|atak\\w*|ghut\\w*|chadh\\w*|chad\\w*|rundha\\w*)\\b`),
  /\b(?:dam|dum|gala) ghut\w*|\basthma attack\b/,
  /(?:सांस|साँस|श्वास).{0,25}(?:नहीं|तकलीफ|दिक्कत|परेशानी|फूल|रुक|अटक|घुट)|दम घुट|શ્વાસ.{0,25}(?:નથી|તકલીફ|મુશ્કેલ|ચઢ|ચડ|રૂંધ|અટક)|દમ ઘૂંટ/,
  /(?:सीने|छाती) (?:में|मे) (?:बहुत |अचानक )*(?:तेज|बहुत|असहनीय)(?: \S+)? ?दर्द|(?:तेज|अचानक) (?:सीने|छाती) (?:में|मे) दर्द|છાતીમાં (?:ખૂબ |બહુ |અચાનક |સખત )*(?:તીવ્ર|ખૂબ|સખત|બહુ|અસહ્ય)(?: \S+)? ?(?:દુખાવો|દર્દ)/,
  /\b(?:unconscious\w*|behosh\w*|bebhan|faint(?:ed|ing)|collapsed|not responding|unresponsive|hosh nahi|hosh nahin)\b|बेहोश|होश नहीं|બેભાન|બેહોશ/,
  /\b(?:poison|zeher|zehar|zahar|jaher|jehar|jahar|overdose|over dose)\b|\b(?:swallowed|drank|kha li\w*|pi li\w*|pee li\w*)\b.*\b(?:acid|pesticide|phenyl|battery|bleach|sleeping pills|neend ki goli\w*)\b|\b(?:acid|pesticide|phenyl|phenol|sleeping pills|neend ki goli\w*)\b.*\b(?:kha li\w*|pi li\w*|pee li\w*)\b|जहर|जहरीला|ઝેર/,
  /\b(?:snake|saap|saanp|sanp|naag|scorpion|bichhu|bichoo|vichhi)\b.*\b(?:bit\w*|kat\w*|kaat\w*|das\w*|dans\w*|karad\w*|stung|sting)\b|\bsnakebite\b|(?:सांप|बिच्छू).*(?:काट|डस|डंक)|(?:સાપ|વીંછી).*(?:કરડ|ડંખ)/,
  /\belectric shock\b|\bcurrent lag\w*|\bbijli ka jhatka\b|\bdrown\w*|करंट लग|કરંટ લાગ/,
  /\b(?:face|muh|munh|muhn|chehra)\b(?: \w+){0,3} (?:droop\w*|tedha|teda|tedhaa|latak\w*)\b|\b(?:one|ek|left|right) side\b(?: \w+){0,4} (?:numb\w*|paraly\w*|not moving|kaam nahi)\b|\bek taraf\b(?: \w+){0,5} (?:kaam nahi|sunn|sun)\b|\bslurred speech\b|\bsudden(?:ly)? (?:not able|unable) to (?:speak|see|walk)\b|\bbol nahi pa\b|मुंह टेढा|चेहरा टेढा|મોઢું વાંકું|મોં વાંકું/,
  /\bhead injury\b|\b(?:sir|sar|matha) (?:phat|fat|foot)\w*|\b(?:sir|sar|matha) (?:me|mein|main|par|pe|ma) (?:gambhir |bahut )?(?:chot|vagyu)\b|सिर (?:में|पर) चोट|માથામાં (?:ઈજા|વાગ્યું)/,
  /\b(?:pregnan\w*|garbhwati|garbhvati)\b.*\b(?:bleeding|khoon|khun)\b|\bwater (?:broke|bag broke)\b|\blabou?r pains?\b/,
  /\b(?:vomiting|coughing|throwing up) (?:up )?blood\b|\bblood (?:in )?(?:vomit\w*)\b|\b(?:khoon|khun|lohi) (?:ki|ni) (?:ulti|ultiyan|khansi)\b|खून की उल्टी|લોહીની ઉલટી/,
  /\b(?:chal|walk) nahi (?:pa|sak)\b|\bcan ?not walk after\b/,
];
const bleeding = /\b(?:heavy|severe|profuse|continuous|continuously|non ?stop|uncontrolled|lot of|too much|bahut|bohot) (?:bleeding|khoon|khun|blood|lohi)\b|\bbleeding (?:heavily|a lot|badly|(?:is )?not stopping|wont stop|nahi ruk\w*)|\b(?:khoon|khun|lohi)\b(?: \w+){0,3} (?:beh|bah|behe|bahe|vahe|vehe|nikal|nikle|nikli|ruk|band|atak\w*)\b|(?:खून|रक्त).{0,20}(?:बह|निकल|रुक नहीं|नहीं रुक)|લોહી.{0,20}(?:વહ|નીકળ|બંધ નથી)/;
const minorBleeding = /\b(?:gum|gums|masud\w*|brush|daant|dant|tooth|piles|bawasir|fissure|latrine|potty|toilet|stool|motion|period\w*|test|report|acne|pimple\w*)\b|मसूड|दांत|बवासीर|मल |પેઢા|દાંત|હરસ|ઝાડા/;
// Urgent when it is happening now, but patients also book follow-ups for these.
const urgentIfNew = /\b(?:heart attack|stroke|seizures?|fits|convulsions?|paralysis|paralysed|paralyzed|lakwa|lakva|laqwa|fractures?|accident|(?<!\b(?:kuch|kuchh|baal|bal|daant|dant|hair|bp|sugar|vajan|wajan|weight|kachra) )gir (?:gaya|gaye|gayi|gya|gyi)|padi (?:gayo|gaya|gayi)|fell (?:down|from|off)|haddi (?:toot|tut|tuti|tooti)\w*|jal (?:gaya|gaye|gayi)|dazi (?:gayo|gaya|gayi)|deep cut|daura (?:pad|par|aa)\w*)\b|हार्ट अटैक|लकवा|दौरा पड|एक्सीडेंट|दुर्घटना|फ्रैक्चर|गिर गए|गिर गया|गिर गई|हड्डी टूट|जल गया|હાર્ટ એટેક|લકવો|અકસ્માત|ફ્રેક્ચર|પડી ગય|હાડકું તૂટ|દાઝી/;
const inThePast = /\b(?:old|purana|purani|purane|junu|juna|juni|follow ?ups?|last (?:year|month|week)|past|previous(?:ly)?|history|ago|pehle|pahle|pahele|pahela|earlier|check ?up|plaster|recover\w*|rehab\w*|physio\w*|had|after|baad|pachhi|pachi|insurance|claim|policy|risk|prevent\w*|screening|second opinion|report|reports|consultation|epilepsy|mirgi)\b|पुराना|पुरानी|पहले|फॉलो|जूનું|જૂના|પહેલા|પહેલાં|ફોલો/;
const happeningNow = /\b(?:just now|right now|just happened|is having|abhi abhi|abhi (?:hua|hui|aaya|aya|gir|pad)\w*|aa raha|aa rahe|aa rahi|ho raha|pad raha|pad rahe|hamna j|hamnaj|emergency)\b|अभी अभी|आ रहा|पड रहा|હમણાં જ/;
const onExertion = /\b(?:sidi|sidiya|sidiyan|sidhi|seedhi|seedhiya|stairs?|exercise|daudne|running|chadhne|chadhte)\b|सीढ|સીડી|દાદર ચ/;
const breathOnly = new RegExp(`\\b${breath}\\b|\\bbreath|सांस|श्वास|શ્વાસ`);

export function emergencyKind(input: string): "SELF_HARM" | "URGENT" | null {
  const text = words(input);
  if (selfHarm.test(text)) return "SELF_HARM";
  const hits = alwaysUrgent.filter(pattern => pattern.test(text));
  // Breathlessness only while climbing stairs is an ordinary cardiology or chest visit.
  if (hits.length && !(hits.length === 1 && onExertion.test(text) && breathOnly.test(text) && !/\b(?:nahi|cannot|cant|unable)\b/.test(text))) return "URGENT";
  if (bleeding.test(text) && !minorBleeding.test(text)) return "URGENT";
  if (urgentIfNew.test(text) && (!inThePast.test(text) || happeningNow.test(text))) return "URGENT";
  return null;
}

// --- Matching ----------------------------------------------------------------
const glue = new Set(foldAll(
  "me ma ka ki ke ko na ni nu ne hai he h hain che chhe ho raha rahi rahe raho rahyu rahta rahti hota hoti hua hui hu bahut bohot bahot khub khoob boh thoda thodi thodu thodo halka halki tez tej tejj jyada zyada severe mild constant chronic little slight lot of in on at my the a an is has having have been from since se bhi side left right lower upper both mere mera meri mujhe muje mane mara mari maru roz roj daily kabhi always continuous continuously very too bit around near paas some am are his her wali wala wale andar bahar par pe upar niche kar karta karti karata lag lagta lagti jaisa जैसे में मे का की के को है हैं हो रहा रही रहे बहुत तेज हल्का थोडा मेरे मेरा मेरी मुझे से भी पर છે ખૂબ બહુ મને મારા મારી મારું થાય થયો થઈ રહ્યો રહી થોડો પર ઉપર નીચે"));
const vagueSymptoms = new Set(foldAll("problem problems issue issues trouble taklif takleef taqleef takalif dikkat pareshani pareshan samasya तकलीफ समस्या दिक्कत परेशानी તકલીફ સમસ્યા"));
const doctorWords = new Set(foldAll("doctor doctors specialist डॉक्टर ડૉક્ટર ડોક્ટર"));
const joiners = new Set(foldAll("and aur ane or ya & और અને તથા plus"));
const before = new Set(foldAll("no not without never bina dont"));
const between = new Set(foldAll("have any a an the having"));
const denied = new Set(foldAll("nahi nahin nai nathi नहीं नही નથી"));
const deniedEnd = new Set(foldAll("hai he h hain tha thi the che chhe hato hati hu है हैं था થી છે હતો"));

const surgeryLinks = new Set(foldAll("for of ke liye mate after post"));
const consultWords = new Set(foldAll("consultation consult consulting paramarsh salah advice discuss परामर्श सलाह સલાહ"));
/** Departments that operate. A physician who treats a problem is not booked for its surgery. */
const surgical = new Set([GS, ORTHO, SPINE, NSURG, CTS, ICARD, SGASTRO, BARI, SONC, PLAST, VASC, URO, GYN, ENT, EYE, DENT, PSURG]);

type Item = { entry: Entry; from: number; to: number };
type Found = { from: number; to: number; condition?: VisitCondition; general?: boolean };

export function visitRequest(input: string): VisitRequest {
  const urgent = emergencyKind(input);
  return urgent ? { emergency: true, selfHarm: urgent === "SELF_HARM" } : parseRequest(input);
}

function parseRequest(input: string): VisitRequest {
  const raw = words(input
    .replace(/(?:^|\s)@[\w-]+/g, " ")
    // Labeled patient names never count as complaints ("name Nisha Gala").
    .replace(/\b(?:patient\s+)?(?:name|naam|nam)\b\s*[:=-]?\s*[^,;\n\d]+?(?=[,;\n\d]|\b(?:age|reason|problem|for|has|with|phone|mobile)\b|$)/gi, " ")
  ).split(" ").filter(Boolean);
  const tokens = raw.map(fold);
  const items: Item[] = [];
  const at = new Map<number, Item>();
  // Longest phrase wins at each position ("kidney stone" before "kidney").
  for (let i = 0; i < tokens.length;) {
    let size = Math.min(longest, tokens.length - i);
    for (; size; size--) {
      const entry = vocabulary.get(tokens.slice(i, i + size).join(" "));
      if (!entry) continue;
      const item = { entry, from: i, to: i + size - 1 };
      items.push(item);
      for (let j = i; j < i + size; j++) at.set(j, item);
      break;
    }
    i += size || 1;
  }

  const phrase = (from: number, to: number) => raw.slice(from, to + 1).join(" ").replace(/ (?:hai|hain|he|che|chhe|है|हैं|છે)(?= |$)/g, "");
  const found: Found[] = [];
  const used = new Set<Item>();
  const step = (index: number, direction: 1 | -1) => {
    // The nearest body area connected to this symptom only by small words.
    for (let i = index + direction, gap = 0; i >= 0 && i < tokens.length && gap <= 4; i += direction) {
      const item = at.get(i);
      if (item?.entry.kind === "body") return item;
      if (item && item.entry.kind !== "symptom" && item.entry.kind !== "child") return undefined;
      if (!item && !glue.has(tokens[i]!)) return undefined;
      gap++;
    }
    return undefined;
  };
  // "dikkat hai, pet me dard": the body part belongs to the exact symptom after it, not to the word "problem".
  const areaAhead = ({ from, to }: Item) => {
    const area = step(to, 1);
    return area && from === to && vagueSymptoms.has(tokens[from]!)
      && items.some(i => i.entry.kind === "symptom" && i.from > area.to && !vagueSymptoms.has(tokens[i.from]!) && step(i.from, -1) === area) ? undefined : area;
  };
  for (const item of items) {
    const { entry, from, to } = item;
    if (entry.kind === "condition") {
      found.push({ from, to, condition: { text: phrase(from, to), departments: entry.departments, serviceTitles: entry.titles } });
    } else if (entry.kind === "general") {
      const area = step(from, -1);
      if (area && !used.has(area)) {
        used.add(area);
        found.push({ from: area.from, to, condition: { text: phrase(area.from, to), departments: (area.entry as { departments: string[] }).departments } });
      } else found.push({ from, to, general: true });
    } else if (entry.kind === "symptom") {
      const area = step(from, -1) ?? areaAhead(item);
      if (!area) {
        if (entry.departments) found.push({ from, to, condition: { text: phrase(from, to), departments: entry.departments } });
        continue;
      }
      const areas = [area];
      // "ear and throat pain", "haath pair me dard"
      for (let next = area.from - 1; next >= 0;) {
        const other = at.get(next) ?? (joiners.has(tokens[next]!) ? at.get(next - 1) : undefined);
        if (other?.entry.kind !== "body") break;
        // "sir pet me dard hai" addresses the clinic as "sir"; it is not a headache.
        if (other.to === 0 && raw[0] === "sir" && !joiners.has(tokens[next]!)) break;
        areas.push(other);
        next = other.from - 1;
      }
      for (const one of areas) {
        if (used.has(one)) continue;
        used.add(one);
        const [start, end] = one === area ? [Math.min(one.from, from), Math.max(one.to, to)] : [one.from, one.to];
        const departments = [...new Set([...(one.entry as { departments: string[] }).departments, ...(entry.departments || [])])];
        const text = one === area ? phrase(start, end) : phrase(one.from, one.to) + " " + phrase(from, to);
        found.push({ from: start, to: end, condition: { text, departments } });
      }
    }
  }

  // "rash surgery", "hernia ka operation" and "surgery for knee" stay one reason; the word surgery is never dropped.
  const linked = (from: number, to: number) => to - from <= 4 && tokens.slice(from, to).every(t => glue.has(t) || surgeryLinks.has(t));
  for (const { entry, from, to } of items) {
    if (entry.kind !== "surgery") continue;
    const area = step(from, -1) ?? items.find(i => i.entry.kind === "body" && i.from > to && linked(to + 1, i.from));
    if (area && !used.has(area)) {
      used.add(area);
      found.push({ from: area.from, to: area.to, condition: { text: phrase(area.from, area.to), departments: (area.entry as { departments: string[] }).departments } });
    }
    const left = found.find(f => f.to < from && linked(f.to + 1, from));
    const right = left ? undefined : found.find(f => f.from > to && linked(to + 1, f.from));
    const subject = left ?? right;
    if (subject?.condition) {
      const base = subject.condition;
      const name = left ? phrase(left.from, to) : base.text + " " + phrase(from, to);
      const known = vocabulary.get(keyOf(base.text + " surgery"));
      const operating = base.departments.filter(d => surgical.has(d));
      subject.condition = known?.kind === "condition" && known.titles
        ? { text: name, departments: known.departments, serviceTitles: known.titles }
        : { text: name, departments: operating.length ? operating : base.departments, serviceTitles: base.serviceTitles ?? [...new Set([words(base.text) + " surgery", words(name)])] };
    }
    if (subject) [subject.from, subject.to] = [Math.min(subject.from, from), Math.max(subject.to, to)];
    else if (!found.some(f => f.general)) found.push({ from, to, condition: { text: phrase(from, to), departments: [...surgical] } });
    // "my surgery is over, need a checkup"
    else found.push({ from, to, general: true });
  }

  const isDenied = ({ from, to }: Found) => {
    let i = from - 1;
    while (i >= 0 && between.has(tokens[i]!) && from - i <= 3) i--;
    if (i >= 0 && (before.has(tokens[i]!) || (tokens[i] === "t" && /^(?:don|doesn|didn|isn|haven)$/.test(tokens[i - 1] || "")))) return true;
    let j = to + 1;
    while (j < tokens.length && /^(?:ka|ki|ke|ko|bhi|to|problem)$/.test(tokens[j]!)) j++;
    // "bukhar nahi hai" denies the fever; "bukhar nahi ja raha" does not.
    return denied.has(tokens[j]!) && (j + 1 >= tokens.length || deniedEnd.has(tokens[j + 1]!) || !!at.get(j + 1) || joiners.has(tokens[j + 1]!));
  };
  const kept = found.sort((a, b) => a.from - b.from).filter(f => !isDenied(f));
  const child = items.some(i => i.entry.kind === "child");
  const named = items.map(i => i.entry).filter((e): e is Extract<Entry, { kind: "specialty" }> => e.kind === "specialty").map(e => e.department);
  const area = items.find(i => i.entry.kind === "body" && !used.has(i));
  const department = named[0]
    ?? (kept.length ? undefined : (area?.entry as { departments: string[] } | undefined)?.departments[0])
    ?? (child && !kept.length ? PED : undefined);

  const specialist = named.length > 0;
  if (found.length && !kept.length) return { department, specialist, unclear: true };
  if (!kept.length) return { department, specialist, childOnly: !specialist && !area && child,
    areas: (area?.entry as { departments: string[] } | undefined)?.departments };
  const conditions: VisitCondition[] = [];
  let general = kept.filter(f => f.general).map(f => phrase(f.from, f.to));
  // One general visit keeps one text, so it reads the same when it is rebuilt from the draft.
  if (general.length > 1) general = [[...new Set(general)].join(" ")];
  // "root canal consultation" or "knee replacement follow up" is a visit about the procedure, not the procedure itself.
  const talk = general.join(" ") || (tokens.some(token => consultWords.has(token)) ? "consultation" : "");
  if (talk && kept.some(f => f.condition?.serviceTitles)) general = [];
  for (const { condition } of kept) {
    if (!condition || conditions.some(c => c.text === condition.text)) continue;
    conditions.push(talk && condition.serviceTitles ? { text: condition.text + " " + talk, departments: condition.departments } : condition);
  }
  const reason = buildReason(conditions, general, child);
  // "book a cardiologist for fever": the patient must settle the conflict.
  if (named.length && conditions.length && !named.some(d => conditions.some(c => rank(d, c) !== null))) return { department, specialist, unclear: true };
  const besides = items.find(i => i.entry.kind === "body" && !used.has(i)
    && (doctorWords.has(tokens[i.to + 1]!) || (glue.has(tokens[i.to + 1]!) && doctorWords.has(tokens[i.to + 2]!))));
  const otherDoctor = besides && tokens.some(token => joiners.has(token))
    ? { text: phrase(besides.from, besides.to), departments: (besides.entry as { departments: string[] }).departments } : undefined;
  return { department: named[0], specialist, reason, otherDoctor };
}

function buildReason(conditions: VisitCondition[], general: string[] = [], child = false): VisitReason {
  return {
    notes: [...new Set([...conditions.map(c => c.text), ...general])].join(", ").slice(0, 240),
    conditions, child, department: conditions[0]?.departments[0] ?? "",
  };
}

/** A complaint outside the vocabulary. `departments` comes from the classifier and may be empty. */
export function freeTextReason(text: string, departments: string[] = []): VisitReason | undefined {
  const notes = text.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!/\p{L}{2}/u.test(notes)) return undefined;
  const known = departments.filter(d => DEPARTMENTS.includes(d));
  return { ...buildReason(known.length ? [{ text: notes, departments: known }] : []), notes, unverified: !known.length };
}

/** Rebuilds the reason kept on a draft. The result is the same for display, routing and the final write. */
export function storedReason(notes?: string, departments?: string[]): VisitReason | undefined {
  if (!notes?.trim() || emergencyKind(notes)) return undefined;
  if (departments) return freeTextReason(notes, departments);
  const conditions: VisitCondition[] = [];
  let recognized = false, child = false;
  for (const part of notes.split(", ")) {
    const { reason } = parseRequest(part);
    if (!reason) continue;
    recognized = true;
    child ||= !!reason.child;
    conditions.push(...reason.conditions);
  }
  return recognized ? { ...buildReason(conditions, [], child), notes } : freeTextReason(notes, []);
}

function rank(department: string, { departments }: VisitCondition): number | null {
  const own = departments.indexOf(department);
  if (own >= 0) return own;
  return covers[department]?.some(d => departments.includes(d)) ? 50 : null;
}

/** Whether this department sees the complaint. An unknown specialization is left to the clinic. */
export function seesCondition(specialization: string | undefined, condition: VisitCondition) {
  const department = departmentOf(specialization);
  return !department || rank(department, condition) !== null;
}

/** True when the doctor sees every complaint in the reason. General visits fit every doctor. */
export function matchesReason(specialization: string | undefined, reason: VisitReason) {
  return reason.conditions.every(c => seesCondition(specialization, c));
}

/** Keeps the complaints that fit and returns the others, so that nothing disappears silently. */
export function narrowReason(reason: VisitReason, fits: (condition: VisitCondition) => boolean): { reason?: VisitReason; rest: VisitCondition[] } {
  const rest = reason.conditions.filter(c => !fits(c));
  if (!rest.length) return { reason, rest };
  if (rest.length === reason.conditions.length) return { rest };
  const parts = reason.notes.split(", ").filter(part => (parseRequest(part).reason?.conditions ?? []).every(fits));
  return { reason: storedReason(parts.join(", ")), rest };
}

/** Whether a published service name is this procedure ("Root Canal Treatment (RCT)" for "root canal"). */
export function namesProcedure(serviceName: string, condition: VisitCondition) {
  const wanted = condition.serviceTitles ?? [];
  return wanted.includes(words(serviceName))
    || !!parseRequest(serviceName).reason?.conditions.some(c => c.serviceTitles?.some(title => wanted.includes(title)));
}

/** "Spine surgery" with a Spine Surgery specialist is the department's own work. */
export const isOwnSpecialty = (specialization: string | undefined, condition: VisitCondition) => {
  const named = specialties.get(keyOf(condition.text));
  return !!named && named === departmentOf(specialization);
};

/**
 * Doctors who see every complaint, best match first in line. `certain` is false when
 * the patient has to choose: nothing was recognized, or nobody covers it directly.
 */
export function rankDoctors<T extends { specialization?: string }>(reason: VisitReason, doctors: T[],
  fits: (doctor: T, condition: VisitCondition) => boolean = () => true): { doctors: T[]; certain: boolean } {
  if (!reason.conditions.length) return { doctors, certain: false };
  let best: T[] = [], bestScore = Infinity;
  for (const doctor of doctors) {
    const department = departmentOf(doctor.specialization);
    if (!department) continue;
    const ranks = reason.conditions.map(c => fits(doctor, c) ? rank(department, c) : null).filter((r): r is number => r !== null);
    if (ranks.length < reason.conditions.length) continue;
    const score = reason.child && (department === PED || department === NEO) ? -1 : ranks.reduce((a, b) => a + b, 0);
    if (score < bestScore) { best = [doctor]; bestScore = score; } else if (score === bestScore) best.push(doctor);
  }
  return { doctors: best, certain: best.length > 0 && bestScore < 50 };
}

const vocabularyWords = new Set([...vocabulary.keys()].flatMap(key => key.split(" ")));
/** A single word that the routing vocabulary itself contains. */
export const isVocabularyWord = (word: string) => vocabularyWords.has(fold(word));

/** Every word is medical vocabulary, so the text cannot be a patient name. */
export function isMedicalPhrase(text: string) {
  const tokens = foldAll(text);
  return !!visitRequest(text).reason || (tokens.some(t => vocabulary.has(t)) && tokens.every(t => vocabulary.has(t) || glue.has(t)));
}
