// src/data/pangaAppsLexicon.ts
// Built-in offline core English dictionary + morphological stemmer for Panga Vocabulary & Dictionary.

export interface OfflineLexiconEntry {
  word: string;
  partOfSpeech: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
}

type RawLexiconTuple = readonly [
  word: string,
  pos: string,
  meaning: string,
  example: string,
  synonyms: readonly string[],
];

const RAW_LEXICON: readonly RawLexiconTuple[] = [
  ["abundant", "adjective", "Existing or available in large quantities; plentiful.", "Fresh water was abundant along the mountain trail.", ["plentiful", "ample", "copious"]],
  ["abstract", "adjective", "Existing in thought or as an idea rather than having a concrete physical form.", "Justice is an abstract concept that laws try to make concrete.", ["theoretical", "conceptual", "intangible"]],
  ["acuity", "noun", "Sharpness or keenness of thought, vision, or hearing.", "Her strategic acuity helped the team spot the flaw early.", ["sharpness", "insight", "perception"]],
  ["acumen", "noun", "The ability to make good judgments and quick decisions in a specific domain.", "Financial acumen kept the small studio profitable.", ["shrewdness", "sagacity", "wisdom"]],
  ["adapt", "verb", "To adjust or modify something to suit new conditions or uses.", "Good teams adapt their plan when new evidence arrives.", ["adjust", "modify", "evolve"]],
  ["adept", "adjective", "Very skilled or proficient at doing something.", "She became adept at spotting subtle billing errors.", ["skilled", "proficient", "capable"]],
  ["adversarial", "adjective", "Involving or characterized by conflict, opposition, or competing sides.", "Adversarial negotiations often miss easy wins for both parties.", ["antagonistic", "hostile", "opposed"]],
  ["advocate", "verb", "To publicly recommend, support, or argue in favor of a policy or action.", "Several engineers advocated for simpler deployment steps.", ["champion", "endorse", "support"]],
  ["alacrity", "noun", "Brisk and cheerful readiness to act.", "She accepted the leadership challenge with alacrity.", ["eagerness", "readiness", "enthusiasm"]],
  ["algorithm", "noun", "A finite, step-by-step procedure or set of rules for solving a problem.", "The sorting algorithm reduced search latency by half.", ["procedure", "formula", "method"]],
  ["alignment", "noun", "Agreement or proper positioning of goals, actions, or parts.", "Team alignment saved weeks of duplicate work.", ["agreement", "coordination", "harmony"]],
  ["alleviate", "verb", "To make suffering, pain, or a severe problem less intense.", "Batching notifications helped alleviate constant distractions.", ["ease", "relieve", "mitigate"]],
  ["altruism", "noun", "Unselfish concern for the well-being of others.", "True altruism asks for no public credit.", ["selflessness", "generosity", "benevolence"]],
  ["ambiguous", "adjective", "Open to more than one interpretation; not having one clear meaning.", "The contract wording was ambiguous about renewal dates.", ["vague", "unclear", "equivocal"]],
  ["ambivalence", "noun", "The state of having mixed feelings or contradictory ideas about something.", "He felt deep ambivalence about moving to another city.", ["uncertainty", "indecision", "conflict"]],
  ["ameliorate", "verb", "To make a bad or unsatisfactory situation better.", "Clearer onboarding docs ameliorated customer confusion.", ["improve", "ease", "better"]],
  ["amicable", "adjective", "Having a spirit of friendliness; without serious disagreement.", "They reached an amicable settlement out of court.", ["friendly", "cordial", "harmonious"]],
  ["anomaly", "noun", "Something that deviates from what is standard, normal, or expected.", "A single anomaly in the sensor log triggered an inspection.", ["irregularity", "outlier", "exception"]],
  ["antithesis", "noun", "A person or thing that is the direct opposite of someone or something else.", "Calm deliberation is the antithesis of panic.", ["opposite", "contrast", "reverse"]],
  ["apathy", "noun", "Lack of interest, enthusiasm, or concern.", "Voter apathy often drops when local issues feel urgent.", ["indifference", "detachment", "lethargy"]],
  ["appraise", "verb", "To assess the value, quality, or performance of something.", "Before buying, appraise both the condition and repair history.", ["evaluate", "assess", "judge"]],
  ["apprehension", "noun", "Anxiety or fear that something bad or unpleasant will happen.", "She felt a quiet apprehension before opening the envelope.", ["unease", "worry", "dread"]],
  ["arbitrate", "verb", "To reach an authoritative judgment or settlement in a dispute.", "An independent panel was asked to arbitrate the claim.", ["mediate", "adjudicate", "settle"]],
  ["arcane", "adjective", "Understood by few; mysterious or secret.", "Old tax rules were full of arcane exceptions.", ["esoteric", "obscure", "cryptic"]],
  ["archaic", "adjective", "Very old or old-fashioned; no longer in everyday use.", "The form still used archaic legal phrasing.", ["outdated", "obsolete", "antiquated"]],
  ["articulate", "adjective", "Having or showing the ability to speak fluently and coherently.", "He gave an articulate summary of a messy problem.", ["eloquent", "clear", "expressive"]],
  ["assess", "verb", "To evaluate or estimate the nature, ability, or quality of something.", "Take time to assess the risks before committing.", ["evaluate", "gauge", "appraise"]],
  ["astute", "adjective", "Having an ability to accurately assess situations or people and turn this to advantage.", "An astute observer noticed the change in tone right away.", ["shrewd", "perceptive", "sharp"]],
  ["audit", "noun", "An official or systematic inspection and verification of records or processes.", "An annual audit caught the recurring subscription fee.", ["review", "inspection", "examination"]],
  ["austere", "adjective", "Severe or strict in manner, attitude, or appearance; having no comforts or luxuries.", "The studio had an austere layout with just a desk and lamp.", ["stark", "plain", "spartan"]],
  ["authentic", "adjective", "Of undisputed origin; genuine rather than copied or faked.", "Readers respond to an authentic voice over polished hype.", ["genuine", "real", "bona fide"]],
  ["autonomous", "adjective", "Acting independently or having the freedom to govern itself.", "Small autonomous teams shipped fixes much faster.", ["independent", "self-governing", "sovereign"]],
  ["axiom", "noun", "A statement or proposition regarded as established, accepted, or self-evidently true.", "Measure twice, cut once is a practical carpentry axiom.", ["maxim", "truism", "principle"]],
  ["bandwidth", "noun", "Capacity for handling data, workload, or mental attention at one time.", "I do not have the bandwidth to take on another project this week.", ["capacity", "headroom", "throughput"]],
  ["baseline", "noun", "A minimum or starting point used for comparisons.", "Record a baseline speed before changing any settings.", ["benchmark", "reference", "standard"]],
  ["benchmark", "noun", "A standard or point of reference against which things may be compared or assessed.", "Reliability became the benchmark for every release.", ["standard", "yardstick", "criterion"]],
  ["benevolent", "adjective", "Well-meaning and kindly.", "A benevolent mentor gives honest feedback without cruelty.", ["kind", "charitable", "compassionate"]],
  ["benign", "adjective", "Gentle and kindly; not harmful in effect.", "Fortunately, the anomaly turned out to be a benign glitch.", ["harmless", "gentle", "mild"]],
  ["bias", "noun", "Prejudice in favor of or against one thing, person, or group compared with another.", "Blind reviews reduce bias during hiring.", ["prejudice", "partiality", "slant"]],
  ["blunt", "adjective", "Uncompromisingly forthright; lacking subtlety or softening.", "Her blunt feedback saved the project from a dead end.", ["direct", "candid", "plainspoken"]],
  ["bolster", "verb", "To support, strengthen, or prop up an argument, plan, or structure.", "Three independent studies bolstered his conclusion.", ["reinforce", "strengthen", "buttress"]],
  ["bottleneck", "noun", "A point of congestion that slows down an entire process or system.", "Manual approval was the main bottleneck in shipping updates.", ["constraint", "chokepoint", "impediment"]],
  ["breakthrough", "noun", "A sudden, dramatic, and important discovery or development.", "Solid-state electrolytes could mark a battery breakthrough.", ["advance", "leap", "discovery"]],
  ["brevity", "noun", "Concise and exact use of words in writing or speech.", "Brevity made the status note easy to scan in seconds.", ["conciseness", "terseness", "economy"]],
  ["burgeoning", "adjective", "Beginning to grow or increase rapidly; flourishing.", "A burgeoning repair movement pushed for replaceable parts.", ["growing", "expanding", "flourishing"]],
  ["cadence", "noun", "A regular rhythm or sequence of events, speech, or work.", "A steady weekly cadence kept deliverables predictable.", ["rhythm", "tempo", "beat"]],
  ["calibrate", "verb", "To carefully adjust or check readings and judgments against a standard.", "Recalibrate the scale before weighing small samples.", ["adjust", "tune", "align"]],
  ["candid", "adjective", "Truthful and straightforward; frank.", "Thank you for the candid review of our prototype.", ["frank", "honest", "open"]],
  ["candor", "noun", "The quality of being open and honest in expression.", "Leaders earn trust when they deliver bad news with candor.", ["frankness", "honesty", "openness"]],
  ["capacity", "noun", "The maximum amount that something can contain, produce, or handle.", "The clinic expanded capacity to cut wait times.", ["volume", "capability", "bandwidth"]],
  ["capricious", "adjective", "Given to sudden and unaccountable changes of mood or behavior.", "Capricious enforcement makes rules impossible to follow.", ["fickle", "erratic", "unpredictable"]],
  ["catalyst", "noun", "A person or event that precipitates rapid change or action.", "A power outage was the catalyst for adding solar backup.", ["spark", "trigger", "accelerator"]],
  ["catharsis", "noun", "The release of strong or repressed emotions, bringing relief.", "Writing the letter brought unexpected catharsis.", ["release", "purgation", "relief"]],
  ["causation", "noun", "The action of causing something; the relationship between cause and effect.", "Correlation in charts does not prove causation.", ["origin", "root cause", "etiology"]],
  ["certainty", "noun", "Firm conviction that something is the case.", "No forecast offers absolute certainty.", ["conviction", "assurance", "confidence"]],
  ["chaotic", "adjective", "In a state of complete confusion and disorder.", "Without a checklist, launch morning felt chaotic.", ["disorderly", "tumultuous", "turbulent"]],
  ["circumvent", "verb", "To find a clever way around an obstacle, rule, or restriction.", "Shortcuts that circumvent safety checks create hidden debt.", ["bypass", "evade", "sidestep"]],
  ["clarity", "noun", "The quality of being coherent, clear, and easy to understand.", "Clarity matters more than cleverness in instructions.", ["lucidity", "precision", "clearness"]],
  ["cogent", "adjective", "Clear, logical, and convincing.", "She presented a cogent case backed by receipts.", ["compelling", "persuasive", "sound"]],
  ["cognition", "noun", "The mental action or process of acquiring knowledge and understanding.", "Sleep deprivation slows memory and cognition.", ["thought", "reasoning", "perception"]],
  ["coherent", "adjective", "Logical, consistent, and forming a unified whole.", "Every section contributed to a coherent argument.", ["logical", "consistent", "unified"]],
  ["collaborative", "adjective", "Produced or conducted by two or more parties working together.", "A collaborative review caught blind spots early.", ["cooperative", "joint", "shared"]],
  ["colloquial", "adjective", "Used in ordinary or familiar conversation rather than formal writing.", "Use plain, colloquial language in everyday tooltips.", ["informal", "conversational", "everyday"]],
  ["compel", "verb", "To force or strongly urge someone to do something.", "Strong evidence compelled them to revisit the decision.", ["oblige", "urge", "impel"]],
  ["complacent", "adjective", "Showing uncritical satisfaction with oneself or one's achievements despite risk.", "Early market lead made the company complacent.", ["smug", "self-satisfied", "unconcerned"]],
  ["complicate", "verb", "To make something more difficult, intricate, or confusing.", "Extra exceptions complicate every edge case.", ["entangle", "muddle", "convolute"]],
  ["concise", "adjective", "Giving a lot of information clearly and in few words.", "Keep bug reports concise and reproducible.", ["brief", "succinct", "pithy"]],
  ["conclusion", "noun", "A judgment or decision reached by reasoning; the end of an event or process.", "Each claim led toward one clear conclusion.", ["verdict", "inference", "finding"]],
  ["congruent", "adjective", "In agreement or harmony; matching in shape or principle.", "Our actions should stay congruent with our stated priorities.", ["consistent", "aligned", "compatible"]],
  ["conjecture", "noun", "An opinion or conclusion formed on the basis of incomplete information.", "Until tests run, any blame is pure conjecture.", ["speculation", "guesswork", "surmise"]],
  ["consensus", "noun", "General agreement among a group of people.", "We waited for consensus before changing the schedule.", ["agreement", "accord", "unanimity"]],
  ["consolidate", "verb", "To combine multiple things into a single more effective or coherent whole.", "Consolidating duplicate notes made search faster.", ["unify", "merge", "centralize"]],
  ["constraint", "noun", "A limitation or restriction on what can be done.", "Battery life was the tightest constraint on the design.", ["limitation", "boundary", "restriction"]],
  ["context", "noun", "The circumstances that form the setting for an event, statement, or idea.", "A quote out of context can invert its meaning.", ["backdrop", "setting", "situation"]],
  ["contingency", "noun", "A future event or circumstance that is possible but cannot be predicted with certainty; a backup plan.", "Pack a rain jacket as a contingency for mountain weather.", ["backup", "precaution", "provision"]],
  ["converge", "verb", "To tend to meet at a point or move toward the same conclusion.", "Separate clues converged on the exact same root cause.", ["meet", "intersect", "align"]],
  ["conviction", "noun", "A firmly held belief or opinion.", "She spoke with quiet conviction during the hearing.", ["certainty", "belief", "resolve"]],
  ["cordial", "adjective", "Warm and friendly, though often polite and measured.", "Both sides kept a cordial tone throughout the audit.", ["warm", "affable", "polite"]],
  ["corollary", "noun", "A proposition that follows naturally from one already proved.", "Higher speed is a welcome corollary of simpler code.", ["result", "consequence", "byproduct"]],
  ["correlation", "noun", "A mutual relationship or connection between two or more variables.", "Ice cream sales and sunburns show strong seasonal correlation.", ["association", "link", "relationship"]],
  ["corroborate", "verb", "To confirm or give support to a statement, theory, or finding.", "Timestamps in the log corroborated her account.", ["verify", "confirm", "substantiate"]],
  ["covert", "adjective", "Not openly acknowledged or displayed; hidden.", "Covert fees appeared only on the final invoice.", ["hidden", "concealed", "clandestine"]],
  ["credible", "adjective", "Able to be believed; convincing and trustworthy.", "Cite credible sources before sharing alarming claims.", ["believable", "trustworthy", "plausible"]],
  ["criterion", "noun", "A principle or standard by which something may be judged or decided.", "Durability was our primary criterion for picking boots.", ["standard", "benchmark", "yardstick"]],
  ["culminate", "verb", "To reach a climax or point of highest development.", "Months of rehearsals culminated in opening night.", ["peak", "conclude", "climax"]],
  ["cultivate", "verb", "To foster the growth or development of a skill, habit, or relationship.", "Cultivate patience when learning difficult tools.", ["nurture", "develop", "foster"]],
  ["curate", "verb", "To select, organize, and look after items in a collection or list.", "Curate only the links you genuinely reference.", ["select", "organize", "compile"]],
  ["curiosity", "noun", "A strong desire to know or learn something.", "Curiosity turned a routine chore into an investigation.", ["inquisitiveness", "interest", "wonder"]],
  ["cynical", "adjective", "Believing that people are motivated purely by self-interest; distrustful.", "Healthy skepticism differs from cynical dismissal.", ["skeptical", "distrustful", "jaded"]],
  ["dearth", "noun", "A scarcity or lack of something.", "There was a dearth of clear documentation for the legacy API.", ["shortage", "scarcity", "lack"]],
  ["deceptive", "adjective", "Giving an appearance or impression different from the true one; misleading.", "A deceptive countdown timer pressured buyers unfairly.", ["misleading", "illusory", "duplicitous"]],
  ["deduction", "noun", "The inference of particular instances by reference to a general law or principle.", "By deduction, only one locked door could explain the footprint.", ["reasoning", "inference", "logic"]],
  ["defer", "verb", "To put off an action or event to a later time; or to yield to another's judgment.", "Let us defer optional styling tweaks until tests pass.", ["postpone", "delay", "yield"]],
  ["deficit", "noun", "The amount by which something falls short of what is required.", "Chronic sleep deficit catches up by midweek.", ["shortfall", "deficiency", "shortage"]],
  ["deliberate", "adjective", "Done consciously and intentionally; careful and unhurried.", "Make deliberate trade-offs instead of accidental ones.", ["intentional", "measured", "calculated"]],
  ["demystify", "verb", "To make a difficult or esoteric subject clearer and easier to understand.", "Plain diagrams helped demystify how caches work.", ["clarify", "explain", "unpack"]],
  ["denounce", "verb", "To publicly declare to be wrong, unacceptable, or flawed.", "Consumer advocates denounced the hidden cancellation fee.", ["condemn", "criticize", "oppose"]],
  ["deter", "verb", "To discourage someone from doing something by instilling doubt or fear of consequences.", "Clear audit trails deter casual tampering.", ["discourage", "dissuade", "prevent"]],
  ["detractor", "noun", "A person who disparages or criticizes someone or something.", "Even vocal detractors admitted the battery lasted all day.", ["critic", "opponent", "skeptic"]],
  ["dichotomy", "noun", "A division or contrast between two things represented as being opposed or entirely different.", "Speed versus quality is often a false dichotomy.", ["split", "contrast", "polarity"]],
  ["dilemma", "noun", "A situation in which a difficult choice has to be made between two or more alternatives.", "Keep privacy strict or simplify sharing—that was the dilemma.", ["quandary", "predicament", "bind"]],
  ["diligent", "adjective", "Having or showing care and conscientiousness in one's work or duties.", "Diligent note-taking pays off months later.", ["thorough", "assiduous", "conscientious"]],
  ["diplomatic", "adjective", "Skilled in dealing with sensitive matters or people without causing offense.", "A diplomatic reply defused the tense thread.", ["tactful", "polished", "considerate"]],
  ["discern", "verb", "To perceive or recognize clearly, especially something subtle.", "It takes practice to discern genuine signal from noise.", ["detect", "distinguish", "perceive"]],
  ["discord", "noun", "Disagreement or lack of harmony between people or ideas.", "Unclear ownership created friction and discord.", ["conflict", "friction", "strife"]],
  ["disparate", "adjective", "Essentially different in kind; not able to be compared.", "The dashboard pulled disparate metrics into one view.", ["divergent", "unlike", "distinct"]],
  ["disrupt", "verb", "To interrupt an event, activity, or process by causing a disturbance or radical change.", "A sudden frost disrupted the entire harvest.", ["upset", "unsettle", "transform"]],
  ["disseminate", "verb", "To spread or disperse information, ideas, or policies widely.", "The team disseminated safety guidelines to every branch.", ["circulate", "broadcast", "spread"]],
  ["distill", "verb", "To extract the essential meaning or most important aspects of something.", "Distill a ten-page report into three crisp bullets.", ["condense", "extract", "summarize"]],
  ["diverge", "verb", "To separate from another route and go in a different direction.", "Our opinions diverged once cost estimates came back.", ["branch", "split", "differ"]],
  ["doctrine", "noun", "A belief or set of beliefs held and taught by a group or profession.", "Offline-first was a core engineering doctrine of the app.", ["tenet", "creed", "principle"]],
  ["doubt", "noun", "A feeling of uncertainty or lack of conviction.", "Reasonable doubt justifies asking follow-up questions.", ["uncertainty", "skepticism", "hesitation"]],
  ["dubious", "adjective", "Hesitating or doubting; not to be relied upon and suspect.", "A brand-new storefront with zero reviews looks dubious.", ["suspect", "questionable", "shady"]],
  ["dwindle", "verb", "To diminish gradually in size, amount, or strength.", "Supplies dwindled before the supply ship arrived.", ["shrink", "decline", "wane"]],
  ["eloquent", "adjective", "Fluent, persuasive, and expressive in speaking or writing.", "Her eloquent closing statement won over the room.", ["articulate", "expressive", "persuasive"]],
  ["elucidate", "verb", "To make something clear; to explain thoroughly.", "Concrete examples help elucidate abstract rules.", ["clarify", "illuminate", "explain"]],
  ["elusive", "adjective", "Difficult to find, catch, or achieve.", "A reproducible trigger for the bug remained elusive.", ["evasive", "slippery", "fleeting"]],
  ["empathy", "noun", "The ability to understand and share the feelings of another person.", "Empathy in support replies turns frustration into loyalty.", ["compassion", "understanding", "fellowship"]],
  ["empirical", "adjective", "Based on observation or experience rather than pure theory or logic.", "We need empirical measurements before optimizing.", ["observed", "experimental", "factual"]],
  ["emulate", "verb", "To match or surpass a person or achievement, typically by imitation.", "New writers often emulate authors they admire.", ["imitate", "mirror", "follow"]],
  ["endorse", "verb", "To declare one's public approval or support of something.", "Three independent labs endorsed the testing method.", ["back", "approve", "support"]],
  ["ennui", "noun", "A feeling of listlessness and dissatisfaction arising from a lack of occupation or excitement.", "Long rainy afternoons sometimes bring a quiet ennui.", ["boredom", "weariness", "lassitude"]],
  ["entropy", "noun", "A gradual decline into disorder or randomness.", "Without periodic cleanup, shared folders succumb to entropy.", ["disorder", "decay", "chaos"]],
  ["ephemeral", "adjective", "Lasting for a very short time.", "Social media trends are famously ephemeral.", ["fleeting", "transient", "brief"]],
  ["epiphany", "noun", "A moment of sudden and great revelation or realization.", "Walking without headphones sparked an epiphany about the layout.", ["revelation", "insight", "awakening"]],
  ["epistemology", "noun", "The philosophical study of knowledge—how we know what we think we know.", "Source verification is applied epistemology.", ["knowledge theory", "inquiry", "philosophy"]],
  ["equanimity", "noun", "Mental calmness, composure, and evenness of temper, especially in a difficult situation.", "She handled the outage with remarkable equanimity.", ["composure", "poise", "serenity"]],
  ["equilibrium", "noun", "A state in which opposing forces or influences are balanced.", "Supply and demand eventually settled into equilibrium.", ["balance", "stability", "poise"]],
  ["erode", "verb", "To gradually wear away or weaken over time.", "Broken promises steadily erode user trust.", ["wear down", "weaken", "undermine"]],
  ["erratic", "adjective", "Not even or regular in pattern or movement; unpredictable.", "Erratic Wi-Fi speeds made video calls choppy.", ["unpredictable", "irregular", "inconsistent"]],
  ["erroneous", "adjective", "Wrong; incorrect.", "An erroneous zip code delayed the package by three days.", ["incorrect", "mistaken", "faulty"]],
  ["esoteric", "adjective", "Intended for or likely to be understood by only a small number of people with specialized knowledge.", "The talk dove straight into esoteric compiler internals.", ["arcane", "obscure", "niche"]],
  ["ethos", "noun", "The characteristic spirit or guiding beliefs of a culture, era, or community.", "Craftsmanship was central to the workshop's ethos.", ["spirit", "character", "values"]],
  ["euphoria", "noun", "A feeling or state of intense excitement and happiness.", "Crossing the finish line brought a rush of euphoria.", ["elation", "joy", "bliss"]],
  ["evaluate", "verb", "To form an idea of the amount, number, or value of something; to assess.", "Evaluate both upfront price and maintenance cost.", ["assess", "appraise", "weigh"]],
  ["evasive", "adjective", "Tending to avoid commitment or self-revelation, especially by responding indirectly.", "Evasive answers about warranty coverage raised red flags.", ["cagey", "elusive", "indirect"]],
  ["exacerbate", "verb", "To make a problem, bad situation, or negative feeling worse.", "Rushing out an untested patch exacerbated the outage.", ["worsen", "aggravate", "intensify"]],
  ["exemplify", "verb", "To be a typical example of; to illustrate by giving an example.", "Her checklist exemplifies calm preparation.", ["illustrate", "embody", "demonstrate"]],
  ["expedite", "verb", "To make an action or process happen sooner or be accomplished more quickly.", "Digital signatures expedited contract approval.", ["accelerate", "hasten", "speed up"]],
  ["explicit", "adjective", "Stated clearly and in detail, leaving no room for confusion or doubt.", "The consent screen asks for explicit permission.", ["clear", "direct", "unambiguous"]],
  ["extravagant", "adjective", "Lacking restraint in spending money or using resources; excessive.", "An extravagant lobby could not hide poor service.", ["lavish", "excessive", "opulent"]],
  ["extrinsic", "adjective", "Not part of the essential nature of someone or something; coming from outside.", "Bonuses are an extrinsic motivator compared to genuine curiosity.", ["external", "outside", "acquired"]],
  ["fallacy", "noun", "A mistaken belief, especially one based on unsound argument or faulty reasoning.", "Assuming sunk costs must be recovered is a classic fallacy.", ["misconception", "error", "flaw"]],
  ["fastidious", "adjective", "Very attentive to and concerned about accuracy and detail.", "A fastidious editor checks every footnote twice.", ["meticulous", "particular", "scrupulous"]],
  ["feasible", "adjective", "Possible and practical to do easily or conveniently.", "Running the tool offline proved completely feasible.", ["viable", "practical", "workable"]],
  ["flourish", "verb", "To grow or develop in a healthy or vigorous way.", "Local markets flourish when transit is reliable.", ["thrive", "prosper", "bloom"]],
  ["foresight", "noun", "The ability to predict or plan for what will happen or be needed in the future.", "She had the foresight to export a backup before upgrading.", ["prudence", "vision", "anticipation"]],
  ["forthright", "adjective", "Direct and outspoken; straightforward and honest.", "Investors appreciated a forthright breakdown of delays.", ["candid", "frank", "direct"]],
  ["fortitude", "noun", "Courage in pain or adversity.", "Rebuilding after a setback requires steady fortitude.", ["resilience", "grit", "courage"]],
  ["foster", "verb", "To encourage the development of something desirable.", "Short retrospectives foster continuous improvement.", ["encourage", "nurture", "promote"]],
  ["fragment", "verb", "To break or cause to break into small, disconnected parts.", "Too many chat channels fragment team memory.", ["splinter", "split", "divide"]],
  ["friction", "noun", "Conflict or resistance that slows action or agreement.", "Removing two extra clicks reduced checkout friction.", ["resistance", "drag", "tension"]],
  ["frugal", "adjective", "Sparing or economical with regard to money or food.", "A frugal traveler packs light and cooks simple meals.", ["thrifty", "economical", "prudent"]],
  ["granular", "adjective", "Characterized by a high level of fine, specific detail.", "The breakdown gave granular insight into daily habits.", ["detailed", "specific", "fine-grained"]],
  ["gullible", "adjective", "Easily persuaded to believe something; credulous.", "Phishing links target hurried rather than gullible readers.", ["credulous", "naive", "trusting"]],
  ["harbinger", "noun", "A person or thing that announces or signals the approach of another.", "Warm March winds are an early harbinger of spring.", ["forerunner", "omen", "herald"]],
  ["harmony", "noun", "Agreement or concord; a pleasing combination of parts.", "Warm tones and crisp type worked in harmony.", ["concord", "balance", "unity"]],
  ["hesitation", "noun", "The action of pausing or faltering before saying or doing something.", "His hesitation before answering told us everything.", ["pause", "reluctance", "indecision"]],
  ["heuristic", "noun", "A practical rule of thumb or mental shortcut enabling quick discovery or decision-making.", "Checking unit prices is a reliable grocery heuristic.", ["rule of thumb", "shortcut", "guide"]],
  ["hindsight", "noun", "Understanding of a situation or event only after it has happened.", "In hindsight, buying the extended adapter saved the trip.", ["retrospect", "afterthought", "review"]],
  ["holistic", "adjective", "Characterized by considering the whole system rather than isolated parts.", "A holistic health check looks at sleep, stress, and movement.", ["comprehensive", "integrated", "whole"]],
  ["hostile", "adjective", "Unfriendly; antagonistic and opposed.", "A hostile interface hides the cancel button.", ["antagonistic", "unfriendly", "adversarial"]],
  ["hubris", "noun", "Excessive pride or self-confidence that often invites a fall.", "Skipping rehearsals out of hubris led to an awkward demo.", ["arrogance", "conceit", "overconfidence"]],
  ["hypothesis", "noun", "A proposed explanation made on the basis of limited evidence as a starting point for investigation.", "Test one hypothesis at a time so results stay clean.", ["theory", "proposition", "premise"]],
  ["idempotent", "adjective", "Denoting an operation that produces the same result even if applied multiple times.", "Retry buttons are safest when payment requests are idempotent.", ["repeatable", "invariant", "safe to retry"]],
  ["illuminate", "verb", "To light up; to help clarify or explain a difficult matter.", "One diagram illuminated the entire data flow.", ["clarify", "enlighten", "reveal"]],
  ["illustrate", "verb", "To explain or make something clear by using examples, charts, or pictures.", "Case studies illustrate why defaults matter.", ["demonstrate", "exemplify", "show"]],
  ["impartial", "adjective", "Treating all rivals or disputants equally; fair and just.", "An impartial score weighs both pros and cons equally.", ["unbiased", "fair", "neutral"]],
  ["impasse", "noun", "A situation in which no progress is possible, especially because of disagreement.", "Talks reached an impasse over licensing terms.", ["deadlock", "stalemate", "standoff"]],
  ["impede", "verb", "To delay or prevent someone or something by obstructing them.", "Heavy bureaucracy can impede urgent repairs.", ["hinder", "obstruct", "hamper"]],
  ["impervious", "adjective", "Not allowing fluid to pass through; unable to be affected by.", "The jacket is impervious to sudden mountain downpours.", ["immune", "resistant", "watertight"]],
  ["implicit", "adjective", "Implied though not plainly expressed.", "There was an implicit agreement to keep meetings under 30 minutes.", ["implied", "tacit", "unspoken"]],
  ["impulsive", "adjective", "Acting or done without forethought.", "Sleeping on big purchases curbs impulsive spending.", ["rash", "hasty", "reckless"]],
  ["incessant", "adjective", "Continuing without pause or interruption.", "Incessant alerts make deep focus nearly impossible.", ["ceaseless", "relentless", "constant"]],
  ["incoherent", "adjective", "Expressed in an incomprehensible or confusing way; lacking logical connection.", "Without headings, the notes felt incoherent.", ["jumbled", "disjointed", "unclear"]],
  ["induction", "noun", "The inference of a general law or pattern from particular instances.", "Spotting trends across ten trials is reasoning by induction.", ["generalization", "inference", "synthesis"]],
  ["ineffable", "adjective", "Too great or extreme to be expressed or described in words.", "Standing above the cloud line brought ineffable calm.", ["indescribable", "unspeakable", "inexpressible"]],
  ["inertia", "noun", "A tendency to do nothing or remain unchanged until acted on by an outside force.", "Organizational inertia kept the outdated spreadsheet alive.", ["stagnation", "passivity", "resistance"]],
  ["inference", "noun", "A conclusion reached on the basis of evidence and reasoning.", "From muddy boots by the door, the obvious inference was rain.", ["deduction", "conclusion", "surmise"]],
  ["inflection", "noun", "A turning point or significant change in direction, tone, or trajectory.", "Mobile offline sync was an inflection point for adoption.", ["turning point", "shift", "pivot"]],
  ["innovate", "verb", "To introduce new methods, ideas, or products.", "Constraints often push teams to innovate cleanly.", ["invent", "pioneer", "modernize"]],
  ["insight", "noun", "The capacity to gain an accurate and deep intuitive understanding of a person or thing.", "User interviews revealed an unexpected insight about timing.", ["understanding", "perception", "revelation"]],
  ["integrity", "noun", "The quality of being honest and having strong moral principles; structural soundness.", "Data integrity guarantees backups never silently corrupt.", ["honesty", "soundness", "probity"]],
  ["intrinsic", "adjective", "Belonging naturally; essential to the core nature of something.", "Curiosity provides intrinsic motivation that outlasts rewards.", ["inherent", "innate", "built-in"]],
  ["invalidate", "verb", "To make an argument, test, or ticket invalid or unsound.", "One counterexample can invalidate a sweeping claim.", ["disprove", "nullify", "refute"]],
  ["iterate", "verb", "To perform or utter repeatedly; to refine through successive versions.", "Ship a minimal version and iterate from real feedback.", ["refine", "repeat", "revise"]],
  ["juxtaposition", "noun", "The fact of two things being seen or placed close together with contrasting effect.", "The juxtaposition of quiet prose and bold charts made the memo pop.", ["contrast", "comparison", "pairing"]],
  ["laconic", "adjective", "Using very few words.", "Her laconic reply—'Fixed.'—said all we needed to know.", ["terse", "concise", "brief"]],
  ["languish", "verb", "To lose or lack vitality; to be left unattended without progress.", "Great ideas languish when nobody owns the next step.", ["stagnate", "wither", "fade"]],
  ["latency", "noun", "The delay before a transfer of data or response begins following an instruction.", "Local caching eliminates network latency.", ["delay", "lag", "wait time"]],
  ["latent", "adjective", "Existing but not yet developed, visible, or active.", "Clear search uncovered latent demand for old notes.", ["dormant", "hidden", "potential"]],
  ["lavish", "adjective", "Sumptuously rich, elaborate, or luxurious; spent in profusion.", "The hotel threw a lavish welcome dinner.", ["extravagant", "opulent", "generous"]],
  ["legacy", "noun", "Something handed down from the past, whether an achievement or outdated code.", "Clean documentation is the best legacy an engineer leaves.", ["heritage", "inheritance", "tradition"]],
  ["leverage", "verb", "To use something to maximum advantage.", "Leverage existing templates instead of starting from scratch.", ["utilize", "harness", "exploit"]],
  ["loquacious", "adjective", "Tending to talk a great deal; talkative.", "A loquacious host kept the panel lively for two hours.", ["talkative", "chatty", "verbose"]],
  ["lucid", "adjective", "Expressed clearly; easy to understand.", "Her lucid explanation turned a complex legal clause into plain English.", ["clear", "intelligible", "coherent"]],
  ["lucrative", "adjective", "Producing a great deal of profit.", "Maintenance contracts proved more lucrative than one-off sales.", ["profitable", "remunerative", "rewarding"]],
  ["magnanimous", "adjective", "Generous or forgiving, especially toward a rival or less powerful person.", "He was magnanimous in defeat and praised his opponent.", ["generous", "gracious", "noble"]],
  ["malaise", "noun", "A general feeling of discomfort, illness, or uneasiness whose exact cause is hard to identify.", "A mid-winter malaise faded once days grew longer.", ["unease", "lethargy", "ennui"]],
  ["malevolent", "adjective", "Having or showing a wish to do evil to others.", "Spotting malevolent intent early protects community trust.", ["malicious", "spiteful", "hostile"]],
  ["malignant", "adjective", "Malevolent or very virulent and harmful.", "Unchecked rumors can have a malignant effect on morale.", ["harmful", "destructive", "virulent"]],
  ["manifest", "adjective", "Clear or obvious to the eye or mind.", "His relief was manifest the moment tests turned green.", ["evident", "obvious", "apparent"]],
  ["melancholy", "noun", "A feeling of pensive sadness, typically with no obvious cause.", "Autumn rain often brings a gentle melancholy.", ["sadness", "sorrow", "wistfulness"]],
  ["metacognition", "noun", "Awareness and understanding of one's own thought processes.", "Writing pros and cons aloud is a form of metacognition.", ["self-reflection", "introspection", "awareness"]],
  ["method", "noun", "A particular form of procedure for accomplishing or approaching something.", "A disciplined debugging method saves hours of guessing.", ["approach", "technique", "system"]],
  ["methodical", "adjective", "Done according to a systematic or established form of procedure.", "A methodical inspection checks every cable in order.", ["systematic", "orderly", "organized"]],
  ["meticulous", "adjective", "Showing great attention to detail; very careful and precise.", "Meticulous labeling keeps shared tools tidy.", ["careful", "exacting", "thorough"]],
  ["metric", "noun", "A system or standard of measurement used to track performance.", "Pick one meaningful metric rather than ten vanity numbers.", ["measure", "indicator", "benchmark"]],
  ["mitigate", "verb", "To make something less severe, harmful, or painful.", "Two-factor codes mitigate the risk of leaked passwords.", ["lessen", "reduce", "alleviate"]],
  ["momentum", "noun", "The impetus and driving force gained by the development of a process or course of events.", "Small daily wins build steady momentum.", ["impetus", "drive", "traction"]],
  ["mundane", "adjective", "Lacking interest or excitement; dull and everyday.", "Automation frees people from mundane copy-pasting.", ["ordinary", "routine", "commonplace"]],
  ["myopic", "adjective", "Nearsighted; lacking foresight or intellectual insight.", "Cutting maintenance to boost one quarter's profit is myopic.", ["shortsighted", "narrow", "unimaginative"]],
  ["nadir", "noun", "The lowest point in the fortunes of a person, organization, or trend.", "Last winter marked the nadir of battery prices.", ["low point", "bottom", "trough"]],
  ["naive", "adjective", "Showing a lack of experience, wisdom, or judgment.", "Assuming users read three-page popups is naive.", ["innocent", "unwary", "unsuspecting"]],
  ["nascent", "adjective", "Just coming into existence and beginning to display signs of future potential.", "A nascent neighborhood co-op opened last weekend.", ["emerging", "budding", "fledgling"]],
  ["negligent", "adjective", "Failing to take proper care in doing something.", "Skipping backups for medical records is negligent.", ["careless", "remiss", "lax"]],
  ["neutral", "adjective", "Not helping or supporting either side in a conflict or debate; impartial.", "Start with a neutral score until real evidence arrives.", ["impartial", "unbiased", "evenhanded"]],
  ["nostalgia", "noun", "A sentimental longing or wistful affection for the past.", "Old cassette players still trigger warm nostalgia.", ["wistfulness", "longing", "reminiscence"]],
  ["nuance", "noun", "A subtle difference in or shade of meaning, expression, or sound.", "Tone adds nuance that plain transcripts miss.", ["subtlety", "shade", "distinction"]],
  ["obfuscate", "verb", "To render obscure, unclear, or unintelligible.", "Jargon should never obfuscate simple pricing.", ["obscure", "muddy", "confuse"]],
  ["objective", "adjective", "Not influenced by personal feelings or opinions in considering and representing facts.", "Compare offers against an objective checklist.", ["impartial", "factual", "detached"]],
  ["obsolete", "adjective", "No longer produced or used; out of date.", "Floppy disks became obsolete decades ago.", ["outdated", "archaic", "defunct"]],
  ["omen", "noun", "An event regarded as a prophetic sign of good or evil.", "Delayed shipments in October are a bad omen for holidays.", ["sign", "portent", "harbinger"]],
  ["ontology", "noun", "A set of concepts and categories in a subject area showing their properties and relations.", "Every database schema implies a small ontology.", ["taxonomy", "classification", "framework"]],
  ["opaque", "adjective", "Not able to be seen through; difficult to understand or lacking transparency.", "Opaque pricing leaves buyers guessing the real total.", ["obscure", "unclear", "cloudy"]],
  ["opponent", "noun", "Someone who competes against or fights another in a contest, game, or argument.", "Treat your debate opponent's strongest point fairly.", ["rival", "adversary", "critic"]],
  ["ostensible", "adjective", "Stated or appearing to be true, but not necessarily so.", "The ostensible reason for the fee was 'convenience.'", ["apparent", "seeming", "professed"]],
  ["outlier", "noun", "A person or thing differing from all other members of a particular group or set.", "Exclude sensor glitches when they are clear statistical outliers.", ["anomaly", "exception", "deviation"]],
  ["overt", "adjective", "Done or shown openly; plainly or readily apparent.", "There were overt signs of wear on the tires.", ["open", "explicit", "visible"]],
  ["palpable", "adjective", "So intense as to seem almost tangible; able to be touched or felt.", "Relief in the room was palpable.", ["tangible", "perceptible", "noticeable"]],
  ["panacea", "noun", "A solution or remedy for all difficulties or diseases.", "No single app is a panacea for disorganized habits.", ["cure-all", "elixir", "magic bullet"]],
  ["paradigm", "noun", "A typical example, pattern, or worldview framing how something is understood.", "Local-first storage offers a calmer paradigm than constant cloud locks.", ["model", "framework", "pattern"]],
  ["paradox", "noun", "A seemingly absurd or self-contradictory statement that may prove to be well founded.", "More choices often create less satisfaction—the paradox of choice.", ["contradiction", "irony", "enigma"]],
  ["parsimonious", "adjective", "Unwilling to spend money or use resources; overly frugal or concise.", "Prefer the most parsimonious explanation that fits all facts.", ["frugal", "sparing", "stingy"]],
  ["partisan", "adjective", "Prejudiced in favor of a particular cause, party, or side.", "Fact-checking loses credibility when it sounds partisan.", ["biased", "one-sided", "partial"]],
  ["perpetual", "adjective", "Never ending or changing; occurring repeatedly.", "Perpetual notifications keep focus fragmented.", ["continuous", "endless", "ceaseless"]],
  ["perspective", "noun", "A particular attitude toward or way of regarding something; a point of view.", "Stepping back gave her fresh perspective on the argument.", ["viewpoint", "standpoint", "angle"]],
  ["pervasive", "adjective", "Spreading widely throughout an area or a group of people.", "Plastic packaging has become pervasive in grocery aisles.", ["widespread", "ubiquitous", "omnipresent"]],
  ["pivot", "verb", "To turn or shift direction cleanly toward a new strategy or focus.", "When flights canceled, they pivoted to a train itinerary.", ["shift", "adapt", "turn"]],
  ["plateau", "verb", "To reach a state of little or no change after a time of activity or progress.", "Typing speed can plateau until posture improves.", ["level off", "stabilize", "flatten"]],
  ["plausible", "adjective", "Seeming reasonable or probable.", "A missed train is a plausible explanation for being late.", ["credible", "believable", "reasonable"]],
  ["plethora", "noun", "A large or excessive amount of something.", "The store offers a plethora of chargers but few durable cables.", ["abundance", "excess", "surplus"]],
  ["polarize", "verb", "To divide or cause to divide into two sharply contrasting groups or sets of opinions.", "Extreme headlines polarize readers before facts arrive.", ["divide", "split", "alienate"]],
  ["polemic", "noun", "A strong verbal or written attack on someone or something.", "The essay read more like a polemic than a balanced review.", ["diatribe", "tirade", "critique"]],
  ["pragmatic", "adjective", "Dealing with things sensibly and realistically in a way based on practical considerations.", "A pragmatic fix today beats an ideal rewrite next year.", ["practical", "realistic", "sensible"]],
  ["precedent", "noun", "An earlier event or action regarded as an example or guide for future similar circumstances.", "Granting one exception sets a difficult precedent.", ["example", "standard", "benchmark"]],
  ["precipitate", "verb", "To cause an event or situation, typically an undesirable one, to happen suddenly or sooner.", "One leaked memo precipitated the CEO's resignation.", ["trigger", "spark", "hasten"]],
  ["preclude", "verb", "To prevent from happening; to make impossible.", "Rain does not preclude a productive indoor plan.", ["prevent", "rule out", "bar"]],
  ["precursor", "noun", "A person or thing that comes before another of the same kind; a forerunner.", "Early telegraph lines were a precursor to modern networks.", ["forerunner", "harbinger", "antecedent"]],
  ["predicament", "noun", "A difficult, unpleasant, or embarrassing situation.", "Locking the keys inside created an awkward predicament.", ["dilemma", "quandary", "plight"]],
  ["prejudice", "noun", "Preconceived opinion that is not based on reason or actual experience.", "Data helps replace prejudice with reality.", ["bias", "preconception", "partiality"]],
  ["premise", "noun", "A previous statement or proposition from which another is inferred or follows as a conclusion.", "If the opening premise is wrong, the whole argument wobbles.", ["assumption", "basis", "foundation"]],
  ["prescient", "adjective", "Having or showing knowledge of events before they take place.", "Her warning about supply delays proved remarkably prescient.", ["farseeing", "prophetic", "farsighted"]],
  ["prioritize", "verb", "To designate or treat something as more important than other things.", "Prioritize safety defects over cosmetic polish.", ["rank", "order", "put first"]],
  ["proactive", "adjective", "Creating or controlling a situation by causing something to happen rather than just responding.", "Proactive maintenance costs less than emergency towing.", ["initiative", "preventive", "forward-looking"]],
  ["proficient", "adjective", "Competent or skilled in doing or using something.", "Practice daily to become proficient at keyboard shortcuts.", ["skilled", "adept", "capable"]],
  ["proliferate", "verb", "To increase rapidly in numbers; to multiply.", "Subscription popups proliferated across news sites.", ["multiply", "expand", "mushroom"]],
  ["proponent", "noun", "A person who advocates a theory, proposal, or project.", "Proponents of open standards cite long-term reliability.", ["advocate", "supporter", "champion"]],
  ["prudence", "noun", "Cautious good judgment in the management of practical affairs.", "Financial prudence leaves room for unexpected repairs.", ["caution", "wisdom", "foresight"]],
  ["quandary", "noun", "A state of perplexity or uncertainty over what to do in a difficult situation.", "Two good job offers in different cities left him in a quandary.", ["dilemma", "predicament", "puzzle"]],
  ["quorum", "noun", "The minimum number of members needed to make a meeting's proceedings valid.", "The committee adjourned because it lacked a quorum.", ["minimum", "majority", "attendance"]],
  ["rationale", "noun", "A set of reasons or a logical basis for a course of action or belief.", "Document the rationale behind every major cut.", ["reasoning", "justification", "grounds"]],
  ["reactive", "adjective", "Acting in response to a situation rather than creating or controlling it.", "Purely reactive schedules get hijacked by every urgent ping.", ["responsive", "defensive", "passive"]],
  ["recalibrate", "verb", "To adjust or reconsider one's approach, expectations, or instrument settings.", "After Q1 numbers, we had to recalibrate our forecast.", ["readjust", "retune", "revise"]],
  ["reconcile", "verb", "To restore friendly relations between; or to make two accounts or ideas consistent.", "Reconcile your bank ledger before filing taxes.", ["harmonize", "resolve", "settle"]],
  ["redundancy", "noun", "The inclusion of extra components or information that are not strictly necessary, often as backup.", "Dual power supplies provide vital redundancy for hospitals.", ["backup", "duplication", "surplus"]],
  ["refine", "verb", "To remove impurities or unwanted elements; to improve by making small changes.", "Refine the pitch until a stranger grasps it in ten seconds.", ["polish", "hone", "improve"]],
  ["refute", "verb", "To prove a statement or theory to be wrong or false; to disprove.", "Raw sensor logs refuted the claim of zero downtime.", ["disprove", "rebut", "debunk"]],
  ["regress", "verb", "To return to a former or less developed state.", "Without tests, software tends to regress under quick edits.", ["backslide", "revert", "deteriorate"]],
  ["remnant", "noun", "A small remaining quantity or trace of something.", "Only a stone wall remnant marked the old orchard.", ["vestige", "trace", "leftover"]],
  ["renaissance", "noun", "A revival of or renewed interest in something.", "Independent bookstores enjoyed a quiet renaissance.", ["revival", "rebirth", "resurgence"]],
  ["reputable", "adjective", "Having a good reputation; respected and trustworthy.", "Buy refurbished electronics only from reputable sellers.", ["trusted", "credible", "respected"]],
  ["resilient", "adjective", "Able to withstand or recover quickly from difficult conditions.", "A resilient backup routine survives accidental deletions.", ["tough", "adaptable", "durable"]],
  ["resolve", "noun", "Firm determination to do something.", "Cold mornings tested her resolve to run daily.", ["determination", "steadfastness", "will"]],
  ["rhetoric", "noun", "The art of effective or persuasive speaking or writing, sometimes lacking sincerity.", "Look past grand rhetoric to examine the budget.", ["oratory", "eloquence", "discourse"]],
  ["scalability", "noun", "The capacity of a system or plan to handle growing amounts of work smoothly.", "Test scalability before inviting ten thousand users.", ["expandability", "growth capacity", "elasticity"]],
  ["scarce", "adjective", "Insufficient for the demand; rare or hard to find.", "Quiet focus hours are scarce during busy weeks.", ["rare", "limited", "scant"]],
  ["scope", "noun", "The extent of the area or subject matter that something deals with.", "Keep initial scope tight so the launch ships on time.", ["range", "reach", "span"]],
  ["scrupulous", "adjective", "Diligent, thorough, and extremely attentive to details; having moral integrity.", "She kept scrupulous receipts for every shared expense.", ["meticulous", "conscientious", "honest"]],
  ["scrutinize", "verb", "To examine or inspect closely and thoroughly.", "Scrutinize recurring subscriptions once a quarter.", ["inspect", "examine", "study"]],
  ["scrutiny", "noun", "Critical observation or thorough examination.", "Under closer scrutiny, the miracle claim fell apart.", ["inspection", "examination", "review"]],
  ["serendipity", "noun", "The occurrence of finding valuable or pleasant things by chance.", "Browsing a dusty shelf led to a stroke of serendipity.", ["luck", "fortuity", "good fortune"]],
  ["serene", "adjective", "Calm, peaceful, and untroubled.", "The lake looked serene just after sunrise.", ["calm", "tranquil", "peaceful"]],
  ["shady", "adjective", "Of doubtful honesty or legality; suspicious.", "A login page on a misspelled domain is deeply shady.", ["suspicious", "dubious", "sketchy"]],
  ["shrewd", "adjective", "Having or showing sharp powers of judgment; astute.", "Negotiating annual renewals in advance was a shrewd move.", ["astute", "sharp", "canny"]],
  ["simplify", "verb", "To make something simpler or easier to do or understand.", "Simplify the menu before adding extra features.", ["streamline", "clarify", "pare down"]],
  ["skepticism", "noun", "A skeptical attitude; doubt as to the truth of something.", "Healthy skepticism asks for evidence before sharing.", ["doubt", "questioning", "disbelief"]],
  ["sketchy", "adjective", "Dishonest, disreputable, or incomplete and unverified.", "Leaving out return policies feels sketchy.", ["dubious", "suspicious", "incomplete"]],
  ["spontaneous", "adjective", "Performed or occurring as a result of a sudden inner impulse without premeditation.", "A spontaneous picnic turned into the best part of Sunday.", ["impulsive", "unplanned", "impromptu"]],
  ["sporadic", "adjective", "Occurring at irregular intervals or only in a few places; scattered.", "Sporadic crashes are harder to trace than constant ones.", ["intermittent", "occasional", "scattered"]],
  ["spurious", "adjective", "Not being what it purports to be; false or fake.", "Spurious correlation tricked the early forecast model.", ["bogus", "false", "counterfeit"]],
  ["stagnate", "verb", "To cease developing; to become inactive or dull.", "Skills stagnate without fresh challenges.", ["stall", "languish", "idle"]],
  ["stalemate", "noun", "A situation in which further action or progress by opposing parties seems impossible.", "Both negotiators waited out the stalemate.", ["deadlock", "impasse", "standoff"]],
  ["steadfast", "adjective", "Resolutely or dutifully firm and unwavering.", "Steadfast allies stayed helpful during rough quarters.", ["unwavering", "loyal", "resolute"]],
  ["stewardship", "noun", "The responsible overseeing and protection of something considered worth caring for.", "Good stewardship keeps shared parks clean for everyone.", ["guardianship", "care", "custodianship"]],
  ["strategy", "noun", "A high-level plan of action designed to achieve a long-term or overall aim.", "Say no to side quests when they conflict with strategy.", ["game plan", "blueprint", "approach"]],
  ["streamline", "verb", "To make a system or organization more efficient and effective by simplifying steps.", "Keyboard shortcuts streamline repetitive triage.", ["simplify", "optimize", "rationalize"]],
  ["subjective", "adjective", "Based on or influenced by personal feelings, tastes, or opinions.", "Color preference is subjective; response latency is not.", ["personal", "individual", "biased"]],
  ["subtle", "adjective", "So delicate or precise as to be difficult to analyze or describe; understated.", "A subtle contrast change made headings much easier to scan.", ["understated", "nuanced", "delicate"]],
  ["surge", "verb", "To increase suddenly and powerfully in volume, intensity, or number.", "Support tickets surged after the billing typo.", ["spike", "soar", "swell"]],
  ["surplus", "noun", "An amount of something left over when requirements have been met.", "Any budget surplus went straight into the emergency fund.", ["excess", "overflow", "remainder"]],
  ["sus", "adjective", "Slang for suspicious, untrustworthy, or questionable.", "Asking for gift cards as payment is seriously sus.", ["suspicious", "sketchy", "shady"]],
  ["susceptible", "adjective", "Likely or liable to be influenced or harmed by a particular thing.", "Unencrypted public Wi-Fi leaves sessions susceptible to snooping.", ["vulnerable", "prone", "exposed"]],
  ["synergy", "noun", "The interaction of two or more agents to produce a combined effect greater than their sum.", "Search plus reminders created strong everyday synergy.", ["cooperation", "collaboration", "combined effect"]],
  ["synthesis", "noun", "The combination of ideas, elements, or parts to form a coherent theory or system.", "The final memo offered a crisp synthesis of all three interviews.", ["integration", "blend", "fusion"]],
  ["synthesize", "verb", "To combine a number of things into a coherent whole.", "Synthesize raw notes into one clear action list.", ["combine", "integrate", "distill"]],
  ["systematic", "adjective", "Done or acting according to a fixed plan or method; methodical.", "Systematic testing prevents Friday surprises.", ["methodical", "orderly", "structured"]],
  ["tacit", "adjective", "Understood or implied without being directly stated.", "Their silence gave tacit approval to continue.", ["unspoken", "implicit", "silent"]],
  ["tactic", "noun", "An action or step carefully planned to achieve a specific short-term goal.", "Time-boxing is a helpful tactic for tough tasks.", ["maneuver", "technique", "approach"]],
  ["tactful", "adjective", "Having or showing sensitivity and skill in dealing with others or difficult issues.", "A tactful nudge reminded them of the deadline.", ["diplomatic", "considerate", "discreet"]],
  ["tangible", "adjective", "Perceptible by touch; clear and definite; real.", "Prototypes turn vague pitches into tangible artifacts.", ["concrete", "palpable", "real"]],
  ["telemetry", "noun", "The automatic recording and transmission of data from remote or software sources.", "Anonymous crash telemetry exposed a memory leak.", ["metrics", "diagnostics", "monitoring"]],
  ["tenable", "adjective", "Able to be maintained or defended against attack or objection.", "The excuse was no longer tenable once timestamps surfaced.", ["defensible", "valid", "viable"]],
  ["tenacious", "adjective", "Tending to keep a firm hold of something; persistent and determined.", "Tenacious troubleshooting finally isolated the race condition.", ["persistent", "determined", "dogged"]],
  ["thesis", "noun", "A statement or theory put forward as a premise to be maintained or proved.", "State your central thesis in the opening paragraph.", ["argument", "proposition", "claim"]],
  ["threshold", "noun", "A point of entry or beginning; the level at which an effect begins to occur.", "Alerts fire once error rates cross a 2% threshold.", ["brink", "limit", "cutoff"]],
  ["thrive", "verb", "To grow or develop well or vigorously; to prosper.", "Remote writers thrive with asynchronous schedules.", ["flourish", "prosper", "bloom"]],
  ["throughput", "noun", "The amount of material, work, or data passing through a system or process.", "Parallel workers doubled image-processing throughput.", ["output", "capacity", "rate"]],
  ["toxic", "adjective", "Poisonous; very harmful or unpleasant in a pervasive or insidious way.", "Blame-first habits quickly turn a team culture toxic.", ["poisonous", "harmful", "noxious"]],
  ["traction", "noun", "Steady momentum, grip, or growing adoption.", "The simpler workflow gained immediate traction.", ["momentum", "grip", "progress"]],
  ["trajectory", "noun", "The path followed by a projectile or the long-term course of a trend or project.", "Small habit shifts bend your annual trajectory.", ["path", "course", "arc"]],
  ["tranquil", "adjective", "Free from disturbance; calm and peaceful.", "Early mornings offer a tranquil hour before emails start.", ["serene", "calm", "placid"]],
  ["transient", "adjective", "Lasting only for a short time; impermanent.", "A quick reload cleared the transient network hiccup.", ["temporary", "brief", "ephemeral"]],
  ["transparent", "adjective", "Easy to perceive or detect; open and honest about motives, methods, or pricing.", "Transparent changelogs build confidence after a bug fix.", ["open", "candid", "clear"]],
  ["trepidation", "noun", "A feeling of fear or agitation about something that may happen.", "He clicked submit on the thesis with slight trepidation.", ["apprehension", "nervousness", "dread"]],
  ["triage", "verb", "To sort and prioritize issues or tasks according to urgency and impact.", "Every Monday starts with a ten-minute inbox triage.", ["prioritize", "sort", "rank"]],
  ["turbulent", "adjective", "Characterized by conflict, disorder, or confusion; not controlled or calm.", "A turbulent market rewards patient savers.", ["stormy", "chaotic", "unsettled"]],
  ["ubiquitous", "adjective", "Present, appearing, or found everywhere.", "QR codes became ubiquitous on restaurant tables.", ["omnipresent", "pervasive", "universal"]],
  ["unanimous", "adjective", "Two or more people fully in agreement on a decision.", "The panel reached a unanimous verdict.", ["united", "undivided", "agreed"]],
  ["undermine", "verb", "To erode the base or foundation; to lessen the effectiveness or power of something.", "Mixed messages from leadership undermine clear goals.", ["weaken", "sabotage", "erode"]],
  ["validate", "verb", "To check or prove the validity or accuracy of something.", "Validate user input before saving it to storage.", ["verify", "confirm", "authenticate"]],
  ["variance", "noun", "The fact or quality of being different, divergent, or inconsistent.", "High variance in delivery times frustrates planners.", ["variation", "discrepancy", "spread"]],
  ["verbose", "adjective", "Using or expressed in more words than are needed.", "Trim verbose disclaimers so people read the warning.", ["wordy", "long-winded", "prolix"]],
  ["verdict", "noun", "A decision or judgment on a disputed issue or evaluation.", "After weighing both cases, the verdict was an easy green.", ["decision", "ruling", "conclusion"]],
  ["veritable", "adjective", "Used as an intensifier to qualify a metaphor as authentic and true to description.", "The archive became a veritable goldmine of design notes.", ["genuine", "authentic", "true"]],
  ["vernacular", "noun", "The everyday language or dialect spoken by ordinary people in a region or group.", "Translate medical terms into clear everyday vernacular.", ["idiom", "parlance", "everyday speech"]],
  ["vestige", "noun", "A trace or remnant of something that is disappearing or no longer exists.", "The old shortcut key is a vestige from version one.", ["trace", "remnant", "relic"]],
  ["viable", "adjective", "Capable of working successfully; feasible.", "Solar + battery storage is now a viable backup for cabins.", ["feasible", "workable", "practical"]],
  ["vindicate", "verb", "To clear someone of blame or suspicion; to show to be right or justified.", "Later test data vindicated her early warning.", ["exonerate", "justify", "validate"]],
  ["volatile", "adjective", "Liable to change rapidly and unpredictably, especially for the worse.", "Avoid storing critical state inside volatile memory.", ["unstable", "unpredictable", "mercurial"]],
  ["vulnerable", "adjective", "Susceptible to physical or emotional attack or harm.", "Unpatched browsers remain vulnerable on public networks.", ["exposed", "susceptible", "at risk"]],
  ["wholesome", "adjective", "Conducive to or suggestive of good health and physical or moral well-being.", "A wholesome routine balances effort with real rest.", ["healthy", "nourishing", "beneficial"]],
  ["wither", "verb", "To become dry and shriveled; to decline in vigor or momentum.", "Unanswered feedback threads tend to wither.", ["shrivel", "fade", "languish"]],
  ["wonder", "noun", "A feeling of amazement and admiration, caused by something beautiful or unexpected.", "Good science begins with patient wonder.", ["awe", "curiosity", "amazement"]],
  ["zeal", "noun", "Great energy or enthusiasm in pursuit of a cause or objective.", "She tackled the community garden with infectious zeal.", ["passion", "fervor", "enthusiasm"]],
  ["zeitgeist", "noun", "The defining spirit or mood of a particular period of history.", "Calm, distraction-free tools capture the current zeitgeist.", ["spirit of the times", "mood", "ethos"]],
  ["zenith", "noun", "The time at which something is most powerful or successful; the highest point.", "The library reached its zenith as a neighborhood hub.", ["peak", "pinnacle", "apex"]],
];

export const OFFLINE_LEXICON: OfflineLexiconEntry[] = RAW_LEXICON.map(
  ([word, partOfSpeech, meaning, example, synonyms]) => ({
    word,
    partOfSpeech,
    meaning,
    examples: [example],
    synonyms: [...synonyms],
  })
);

const LEXICON_BY_KEY = new Map<string, OfflineLexiconEntry>(
  OFFLINE_LEXICON.map((entry) => [entry.word.toLowerCase(), entry])
);

export function normalizeDictWord(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[\s"'(\[{<.,!?;:]+|[\s"')\]}>.,!?;:]+$/g, "")
    .replace(/\s+/g, " ");
}

export function candidateStems(wordKey: string): string[] {
  const candidates: string[] = [wordKey];
  if (wordKey.endsWith("ies") && wordKey.length > 4) {
    candidates.push(`${wordKey.slice(0, -3)}y`);
  }
  if (wordKey.endsWith("ied") && wordKey.length > 4) {
    candidates.push(`${wordKey.slice(0, -3)}y`);
  }
  if (wordKey.endsWith("es") && wordKey.length > 3) {
    candidates.push(wordKey.slice(0, -2));
    candidates.push(wordKey.slice(0, -1));
  }
  if (wordKey.endsWith("s") && !wordKey.endsWith("ss") && wordKey.length > 3) {
    candidates.push(wordKey.slice(0, -1));
  }
  if (wordKey.endsWith("ing") && wordKey.length > 5) {
    const base = wordKey.slice(0, -3);
    candidates.push(base);
    candidates.push(`${base}e`);
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      candidates.push(base.slice(0, -1));
    }
  }
  if (wordKey.endsWith("ed") && wordKey.length > 4) {
    const base = wordKey.slice(0, -2);
    candidates.push(base);
    candidates.push(`${base}e`);
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      candidates.push(base.slice(0, -1));
    }
  }
  if (wordKey.endsWith("ly") && wordKey.length > 4) {
    const base = wordKey.slice(0, -2);
    candidates.push(base);
    if (base.endsWith("i")) {
      candidates.push(`${base.slice(0, -1)}y`);
    }
  }
  if (wordKey.endsWith("er") && wordKey.length > 4) {
    candidates.push(wordKey.slice(0, -2));
    candidates.push(wordKey.slice(0, -1));
  }
  if (wordKey.endsWith("est") && wordKey.length > 5) {
    candidates.push(wordKey.slice(0, -3));
    candidates.push(wordKey.slice(0, -2));
  }
  return [...new Set(candidates)];
}

export function lookupOfflineLexicon(rawWord: string): OfflineLexiconEntry | null {
  const key = normalizeDictWord(rawWord);
  if (!key) return null;
  for (const stem of candidateStems(key)) {
    const hit = LEXICON_BY_KEY.get(stem);
    if (hit) return hit;
  }
  return null;
}

export function searchOfflineLexicon(query: string, limit = 24): OfflineLexiconEntry[] {
  const q = normalizeDictWord(query);
  if (!q) return OFFLINE_LEXICON.slice(0, limit);

  const stems = candidateStems(q);
  const scored: Array<{ entry: OfflineLexiconEntry; score: number }> = [];

  for (const entry of OFFLINE_LEXICON) {
    const w = entry.word.toLowerCase();
    let score = 0;
    if (w === q || stems.includes(w)) {
      score = 100;
    } else if (w.startsWith(q)) {
      score = 80;
    } else if (w.includes(q)) {
      score = 55;
    } else if (entry.synonyms.some((s) => s.toLowerCase() === q)) {
      score = 45;
    } else if (entry.synonyms.some((s) => s.toLowerCase().includes(q))) {
      score = 30;
    } else if (entry.meaning.toLowerCase().includes(q)) {
      score = 20;
    }
    if (score > 0) scored.push({ entry, score });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.word.localeCompare(b.entry.word));
  return scored.slice(0, limit).map((s) => s.entry);
}
