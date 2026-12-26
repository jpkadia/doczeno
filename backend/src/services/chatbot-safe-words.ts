import { fold, isVocabularyWord, words } from "./chatbot-specialty";

/**
 * The only words of a patient's message that may be sent to the outside classifier.
 *
 * Lower-case names ("my friend rohan patel has...") cannot be recognized reliably, so
 * nothing is removed from the message; instead only known everyday and health words are
 * copied out of it. A name, place or company is simply not on the list. Words that are
 * also common first names (asha, jyoti, roshni, kiran, sapna, tara) are left out on purpose.
 */
const list = `
i me my mine we our us he him his she her they them their it its this that these those who which what when where while
a an the and or but so because then than as if not no never none any some all both each every much many more most less least few several
am is are was were be been being do does did done have has had having can cannot could will would should may might must
to of in on at by for from with without into over under between behind near around through during after before since until about again
up down out off back front side left right upper lower top bottom middle inside outside inner outer whole half part parts area spot spots place point
one two three four five once twice first second last next daily weekly monthly yearly always often sometimes usually rarely suddenly slowly quickly
today yesterday day days night nights morning evening afternoon week weeks month months year years hour hours minute minutes time times long short
very too quite little bit lot lots only also just still even almost really extremely slightly constantly continuously
feel feels feeling felt get gets getting got go goes going gone come comes coming came become becomes make makes making keep keeps keeping
see sees seeing look looks looking hear hears hearing smell taste touch touching speak speaking talk talking swallow swallowing chew chewing eat eating drink drinking
sleep sleeping sleepy wake waking walk walking walks run running sit sitting stand standing bend bending lift lifting climb climbing move moving moves movement turn turning lie lying
breathe breathing write writing read reading hold holding open opening close closing shut start starts started starting stop stops stopped stopping happen happens happening
think thinking remember forget forgetting forgets concentrate focus work working study exercise bath bathing wash washing travel travelling
hurts hurting sore soreness stiff stiffness tight tightness heavy heaviness weak weakness loose hard soft swollen swelling swell lump lumps bump bumps knot
burn burning burns sting stinging prick pricking itch itching itchy tingle tingling numb numbness cramp cramps cramping spasm spasms twitch twitching twitches shake shaking shakes shiver shivering tremble trembling jerk jerking jerks
throb throbbing pressure pull pulling pinch pinching crack cracks cracking click clicking pop popping grind grinding lock locked locking catch catching stuck slip slipping
bleed bleeds bleeding blood discharge pus fluid water watery leak leaking leaks drip dripping sticky foul smelly sweat sweating sweats drool drooling saliva
red redness blue black white yellow green brown pale dark light colour color coloured patch patches mark marks line lines ring rings blister blisters boil boils ulcer ulcers wound wounds cut cuts sore sores bruise bruises bruising scab peel peeling flaky dry dryness oily wet cold hot warm warmth
big small large tiny thick thin round flat raised crooked bent curved straight broken cracked split falling fall falls fell growing grow grows grew growth shrinking bigger smaller larger shape size length
strange unusual odd weird different abnormal normal funny sudden severe mild moderate constant recurring repeated frequent bad worse worst better same new old sharp dull deep shooting
problem problems issue issues trouble difficulty difficult complaint concern condition symptom symptoms sickness illness disease attack attacks episode episodes
unable able hardly barely blurry blurred double vision sight blind blindness deaf voice hoarse noise noises sound sounds ringing buzzing snore snoring gasping
dizzy dizziness faint fainting balance unsteady confused confusion memory mood sad sadness crying cry fear afraid scared angry anger worry worried nervous stress panic lonely thoughts dream dreams nightmare nightmares
hungry hunger thirst thirsty appetite weight gain gaining lose losing loss vomit nausea burp burping hiccup hiccups gas bloated digestion stool stools urine urinate urination toilet motion
body skin hair scalp head forehead temple face cheek cheeks chin jaw eyelid eyelids eyebrow eyelash lip lips mouth tongue tooth teeth gums throat tonsils neck nape shoulder shoulders armpit armpits arm arms elbow elbows forearm wrist wrists hand hands palm palms finger fingers thumb thumbs nail nails
chest rib ribs breast breasts nipple nipples belly navel abdomen stomach waist hip hips groin buttock buttocks thigh thighs knee knees calf calves shin shins ankle ankles heel heels foot feet sole soles toe toes toenail toenails joint joints bone bones muscle muscles nerve nerves vein veins spine back tailbone
child children baby infant boy girl man woman male female husband wife mother father son daughter brother sister friend parent parents grandmother grandfather uncle aunt patient person old young elderly
food milk medicine medicines injection sun sunlight dust smoke cold weather heat rain insect mosquito bite bites sting shoes chair screen mobile computer
treatment surgery operation report checkup scan test accident injury injured hit
mera meri mere mujhe muje mujhko hum hamara hame main mai mein me ka ki ke ko se par pe tak wala wali wale aur ya lekin kyunki jab tab agar toh phir fir bhi hi na nahi nahin mat bina
hai hain tha thi the ho hota hoti hote hua hui hue raha rahi rahe rehta rehti rehte gaya gayi gaye jata jati jate jaata jaati jaate aata aati aate aaya aayi aane jana jaana lagta lagti lagte laga lagi lage lagna karta karti karte karne karna kar kiya deta deti dete leta leti lete lene pata padta padti padte pad
chalna chalne chalta chalti chalte uthna uthne uthta uthti baithna baithne baithta baithti sona sone sota soti sote khana khane khata khati peena peene pina pine peeta bolna bolne bolta bolti sunna sunne sunta dekhna dekhne dekhta dikhna dikhta dikhai sunai chabana chabane nigalna nigalne jhukna jhukne mudna daudna daudne chadhna chadhne utarna utarne likhna likhne pakadna pakadne kholna kholne band khulta khulti khulte khulna
neend nind sapne darr dar dara gussa rona rone udaas akela ghabrahat bechaini chinta yaad bhool bhoolna bhulna aadat
raat din subah shaam dopahar roz roj kabhi hamesha baar bar abhi pehle pahle baad kuch kuchh thoda thodi thode zyada jyada bahut bohot bahot kam bilkul achanak dheere jaldi lagatar mahine hafte saal ghante
ajeeb ajib alag purana purani purane naya nayi naye bada badi bade chhota chhoti chhote chota choti chote lamba lambi moti patla patli tedha tedhi tedhe teda sidha seedha sakht naram gehra gehri halka halki tez tej
lal laal kala kali kale safed peela peeli hara gulabi rang nishan nishaan dabba dhabba dhabbe line gol
dard jalan khujli sujan soojan sunn sunnpan jhunjhuni khinchav khichav khichaav akdan akad jakdan kamzori kamjori bhari bhaari thakan thakaan kaanpna kampan kaampna phadakna phadakta fadak phadak kapkapi pasina paseena
gaanth ganth gathan phunsi phunsiya phoda fodi chhala chhale zakhm jakhm ghaav ghav chot katna kata kat tut toot tuta toota tooti phat phata phati fati dabana dabane dabta khoon khun peep mawad pani paani ras badbu gandh awaaz awaz aawaz kat-kat tak
badhna badh badhta badhti badhte ghatna ghat ugna ug ugta ugte jhadna jhad jhadte girna gir girta girti girte nikalna nikal nikalta nikalti nikle bahna behna beh behta behti rukna ruk rukta rukti chipakna sukhna sukha sukhi gila
sharir badan shareer chamdi twacha baal sir sar matha maatha chehra gaal thuddi bhauhe hoth honth munh muh jeebh zubaan daant dant masude gala gale gardan kandha kandhe bagal baazu haath hath kohni kalai hatheli ungli ungliya ungliyon angutha angoothe nakhun naakhun naakhoon
chhati seena pasli pet nabhi kamar peeth kulha kulhe jaangh jangh ghutna ghutne pindli takhna edi aedi talwa talwe talve pair pairo pairon paanv paon jod haddi nas naso maspeshi
ek do teen char sab sabhi dono taraf tarf oopar upar uparr neeche niche andar bahar baahar aage peeche piche paas pass beech beechme samne tarah jaisa jaise jaisi waisa idhar udhar kahin
bol bole bola sun suno dekh uth baith khinch khinchti khinchta khichti khichta khichna khinchna khich hil hilta hilti hilna hilte ruk rukh phool phoolta phoolti phoolna fool foolna phula sikudna sikud murjhana
jabda jabde jabdo jabada jabade talu taalu kanpati kaanpati gudgudi gudgudee chubhan chubhna chubhta chubhti chubh tapakna tapkna khat khatkhat kat katkat karkarahat chipchipa chipchipi khurdura khujana khujata khujati
pana paana pata paati paate pa paata sakta sakti sakte chubhe dhadkan dhadak dhadakta tez saans sans hichki dakar ulti matli chakkar behosh behoshi jhatka jhatke latak latakta sunaai dikhaai pakad
bas yun aise waise ghoom ghoomna ghoomne ghoomta ghoomti ghum ghumna ghumta
taklif takleef pareshani dikkat samasya bimari mahsoos mehsoos asar halat haalat
bachcha bachche bachchi beta beti bachcho pati patni maa pita mata papa mummy bhai behen bahen dost dada dadi nana nani chacha chachi buzurg mahila aadmi aurat ladka ladki mareez
khaana khane dudh doodh dawa dawai dhoop dhool thand thandi garmi garam mausam machhar kida keeda
maru mari mara mane amne tame ne no ni nu na ma thi par ane ke pan jyare tyare chhe che hatu hati thay thayu thaya thai thaya rahyu rahyo rahi rahe aave aavto aavti aavtu lage lagyu lagtu kare karu karva karta jato jati nathi vagar
divas raatre savare saanje roje kyarek hamesha haju pachhi pahela thodu thodi ghanu ghani bahu vadhare ochhu achanak dhime mahina athvadiya varas kalak
ajab judu junu navu motu nanu lambu jadu patlu vanku sidhu kadak naram undu halvu bhare laal kalu dholu pilu lilu dagh rang
dukhavo dukhe dukhavo baltra balatra khanjval khanjvaal sojo sujan khenchan khenchay kamjori thak dhrujari dhruje parsevo gaanth folli folla gha vagyu tutyu fatyu lohi paru vaas avaj
sharir mathu vaal chahero aankh kaan naak gaal hoth modhu jeebh daant gardan khabho bagal haath koni kandu hatheli aangli angutho nakh chhati pet kamar vaso sathal ghutan pag edi talyu sandho hadka nas
chalva chalta uthva besva suva unghva ungh khava piva bolva sambhalva jova vaali valva utarva chadhva
balak dikro dikri chhokro chhokri mummy pappa patni ben bhai dada dadi
मैं मेरा मेरी मेरे मुझे हम हमारा का की के को से में पर तक और या लेकिन जब तब अगर तो फिर भी ही ना नहीं बिना है हैं था थी थे हो होता होती होते हुआ हुई हुए रहा रही रहे गया गई गए जाता जाती जाते आता आती आते आया आई लगता लगती लगते लगा करता करती करते करने कर देता लेता पड़ता
चलना चलने चलता चलती चलते उठना उठने बैठना बैठने सोना सोने सोता खाना खाने पीना पीने बोलना बोलने सुनना सुनने देखना देखने दिखना दिखता निगलना निगलने झुकना झुकने दौड़ना दौड़ने चढ़ना चढ़ने नींद सपने डर गुस्सा रोना उदास बेचैनी याद आदत
रात दिन सुबह शाम दोपहर रोज कभी हमेशा बार अभी पहले बाद कुछ थोड़ा थोड़ी ज्यादा बहुत कम अचानक धीरे लगातार महीने हफ्ते साल घंटे अजीब अलग पुराना नया बड़ा बड़ी छोटा छोटी लंबा मोटा पतला टेढ़ा टेढ़े सख्त नरम गहरा हल्का तेज लाल काला काले सफेद पीला रंग निशान धब्बे
दर्द जलन खुजली सूजन सुन्न खिंचाव अकड़न कमजोरी भारी थकान कंपन फड़कना पसीना गांठ फुंसी फोड़ा घाव चोट खून मवाद पानी बदबू आवाज शरीर त्वचा बाल सिर माथा चेहरा गाल होंठ मुंह जीभ दांत गला गर्दन कंधा हाथ कोहनी कलाई हथेली उंगली अंगूठा नाखून छाती पसली पेट नाभि कमर पीठ कूल्हा जांघ घुटना घुटने पिंडली टखना एड़ी तलवा तलवे पैर जोड़ हड्डी नस तकलीफ परेशानी दिक्कत समस्या बीमारी महसूस बच्चा बच्चे बेटा बेटी पति पत्नी मां पिता भाई बहन दोस्त
હું મારું મારી મારા મને અમે નો ની નું ને ના માં થી પર અને કે પણ જ્યારે ત્યારે છે હતું હતી થાય થયું થઈ રહ્યું રહ્યો રહી આવે આવતું લાગે લાગ્યું કરે કરવા જાય નથી વગર દિવસ રાત્રે રાત સવારે સાંજે રોજ ક્યારેક હંમેશા હજુ પછી પહેલા થોડું થોડી ઘણું બહુ વધારે ઓછું અચાનક ધીમે મહિના અઠવાડિયા વરસ કલાક અજીબ અલગ જૂનું નવું મોટું નાનું લાંબું જાડું પાતળું વાંકું કડક નરમ ઊંડું હળવું ભારે લાલ કાળું સફેદ પીળું ડાઘ રંગ
દુખાવો દુખે બળતરા ખંજવાળ સોજો ખેંચાણ નબળાઈ થાક ધ્રુજારી પરસેવો ગાંઠ ફોલ્લી ઘા વાગ્યું લોહી પરુ વાસ અવાજ શરીર ચામડી માથું વાળ ચહેરો આંખ કાન નાક હોઠ મોઢું જીભ દાંત ગળું ગરદન ખભો હાથ કોણી કાંડું હથેળી આંગળી અંગૂઠો નખ છાતી પેટ કમર પીઠ સાથળ ઘૂંટણ પગ એડી સાંધો હાડકું નસ ચાલવા બેસવા સૂવા ઊંઘ ખાવા પીવા બોલવા તકલીફ સમસ્યા બાળક દીકરો દીકરી પતિ પત્ની મમ્મી પપ્પા ભાઈ બહેન મિત્ર`;
const safe = new Set(words(list).split(" ").map(fold));

// Medical terms are recognizable by their endings; names do not have them.
const medicalEnding = /^\p{L}{3,}(?:itis|osis|oses|emia|aemia|algia|oma|omas|opathy|pathic|phobia|ectomy|plasty|scopy|mania|uria|plegia|paresis|megaly|rrhea|rrhoea|rrhagia|trophy|sclerosis|stenosis|genesis|edema|oedema|ectasia|philia|dynia|esthesia|aesthesia|itus|iasis)$/u;

// Spelled differently, but folded to a word on the list ("jala", burnt).
const surnames = new Set(["zala"]);

export function isSafeWord(word: string) {
  return !surnames.has(word) && (safe.has(fold(word)) || medicalEnding.test(word) || isVocabularyWord(word));
}

/** Words that say something about the problem, not only grammar such as "mujhe ... hai". */
const grammar = new Set(words(`i me my mine we our us he him his she her they them their it its this that these those who which what when where while a an the and or but so because then than as if not no any some all
  am is are was were be been do does did done have has had can could will would should to of in on at by for from with into since about very too also just please want need person patient friend husband wife mother father son daughter brother sister child baby man woman
  get gets getting got feel feels feeling felt go going come coming day days night morning evening week month year time
  mera meri mere mujhe muje hum main mai mein me ka ki ke ko se par pe tak aur ya jab tab toh phir bhi hi na nahi hai hain tha thi the ho hota hoti hua hui raha rahi rahe gaya gayi jata jati aata aati lagta lagti laga karta karti karne karna kar kiya bahut bohot kuch thoda roz raat din subah shaam pati patni maa pita papa mummy bhai behen bahen dost beta beti bachcha bachche
  maru mari mara mane amne ne no ni nu ma thi ane pan chhe che thay thayu rahyu ben dikro dikri
  मैं मेरा मेरी मेरे मुझे का की के को से में पर और है हैं था थी हो होता होती रहा रही भाई बहन पति पत्नी बेटा बेटी दोस्त मां पिता બહેન ભાઈ મારું મારી મારા મને નો ની નું ને ના માં છે થાય અને`).split(" ").map(fold));
export const saysSomething = (safeWords: string[]) => safeWords.some(w => !grammar.has(fold(w)) && w.length > 2);
