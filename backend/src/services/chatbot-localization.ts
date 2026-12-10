import type { IAppointmentDraft } from "@/models";

export type ChatbotLanguage =
  | "ENGLISH"
  | "HINDI_SCRIPT"
  | "GUJARATI_SCRIPT"
  | "GUJLISH"
  | "HINGLISH";

export type BookingFieldKey = "name" | "age" | "phone" | "notes" | "date" | "time";

function formatFieldLabel(key: BookingFieldKey, lang: ChatbotLanguage): string {
  switch (lang) {
    case "ENGLISH":
      switch (key) {
        case "name":
          return "patient's full name";
        case "age":
          return "patient's age in years";
        case "phone":
          return "10-digit mobile number";
        case "notes":
          return "medical concern / reason for visit";
        case "date":
          return "preferred date (today or within the next 3 days)";
        case "time":
          return "preferred time slot";
      }
    case "HINDI_SCRIPT":
      switch (key) {
        case "name":
          return "मरीज का पूरा नाम";
        case "age":
          return "उम्र (साल में)";
        case "phone":
          return "10 अंकों का मोबाइल नंबर";
        case "notes":
          return "तकलीफ / बीमारी का कारण";
        case "date":
          return "तारीख (आज या अगले 3 दिनों में)";
        case "time":
          return "समय (टाइम स्लॉट)";
      }
    case "GUJARATI_SCRIPT":
      switch (key) {
        case "name":
          return "દર્દીનું પૂરું નામ";
        case "age":
          return "ઉંમર (વર્ષમાં)";
        case "phone":
          return "10 અંકનો મોબાઇલ નંબર";
        case "notes":
          return "તકલીફ / મુલાકાતનું કારણ";
        case "date":
          return "તારીખ (આજે અથવા આગામી 3 દિવસમાં)";
        case "time":
          return "પસંદગીનો સમય";
      }
    case "GUJLISH":
      switch (key) {
        case "name":
          return "patient nu puru naam";
        case "age":
          return "umar (age in years)";
        case "phone":
          return "10-digit mobile number";
        case "notes":
          return "takleef / reason for visit";
        case "date":
          return "tarikh (aaje ke aagami 3 divas ma)";
        case "time":
          return "samay (preferred time)";
      }
    default:
      switch (key) {
        case "name":
          return "patient ka poora naam";
        case "age":
          return "umar (age in years)";
        case "phone":
          return "10-digit mobile number";
        case "notes":
          return "takleef / reason for visit";
        case "date":
          return "tarikh (date - aaj ya agle 3 dino me)";
        case "time":
          return "samay (preferred time)";
      }
  }
}

export function formatBookingSummaryReply(params: {
  lang: ChatbotLanguage;
  hospitalName?: string;
  doctorLabel: string;
  draft: IAppointmentDraft;
  displayDate: string;
  isUpdated?: boolean;
}): string {
  const { lang, hospitalName, doctorLabel, draft, displayDate, isUpdated } = params;
  const ageVal = draft.patientAge || 30;
  const notesVal = draft.notes || "General Consultation";

  if (lang === "ENGLISH") {
    const header = isUpdated
      ? "Your appointment details have been updated:"
      : "Please review your appointment details:";
    const lines = [
      header,
      ...(hospitalName ? [`Hospital: ${hospitalName}`] : []),
      `Doctor: ${doctorLabel}`,
      `Patient: ${draft.patientName}`,
      `Age: ${ageVal} years`,
      `Phone: ${draft.patientPhone}`,
      `Reason / Symptoms: ${notesVal}`,
      `Date: ${displayDate}`,
      `Time: ${draft.timeSlot}`,
      "",
      "Would you like me to confirm and book this appointment? Please reply 'Yes' or 'Confirm'.",
    ];
    return lines.join("\n");
  }

  if (lang === "HINDI_SCRIPT") {
    const header = isUpdated
      ? "आपकी अपॉइंटमेंट की जानकारी अपडेट कर दी गई है:"
      : "कृपया अपनी अपॉइंटमेंट की जानकारी जांच लें:";
    const lines = [
      header,
      ...(hospitalName ? [`अस्पताल: ${hospitalName}`] : []),
      `डॉक्टर: ${doctorLabel}`,
      `मरीज: ${draft.patientName}`,
      `उम्र: ${ageVal} वर्ष`,
      `फोन: ${draft.patientPhone}`,
      `तकलीफ / कारण: ${notesVal}`,
      `तारीख: ${displayDate}`,
      `समय: ${draft.timeSlot}`,
      "",
      "क्या मैं यह अपॉइंटमेंट कन्फर्म बुक कर दूं? कृपया 'हाँ' या 'Confirm' लिखकर बताएं।",
    ];
    return lines.join("\n");
  }

  if (lang === "GUJARATI_SCRIPT") {
    const header = isUpdated
      ? "તમારી એપોઇન્ટમેન્ટની વિગતો અપડેટ કરવામાં આવી છે:"
      : "કૃપા કરીને તમારી એપોઇન્ટમેન્ટની વિગતો ચકાસો:";
    const lines = [
      header,
      ...(hospitalName ? [`હોસ્પિટલ: ${hospitalName}`] : []),
      `ડોક્ટર: ${doctorLabel}`,
      `દર્દી: ${draft.patientName}`,
      `ઉંમર: ${ageVal} વર્ષ`,
      `ફોન: ${draft.patientPhone}`,
      `તકલીફ / કારણ: ${notesVal}`,
      `તારીખ: ${displayDate}`,
      `સમય: ${draft.timeSlot}`,
      "",
      "શું હું આ એપોઇન્ટમેન્ટ કન્ફર્મ બુક કરી દઉં? કૃપા કરીને 'હા' અથવા 'Confirm' લખીને જણાવો.",
    ];
    return lines.join("\n");
  }

  if (lang === "GUJLISH") {
    const header = isUpdated
      ? "Tamari appointment ni vigat update kari devai chhe:"
      : "Tamari appointment ni vigat:";
    const lines = [
      header,
      ...(hospitalName ? [`Hospital: ${hospitalName}`] : []),
      `Doctor: ${doctorLabel}`,
      `Patient: ${draft.patientName}`,
      `Age: ${ageVal} years`,
      `Phone: ${draft.patientPhone}`,
      `Takleef / Problem: ${notesVal}`,
      `Date: ${displayDate}`,
      `Time: ${draft.timeSlot}`,
      "",
      "Shu hu aa appointment confirm book kari dau? Kripa karine 'Haa' ke 'Confirm' lakhine janavo.",
    ];
    return lines.join("\n");
  }

  const header = isUpdated
    ? "Aapki jankari update kar di gayi hai:"
    : "Aapki appointment ki jankari:";
  const lines = [
    header,
    ...(hospitalName ? [`Hospital: ${hospitalName}`] : []),
    `Doctor: ${doctorLabel}`,
    `Patient: ${draft.patientName}`,
    `Age: ${ageVal} years`,
    `Phone: ${draft.patientPhone}`,
    `Takleef / Problem: ${notesVal}`,
    `Date: ${displayDate}`,
    `Time: ${draft.timeSlot}`,
    "",
    "Kya main aapki yeh appointment confirm book kar doon? Kripya 'Haa' ya 'Confirm' likh kar batayein.",
  ];
  return lines.join("\n");
}

export function formatMissingBookingDetailsReply(params: {
  lang: ChatbotLanguage;
  mode: "COLLECTING" | "INTENT_START" | "SYMPTOM_MATCH" | "HOSPITAL_ASSIGN";
  docName: string;
  doctorLabel?: string;
  conditionIdentified?: string;
  patientName?: string;
  missingFields: BookingFieldKey[];
}): string {
  const { lang, mode, docName, doctorLabel, conditionIdentified, patientName, missingFields } = params;
  const labels = missingFields.map((k) => formatFieldLabel(k, lang));
  const cond = conditionIdentified || (lang === "ENGLISH" ? "this condition" : "is takleef");

  if (lang === "ENGLISH") {
    if (mode === "HOSPITAL_ASSIGN") {
      return `For ${cond}, I have assigned our specialist ${doctorLabel || `Dr. ${docName}`}.\n\nTo proceed with booking your appointment, please share: ${labels.join(", ")}.`;
    }
    if (mode === "SYMPTOM_MATCH") {
      const prefix = patientName
        ? `For ${patientName}, please share`
        : "To proceed with scheduling, please share";
      return `Dr. ${docName} provides consultation and treatment for ${cond}.\n${prefix}: ${labels.join(", ")}.`;
    }
    if (mode === "INTENT_START") {
      return `Certainly! To book an appointment with Dr. ${docName}, please provide:\n${labels.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
    }
    return `To continue booking your appointment, please provide: ${labels.join(", ")}.`;
  }

  if (lang === "HINDI_SCRIPT") {
    if (mode === "HOSPITAL_ASSIGN") {
      return `${cond} के लिए हमारे अस्पताल के विशेषज्ञ ${doctorLabel || `डॉ. ${docName}`} को चुना गया है।\n\nअपॉइंटमेंट बुक करने के लिए कृपया बताएं: ${labels.join(", ")}।`;
    }
    if (mode === "SYMPTOM_MATCH") {
      const prefix = patientName
        ? `${patientName} जी के लिए कृपया`
        : "अपॉइंटमेंट आगे बढ़ाने के लिए कृपया";
      return `डॉ. ${docName} ${cond} की जांच और इलाज करते हैं।\n${prefix} ${labels.join(", ")} बताएं।`;
    }
    if (mode === "INTENT_START") {
      return `जी बिल्कुल! डॉ. ${docName} के साथ अपॉइंटमेंट बुक करने के लिए कृपया यह जानकारी दें:\n${labels.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
    }
    return `अपॉइंटमेंट आगे दर्ज करने के लिए कृपया बताएं: ${labels.join(", ")}।`;
  }

  if (lang === "GUJARATI_SCRIPT") {
    if (mode === "HOSPITAL_ASSIGN") {
      return `${cond} માટે અમારી હોસ્પિટલના નિષ્ણાત ${doctorLabel || `ડો. ${docName}`} ને પસંદ કરવામાં આવ્યા છે.\n\nએપોઇન્ટમેન્ટ બુક કરવા માટે કૃપા કરીને જણાવો: ${labels.join(", ")}.`;
    }
    if (mode === "SYMPTOM_MATCH") {
      const prefix = patientName
        ? `${patientName} જી માટે કૃપા કરીને`
        : "એપોઇન્ટમેન્ટ આગળ વધારવા માટે કૃપા કરીને";
      return `ડો. ${docName} ${cond} ની તપાસ અને સારવાર કરે છે.\n${prefix} ${labels.join(", ")} જણાવો.`;
    }
    if (mode === "INTENT_START") {
      return `જી બિલકુલ! ડો. ${docName} સાથે એપોઇન્ટમેન્ટ બુક કરવા માટે કૃપા કરીને આ વિગતો આપો:\n${labels.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
    }
    return `એપોઇન્ટમેન્ટ આગળ બુક કરવા માટે કૃપા કરીને જણાવો: ${labels.join(", ")}.`;
  }

  if (lang === "GUJLISH") {
    if (mode === "HOSPITAL_ASSIGN") {
      return `Tamari ${cond} ni takleef mate amara hospital na specialist ${doctorLabel || `Dr. ${docName}`} ne assign karva ma aavya chhe.\n\nAppointment aagal book karva mate kripa karine ${labels.join(", ")} janavo.`;
    }
    if (mode === "SYMPTOM_MATCH") {
      const prefix = patientName
        ? `${patientName} ji mate`
        : "Appointment aagal vadhva mate";
      return `Dr. ${docName} ${cond} nu checkup ane ilaj kare chhe.\n${prefix} kripa karine ${labels.join(", ")} janavo.`;
    }
    if (mode === "INTENT_START") {
      return `Ji bilkul! Dr. ${docName} sathe appointment book karva mate kripa karine aa vigat aapo:\n${labels.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
    }
    return `Appointment aagal book karva mate kripa karine ${labels.join(", ")} janavo.`;
  }

  if (mode === "HOSPITAL_ASSIGN") {
    return `Aapki ${cond} ki takleef ke liye hamare hospital ke specialist ${doctorLabel || `Dr. ${docName}`} ko assign kiya gaya hai.\n\nAppointment aage darj karne ke liye kripya ${labels.join(", ")} batayein.`;
  }
  if (mode === "SYMPTOM_MATCH") {
    const namePrefix = patientName
      ? `${patientName} ji ke liye`
      : "Appointment aage badhane ke liye";
    return `Dr. ${docName} ${cond} ka in-clinic checkup va ilaj karte hain.\n${namePrefix} kripya ${labels.join(", ")} batayein.`;
  }
  if (mode === "INTENT_START") {
    return `Ji bilkul! Dr. ${docName} ke sath appointment book karne ke liye kripya yeh jankari batayein:\n${labels.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
  }
  return `Appointment aage darj karne ke liye kripya ${labels.join(", ")} batayein.`;
}

export function formatBookingSuccessReply(params: {
  lang: ChatbotLanguage;
  appointmentId: string;
  tokenNumber: number;
  doctorName: string;
  patientName: string;
  patientAge: number;
  patientPhone: string;
  displayDate: string;
  timeSlot: string;
}): string {
  const {
    lang,
    appointmentId,
    tokenNumber,
    doctorName,
    patientName,
    patientAge,
    patientPhone,
    displayDate,
    timeSlot,
  } = params;

  if (lang === "ENGLISH") {
    return `Your appointment has been booked successfully!\n\nAppointment ID: ${appointmentId}\nToken Number: #${tokenNumber}\nDoctor: Dr. ${doctorName}\nPatient: ${patientName}\nAge: ${patientAge} years\nPhone: ${patientPhone}\nDate: ${displayDate}\nTime Slot: ${timeSlot}\n\nPlease arrive at the clinic/hospital on time. You can check your Token # and live OPD queue position anytime in the 'Appointment Status' section or right here using Appointment ID (${appointmentId}).`;
  }

  if (lang === "HINDI_SCRIPT") {
    return `आपकी अपॉइंटमेंट सफलतापूर्वक बुक हो गई है!\n\nAppointment ID: ${appointmentId}\nToken Number: #${tokenNumber}\nडॉक्टर: Dr. ${doctorName}\nमरीज: ${patientName}\nउम्र: ${patientAge} वर्ष\nफोन: ${patientPhone}\nतारीख: ${displayDate}\nसमय स्लॉट: ${timeSlot}\n\nकृपया निर्धारित समय पर क्लिनिक/अस्पताल पहुंचें। आप Appointment ID (${appointmentId}) से वेबसाइट के 'Appointment Status' सेक्शन या चैट में अपना टोकन नंबर और लाइव OPD कतार स्थिति देख सकते हैं।`;
  }

  if (lang === "GUJARATI_SCRIPT") {
    return `તમારી એપોઇન્ટમેન્ટ સફળતાપૂર્વક બુક થઈ ગઈ છે!\n\nAppointment ID: ${appointmentId}\nToken Number: #${tokenNumber}\nડોક્ટર: Dr. ${doctorName}\nદર્દી: ${patientName}\nઉંમર: ${patientAge} વર્ષ\nફોન: ${patientPhone}\nતારીખ: ${displayDate}\nસમય સ્લોટ: ${timeSlot}\n\nકૃપા કરીને નિર્ધારિત સમયે ક્લિનિક/હોસ્પિટલ પર પહોંચો. તમે Appointment ID (${appointmentId}) દ્વારા વેબસાઇટના 'Appointment Status' વિભાગ અથવા ચેટમાં તમારો ટોકન નંબર અને લાઇવ OPD સ્થિતિ જોઈ શકો છો.`;
  }

  if (lang === "GUJLISH") {
    return `Tamari appointment safaltapurvak book thai gai chhe!\n\nAppointment ID: ${appointmentId}\nToken Number: #${tokenNumber}\nDoctor: Dr. ${doctorName}\nPatient: ${patientName}\nAge: ${patientAge} years\nPhone: ${patientPhone}\nDate: ${displayDate}\nTime Slot: ${timeSlot}\n\nKripa karine samaysar clinic/hospital pahoncho. Tame Appointment ID (${appointmentId}) thi website na 'Appointment Status' section ke chat ma tamaro Token # ane live OPD queue status joi shako chho.`;
  }

  return `Aapki appointment safaltapoorvak book ho gayi hai!\n\nAppointment ID: ${appointmentId}\nToken Number: #${tokenNumber}\nDoctor: Dr. ${doctorName}\nPatient: ${patientName}\nAge: ${patientAge} years\nPhone: ${patientPhone}\nDate: ${displayDate}\nTime Slot: ${timeSlot}\n\nKripya nirdharit samay par clinic/hospital pahunchein. Aap Appointment ID (${appointmentId}) se website ke 'Appointment Status' section ya chat me apna Token # aur live OPD queue position dekh sakte hain.`;
}

export function formatBookingCancelReply(lang: ChatbotLanguage, duringConfirmation: boolean): string {
  if (lang === "ENGLISH") {
    return duringConfirmation
      ? "Your appointment booking request has been cancelled. Let me know if you need any information about clinic timings, doctors, or services."
      : "Okay, the appointment booking has been cancelled. How can I help you today?";
  }
  if (lang === "HINDI_SCRIPT") {
    return duringConfirmation
      ? "अपॉइंटमेंट बुकिंग का अनुरोध रद्द कर दिया गया है। यदि आपको क्लिनिक के समय, डॉक्टर या अन्य किसी जानकारी की आवश्यकता हो तो बताएं।"
      : "ठीक है, अपॉइंटमेंट बुकिंग रद्द कर दी गई है। बताइए, आज मैं आपकी क्या मदद कर सकता हूँ?";
  }
  if (lang === "GUJARATI_SCRIPT") {
    return duringConfirmation
      ? "એપોઇન્ટમેન્ટ બુકિંગની વિનંતી રદ કરવામાં આવી છે. જો તમને ક્લિનિકના સમય, ડોક્ટર અથવા અન્ય કોઈ માહિતી જોઈએ તો જણાવો."
      : "સારું, એપોઇન્ટમેન્ટ બુકિંગ રદ કરવામાં આવ્યું છે. કહો, આજે હું તમારી શું મદદ કરી શકું?";
  }
  if (lang === "GUJLISH") {
    return duringConfirmation
      ? "Appointment booking request cancel kari devai chhe. Jo clinic na time, doctor ke biji koi mahiti joie to janavo."
      : "Saru, appointment booking cancel kari devayu chhe. Kaho, aaje hu tamari shu madad kari shaku?";
  }
  return duringConfirmation
    ? "Appointment booking request cancel kar di gayi hai. Agar clinic timings, doctors ya kisi aur vishay me koi jankari chahiye toh batayein."
    : "Theek hai, appointment booking cancel kar di gayi hai. Bataiye, aaj main aapki kya madad kar sakta hoon?";
}

export function formatAskHospitalProblemReply(lang: ChatbotLanguage): string {
  switch (lang) {
    case "ENGLISH":
      return "Certainly! To book an appointment at our hospital, please tell me the patient's medical concern or reason for the visit first so I can match you with the right specialist doctor.";
    case "HINDI_SCRIPT":
      return "जी बिल्कुल! हमारे अस्पताल में अपॉइंटमेंट बुक करने के लिए कृपया पहले बताएं कि मरीज को क्या तकलीफ या समस्या है, ताकि हम सही विशेषज्ञ डॉक्टर चुन सकें।";
    case "GUJARATI_SCRIPT":
      return "જી બિલકુલ! અમારી હોસ્પિટલમાં એપોઇન્ટમેન્ટ બુક કરવા માટે કૃપા કરીને પહેલા જણાવો કે દર્દીને શું તકલીફ છે, જેથી અમે યોગ્ય નિષ્ણાત ડોક્ટરની પસંદગી કરી શકીએ.";
    case "GUJLISH":
      return "Ji bilkul! Amari hospital ma appointment book karva mate kripa karine pahela janavo ke patient ne shu takleef ke bimari chhe, jethi ame tamara mate yogya specialist doctor assign kari shakie.";
    default:
      return "Ji bilkul! Hamare hospital me appointment book karne ke liye kripya pehle batayein ki patient ko kya takleef ya bimari hai (reason for visit), taaki hum aapke liye hospital ke sahi visheshagya doctor ko assign kar sakein.";
  }
}

export function formatNoHospitalSpecialistReply(params: {
  lang: ChatbotLanguage;
  conditionCategory: string;
  availableSpecialties: string[];
  phone?: string;
}): string {
  const { lang, conditionCategory, availableSpecialties, phone } = params;
  const listStr = availableSpecialties.length
    ? availableSpecialties.map((s, i) => `${i + 1}. ${s}`).join("\n")
    : "";

  if (lang === "ENGLISH") {
    let msg = `Our hospital does not currently have a specialist for ${conditionCategory}.`;
    if (listStr) msg += ` Available specialists at our hospital:\n${listStr}`;
    msg += phone
      ? `\nYou may contact our hospital helpdesk (${phone}) for guidance or consult a relevant specialist facility.`
      : `\nYou may visit our General OPD or consult a relevant specialist hospital.`;
    msg += "\nIs there anything else you would like to know about our hospital?";
    return msg;
  }

  if (lang === "HINDI_SCRIPT") {
    let msg = `हमारे अस्पताल में ${conditionCategory} के विशेषज्ञ डॉक्टर उपलब्ध नहीं हैं।`;
    if (listStr) msg += ` हमारे अस्पताल में ये डॉक्टर उपलब्ध हैं:\n${listStr}`;
    msg += phone
      ? `\nआप अस्पताल हेल्पडेस्क (${phone}) पर संपर्क कर सकते हैं या किसी संबंधित विशेषज्ञ अस्पताल में परामर्श ले सकते हैं।`
      : `\nआप जनरल ओपीडी में दिखा सकते हैं या किसी संबंधित विशेषज्ञ अस्पताल में परामर्श ले सकते हैं।`;
    msg += "\nक्या आपको अस्पताल के बारे में कोई और जानकारी चाहिए?";
    return msg;
  }

  if (lang === "GUJARATI_SCRIPT") {
    let msg = `અમારી હોસ્પિટલમાં ${conditionCategory} ના નિષ્ણાત ડોક્ટર ઉપલબ્ધ નથી.`;
    if (listStr) msg += ` અમારી હોસ્પિટલમાં આ ડોક્ટરો ઉપલબ્ધ છે:\n${listStr}`;
    msg += phone
      ? `\nતમે હોસ્પિટલ હેલ્પડેસ્ક (${phone}) પર સંપર્ક કરી શકો છો અથવા સંબંધિત નિષ્ણાત હોસ્પિટલની મુલાકાત લઈ શકો છો.`
      : `\nતમે જનરલ OPD માં બતાવી શકો છો અથવા સંબંધિત નિષ્ણાત હોસ્પિટલમાં સલાહ લઈ શકો છો.`;
    msg += "\nશું તમને હોસ્પિટલ વિશે કોઈ અન્ય માહિતી જોઈએ છે?";
    return msg;
  }

  if (lang === "GUJLISH") {
    let msg = `Amari hospital ma ${conditionCategory} na specialist doctor uplabdh nathi.`;
    if (listStr) msg += ` Amari hospital ma aa doctors uplabdh chhe:\n${listStr}`;
    msg += phone
      ? `\nTame hospital helpdesk (${phone}) par sampark kari shako chho ke koi yogya specialist hospital ma consult kari shako chho.`
      : `\nTame General OPD ma batavi shako chho ke koi yogya specialist hospital ma consult kari shako chho.`;
    msg += "\nShu tamne hospital vishe biji koi mahiti joie chhe?";
    return msg;
  }

  let msg = `Hamare hospital me ${conditionCategory} ke visheshagya doctor uplabdh nahi hain.`;
  if (listStr) msg += ` Hamare hospital me ye doctors uplabdh hain:\n${listStr}`;
  msg += phone
    ? `\nAap chahein toh hospital helpdesk (${phone}) par sampark kar sakte hain ya kisi sambandhit specialist hospital me consult kar sakte hain.`
    : `\nAap chahein toh General OPD me dikha sakte hain ya kisi sambandhit specialist hospital me consult kar sakte hain.`;
  msg += "\nKya aapko hospital ke baare mein koi aur jaankari chahiye?";
  return msg;
}

export function formatSpecialtyMismatchReply(params: {
  lang: ChatbotLanguage;
  isEmergencyOrTrauma: boolean;
  isHospitalAffiliated: boolean;
  docName: string;
  orgName: string;
  doctorSpecialtyName: string;
  conditionIdentified?: string;
  suggestedDepartmentOrDoctor?: string;
  helpContact?: string;
  sameHospitalMatch?: {
    doctor: { doctorName: string; specialization?: string };
    websiteUrl: string;
  } | null;
}): string {
  const {
    lang,
    isEmergencyOrTrauma,
    isHospitalAffiliated,
    docName,
    orgName,
    doctorSpecialtyName,
    conditionIdentified,
    suggestedDepartmentOrDoctor,
    helpContact,
    sameHospitalMatch,
  } = params;

  const peerName = sameHospitalMatch ? `Dr. ${sameHospitalMatch.doctor.doctorName}` : "";
  const peerSpec =
    sameHospitalMatch?.doctor.specialization || suggestedDepartmentOrDoctor || "Specialist";
  const peerUrl = sameHospitalMatch?.websiteUrl || "";

  if (isEmergencyOrTrauma) {
    if (lang === "ENGLISH") {
      let msg = `This sounds like an urgent emergency or injury case. ${docName} is a ${doctorSpecialtyName} and does not treat injuries, fractures, bleeding, or trauma, so an appointment cannot be booked here.`;
      if (isHospitalAffiliated) {
        msg += ` Because ${docName} is affiliated with ${orgName}, please visit the ${orgName} Emergency / Casualty department immediately or call the helpline so an Orthopedic or Emergency physician can provide immediate care.`;
        if (helpContact) msg += `\nHospital Emergency Helpline: ${helpContact}`;
        if (sameHospitalMatch) {
          msg += `\n\nFor OPD consultation, ${peerName} (${peerSpec}) is available at ${orgName}. Book directly on their website:\n${peerUrl}`;
        }
      } else {
        msg += ` Please visit the nearest hospital Emergency / Trauma department or a qualified surgeon without delay.`;
      }
      return msg;
    }
    if (lang === "HINDI_SCRIPT") {
      let msg = `यह इमरजेंसी या गंभीर चोट का मामला लगता है। ${docName} एक ${doctorSpecialtyName} हैं और वे चोट, फ्रैक्चर, रक्तस्राव या ट्रॉमा का इलाज नहीं करते, इसलिए उनके साथ यह अपॉइंटमेंट बुक नहीं हो सकती।`;
      if (isHospitalAffiliated) {
        msg += ` चूंकि ${docName} ${orgName} से जुड़े हैं, कृपया तुरंत ${orgName} के इमरजेंसी विभाग में जाएं या हेल्पलाइन पर कॉल करें।`;
        if (helpContact) msg += `\nहेल्पलाइन: ${helpContact}`;
        if (sameHospitalMatch) {
          msg += `\n\nOPD अपॉइंटमेंट के लिए ${orgName} में ${peerName} (${peerSpec}) उपलब्ध हैं:\n${peerUrl}`;
        }
      } else {
        msg += ` कृपया बिना देरी किए नजदीकी अस्पताल के इमरजेंसी / ट्रॉमा विभाग में जाएं।`;
      }
      return msg;
    }
    if (lang === "GUJARATI_SCRIPT") {
      let msg = `આ ઇમરજન્સી કે ગંભીર ઈજાનો કેસ લાગે છે. ${docName} એ ${doctorSpecialtyName} છે અને તેઓ ઈજા, ફ્રેક્ચર કે ટ્રોમાની સારવાર કરતા નથી, તેથી અહીં એપોઇન્ટમેન્ટ બુક થઈ શકશે નહીં.`;
      if (isHospitalAffiliated) {
        msg += ` કૃપા કરીને તરત જ ${orgName} ના ઇમરજન્સી વિભાગની મુલાકાત લો અથવા હેલ્પલાઇન પર સંપર્ક કરો.`;
        if (helpContact) msg += `\nહેલ્પલાઇન: ${helpContact}`;
        if (sameHospitalMatch) {
          msg += `\n\nOPD એપોઇન્ટમેન્ટ માટે ${orgName} માં ${peerName} (${peerSpec}) ઉપલબ્ધ છે:\n${peerUrl}`;
        }
      } else {
        msg += ` કૃપા કરીને વિલંબ કર્યા વિના નજીકની હોસ્પિટલના ઇમરજન્સી / ટ્રોમા વિભાગમાં જાઓ.`;
      }
      return msg;
    }
    if (lang === "GUJLISH") {
      let msg = `Aa emergency ke gambhir chot no mamlo chhe. ${docName} ek ${doctorSpecialtyName} chhe ane teo chot, fracture ke trauma nu ilaj nathi karta, etle ahi appointment book nahi thai shake.`;
      if (isHospitalAffiliated) {
        msg += ` Kripa karine tarat ${orgName} na Emergency / Casualty ward ma jao athva helpline par call karo.`;
        if (helpContact) msg += `\nHospital Emergency Helpline: ${helpContact}`;
        if (sameHospitalMatch) {
          msg += `\n\nOPD appointment mate ${orgName} ma ${peerName} (${peerSpec}) uplabdh chhe:\n${peerUrl}`;
        }
      } else {
        msg += ` Kripa karine tarat najik ni hospital na Emergency / Trauma department ma jao.`;
      }
      return msg;
    }

    let msg = `Yeh emergency aur gambhir chot ka mamla hai. ${docName} ek ${doctorSpecialtyName} hain aur wo chot, fracture, bleeding ya trauma ka ilaj nahi karte, isliye unke sath yeh appointment book nahi ho sakti.`;
    if (isHospitalAffiliated) {
      msg += ` Kyunki ${docName} ${orgName} se jude hain, aap bina kisi deri ke turant ${orgName} ke Emergency / Casualty ward me jayein ya helpline par call karein taaki Orthopedic surgeon ya Emergency doctor aapke mareez ka turant ilaj kar sake.`;
      if (helpContact) msg += `\nHospital Emergency Helpline: ${helpContact}`;
      if (sameHospitalMatch) {
        msg += `\n\nOPD appointment ke liye ${orgName} me ${peerName} (${peerSpec}) uplabdh hain. Unki website par jakar appointment book karein:\n${peerUrl}`;
      }
    } else {
      msg += ` Kripya bina kisi deri ke turant nazdiki hospital ke Emergency / Trauma department ya kisi sambandhit specialist / surgeon ke paas le jayein taaki ilaj turant shuru ho sake.`;
    }
    return msg;
  }

  if (sameHospitalMatch) {
    if (lang === "ENGLISH") {
      return `${docName} is a ${doctorSpecialtyName} and does not treat ${conditionIdentified || "this condition"}, so your appointment cannot be booked on this page.\n\nHowever, ${orgName} has ${peerName} (${peerSpec}) available for this specialty. Please open their website below to book your appointment directly:\n${peerUrl}`;
    }
    if (lang === "GUJARATI_SCRIPT") {
      return `${docName} એ ${doctorSpecialtyName} છે અને આ તકલીફની સારવાર કરતા નથી, તેથી અહીં એપોઇન્ટમેન્ટ બુક થઈ શકશે નહીં.\n\nજો કે, ${orgName} માં ${peerName} (${peerSpec}) ઉપલબ્ધ છે. કૃપા કરીને નીચેની તેમની વેબસાઇટ લિંક ખોલીને સીધી તેમની સાથે એપોઇન્ટમેન્ટ બુક કરો:\n${peerUrl}`;
    }
    if (lang === "HINDI_SCRIPT") {
      return `${docName} एक ${doctorSpecialtyName} हैं और इस समस्या का इलाज नहीं करते, इसलिए इस वेबसाइट पर यह अपॉइंटमेंट बुक नहीं हो सकती।\n\nहालाँकि, ${orgName} में ${peerName} (${peerSpec}) उपलब्ध हैं। कृपया नीचे दिए गए उनके वेबसाइट लिंक पर जाकर सीधे उनसे अपॉइंटमेंट बुक करें:\n${peerUrl}`;
    }
    if (lang === "GUJLISH") {
      return `${docName} ek ${doctorSpecialtyName} chhe ane aa takleef nu ilaj nathi karta, etle ahi appointment book nahi thai shake.\n\nPan ${orgName} ma j ${peerName} (${peerSpec}) uplabdh chhe. Kripa karine niche aapeli temni website link kholine sidhi temni sathe appointment book karo:\n${peerUrl}`;
    }
    return `${docName} ek ${doctorSpecialtyName} hain aur wo ${conditionIdentified || "is takleef"} ka ilaj nahi karte, isliye unke sath yeh appointment yahan book nahi ho sakti.\n\nLekin ${orgName} me hi ${peerName} (${peerSpec}) uplabdh hain. Kripya niche di gayi unki website link par click karke sidhe unki website se appointment book karein:\n${peerUrl}`;
  }

  const targetSpecialist = suggestedDepartmentOrDoctor || "General Physician (MD Medicine)";
  if (lang === "ENGLISH") {
    let msg = `${docName} is a ${doctorSpecialtyName} and does not treat ${conditionIdentified || "this condition"}, so this appointment cannot be booked here.`;
    if (isHospitalAffiliated) {
      msg += ` Because ${docName} practices at ${orgName}, you can contact the hospital helpdesk for guidance toward the ${targetSpecialist} department.`;
      if (helpContact) msg += `\nHospital Helpline / Contact: ${helpContact}`;
      msg += "\nWould you like any other information about the hospital or doctors?";
    } else {
      msg += ` For this concern, please consult a qualified ${targetSpecialist}. Would you like any other clinic details?`;
    }
    return msg;
  }

  if (lang === "HINDI_SCRIPT") {
    let msg = `${docName} एक ${doctorSpecialtyName} हैं और वे ${conditionIdentified || "इस समस्या"} का इलाज नहीं करते, इसलिए यह अपॉइंटमेंट यहाँ बुक नहीं हो सकती।`;
    if (isHospitalAffiliated) {
      msg += ` आप ${orgName} के हेल्पडेस्क पर संपर्क करके ${targetSpecialist} विभाग में परामर्श ले सकते हैं।`;
      if (helpContact) msg += `\nहेल्पलाइन: ${helpContact}`;
      msg += "\nक्या आपको अस्पताल या डॉक्टरों के बारे में कोई और जानकारी चाहिए?";
    } else {
      msg += ` इस समस्या के लिए कृपया किसी ${targetSpecialist} से परामर्श लें। क्या क्लिनिक से जुड़ी कोई और जानकारी चाहिए?`;
    }
    return msg;
  }

  if (lang === "GUJARATI_SCRIPT") {
    let msg = `${docName} એ ${doctorSpecialtyName} છે અને તેઓ ${conditionIdentified || "આ તકલીફ"} ની સારવાર કરતા નથી, તેથી અહીં આ એપોઇન્ટમેન્ટ બુક થઈ શકશે નહીં.`;
    if (isHospitalAffiliated) {
      msg += ` તમે ${orgName} ના હેલ્પડેસ્ક પર સંપર્ક કરીને ${targetSpecialist} વિભાગમાં સલાહ લઈ શકો છો.`;
      if (helpContact) msg += `\nહેલ્પલાઇન: ${helpContact}`;
      msg += "\nશું તમને હોસ્પિટલ કે ડોક્ટરો વિશે અન્ય કોઈ માહિતી જોઈએ છે?";
    } else {
      msg += ` આ તકલીફ માટે કૃપા કરીને કોઈ ${targetSpecialist} ની સલાહ લો. શું ક્લિનિક વિશે કોઈ અન્ય માહિતી જોઈએ છે?`;
    }
    return msg;
  }

  if (lang === "GUJLISH") {
    let msg = `${docName} ek ${doctorSpecialtyName} chhe ane teo ${conditionIdentified || "aa takleef"} nu ilaj nathi karta, etle aa appointment ahi book nahi thai shake.`;
    if (isHospitalAffiliated) {
      msg += ` Tame ${orgName} na helpdesk par sampark karine ${targetSpecialist} department ma consult kari shako chho.`;
      if (helpContact) msg += `\nHospital Helpline / Contact: ${helpContact}`;
      msg += "\nShu tamne hospital ke doctors vishe biji koi mahiti joie chhe?";
    } else {
      msg += ` Aa samasya mate tame koi ${targetSpecialist} ni salah lai shako chho. Shu clinic vishe biji koi mahiti joie chhe?`;
    }
    return msg;
  }

  let msg = `${docName} ek ${doctorSpecialtyName} hain aur wo ${conditionIdentified || "is takleef"} ka ilaj nahi karte, isliye unke sath yeh appointment book nahi ho sakti.`;
  if (isHospitalAffiliated) {
    msg += ` Lekin kyunki yeh doctor ${orgName} se jude hain, aap hospital helpdesk par inquiry ya sampark kar sakte hain taki aapko wahan ke ${targetSpecialist} department ya duty doctor se consult karwaya ja sake.`;
    if (helpContact) msg += `\nHospital Helpline / Contact: ${helpContact}`;
    msg += "\nKya hospital ya doctors ke baare mein koi aur jaankari chahiye?";
  } else {
    msg += ` Is tarah ki bimari ya samasya ke liye aap kisi ${targetSpecialist} se paramarsh le sakte hain. Kya clinic se judi koi aur jaankari chahiye?`;
  }
  return msg;
}

export function formatDateValidationErrorReply(params: {
  lang: ChatbotLanguage;
  errorCode?: string;
  englishMessage?: string;
}): string {
  const { lang, errorCode, englishMessage } = params;
  if (lang === "ENGLISH") {
    return (
      englishMessage ||
      "Appointments are not available on the selected date. Please choose an open day within the next 3 days."
    );
  }
  if (lang === "HINDI_SCRIPT") {
    if (errorCode === "PAST_DATE") {
      return "बीती हुई तारीख पर अपॉइंटमेंट बुक नहीं हो सकती। कृपया आज या अगले 3 दिनों में से कोई तारीख चुनें।";
    }
    if (errorCode === "EXCEEDS_MAX_DAYS") {
      return "अपॉइंटमेंट केवल आज या अगले 3 दिनों के लिए ही बुक की जा सकती है। कृपया अगले 3 दिनों में से कोई तारीख बताएं।";
    }
    if (errorCode === "CLINIC_CLOSED") {
      return "चयनित दिन क्लिनिक/अस्पताल बंद रहता है। कृपया अगले 3 दिनों में से किसी खुले दिन की तारीख बताएं।";
    }
    return "चयनित तारीख पर अपॉइंटमेंट उपलब्ध नहीं है। कृपया आज या अगले 3 दिनों में से किसी खुले दिन की तारीख बताएं।";
  }
  if (lang === "GUJARATI_SCRIPT") {
    if (errorCode === "PAST_DATE") {
      return "વીતી ગયેલી તારીખ માટે એપોઇન્ટમેન્ટ બુક થઈ શકતી નથી. કૃપા કરીને આજે અથવા આગામી 3 દિવસમાંથી કોઈ તારીખ પસંદ કરો.";
    }
    if (errorCode === "EXCEEDS_MAX_DAYS") {
      return "એપોઇન્ટમેન્ટ ફક્ત આજે અથવા આગામી 3 દિવસ માટે જ બુક કરી શકાય છે. કૃપા કરીને આગામી 3 દિવસમાંથી કોઈ તારીખ આપો.";
    }
    if (errorCode === "CLINIC_CLOSED") {
      return "પસંદ કરેલી તારીખે ક્લિનિક/હોસ્પિટલ બંધ છે. કૃપા કરીને આગામી 3 દિવસમાંથી કોઈ ખુલ્લા દિવસની તારીખ આપો.";
    }
    return "પસંદ કરેલી તારીખે એપોઇન્ટમેન્ટ ઉપલબ્ધ નથી. કૃપા કરીને આજે અથવા આગામી 3 દિવસમાંથી કોઈ ખુલ્લા દિવસની તારીખ આપો.";
  }
  if (lang === "GUJLISH") {
    return "Pasand kareli tarikh par clinic bandh chhe athva appointment uplabdh nathi. Kripa karine aagami 3 khulla divaso mathi koi tarikh janavo.";
  }
  return "Selected date par appointment uplabdh nahi hai. Kripya aaj ya agle 3 dino me se kisi khule din ki date batayein.";
}

export function formatSlotBookingErrorReply(params: {
  lang: ChatbotLanguage;
  code?: string;
  serverMessage?: string;
}): string {
  const { lang, code, serverMessage } = params;
  const isSlotErr = code === "SLOT_FULL" || code === "INVALID_SLOT";
  if (lang === "ENGLISH") {
    return (
      serverMessage ||
      (isSlotErr
        ? "That time slot is full or unavailable. Please choose another available time slot."
        : "The clinic is unavailable on the selected date. Please pick an open date within the next 3 days.")
    );
  }
  if (lang === "HINDI_SCRIPT") {
    return isSlotErr
      ? "चयनित समय स्लॉट भर चुका है या उपलब्ध नहीं है। कृपया कोई दूसरा उपलब्ध समय बताएं।"
      : "चयनित तारीख पर क्लिनिक बंद है या बुकिंग उपलब्ध नहीं है। कृपया अगले 3 खुले दिनों में से कोई तारीख बताएं।";
  }
  if (lang === "GUJARATI_SCRIPT") {
    return isSlotErr
      ? "પસંદ કરેલો સમય સ્લોટ ભરાઈ ગયો છે અથવા ઉપલબ્ધ નથી. કૃપા કરીને બીજો સમય જણાવો."
      : "પસંદ કરેલી તારીખે ક્લિનિક બંધ છે અથવા બુકિંગ ઉપલબ્ધ નથી. કૃપા કરીને આગામી 3 ખુલ્લા દિવસોમાંથી કોઈ તારીખ જણાવો.";
  }
  if (lang === "GUJLISH") {
    return isSlotErr
      ? "Pasand karelo time slot full thai gayo chhe. Kripa karine bijo uplabdh samay janavo."
      : "Pasand kareli tarikh par clinic bandh chhe ke booking uplabdh nathi. Kripa karine aagami 3 khulla divaso mathi tarikh janavo.";
  }
  return isSlotErr
    ? "Selected time slot full ho gaya hai. Kripya uplabdh samay me se koi aur slot batayein."
    : "Selected date par clinic band hai ya booking uplabdh nahi hai. Kripya agle 3 khule dino me se koi date batayein.";
}

export function formatMedicalAdviceRefusalReply(lang: ChatbotLanguage, entityName: string): string {
  switch (lang) {
    case "ENGLISH":
      return `Doczeno cannot provide medical diagnoses, treatment recommendations, or prescriptions. Please consult ${entityName} or visit the clinic in person for clinical evaluation.`;
    case "HINDI_SCRIPT":
      return `Doczeno मेडिकल जांच, बीमारी का इलाज या दवाइयों का पर्चा (prescription) नहीं दे सकता। कृपया सही चिकित्सकीय सलाह के लिए ${entityName} से परामर्श लें।`;
    case "GUJARATI_SCRIPT":
      return `Doczeno તબીબી નિદાન, સારવારની સલાહ કે દવાની પ્રિસ્ક્રિપ્શન આપી શકતું નથી. કૃપા કરીને યોગ્ય તપાસ માટે ${entityName} ની રૂબરૂ મુલાકાત લો.`;
    case "GUJLISH":
      return `Doczeno koi pan bimari nu nidan, ilaj ke dava ni salah aapi shaktu nathi. Kripa karine yogya tapas mate ${entityName} ni rubaru mulakat lo.`;
    default:
      return `Doczeno kisi bhi bimari ki jaanch, ilaj ya dawai ka prescription nahi de sakta. Kripya sahi medical salah ke liye ${entityName} se clinic mein milkar paramarsh lein.`;
  }
}

export function formatPublicOutOfScopeReply(lang: ChatbotLanguage, entityName: string): string {
  switch (lang) {
    case "ENGLISH":
      return `I am the virtual assistant for ${entityName}. I can only help with clinic timings, doctors, appointments, and healthcare services here. General trivia or outside topics are outside my scope. How can I assist you with an appointment or clinic inquiry?`;
    case "HINDI_SCRIPT":
      return `मैं ${entityName} का वर्चुअल सहायक हूँ। मैं केवल क्लिनिक के समय, डॉक्टरों, अपॉइंटमेंट और स्वास्थ्य सेवाओं के बारे में ही मदद कर सकता हूँ। कृपया क्लिनिक या अपॉइंटमेंट से जुड़ा सवाल पूछें।`;
    case "GUJARATI_SCRIPT":
      return `હું ${entityName} નો વર્ચ્યુઅલ સહાયક છું. હું માત્ર ક્લિનિકના સમય, ડોક્ટરો, એપોઇન્ટમેન્ટ અને આરોગ્ય સેવાઓ અંગે જ મદદ કરી શકું છું. કૃપા કરીને ક્લિનિક કે એપોઇન્ટમેન્ટ સંબંધિત પ્રશ્ન પૂછો.`;
    case "GUJLISH":
      return `Hu ${entityName} no virtual assistant chhu. Hu fakt clinic na timings, doctors, appointments ane healthcare services vishe j madad kari shaku chhu. Bahaar na general sawalo mara dayra ma nathi. Kaho, clinic ke appointment babate shu mahiti joie chhe?`;
    default:
      return `Main ${entityName} ke clinic ka virtual assistant hoon. Main sirf clinic timings, doctors, appointments aur healthcare facilities ke baare mein hi madad kar sakta hoon. Bahar ke ya general sawalon ke jawab dena mere daayre mein nahi hai. Kahiye, clinic ya appointment se judi kya jaankari chahiye?`;
  }
}

export function formatStrippedMedicalLectureFallback(
  lang: ChatbotLanguage,
  doctorName?: string
): string {
  const doc = doctorName || "Doctor";
  switch (lang) {
    case "ENGLISH":
      return `Yes, Dr. ${doc} specializes in this area and handles checkups and treatment for it in-clinic. To schedule an appointment, please share the patient's full name, age in years, 10-digit mobile number, preferred date, and preferred time slot.`;
    case "HINDI_SCRIPT":
      return `जी हां, डॉ. ${doc} इस क्षेत्र के विशेषज्ञ हैं और क्लिनिक में इसका परामर्श और इलाज करते हैं। अपॉइंटमेंट बुक करने के लिए कृपया मरीज का पूरा नाम, उम्र, मोबाइल नंबर और पसंदीदा समय बताएं।`;
    case "GUJARATI_SCRIPT":
      return `જી હા, ડો. ${doc} આ વિષયના નિષ્ણાત છે અને ક્લિનિકમાં તેની તપાસ અને સારવાર કરે છે. એપોઇન્ટમેન્ટ બુક કરવા માટે કૃપા કરીને દર્દીનું પૂરું નામ, ઉંમર, મોબાઇલ નંબર અને સમય જણાવો.`;
    case "GUJLISH":
      return `Ji haa, Dr. ${doc} aa vishay na specialist chhe ane clinic ma checkup va ilaj kare chhe. Appointment schedule karva mate kripa karine patient nu puru naam, umar, mobile number ane preferred samay janavo.`;
    default:
      return `Ji haan, Dr. ${doc} is vishay ke specialist hain aur inka checkup va ilaj karte hain. Appointment schedule karne ke liye kripya patient ka poora naam, umar (age in years), mobile number aur preferred samay batayein.`;
  }
}

export function buildPublicLanguageDirective(lang: ChatbotLanguage, entityName: string): string {
  switch (lang) {
    case "ENGLISH":
      return `
ACTIVE RESPONSE LANGUAGE FOR THIS TURN: ENGLISH (STRICT)
- The visitor's current message is in ENGLISH.
- You MUST reply 100% in clear, warm, natural ENGLISH.
- NEVER use Hindi, Hinglish, Gujarati, or Gujlish words (not even "ji", "kripya", "namaste", or "theek hai").
- IGNORE the language of any previous turns in <RECENT_CONVERSATION_HISTORY>; always match ONLY the current <USER_QUERY> language (ENGLISH).
- If the visitor asks out-of-scope trivia/politics/sports/coding/movies, reply politely in ENGLISH:
  "I am the virtual assistant for ${entityName}, so I can only help with clinic timings, appointments, doctors, and healthcare services here. Would you like any clinic information or to schedule a visit?"
`.trim();

    case "HINDI_SCRIPT":
      return `
ACTIVE RESPONSE LANGUAGE FOR THIS TURN: HINDI_SCRIPT (देवनागरी हिंदी) (STRICT)
- The visitor's current message is in Hindi (Devanagari script).
- You MUST reply 100% in polite, natural Hindi using Devanagari script (हिंदी लिपि).
- IGNORE the language of any previous turns in <RECENT_CONVERSATION_HISTORY>; always match ONLY the current <USER_QUERY> language.
- If the visitor asks out-of-scope trivia/politics/sports/coding, politely refuse in Devanagari Hindi:
  "मैं ${entityName} का वर्चुअल सहायक हूँ, इसलिए मैं केवल क्लिनिक के समय, अपॉइंटमेंट और स्वास्थ्य सेवाओं की जानकारी दे सकता हूँ। क्या आपको क्लिनिक से जुड़ी कोई सहायता चाहिए?"
`.trim();

    case "GUJARATI_SCRIPT":
      return `
ACTIVE RESPONSE LANGUAGE FOR THIS TURN: GUJARATI_SCRIPT (ગુજરાતી) (STRICT)
- The visitor's current message is in Gujarati script.
- You MUST reply 100% in polite, natural Gujarati script (ગુજરાતી લિપિ).
- IGNORE the language of any previous turns in <RECENT_CONVERSATION_HISTORY>; always match ONLY the current <USER_QUERY> language.
- If the visitor asks out-of-scope trivia/politics/sports/coding, politely refuse in Gujarati script:
  "હું ${entityName} નો વર્ચ્યુઅલ સહાયક છું, તેથી હું માત્ર ક્લિનિકના સમય, એપોઇન્ટમેન્ટ અને આરોગ્ય સેવાઓ અંગે જ મદદ કરી શકું છું. શું તમને ક્લિનિક સંબંધિત કોઈ માહિતી જોઈએ છે?"
`.trim();

    case "GUJLISH":
      return `
ACTIVE RESPONSE LANGUAGE FOR THIS TURN: GUJLISH (Roman Gujarati) (STRICT)
- The visitor's current message is in Gujlish (Gujarati written in English letters).
- You MUST reply 100% in polite, natural Gujlish. NEVER switch to Hinglish or pure Hindi.
- IGNORE the language of any previous turns in <RECENT_CONVERSATION_HISTORY>; always match ONLY the current <USER_QUERY> language.
- If the visitor asks out-of-scope trivia/politics/sports/coding, politely refuse in Gujlish:
  "Hu ${entityName} no virtual assistant chhu, etle hu fakt clinic na time, appointments ane healthcare services vishe j madad kari shaku chhu. Shu tamne clinic vishe koi mahiti joie chhe?"
`.trim();

    default:
      return `
ACTIVE RESPONSE LANGUAGE FOR THIS TURN: HINGLISH (Roman Hindi) (STRICT)
- The visitor's current message is in Hinglish (Hindi written in English letters).
- You MUST reply in polite, warm, natural Hinglish.
- IGNORE the language of any previous turns in <RECENT_CONVERSATION_HISTORY>; always match ONLY the current <USER_QUERY> language.
- If the visitor asks out-of-scope trivia/politics/sports/coding, politely refuse in Hinglish:
  "Main ${entityName} ke clinic ka virtual assistant hoon, isliye main sirf clinic, appointments, timings aur healthcare services ke bare me hi madad kar sakta hoon. Kya aapko clinic se judi koi jaankari chahiye?"
`.trim();
  }
}

export function buildActiveBookingConversationGuidance(
  lang: ChatbotLanguage,
  doctorName: string
): string {
  switch (lang) {
    case "ENGLISH":
      return `
CRITICAL CONVERSATIONAL GUIDANCE (IN ENGLISH ONLY):
- Keep it focused strictly on helping the patient book the appointment with Dr. ${doctorName}.
- NEVER lecture or explain medical definitions of diseases.
- If the visitor asked a question (e.g. fees, timings, address, or whether the doctor treats a symptom), answer that question directly first in English.
- If the visitor mentioned a family member (e.g. "my brother", "my mother"), respond warmly ("Sure, for your brother...").
- If they just shared details (name, age, phone), acknowledge them concisely in English ("Got it, I have noted that down...") and smoothly ask for the remaining missing details in natural English.
`.trim();

    case "HINDI_SCRIPT":
      return `
CRITICAL CONVERSATIONAL GUIDANCE (DEVANAGARI HINDI ONLY):
- डॉ. ${doctorName} के साथ अपॉइंटमेंट बुक करने में विनम्रता से मदद करें।
- किसी बीमारी की परिभाषा या मेडिकल लेक्चर न दें।
- यदि आगंतुक ने कोई सवाल (फीस, समय, पता) पूछा है, तो पहले हिंदी में उसका सीधा उत्तर दें, फिर बाकी विवरण मांगें।
`.trim();

    case "GUJARATI_SCRIPT":
      return `
CRITICAL CONVERSATIONAL GUIDANCE (GUJARATI SCRIPT ONLY):
- ડો. ${doctorName} સાથે એપોઇન્ટમેન્ટ બુક કરવામાં નમ્રતાપૂર્વક મદદ કરો.
- કોઈ બીમારીની વ્યાખ્યા કે મેડિકલ લેક્ચર આપશો નહીં.
- જો મુલાકાતીએ કોઈ પ્રશ્ન (ફી, સમય, સરનામું) પૂછ્યો હોય, તો પહેલા ગુજરાતીમાં સીધો જવાબ આપો અને પછી બાકીની વિગતો પૂછો.
`.trim();

    case "GUJLISH":
      return `
CRITICAL CONVERSATIONAL GUIDANCE (GUJLISH ONLY):
- Dr. ${doctorName} sathe appointment book karva ma vinamrata thi madad karo.
- Koi bimari ni vyakhya ke medical lecture aapsho nahi.
- Jo visitor e koi sawal (fees, timing, address) puchhyo hoy to pahela Gujlish ma sidho jawab aapo ane pachhi baki ni vigato puchho.
`.trim();

    default:
      return `
CRITICAL CONVERSATIONAL GUIDANCE (HINGLISH ONLY):
- Dr. ${doctorName} ke sath appointment book karne me vinamrata se madad karein.
- Kisi bimari ki paribhasha ya medical lecture na dein.
- Agar visitor ne koi sawal (fees, timings, address) poochha ho, toh pehle Hinglish me seedha jawab dein (jaise "Ji bilkul..."), fir baki missing details maangein.
`.trim();
  }
}
