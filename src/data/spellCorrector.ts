// src/data/spellCorrector.ts
// 100% offline spell-checking and autocorrection engine powered by the local
// Panga lexicon, core English word corpus, common-typo rules, morphological
// inflection checks, and Damerau-Levenshtein candidate ranking.

import { OFFLINE_LEXICON } from "./pangaAppsLexicon";

// Curated core English vocabulary (~1,500+ high-frequency & practical words)
// combined at module init with OFFLINE_LEXICON entries and synonyms.
const CORE_WORDS_RAW = `
a able about above accept according account across act action activity actually add address admit adult affect after again against age agency agent ago agree agreement ahead air all allow almost alone along already also although always am american among amount analysis and animal another answer any anyone anything appear apply approach area argue arm around arrive art article artist as ask assume at attack attention attorney audience author authority available avoid away
baby back bad bag ball bank bar base be beat beautiful because become bed before begin behavior behind believe benefit best better between beyond big bill billion bit black blood blue board body book born both box boy break bring brother budget build building business but buy by
call camera campaign can cancer candidate capital car card care career carry case catch cause cell center central century certain certainly chair challenge chance change character charge check child choice choose church citizen city civil claim class clear clearly close coach cold collection college color come commercial common community company compare computer concern condition conference congress consider consumer contain continue control cost could country couple course court cover create crime cultural culture cup current customer cut
dark data daughter day dead deal death debate decade decide decision deep defense degree democrat democratic describe design despite detail determine develop development die difference different difficult dinner direction director discover discuss discussion disease do doctor dog door down draw dream drive drop drug during
each early east easy eat economic economy edge education effect effort eight either election else employee end energy enjoy enough enter entire environment environmental especially establish even evening event ever every everybody everyone everything evidence exactly example executive exist expect experience expert explain eye
face fact factor fall family far fast father fear federal feel feeling few field fight figure fill film final finally financial find fine finger finish fire firm first fish five floor fly focus follow food foot for force foreign forget form former forward four free friend from front full fund future
game garden gas general generation get girl give glass go goal good government great green ground group grow growth guess gun guy
hair half hand hang happen happy hard have he head health hear heart heat heavy help her here herself high him himself his history hit hold home hope hospital hot hotel hour house how however huge human hundred husband
i idea identify if image imagine impact important improve in include including increase indeed indicate individual industry information inside instead institution interest interesting international interview into investment involve issue it item its itself
job join just
keep key kid kill kind kitchen know knowledge
land language large last late later laugh law lawyer lay lead leader learn least leave left leg legal less let letter level lie life light like likely line list listen little live local long look lose loss lot love low
machine magazine main maintain major majority make man manage management manager many market marriage material matter may maybe me mean measure media medical meet meeting member memory mention message method middle might military million mind minute miss mission model modern moment money month more morning most mother mouth move movement movie mr mrs much music must my myself
name nation national natural nature near nearly necessary need network never new news newspaper next nice night no none nor north not note nothing notice now number
occur of off offer office officer official often oh oil ok old on once one only onto open operation opportunity option or order organization other others our out outside over own
page pain painting paper parent part participant particular particularly partner party pass past patient pattern pay peace people per perform performance perhaps period person personal phone physical pick picture piece place plan plant play player pm point police policy political politics poor popular population position positive possible power practice prepare present president pressure pretty prevent price private probably problem process produce product production professional professor program project property protect prove provide public pull purpose push put
quality question quickly quite
race radio raise range rate rather reach read ready real reality realize really reason receive recent recently recognize record red reduce reflect region relate relationship religious remain remember remove report represent republican require research resource respond response responsibility rest result return reveal rich right rise risk road rock role room rule run
safe same save say scene school science scientist score sea season seat second section security see seek seem sell send senior sense series serious serve service set seven several sex sexual shake share she shoot short shot should shoulder show side sign significant similar simple simply since sing single sister sit site situation six size skill skin small smile so snow so social society soldier some somebody someone something sometimes son song soon sort sound source south southern space speak special specific speech spend sport spring staff stage stand standard star start state statement station stay step still stock stop store story strategy street strong structure student study stuff style subject success successful such suddenly suffer suggest summer support sure surface system
table take talk task tax teach teacher team technology television tell ten tend term test than thank that the their them themselves then theory there these they thing think third this those though thought thousand threat three through throughout throw thus time to today together tonight too top total touch toward town trade traditional training travel treat treatment tree trial trip trouble true truth try turn tv two type
under understand unit until up upon us use usually
value various very victim view violence visit voice vote
wait walk wall want war watch water way we weapon wear week weight well west western what whatever when where whether which while white who whole whom whose why wide wife will win wind window wish with within without woman wonder word work worker world worry would write writer wrong
yard yeah year yes yet you young your yourself
able absent absolute absorb abstract abuse academic accent accept access accident accompany accomplish accord account accurate accuse achieve acid acquire across act action activate active adapt add addict addition additional address adequate adjust administer admire admit adopt adult advance advantage affair affect afford afraid after afternoon afterwards again against age agency agenda agent aggressive agree ahead aid aim air aircraft airline airport alarm album alcohol alert alike alive all allege allow almost alone along already also alter alternative although altogether always amazing ambition among amount analyze ancient and anger angle angry animal ankle anniversary announce annual another answer anticipate anxiety any anybody anymore anyone anything anyway anywhere apart apartment apologize apparent appeal appear apple apply appoint appreciate approach appropriate approve approximate architect archive area argue arise arm army around arrange arrest arrive arrow art article artificial artist as ash aside ask asleep aspect assault asset assign assist associate assume assure astonish at athlete atmosphere attach attack attempt attend attention attitude attorney attract attribute audience author authority auto automatic autumn available average avoid awake award aware away awesome awful awkward
baby back background backward bacteria bad bag bake balance ball ban band bang bank bar bare bargain bark barrel barrier base baseball basic basically basis basket bat bath bathroom battery battle bay be beach beam bean bear beard beat beauty became become bed bedroom bee beef been beer before begin behalf behave behind belief believe bell belong below belt bench bend beneath benefit beside best bet better between beyond bias bicycle bid big bike bill billion bind biology bird birth birthday bit bite bitter black blade blame blank blanket blast blend bless blind block blond blood bloom blow blue board boast boat body boil bold bolt bomb bond bone bonus book boom boot border bore born borrow boss both bother bottle bottom bounce bound boundary bow bowl box boy brain branch brand brave bread break breakfast breast breath breathe breed breeze brick bride bridge brief bright brilliant bring broad broke broken bronze broom brother brown brush bubble bucket budget buffer bug build building bulb bulk bull bullet bunch bundle burden bureau burn burst bury bus bush business busy but butter button buy buyer buzz by
cabin cabinet cable cafe cage cake calculate calendar call calm camera camp campaign campus can cancel cancer candidate candle candy cane canvas cap capable capacity cape capital captain capture car carbon card care career careful carefully cargo carpet carry cart carve case cash cast castle cat catalog catch category cattle cause caution cave cease ceiling celebrate celebrity cell cement cemetery cent center central century ceremony certain certainly chain chair chairman chalk challenge chamber champion chance change channel chaos chapter character characteristic characterize charge charity charm chart chase chat cheap cheat check cheek cheer cheese chef chemical chest chew chicken chief child childhood chill chin chip chocolate choice choose chop chorus chosen christian chronic chunk church cigarette cinema circle circuit circumstance cite citizen city civil civilian claim clap clarify clarity class classic classroom clay clean clear clearly clerk click client cliff climate climb clinic clip clock close closely closer closet cloth clothe clothes cloud club clue cluster coach coal coast coat code coffee coin coincide cold collapse collar colleague collect collection college colony color column combination combine come comedy comfort comfortable command comment commerce commercial commission commit commitment committee common communicate communication community company compare comparison compete competition competitive competitor complain complaint complete completely complex complicate component compose composition compound compound comprehensive comprise computer conceal concentrate concept concern concert conclude conclusion concrete condemn condition conduct confer conference confess confidence confident confirm conflict conform confront confuse confusion congress connect connection conscious consensus consent consequence conservative consider considerable consist consistent constant constantly construct construction consult consumer contact contain container contemporary content contest context continue continuous contract contrast contribute contribution control controversial controversy convention conventional conversation convert convey convince cook cookie cool cooperate coordinate cop cope copy copyright cord core corn corner corporate corporation correct correspond cost cottage cotton couch cough could council count counter country county couple courage course court cousin cover cow crack craft crash crawl crazy cream create creation creative creator creature credit crew cricket crime criminal crisis crisp criteria critic critical criticism criticize crop cross crowd crucial crude cruel cruise crush cry crystal cube cuff cultivate cultural culture cup cupboard curb cure curiosity curious curl currency current currently curriculum curtain curve cushion custom customer cut cute cycle
dad daily damage damp dance danger dangerous dare dark darkness data database date daughter dawn day dead deadline deal dealer dear death debate debt decade decay decent decide decision deck declare decline decorate decrease dedicate deep deeply defeat defend defense deficit define definite definitely degree delay delete deliberate delicate delight deliver delivery demand democracy democrat democratic demonstrate denial dense dent deny depart department depend dependent deposit depress depth derive describe description desert deserve design designer desire desk desperate despite destroy destruction detail detect detective determine develop developer development device devil devote diagram dial dialogue diamond diary dictate dictionary did die die diet differ difference different difficult difficulty dig digital dignity dilemma dimension diminish dine dinner dip direct direction directly director dirt dirty disagree disappear disappoint disaster disc discipline disclose discount discover discovery discuss discussion disease dish dismiss disorder display dispute distance distant distinct distinguish distribute district disturb dive diverse diversity divide divine division divorce dizzy do dock doctor document dog dollar domain domestic dominant dominate donate done donkey donor door dose dot double doubt dough down download downtown dozen draft drag dragon drain drama dramatic dramatically draw drawer drawing dream dress drift drill drink drip drive driver drop drown drug drum drunk dry duck due dull dumb dump duplicate durable duration during dust duty dynamic
each eager ear early earn earth ease easily east eastern easy eat echo ecology economic economics economist economy edge edit edition editor educate education educator effect effective effectively efficiency efficient effort egg eight either elaborate elbow elder elect election electric electricity electronic element elephant elevate elevator eleven eliminate elite else elsewhere email embarrass embassy embrace emerge emergency emotion emotional emphasis emphasize employ employee employer employment empty enable enclose encounter encourage end endless endorse endure enemy energy enforce engage engine engineer engineering enhance enjoy enormous enough enrich ensure enter enterprise entertain entertainment entire entirely entitle entity entrance entry envelope environment environmental envy episode equal equally equation equip equipment equivalent era erase error escape especially essay essential establish estate estimate etc eternal ethics ethnic euro evaluate even evening event eventually ever every everybody everyday everyone everything everywhere evidence evident evil evolve exact exactly exam examination examine example exceed excellent except exception excess exchange excite excited excitement exclude excuse execute executive exercise exhaust exhibit exist existence existing exit expand expect expectation expense expensive experience experiment expert explain explanation explode explore explosion export expose express expression extend extension extensive extent external extra extraordinary extreme extremely eye
fabric face facility fact factor factory fade fail failure faint fair fairly faith fall false fame familiar family famous fan fancy fantastic far fare farm farmer farther fashion fast fasten fat fatal fate father fault favor favorite fear feather feature federal fee feed feedback feel feeling fellow female fence ferry festival fetch fever few fiber fiction field fierce fifteen fifth fifty fight figure file fill film filter final finally finance financial find finding fine finger finish fire firm first fish fist fit five fix flag flame flash flat flavor flaw flee fleet flesh flex flight flip float flock flood floor flour flow flower fluid flush fly foam focus fog fold folk follow following fond food fool foot football for forbid force forecast forehead foreign forest forever forget forgive fork form formal format former formula forth fortunate fortunately fortune forty forward fossil foster fought found foundation fountain four fourth fraction fragile frame framework frank frankly fraud free freedom freeze freight french frequency frequent frequently fresh friction friend friendly friendship frighten frog from front frost frown frozen fruit frustrate fry fuel full fully fun function fund fundamental funeral funny fur furious furnace furniture furthermore fuse future
gadget gain galaxy gallery gallon gamble game gang gap garage garbage garden garlic garment gas gasoline gate gather gauge gay gaze gear gender gene general generally generate generation generous genius genre gentle gentleman gently genuine gesture get ghost giant gift giggle ginger girl give glad glance glare glass gleam glide glimpse glitter globe gloom gloomy glory glove glow glue go goal goat god gold golden golf gone good goodbye goods goose gossip got govern government governor grab grace grade gradual gradually grain grand grandfather grandmother grant grape graph grasp grass grateful grave gravity gray great greatly greed greedy green greet grief grill grim grin grind grip groan grocery groom groove gross ground group grow growth guarantee guard guess guest guidance guide guideline guilt guilty guitar gulf gum gun gut guy gym
habit habitat hack hail hair half hall hallway halt hammer hand handful handle handsome hang happen happily happiness happy harbor hard hardly hardware harm harmony harsh harvest haste hasty hat hatch hate haul have hawk hay hazard he head headache headline headquarters heal health healthy hear hearing heart heat heaven heavily heavy heel height heir helicopter hell hello helmet help helpful helpless hemisphere hem hemisphere hence her herb herd here heritage hero hers herself hesitate hide high highlight highly highway hike hill him himself hint hip hire his historian historic historical history hit hive hobby hockey hold hole holiday hollow holly holy home homeless homework honest honestly honey honor hook hop hope hopeful hopefully horizon horizontal horn horror horse hose hospital host hostile hot hotel hour house household hover how however huge human humble humor hundred hung hunger hungry hunt hurdle hurl hurry hurt husband hut hybrid hypothesis
i ice icon idea ideal identify identity ideology idiot idle if ignore ill illegal illness illuminate illusion illustrate image imagination imagine imitate immediate immediately immense immigrant immune impact impair impatient implement implication imply import importance important impose impossible impress impression impressive improve improvement impulse in incentive inch incident include including income incorporate increase incredible indeed independent index indicate indication individual indoor induce industrial industry inevitable inevitably infant infect infection infer infinite inflation influence inform information ingredient inhabit inherent initial initially inject injure injury ink inland inn inner innocent input inquire inquiry insect insert inside insight insist inspect inspire install instance instant instead instinct instruct instruction instrument insult insurance intact integrate integrity intellect intellectual intelligence intelligent intend intense intensity intent intention interact interest interested interesting interfere interior internal international internet interpret interrupt interval intervene interview intimate into introduce introduction invade invalid invent invention invest investigate investigation investment investor invisible invite involve inward iron irony island isolate issue it item its itself
jacket jail jam jar jaw jazz jealous jeans jelly jerk jet jewel job jog join joint joke journal journalist journey joy judge judgment juice jump junction june jungle junior junk just justice justify
keen keep keeper kettle key keyboard kick kid kidnap kidney kill killer kilogram kilometer kind kindly kindness king kingdom kiss kit kitchen kite kitten knee kneel knew knife knight knit knob knock knot know knowledge known
label labor laboratory lace lack ladder lady laid lake lamb lame lamp land landing landlord landmark landscape lane language lap large largely laser last late lately later latest latter laugh laughter launch laundry law lawn lawsuit lawyer lay layer lazy lead leader leadership leading leaf league leak lean leap learn least leather leave lecture left leg legacy legal legend legislate legislation legitimate leisure lemon lend length lens less lesson let letter level lever liable liberal liberate liberty library license lick lid lie life lift light lighten lighter lightly lightning like likely likewise limb limit limitation limited limp line linear linen linger link lion lip liquid list listen listener literally literary literature little live lively liver living load loaf loan lobby local locate location lock lodge log logic logical lonely long look loop loose loosen lord lose loss lost lot loud loudly lounge love lovely lover low lower loyal loyalty luck lucky luggage lump lunch lung luxury
machine mad made magic magnet magnetic magnificent maid mail main mainly maintain maintenance major majority make maker makeup male mall mama manage management manager mandate manipulate manner mansion manual manufacture manufacturer many map marble march margin marine mark market marketing marriage married marry mask mass massive master match mate material math matter mature maximum may maybe mayor me meal mean meaning meaningful means meanwhile measure measurement meat mechanic mechanical mechanism medal media medical medicine medium meet meeting melt member membership memory mend mental mention menu merchant mercy mere merely merge merit mess message messy metal meter method metric metro mexican mice micro middle might mild mile military milk mill million mimic mind mine mineral minimal minimize minimum minister minor minority minus minute miracle mirror misery miss missile missing mission mistake mix mixture mobile mock mode model moderate modern modest modify moist moisture mold molecule mom moment momentum money monitor monkey monster month monthly mood moon moral more moreover morning mortal mortgage most mostly mother motion motivate motivation motive motor mount mountain mouse mouth move movement movie much mud mug multiple multiply murder muscle museum mushroom music musical musician must mutual my myself mysterious mystery
nail naive naked name namely nap napkin narrow nation national native natural naturally nature naval navigate near nearby nearly neat neatly necessary necessity neck need needle negative neglect negotiate neighborhood neither nephew nerve nervous nest net network neutral never nevertheless new newly news newspaper next nice nicely nickname niece night nightmare nine ninety ninth nitrogen no noble nobody nod noise noisy nominal none nonetheless nonsense noon nor normal normally north northern nose not notable notably note notebook nothing notice notify notion noun novel november now nowhere nuclear nude nuisance number numerous nurse nut nutrition
oak obey object objection objective obligation oblige obscure observe observer obstacle obtain obvious obviously occasion occasional occasionally occupy occur ocean october odd odds of off offend offense offensive offer office officer official often oh oil okay old olympic omit on once one onion online only onto open openly opera operate operation operator opinion opponent opportunity oppose opposite opposition opt optic optical optimal optimism optimistic option or oral orange orbit orchard order ordinary organ organic organization organize orient origin original originally other others otherwise ought our ours ourselves out outcome outdoor outer outfit outing outlet outline output outside outstanding oven over overall overcome overflow overhead overlap overlook overnight oversee overtake overwhelm owe owl own owner ownership oxygen
pace pack package pad paddle page paid pain painful paint painter painting pair palace pale palm pan panel panic pant pants paper parade parallel parcel pardon parent park parking parliament part partial partially participate particle particular particularly partly partner partnership party pass passage passenger passion passive past paste pat patch patent path patience patient patrol patron pattern pause pave paw pay payment peace peaceful peak peanut pear pearl peasant peculiar pedal peek peel peer pen penalty pencil pending penetrate penguin penny people pepper per perceive percent percentage perception perch perfect perfectly perform performance perhaps peril period permanent permission permit persist person personal personality personally perspective persuade pest pet petal petition petrol petty phase phenomenon philosophy phone photo photograph photographer phrase physical physically physician physics piano pick pickle picture pie piece pier pierce pig pigeon pile pill pillar pillow pilot pin pinch pine pink pint pioneer pipe pistol pit pitch pitcher pity pixel pizza place plain plainly plan plane planet plank plant plastic plate platform play player plaza plea plead pleasant please pleased pleasure pledge plenty plot plow pluck plug plum plumb plumber plunge plural plus pocket poem poet poetry point poison pole police policy polish polite political politician politics poll pollute pollution pond pony pool poor pop popular popularity population porch pork port portable porter portion portrait pose position positive possess possession possibility possible possibly post postal poster pot potato potential potentially pound pour poverty powder power powerful practical practically practice praise pray prayer preach precede precious precise precisely predict prefer preference pregnant prejudice preliminary premier premise premium prepare prescribe presence present presentation preserve preside president press pressure presumably presume pretend pretty prevail prevent previous previously price pride priest primarily primary prime primitive prince princess principal principle print prior priority prison prisoner privacy private privilege prize probable probably problem procedure proceed process proclaim produce producer product production productive profession professional professor profile profit program progress prohibit project prominent promise promote prompt proof proper properly property proportion proposal propose prospect protect protection protein protest proud proudly prove provide provided province provision provoke prune psychology pub public publication publicity publish publisher pudding puddle puff pull pulse pump pumpkin punch punish punishment pupil purchase pure purely purple purpose purse pursue pursuit push put puzzle pyramid
quarter queen queer quest question queue quick quickly quiet quietly quilt quit quite quiz quote
rabbit race racial racism rack radar radial radiation radical radio radius rage raid rail railroad rain rainbow raise rake rally ram ranch random range rank rapid rapidly rare rarely rat rate rather ratio rational raw ray reach react reaction read reader readily reading ready real realistic reality realize really realm rear reason reasonable reasonably rebel rebuild recall receipt receive recent recently reception recipe recipient recite reckless recognize recommend record recover recovery recruit red reduce reduction refer reference refine reflect reflection reform refrain refuge refund refuse regain regard regardless regime region regional register regret regular regularly regulate regulation reinforce reject relate relation relationship relative relatively relax release relevant reliable relief relieve religion religious rely remain remainder remark remarkable remember remind reminder remote remove render renew rent repair repeat repeatedly replace reply report reporter represent representation representative reproduce republic republican request require requirement rescue research researcher resemble resent reserve reside resident resign resist resistance resolve resort resource respect respective respectively respond response responsibility responsible rest restaurant restore restrict restriction result resume retail retain retire retirement retreat return reveal revenge revenue reverse review revise revision revive reward rhetoric rhythm ribbon rice rich rid riddle ride rider ridge ridiculous rifle right rigid rim ring rinse riot rip ripe rise risk ritual rival river road roar roast rob robbery robe robot robust rock rocket rod role roll roman romance romantic roof room root rope rose rot rotate rough roughly round route routine row royal rub rubber rubbish rude rug ruin rule ruler rumor run runner rural rush rust ruthless
sacred sad saddle sadly safe safely safety sag said sail sailor saint sake salad salary sale salmon salon salt same sample sanction sand sandal sandwich sane sank satellite satisfy sauce saucer sausage save saving saw say scale scan scandal scare scared scary scatter scenario scene scent schedule scheme scholar scholarship school science scientific scientist scissors scope score scorn scout scramble scrap scrape scratch scream screen screw script scroll scrub scrutinize sculpt sculpture sea seal seam search season seat second secondary secret secretary section sector secure security see seed seek seem segment seize seldom select selection self selfish sell seller semester senate senator send senior sense sensible sensitive sentence separate separately sequence series serious seriously servant serve service session set setting settle settlement seven seventeen seventh seventy several severe severely sew sex sexual shade shadow shaft shake shall shallow shame shape share shark sharp sharply shatter shave she shed sheep sheer sheet shelf shell shelter shepherd shield shift shine shiny ship shirt shiver shock shoe shoot shop shore short shortly shot should shoulder shout shove show shower shrink shrug shut shutter shy sibling sick side sidewalk sideways siege sigh sight sign signal signature significance significant significantly silence silent silk silly silver similar similarly simple simplicity simply simulate simultaneous sin since sincere sincerely sing singer single sink sip sir sister sit site situate situation six sixteen sixth sixty size skate sketch ski skill skilled skin skip skirt skull sky slam slap slash slate slave sleep sleeve slice slide slight slightly slim slip slipper slit slogan slope slot slow slowly slug slumber slump sly small smart smash smell smile smoke smooth smoothly snack snag snail snake snap snare snatch sneak sneeze sniff snip snob snow soak soap soar sob soccer social socialism socialist society sock socket soda sodium sofa soft softly software soil solar soldier sole solely solemn solid solitary solution solve some somebody somehow someone something sometime sometimes somewhat somewhere son song soon soothe sophisticated sore sorrow sorry sort soul sound soup sour source south southern sovereign space spade span spanish spare spark sparkle sparrow spatial speak speaker special specialist specialize species specific specifically specify specimen spectacle spectacular speech speed spell spend sphere spice spider spike spill spin spine spiral spirit spiritual spit spite splash splendid split spoil spoke spoken sponge sponsor spontaneous spoon sport spot spouse spray spread spring sprinkle sprint sprout spur spy squad square squash squat squeeze squid squirrel stab stability stable stack stadium staff stage stagger stain stair stake stale stalk stall stamp stance stand standard standing star stare stark start startle starve state statement static station statistics statue status stay steady steadily steak steal steam steel steep steer stem step stereo stern stew stick sticky stiff still stimulate sting stink stir stitch stock stocking stomach stone stool stoop stop storage store stork storm story stout stove straight strain strand strange stranger strap straw strawberry stray streak stream street strength strengthen stress stretch strict strictly stride strike string strip stripe strive stroke stroll strong strongly struck structure struggle stubborn stuck student studio study stuff stumble stump stun stupid sturdy style subject subjective submit subordinate subscribe subsequent subsequently substance substantial substitute subtle subtract suburb subway succeed success successful successfully such suck sudden suddenly sue suffer sufficient sufficiently sugar suggest suggestion suicide suit suitable suite sulfur sum summarize summary summer summit summon sun sunday sunlight sunny sunset sunshine super superb superficial superior supermarket supervise supervisor supper supplement supply support suppose supposed supposedly suppress supreme sure surely surface surge surgeon surgery surplus surprise surprised surprising surprisingly surrender surround survey survival survive survivor suspect suspend suspicion suspicious sustain swallow swamp swan swap swarm sway swear sweat sweater sweep sweet swell swept swift swim swing swipe swirl switch sword swore sworn syllable symbol sympathetic sympathy symptom syndrome synonym synthesis synthetic system systematic
table tablet tackle tactic tag tail tailor take tale talent talk tall tame tan tangle tank tap tape target tariff task taste taught tax taxi tea teach teacher team tear tease technical technique technology tedious teen teenage teenager teeth telegram telephone telescope television tell temper temperature temple temporary tempt ten tenant tend tendency tender tennis tense tension tent tenth term terminal terminate terrace terrible terribly terrific territory terror terrorism terrorist test testify testimony text textile texture than thank thankful thanks thanksgiving that the theater their theirs them theme themselves then theology theoretical theory therapy there thereby therefore thermal these thesis they thick thief thigh thin thing think third thirst thirsty thirteen thirty this thorn thorough thoroughly those though thought thoughtful thousand thread threat threaten three threshold threw thrill thrive throat throne through throughout throw thrust thumb thump thunder thursday thus tick ticket tickle tide tidy tie tiger tight tightly tile till tilt timber time timely timer timetable timid tin tiny tip tiptoe tire tired tissue title to toad toast tobacco today toe together toil toilet token told tolerate toll tomato tomorrow ton tone tongue tonight too took tool tooth top topic torch tore torn torpedo torrent torture toss total totally touch tough tour tournament tow toward towards towel tower town toxic toy trace track tract tractor trade tradition traditional traffic tragedy tragic trail train trainer trait traitor tram tramp trample transfer transform transit translate translation transmit transparent transplant transport trap trash travel tray tread treasure treat treatment treaty tree trek tremble tremendous trend trial triangle tribe trick trickle trigger trim trio trip triple triumph trivial troop trophy tropical trouble troublesome trough trouser trousers trout truck true truly trump trumpet trunk trust truth try tub tube tuck tuesday tuft tug tulip tumble tummy tumor tuna tune tunnel turkey turn turtle tutor twelve twenty twice twig twilight twin twine twinkle twist two type typical typically tyrant
ugly ultimate ultimately umbrella unable unanimous uncle uncomfortable uncover under undergo undergraduate underground underline underlying undermine understand understanding undertake undo undoubtedly uneasy unemployed unemployment unexpected unexpectedly unfair unfortunately uniform unify union unique unit unite unity universal universe university unjust unknown unless unlike unlikely unlimited unload unlock unlucky unnecessary unpleasant unrest unsafe unsatisfactory unsatisfied until unusual unusually unveil up update upgrade uphold upon upper upright upset upside upstairs upward urban urge urgent us usage use used useful useless user usual usually utility utilize utter utterly
vacant vacation vaccine vacuum vague vain valid valley valuable value valve van vanish vanity vapor variable variation variety various vary vast vat vault vegetable vehicle veil vein velocity velvet vendor vent venture venue verb verbal verdict verify versatile verse version versus vertical very vessel vest veteran veto via viable vibrant vice vicinity vicious victim victory video view viewer vigor vigorous vile village villain vine vinegar violate violation violence violent violet violin virtual virtually virtue virus visible vision visit visitor visual vital vitamin vivid vocal voice void volcano volley volume voluntary volunteer vomit vote voter voucher vow vowel voyage vulgar vulnerable
wade wafer wag wage wagon waist wait waiter waitress wake walk wall wallet wander want war ward warden warehouse warfare warm warmth warn warning warrant warrior wary wash wasp waste watch water waterfall waterproof wave wax way we weak weaken weakness wealth wealthy weapon wear weary weather weave web wedding wedge wednesday weed week weekend weekly weep weigh weight weird welcome weld welfare well went were west western wet whale what whatever wheat wheel when whenever where whereas whereby wherever whether which whichever while whilst whim whine whip whirl whisk whisker whiskey whisper whistle white who whoever whole wholly whom whose why wicked wide widely widen widespread widow width wife wild wilderness wildlife will willing willingly willow win wince wind window windy wine wing wink winner winter wipe wire wisdom wise wish wit witch with withdraw wither withhold within without witness witty wizard woke wolf woman women won wonder wonderful wonderfully wood wooden wool word work worker workforce workload workout workshop world worldwide worm worn worry worse worship worst worth worthless worthy would wound wove wrap wrath wreath wreck wrench wrestle wretch wring wrinkle wrist write writer writing written wrong wrote wrung
x-ray
yacht yam yank yard yarn yawn year yearly yearn yeast yell yellow yelp yes yesterday yet yield yoga yogurt yolk you young youngster your yours yourself yourselves youth
zeal zebra zero zest zigzag zinc zip zone zoo zoom
`;

// Common unambiguous English misspellings (lowercase key -> corrected lowercase)
const COMMON_TYPOS: Record<string, string> = {
  teh: "the",
  htat: "that",
  taht: "that",
  tht: "that",
  tihs: "this",
  htis: "this",
  waht: "what",
  wht: "what",
  hwat: "what",
  wehn: "when",
  whne: "when",
  wher: "where",
  whre: "where",
  whcih: "which",
  wich: "which",
  adn: "and",
  nad: "and",
  ahve: "have",
  hvae: "have",
  jsut: "just",
  jstu: "just",
  becuase: "because",
  beacuse: "because",
  becasue: "because",
  becouse: "because",
  bcause: "because",
  definately: "definitely",
  definatly: "definitely",
  definetly: "definitely",
  defiantly: "definitely",
  recieve: "receive",
  recieved: "received",
  recieving: "receiving",
  seperate: "separate",
  seperated: "separated",
  occured: "occurred",
  occuring: "occurring",
  accomodate: "accommodate",
  acheive: "achieve",
  acheived: "achieved",
  acheivement: "achievement",
  untill: "until",
  wierd: "weird",
  freind: "friend",
  freinds: "friends",
  thier: "their",
  theyr: "their",
  thign: "thing",
  thigns: "things",
  thnk: "think",
  thnik: "think",
  tought: "thought",
  thoguht: "thought",
  writting: "writing",
  writen: "written",
  writtingg: "writing",
  realy: "really",
  relly: "really",
  reallly: "really",
  tommorow: "tomorrow",
  tomorow: "tomorrow",
  tommorrow: "tomorrow",
  yestarday: "yesterday",
  yesterdy: "yesterday",
  goverment: "government",
  enviroment: "environment",
  enviornment: "environment",
  independant: "independent",
  beleive: "believe",
  belive: "believe",
  beleave: "believe",
  calender: "calendar",
  cemetary: "cemetery",
  collegue: "colleague",
  commited: "committed",
  concious: "conscious",
  currenly: "currently",
  diferent: "different",
  diffrent: "different",
  disapoint: "disappoint",
  embaress: "embarrass",
  existance: "existence",
  experiance: "experience",
  familar: "familiar",
  finaly: "finally",
  foriegn: "foreign",
  fourty: "forty",
  foward: "forward",
  futher: "further",
  greatful: "grateful",
  gaurd: "guard",
  happend: "happened",
  harrass: "harass",
  immediatly: "immediately",
  imediately: "immediately",
  incidently: "incidentally",
  knowlege: "knowledge",
  langauge: "language",
  languge: "language",
  liason: "liaison",
  libary: "library",
  lisence: "license",
  maintenence: "maintenance",
  managment: "management",
  mispell: "misspell",
  mispeled: "misspelled",
  neccessary: "necessary",
  necesary: "necessary",
  noticable: "noticeable",
  occassion: "occasion",
  ocassion: "occasion",
  parrallel: "parallel",
  particuar: "particular",
  paticular: "particular",
  persistant: "persistent",
  posession: "possession",
  potatos: "potatoes",
  preceed: "precede",
  prefered: "preferred",
  privelege: "privilege",
  priviledge: "privilege",
  probly: "probably",
  probaly: "probably",
  proffesional: "professional",
  promiss: "promise",
  pronounciation: "pronunciation",
  publically: "publicly",
  quik: "quick",
  quikly: "quickly",
  reccomend: "recommend",
  recomend: "recommend",
  refered: "referred",
  religous: "religious",
  rember: "remember",
  rememeber: "remember",
  remineder: "reminder",
  remined: "remind",
  repitition: "repetition",
  restaraunt: "restaurant",
  rythm: "rhythm",
  secratary: "secretary",
  sieze: "seize",
  similiar: "similar",
  sincerly: "sincerely",
  speach: "speech",
  strenght: "strength",
  sucess: "success",
  succesful: "successful",
  suprise: "surprise",
  surprize: "surprise",
  tendancy: "tendency",
  therefor: "therefore",
  threshhold: "threshold",
  todays: "today's",
  tomatos: "tomatoes",
  tounge: "tongue",
  truely: "truly",
  tyrany: "tyranny",
  underate: "underrate",
  unfortunatly: "unfortunately",
  usefull: "useful",
  vaccuum: "vacuum",
  vegeterian: "vegetarian",
  villan: "villain",
  weather_: "weather",
  wether: "whether",
  whitch: "which",
  workspce: "workspace",
  workpsace: "workspace",
  notbook: "notebook",
  messge: "message",
  mesage: "message",
  messaage: "message",
  schdule: "schedule",
  shedule: "schedule",
  scedule: "schedule",
  improtant: "important",
  importnat: "important",
  imporant: "important",
  someting: "something",
  somthing: "something",
  smothing: "something",
  evrything: "everything",
  everyting: "everything",
  anyting: "anything",
  nothign: "nothing",
  pepole: "people",
  poeple: "people",
  peolpe: "people",
  persn: "person",
  probelm: "problem",
  problm: "problem",
  prolem: "problem",
  qusetion: "question",
  qeustion: "question",
  queston: "question",
  answr: "answer",
  anwser: "answer",
  anwer: "answer",
  writte: "write",
  wriet: "write",
  typng: "typing",
  tpying: "typing",
  speling: "spelling",
  spellng: "spelling",
  grammer: "grammar",
  offlin: "offline",
  offlne: "offline",
  offneded: "offended",
  offendd: "offended",
  apologise: "apologize",
  dont: "don't",
  doesnt: "doesn't",
  didnt: "didn't",
  cant: "can't",
  wont: "won't",
  shouldnt: "shouldn't",
  couldnt: "couldn't",
  wouldnt: "wouldn't",
  isnt: "isn't",
  arent: "aren't",
  wasnt: "wasn't",
  werent: "weren't",
  havent: "haven't",
  hasnt: "hasn't",
  hadnt: "hadn't",
  youre: "you're",
  theyre: "they're",
  thats: "that's",
  whats: "what's",
  theres: "there's",
  heres: "here's",
  im: "I'm",
  ive: "I've",
  id_: "I'd",
  panga: "Panga",
  greengo: "Greengo",
};

const CONTRACTIONS = [
  "i'm", "i've", "i'll", "i'd",
  "you're", "you've", "you'll", "you'd",
  "he's", "he'll", "he'd",
  "she's", "she'll", "she'd",
  "it's", "it'll",
  "we're", "we've", "we'll", "we'd",
  "they're", "they've", "they'll", "they'd",
  "that's", "that'll", "what's", "who's", "there's", "here's", "where's", "when's", "why's", "how's",
  "don't", "doesn't", "didn't", "can't", "couldn't", "won't", "wouldn't",
  "shouldn't", "isn't", "aren't", "wasn't", "weren't", "haven't", "hasn't", "hadn't",
  "mustn't", "mightn't", "needn't", "let's", "o'clock",
];

const EXTRA_DOMAIN_WORDS = [
  "panga", "greengo", "sus", "offended", "workspace", "workspaces", "subworkspace",
  "subworkspaces", "tasklist", "tasklists", "subtask", "subtasks", "checklist", "checklists",
  "clipboard", "quicklink", "quicklinks", "reminder", "reminders", "customize", "customise",
  "offline", "online", "spellcheck", "spellchecker", "autocorrect", "dictate", "dictation",
  "proofread", "proofreading", "lexicon", "vocab", "vocabulary", "notes", "links", "lists",
  "tasks", "thoughts", "media", "insights", "settings", "dropdown", "popover", "popup",
  "modal", "toolbar", "caret", "cursor", "navigator", "assistant", "orb", "sync", "synced",
  "syncing", "unsynced", "backup", "restore", "archive", "archived", "unarchive", "unarchived",
  "unresolved", "addressed", "json", "url", "urls", "api", "app", "apps", "ok", "okay",
  "hi", "hey", "hello", "bye", "thanks", "pls", "please", "etc", "eg", "ie",
];

// Build base known word set and list for fast indexed lookup
const KNOWN_WORDS = new Set<string>();
const KNOWN_BY_LENGTH = new Map<number, string[]>();

function registerWord(raw: string): void {
  const clean = raw.trim().toLowerCase();
  if (!clean) return;
  if (KNOWN_WORDS.has(clean)) return;
  KNOWN_WORDS.add(clean);
  const bucket = KNOWN_BY_LENGTH.get(clean.length);
  if (bucket) bucket.push(clean);
  else KNOWN_BY_LENGTH.set(clean.length, [clean]);
}

function initVocabulary(): void {
  for (const w of CORE_WORDS_RAW.split(/\s+/)) {
    registerWord(w);
  }
  for (const c of CONTRACTIONS) {
    registerWord(c);
  }
  for (const d of EXTRA_DOMAIN_WORDS) {
    registerWord(d);
  }
  for (const entry of OFFLINE_LEXICON) {
    registerWord(entry.word);
    for (const syn of entry.synonyms) {
      for (const part of syn.split(/\s+/)) {
        registerWord(part);
      }
    }
  }
}

initVocabulary();

let userVocabLoaded = false;

/**
 * Optionally enriches the offline spellchecker with the user's saved Vocabulary
 * & Dictionary Cache words from IndexedDB (no network required).
 */
export async function primeOfflineSpellVocabulary(): Promise<void> {
  if (userVocabLoaded) return;
  userVocabLoaded = true;
  try {
    const [{ accountDb, ensureAccountDbReady }, { readWorkspaceTablesForSearch }, { listActiveWorkspaces }] =
      await Promise.all([
        import("./accountDb"),
        import("./db"),
        import("./workspaceState"),
      ]);
    await ensureAccountDbReady();
    const workspaces = listActiveWorkspaces();
    const [legacyVocab, cache, ...wsTables] = await Promise.all([
      accountDb.vocabEntries.toArray().catch(() => []),
      accountDb.dictionaryCache.toArray().catch(() => []),
      ...workspaces.map((ws) => readWorkspaceTablesForSearch(ws.id).catch(() => null)),
    ]);
    const vocab = [
      ...legacyVocab,
      ...wsTables.flatMap((t) => t?.vocabEntries ?? []),
    ];
    for (const v of vocab) {
      registerWord(v.word);
      for (const s of v.synonyms ?? []) registerWord(s);
    }
    for (const c of cache) {
      registerWord(c.word);
      for (const s of c.synonyms ?? []) registerWord(s);
    }
  } catch {
    // Offline/test environments without accountDb simply keep core + lexicon words.
  }
}

export function addOfflineSpellWord(word: string): void {
  registerWord(word);
}

function matchesInflectedForm(lower: string): boolean {
  if (KNOWN_WORDS.has(lower)) return true;

  // Possessive trailing 's or s'
  if (lower.endsWith("'s") && lower.length > 3) {
    return matchesInflectedForm(lower.slice(0, -2));
  }
  if (lower.endsWith("s'") && lower.length > 3) {
    return matchesInflectedForm(lower.slice(0, -1));
  }

  // Common plurals / 3rd person singular
  if (lower.endsWith("ies") && lower.length > 4) {
    if (KNOWN_WORDS.has(`${lower.slice(0, -3)}y`)) return true;
  }
  if (lower.endsWith("es") && lower.length > 3) {
    if (KNOWN_WORDS.has(lower.slice(0, -2)) || KNOWN_WORDS.has(lower.slice(0, -1))) return true;
  }
  if (lower.endsWith("s") && lower.length > 2) {
    if (KNOWN_WORDS.has(lower.slice(0, -1))) return true;
  }

  // Past / progressive / agentive suffixes
  if (lower.endsWith("ied") && lower.length > 4) {
    if (KNOWN_WORDS.has(`${lower.slice(0, -3)}y`)) return true;
  }
  if (lower.endsWith("ed") && lower.length > 3) {
    const stem = lower.slice(0, -2);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      if (KNOWN_WORDS.has(stem.slice(0, -1))) return true;
    }
  }
  if (lower.endsWith("ing") && lower.length > 4) {
    const stem = lower.slice(0, -3);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      if (KNOWN_WORDS.has(stem.slice(0, -1))) return true;
    }
  }
  if (lower.endsWith("er") && lower.length > 4) {
    const stem = lower.slice(0, -2);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
  }
  if (lower.endsWith("est") && lower.length > 5) {
    const stem = lower.slice(0, -3);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
  }
  if (lower.endsWith("ly") && lower.length > 4) {
    const stem = lower.slice(0, -2);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
    if (lower.endsWith("ily") && KNOWN_WORDS.has(`${lower.slice(0, -3)}y`)) return true;
  }
  if (lower.endsWith("ness") && lower.length > 5) {
    const stem = lower.slice(0, -4);
    if (KNOWN_WORDS.has(stem)) return true;
    if (stem.endsWith("i") && KNOWN_WORDS.has(`${stem.slice(0, -1)}y`)) return true;
  }
  if (lower.endsWith("ment") && lower.length > 5) {
    const stem = lower.slice(0, -4);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
  }
  if (lower.endsWith("ful") && lower.length > 4 && KNOWN_WORDS.has(lower.slice(0, -3))) return true;
  if (lower.endsWith("less") && lower.length > 5 && KNOWN_WORDS.has(lower.slice(0, -4))) return true;
  if (lower.endsWith("able") && lower.length > 5) {
    const stem = lower.slice(0, -4);
    if (KNOWN_WORDS.has(stem) || KNOWN_WORDS.has(`${stem}e`)) return true;
  }

  return false;
}

function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const alen = a.length;
  const blen = b.length;
  if (Math.abs(alen - blen) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: alen + 1 }, () => new Array(blen + 1).fill(0));
  for (let i = 0; i <= alen; i++) dp[i][0] = i;
  for (let j = 0; j <= blen; j++) dp[0][j] = j;

  for (let i = 1; i <= alen; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist && i > 1) {
      // Early pruning when an entire row exceeds threshold (conservative check for transpositions at end)
      if (i < alen && dp[i][Math.min(blen, i)] > maxDist + 1) {
        return maxDist + 1;
      }
    }
  }
  return dp[alen][blen];
}

function preserveCase(template: string, replacement: string): string {
  if (!replacement) return replacement;
  // Explicit casing like I'm, Panga, Greengo
  if (/[A-Z]/.test(replacement)) return replacement;
  if (template.length > 1 && template === template.toUpperCase() && /[A-Z]/.test(template)) {
    return replacement.toUpperCase();
  }
  if (/^[A-Z]/.test(template)) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

export function isKnownWordOffline(word: string): boolean {
  const clean = word.trim();
  if (!clean) return true;
  if (clean.length <= 2) {
    const lower = clean.toLowerCase();
    return !(lower in COMMON_TYPOS);
  }
  if (/[^a-zA-Z'’-]/.test(clean)) return true;
  const normalized = clean.replace(/’/g, "'").toLowerCase();
  if (normalized in COMMON_TYPOS) return false;
  if (normalized.includes("-")) {
    return normalized.split("-").every((part) => !part || matchesInflectedForm(part));
  }
  return matchesInflectedForm(normalized);
}

export function suggestOfflineCorrections(word: string, limit = 5): string[] {
  const clean = word.trim();
  if (!clean || /[^a-zA-Z'’-]/.test(clean)) return [];
  const lower = clean.replace(/’/g, "'").toLowerCase();

  const results: string[] = [];
  const seen = new Set<string>();
  const pushSuggestion = (raw: string) => {
    const formatted = preserveCase(clean, raw);
    const key = formatted.toLowerCase();
    if (seen.has(key) || key === lower) return;
    seen.add(key);
    results.push(formatted);
  };

  if (lower in COMMON_TYPOS) {
    pushSuggestion(COMMON_TYPOS[lower]);
  }

  const maxDist = lower.length <= 4 ? 1 : 2;
  const scored: Array<{ word: string; score: number }> = [];

  for (let len = Math.max(2, lower.length - maxDist); len <= lower.length + maxDist; len++) {
    const bucket = KNOWN_BY_LENGTH.get(len);
    if (!bucket) continue;
    for (const candidate of bucket) {
      const dist = damerauLevenshtein(lower, candidate, maxDist);
      if (dist <= maxDist) {
        let bonus = 0;
        if (candidate[0] === lower[0]) bonus -= 0.25;
        if (candidate[candidate.length - 1] === lower[lower.length - 1]) bonus -= 0.15;
        scored.push({ word: candidate, score: dist + bonus });
      }
    }
  }

  scored.sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));
  for (const item of scored) {
    pushSuggestion(item.word);
    if (results.length >= limit) break;
  }

  return results.slice(0, limit);
}

export interface OfflineSpellingIssue {
  word: string;
  start: number;
  end: number;
  suggestions: string[];
}

function getSkipRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const patterns = [
    /https?:\/\/\S+/gi,
    /\[\[[^\]]+\]\]/g,
    /\S+@\S+\.\S+/g,
    /`[^`]+`/g,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      ranges.push([m.index, m.index + m[0].length]);
    }
  }
  return ranges;
}

function isInRanges(start: number, end: number, ranges: Array<[number, number]>): boolean {
  return ranges.some(([rStart, rEnd]) => start < rEnd && end > rStart);
}

export function findOfflineMisspellings(text: string): OfflineSpellingIssue[] {
  if (!text) return [];
  const skip = getSkipRanges(text);
  const issues: OfflineSpellingIssue[] = [];
  const wordRe = /[A-Za-z][A-Za-z'’]*/g;
  let m: RegExpExecArray | null;
  while ((m = wordRe.exec(text)) !== null) {
    const word = m[0];
    const start = m.index;
    const end = start + word.length;
    if (isInRanges(start, end, skip)) continue;
    // Skip CamelCase identifiers or ALLCAPS acronyms (e.g. JSON, API, AppShell)
    if (word.length >= 2 && word === word.toUpperCase() && !isKnownWordOffline(word.toLowerCase())) continue;
    if (/[a-z][A-Z]/.test(word)) continue;
    if (isKnownWordOffline(word)) continue;
    const suggestions = suggestOfflineCorrections(word, 4);
    if (suggestions.length > 0) {
      issues.push({ word, start, end, suggestions });
    }
  }
  return issues;
}

export function correctTextOffline(text: string): {
  correctedText: string;
  fixedCount: number;
  changes: Array<{ from: string; to: string }>;
} {
  const issues = findOfflineMisspellings(text);
  if (issues.length === 0) {
    return { correctedText: text, fixedCount: 0, changes: [] };
  }

  let out = "";
  let cursor = 0;
  const changes: Array<{ from: string; to: string }> = [];

  for (const issue of issues) {
    const best = issue.suggestions[0];
    if (!best || best === issue.word) continue;
    out += text.slice(cursor, issue.start) + best;
    cursor = issue.end;
    changes.push({ from: issue.word, to: best });
  }
  out += text.slice(cursor);

  return {
    correctedText: out,
    fixedCount: changes.length,
    changes,
  };
}

/**
 * Corrects the word under the caret/selection offline, or if the caret word is
 * already spelled right (or empty selection covers whole text), fixes any
 * offline misspellings across the field.
 */
export function correctWordAtCaretOffline(
  text: string,
  selectionStart: number,
  selectionEnd: number
): {
  nextText: string;
  nextStart: number;
  nextEnd: number;
  corrected: Array<{ from: string; to: string }>;
  suggestions: string[];
} {
  if (!text.trim()) {
    return { nextText: text, nextStart: selectionStart, nextEnd: selectionEnd, corrected: [], suggestions: [] };
  }

  // If user selected a span covering multiple words or exact word:
  if (selectionEnd > selectionStart) {
    const selected = text.slice(selectionStart, selectionEnd);
    const { correctedText, changes } = correctTextOffline(selected);
    if (changes.length > 0) {
      const nextText = text.slice(0, selectionStart) + correctedText + text.slice(selectionEnd);
      const nextPos = selectionStart + correctedText.length;
      return {
        nextText,
        nextStart: nextPos,
        nextEnd: nextPos,
        corrected: changes,
        suggestions: [],
      };
    }
  }

  // Find the word touching the caret
  const isWordChar = (ch: string | undefined) => Boolean(ch && /[A-Za-z'’]/.test(ch));
  let probe = Math.max(0, Math.min(selectionStart, text.length));
  if (!isWordChar(text[probe]) && probe > 0 && isWordChar(text[probe - 1])) {
    probe -= 1;
  }

  if (isWordChar(text[probe])) {
    let wStart = probe;
    let wEnd = probe + 1;
    while (wStart > 0 && isWordChar(text[wStart - 1])) wStart--;
    while (wEnd < text.length && isWordChar(text[wEnd])) wEnd++;
    const word = text.slice(wStart, wEnd);
    if (!isKnownWordOffline(word)) {
      const suggestions = suggestOfflineCorrections(word, 5);
      if (suggestions.length > 0) {
        const best = suggestions[0];
        const nextText = text.slice(0, wStart) + best + text.slice(wEnd);
        const nextPos = wStart + best.length;
        return {
          nextText,
          nextStart: nextPos,
          nextEnd: nextPos,
          corrected: [{ from: word, to: best }],
          suggestions,
        };
      }
    }
  }

  // Otherwise run across the full text
  const { correctedText, changes } = correctTextOffline(text);
  const delta = correctedText.length - text.length;
  const pos = Math.max(0, Math.min(correctedText.length, selectionEnd + delta));
  return {
    nextText: correctedText,
    nextStart: pos,
    nextEnd: pos,
    corrected: changes,
    suggestions: [],
  };
}
